'use strict'

const { EventEmitter } = require('events')
const dns = require('dns')
const net = require('net')

// prismarine-chat builds a fresh ChatMessage class for every loader call and
// mineflayer keeps its own copy. Patch the loader itself, before mineflayer
// injects its chat plugin, so an empty system-chat component becomes an empty
// message instead of throwing out of the packet listener.
function guardPrismarineChat () {
  const path = require.resolve('prismarine-chat')
  const loader = require(path)
  if (loader.__afkEmptyGuard) return
  const guarded = function (registryOrVersion) {
    const ChatMessage = loader(registryOrVersion)
    if (ChatMessage && typeof ChatMessage.fromNotch === 'function' && !ChatMessage.__afkEmptyGuard) {
      const fromNotch = ChatMessage.fromNotch
      ChatMessage.fromNotch = function (json) {
        if (json === undefined || json === null) return new ChatMessage({ text: '' })
        return fromNotch.call(this, json)
      }
      ChatMessage.__afkEmptyGuard = true
    }
    return ChatMessage
  }
  Object.assign(guarded, loader)
  guarded.__afkEmptyGuard = true
  require.cache[path].exports = guarded
}
guardPrismarineChat()

// minecraft-protocol's splitter does `Buffer.concat([buffer, chunk])` on every
// TCP chunk, so a multi-megabyte frame (the registry/login payload on modern
// versions) is re-copied once per 64 KB chunk and throws a PartialReadError
// each time. On this single-threaded bot that froze the website during every
// login. Swap in the linear splitter before mineflayer creates a client.
function guardFraming () {
  let path
  try {
    path = require.resolve('minecraft-protocol/src/transforms/framing')
  } catch (_) {
    return
  }
  const framing = require(path)
  if (!framing || framing.__afkFastSplitter) return
  try {
    framing.createSplitter = require('./fast-splitter').createFastSplitter
    framing.__afkFastSplitter = true
  } catch (_) {
    // keep the stock splitter rather than break every login
  }
}
guardFraming()

const mineflayer = require('mineflayer')
const config = require('./config')
// held as a module (not destructured) so tests can swap `authenticate` for a
// stub. a real call writes to .auth_cache/ and can invalidate a live session.
const authModule = require('./auth')
const { parseBalance, stripFormatting } = require('./balance')
const { describeReason } = require('./kick')
const { socks5Connect, socksHttpsAgent, localHttpsAgent } = require('./egress')
const { ConnectQueue, connectKey } = require('./connect-queue')

/**
 * A version of the play protocol that reads only x/z from a chunk packet.
 *
 * Removing mineflayer's world listeners stops prismarine from building blocks,
 * but protodef still decodes every heightmap, light array and block entity
 * before the event is emitted. On a full AFK server that decode alone blocked
 * the event loop for seconds when many slots received their first chunks, and
 * the website stalled with it. The packet is self-delimiting, so reading its
 * first eight bytes and ignoring the rest is safe; no code in an AFK slot reads
 * the world. Only used while MC_LOAD_WORLD is false.
 */
const afkPacketCache = new Map()
// minecraft-data('1.21') is the first 1.21 release; the lobbies report
// 1.21.11, whose clientbound packet ids are different (several packets were
// added). Reusing the 1.21 mapping there mis-decodes unrelated packets and can
// make a malformed NBT payload explode the heap. Build the 1.21 override from
// the exact 1.21.11 table that this server actually speaks; 26.1 is unchanged
// because 26.1 and 26.1.2 share the same table.
const AFK_PACKET_DATA_VERSION = { '1.21': '1.21.11' }
function afkPacketOverride (key) {
  if (afkPacketCache.has(key)) return afkPacketCache.get(key)
  let override
  try {
    const mcData = require('minecraft-data')(AFK_PACKET_DATA_VERSION[key] || key)
    const packetType = JSON.parse(JSON.stringify(mcData.protocol.play.toClient.types.packet))
    const fields = packetType[1][1].type[1].fields
    if (fields && fields.map_chunk) {
      fields.map_chunk = 'packet_afk_chunk'
      override = {
        play: {
          toClient: {
            types: {
              packet: packetType,
              packet_afk_chunk: [
                'container',
                [
                  { name: 'x', type: 'i32' },
                  { name: 'z', type: 'i32' },
                ],
              ],
            },
          },
        },
      }
    }
  } catch (_) {
    override = undefined
  }
  afkPacketCache.set(key, override)
  return override
}

/**
 * `customPackets` is looked up by the server's reported major version, which
 * is only known after the status ping. The proxy builds the matching override
 * on first access, so a server on 26.1 gets the cheap decoder just like one on
 * 1.21 instead of silently falling back to the full chunk parse.
 */
function afkPacketOverrides () {
  return new Proxy({}, {
    get (_target, key) {
      if (typeof key !== 'string') return undefined
      return afkPacketOverride(key)
    },
  })
}

/**
 * Sign-in problems a retry loop can never fix. When one of these happens the
 * slot stops reconnecting and asks the user for a fresh device code (/auth)
 * instead of hammering microsoft with an expired one forever.
 */
const INTERACTIVE_AUTH_ERROR =
  /expired_token|device code has expired|expired|invalid_grant|invalid client|AADSTS|no minecraft profile|does not own|invalid token|unauthorized|\b401\b/i

/**
 * The short-lived Minecraft access token expired, not the Microsoft sign-in.
 * Mojang's session server answers `ForbiddenOperationException` / "Invalid
 * token" when the token is stale. prismarine-auth can refresh it from its own
 * cache, but only when mc.js asks for a fresh profile instead of reusing the
 * one memoised at the first successful login.
 */
const TOKEN_EXPIRED_ERROR = /ForbiddenOperationException|invalid access token/i

/**
 * The Microsoft account owns no Java profile (or its cached profile was
 * removed). Mojang answers this to the server's hasJoined call, so it repeats
 * as a kick until the account is signed in again via /auth. Retrying every
 * minute cannot fix it and just hides the real problem behind "Connecting".
 */
const PROFILE_NOT_FOUND = /profile not found/i

/** Refresh the memoised profile before the 24 h Minecraft token runs out. */
const AUTH_PROFILE_TTL_MS = 20 * 60 * 60 * 1000

/** one quick token refresh, then ask the user if it still fails */
const TOKEN_REFRESH_DELAY = 6000

/**
 * A shared network blip drops many accounts in the same second, and their
 * fixed 6 s retry then logs every one of them back in together. Each login
 * loads the world on the same JS thread, so the burst blocks HTTP for
 * seconds. Give every account a stable offset in the retry window so their
 * logins and chunk bursts are spread instead of stacked.
 */
function reconnectStagger (key, max) {
  const span = Number(max)
  if (!Number.isFinite(span) || span <= 0) return 0
  const text = String(key || '')
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0
  return hash % Math.max(1, Math.floor(span))
}

/**
 * Bedrock edition's default port. A java client can never speak to it, so
 * retrying it just floods the log with `socketClosed` forever. The slot pauses
 * with a readable reason instead, and /server fixes it.
 */
const BEDROCK_PORT = 19132

/**
 * Phrases servers use for a death broadcast. Combined with the bot's own
 * username this recognises the line that explains what killed it.
 */
const DEATH_MESSAGE =
  /\b(was slain|was killed|was shot|was blown up|blew up|died|drowned|burned|burnt|fell|hit the ground|starved|suffocated|withered|went up in flames|tried to swim in lava|experienced kinetic energy|was struck by lightning|was impaled|was fireballed|was pummeled|was squashed|was skewered|was poked to death|was stung|was bitten|was smashed|was crushed|was killed by magic|was doomed to fall)\b/i

/**
 * Servers answer "you are already online" / "du bist bereits auf ..." while
 * they still hold the previous session for the account. Nothing is broken and
 * nothing needs signing in again, so it is not a connection failure.
 *
 * It still has to back off: a session that stays locked (the player is on the
 * account from another client, or the server never drops a ghost session) used
 * to retry every 10 s for hours - 2,600 logins from one slot.
 *
 * The list covers the English, German and Dutch wordings Hugo SMP uses, plus
 * Velocity's "already connected to this proxy".
 */
const SESSION_LOCK =
  /already online|already logged in|already connected|already in game|bereits auf|bereits online|je bent al|déjà en ligne|ya estás en línea|già online|duplicate_login/i

/**
 * A session that was up and then stopped answering looks exactly like a dead
 * WARP tunnel from the server side: Velocity kicks with `disconnect.timeout`
 * ("You were kicked from SMP-AFK-3"). On a proxied slot that is a transport
 * failure, so it may ask for the exit to be restarted or replaced.
 */
const STALLED_SESSION = /disconnect\.timeout|read timed out|timed out/i

/**
 * A spawn only counts as a healthy session once it has survived this long.
 * Two accounts that were kicked a few seconds after every spawn produced
 * ~5,000 logins each and kept the Pi in garbage collection, which in turn made
 * every other session slow enough to be kicked for timing out.
 */
const STABLE_SESSION_MS = 60_000

/**
 * The proxy's own premium-auth rejection. BungeeCord calls this
 * `offline_mode_player`; it means the socket reached the proxy but its Mojang
 * `hasJoined` lookup found no matching session.
 *
 * A proxied account registers the join from the host's direct IP while the
 * proxy sees the WARP exit. Servers with `prevent-proxy-connections` compare
 * those addresses and reject the login. Sending the join through the same
 * proxy on the next attempt makes both addresses match.
 *
 * Servers are not required to answer in English, so the common Bungee/Spigot
 * wordings in German, Dutch, French and Spanish are included too. The pattern
 * is only consulted after a kick on a proxied account.
 */
const PREMIUM_AUTH_KICK =
  /not logged into your (?:minecraft )?account|failed to verify username|invalid session|session (?:is )?invalid|unable to verify (?:your )?session|joined from a different ip|different ip address than the one you logged in|nicht (?:in|mit) deinem (?:minecraft[- ]?)?konto|nicht angemeldet|ung(?:ü|ue)ltige sitzung|sitzung (?:ist )?ung(?:ü|ue)ltig|niet ingelogd|niet aangemeld|ongeldige sessie|non connect(?:é|e) (?:à|a) votre compte|session invalide|no has iniciado sesi(?:ó|o)n|sesi(?:ó|o)n no v(?:á|a)lida|n(?:ã|a)o est(?:á|a) logado|sess(?:ã|a)o inv(?:á|a)lida/i

/**
 * "You are logging in too fast, try again later." is a temporary throttle, not
 * a broken connection. It needs a longer pause than a normal kick, and a
 * jittered one so several accounts do not retry in the same instant.
 *
 * Hugo SMP answers in the player's language, so the German throttle
 * ("Bitte warte etwas, bevor du dich erneut verbindest.") has to be here too.
 * Without it the slot retried after the normal 6 s, tripped the same throttle
 * and looked like it was being kicked for no reason.
 */
const RATE_LIMIT =
  /logging in too fast|login too fast|too many logins?|rate limit|rate-limit|throttl|warte etwas|bevor du dich erneut verbindest|bitte warte|zu schnell|zu viele (?:logins|anmeldungen)|even geduld|wacht even|patientez|trop rapide|espere un (?:poco|momento)|demasiado r[aá]pido|attendi|troppo veloce/i

/**
 * Failures that mean the local SOCKS exit never reached the Minecraft server.
 * A wireproxy listener whose WireGuard tunnel died still accepts connections
 * and then hangs, so these repeat until the exit is repaired or replaced.
 */
const PROXY_TRANSPORT_ERROR =
  /timeout|timed out|socket hang up|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|proxy connection failed|connect timeout/i

/**
 * one mineflayer connection, owned by exactly one discord user AND one of their
 * linked minecraft accounts.
 *
 * emits:
 *   'online'        (username)
 *   'offline'       (reason)
 *   'balance'       (value)
 *   'kick'          (reason)
 *   'authRequired'  (message)  - needs a new device code, no more retries
 *   'proxyTrouble'  ({egress, port, attempts, reason}) - the SOCKS exit never
 *                   reached the server twice in a row; the slot manager repairs
 *                   or replaces it
 *   'log'           (message)
 *
 * reconnect policy: while `desired` is true, kicks/disconnects/network errors
 * retry with a growing delay (6 s -> 12 s -> 24 s -> 60 s cap) and reset as
 * soon as a connection spawns. a sign-in failure pauses the slot instead.
 * there is deliberately no anti-afk jumping: an afk kick just reconnects.
 */
class MinecraftSession extends EventEmitter {
  constructor(options = {}) {
    super()

    /** the slot manager compares this with the saved setting to pick a class */
    this.edition = 'java'
    this.userId = String(options.userId)
    this.accountKey = String(options.authKey || options.accountKey || '')
    this.store = options.store
    this.config = options.config || config
    this.authModule = options.authModule || authModule
    this.createBot = options.createBot || ((opts) => mineflayer.createBot(opts))
    /**
     * Optional SOCKS5 route for this account only:
     * `{host, port, egress}`. Null means the normal direct connection.
     */
    this.proxy = options.proxy || null
    /** HTTPS agent for a direct Mojang join, bound to the game socket's IP */
    this._joinAgent = null
    /** local address/family the direct game socket used for this attempt */
    this.directLocalAddress = null
    this.directFamily = 0
    /**
     * Serialises logins to one server route across every account of this bot.
     * SlotManager passes one shared queue; a standalone session gets its own
     * queue with no gap so a single account always connects immediately.
     */
    this.connectQueue = options.connectQueue || new ConnectQueue({ gapMs: 0 })
    /**
     * Dev accounts have their own exit, so the login stagger that protects
     * accounts sharing one address is pure delay for them. Priority skips it.
     */
    this.priority = options.priority === true
    /** the login permit this session holds while its socket is opening */
    this._gatePermit = null
    /** a queued acquire() promise, while waiting for a free login slot */
    this._gatePending = null
    /** identity of the current queued wait, so a stop can cancel it */
    this._gateToken = null

    this.bot = null
    this.username = null

    /** does this user want this account connected? */
    this.desired = false
    /** timestamp an auto-resume wake timer is aiming for (0 = none) */
    this.pausedUntil = 0
    this.wakeTimer = null
    this.reconnectTimer = null
    this.connectTimer = null

    /** consecutive attempts that never reached a spawn */
    this.failures = 0
    this.onlineSince = 0
    this.lastKick = null
    this.lastReason = null
    /** set when a sign-in must be re-done before this slot can retry */
    this.authFailed = null
    /** set when the saved server settings can never work (e.g. a bedrock port) */
    this.misconfigured = null
    /** the user still wants this online, but the settings block it */
    this.standby = false

    this.balanceWaiters = []
    /** the last death broadcast that mentioned this account, if recent */
    this.lastDeathMessage = null
    this.lastDeathAt = 0
    /** custom-macro signals (cheap forwards, see _wireMacroEvents) */
    this.hasSpawned = false
    this.dimension = null
    this.lastSoundAt = 0
    this.authPromise = null
    /** when the memoised profile was fetched, so its token cannot go stale */
    this.authAt = 0
    /** consecutive expired-token errors since the last successful spawn */
    this.tokenRefreshes = 0
    /** send the Mojang join through the proxy (set after a premium-auth kick) */
    this.authViaProxy = false
    /** only flip to authViaProxy once per session so a bad retry cannot loop */
    this.authViaProxyTried = false
    /** consecutive proxy connect failures since the last spawn */
    this.proxyFailures = 0
    /** ask for a proxy repair once per failure streak */
    this.proxyTroubleReported = false
    /**
     * When this session last reached a spawn. A spawn that is followed by a
     * kick seconds later is not a success: resetting the backoff on it is what
     * turned two unstable accounts into ~5,000 logins a day.
     */
    this.lastSpawnAt = 0
    /** consecutive "the server still has the old session" kicks */
    this.lockFailures = 0
    /** true once the "still rejected" hint has been shown */
    this.authRejectedHint = false
    /** called with {user_code, verification_uri} when a sign-in is needed */
    this.codeHandler = null

    this.disposed = false
    this.setMaxListeners(50)
  }

  // -------------------------------------------------------------------------
  // state
  // -------------------------------------------------------------------------
  get online() {
    return !!(this.bot && this.bot.entity)
  }

  get connecting() {
    return !!this.bot && !this.online
  }

  get paused() {
    return Date.now() < this.pausedUntil
  }

  get settings() {
    // An account may pin its own server/port/version. Without an override the
    // shared user settings (the Discord `/server` command) apply unchanged.
    if (typeof this.store.accountSettings === 'function') {
      const own = this.store.accountSettings(this.userId, this.accountKey)
      if (own) return own
    }
    return this.store.settings(this.userId)
  }

  get account() {
    return this.store.account(this.userId, this.accountKey)
  }

  get authKey() {
    return this.accountKey
  }

  /** stable identity for the slot manager. */
  get slotId() {
    return `${this.userId}:${this.accountKey}`
  }

  state() {
    if (this.online) return 'online'
    if (this.paused) return 'paused'
    if (this.misconfigured) return 'needs server'
    if (this.authFailed) return 'needs auth'
    if (this.connecting) return 'connecting'
    if (this.reconnectTimer) return 'reconnecting'
    if (this.desired) return 'queued'
    return 'offline'
  }

  log(message) {
    this.emit('log', message)
  }

  /** where a device code should be delivered (set by /auth and the panel). */
  onCode(handler) {
    this.codeHandler = handler || null
    return this
  }

  // -------------------------------------------------------------------------
  // auth (memoised so reconnects never re-trigger a login)
  // -------------------------------------------------------------------------
  /**
   * @param {{forceRefresh?: boolean, onCode?: function}} [opts]
   * @returns {Promise<{username: string, uuid: string, accessToken: string}>}
   */
  auth(opts = {}) {
    if (opts.forceRefresh) {
      this.authPromise = null
      this.authAt = 0
    } else if (this.authPromise && Date.now() - this.authAt >= AUTH_PROFILE_TTL_MS) {
      // a 24/7 slot would otherwise reuse a 24-hour-old access token forever
      this.authPromise = null
    }
    if (this.authPromise) return this.authPromise

    const onCode = opts.onCode || this.codeHandler

    // A slot with no saved Microsoft sign-in cannot recover by itself. The
    // device-code flow would print a code nobody is watching and then hang
    // until it expires, while the dashboard keeps saying "Reconnecting". Fail
    // at once instead, so the row shows "Needs auth" and the user can link the
    // account again (a link job supplies onCode and shows the code in the UI).
    if (
      !onCode &&
      typeof this.authModule.hasCache === 'function' &&
      this.authModule.hasCache(this.accountKey) === false
    ) {
      const err = new Error('no saved microsoft sign-in - link this account again')
      err.code = 'NO_AUTH_CACHE'
      const rejected = Promise.reject(err)
      rejected.catch(() => {})
      return rejected
    }

    this.authPromise = this.authModule
      .authenticate({
        user: this.accountKey,
        forceRefresh: !!opts.forceRefresh,
        onCode: onCode || undefined,
        openBrowser: false,
      })
      .then((profile) => {
        this.username = profile.username
        this.authFailed = null
        this.authAt = Date.now()
        this.store.addAccount(this.userId, this.accountKey, profile)
        return profile
      })
      .catch((err) => {
        this.authPromise = null
        throw err
      })

    return this.authPromise
  }

  /** throw away cached tokens so the next auth asks for a fresh sign-in. */
  forgetAuth() {
    this.authPromise = null
    this.username = null
    this.authFailed = null
    try {
      this.authModule.clearCache(this.accountKey)
    } catch (_) { /* cache already gone */ }
  }

  /** a sign-in failure that needs the user, not another retry. */
  _handleAuthFailure(err) {
    const message = err && err.message ? err.message : String(err)
    this.lastReason = message
    this.authFailed = message
    this.desired = false
    this._clearReconnect()
    // drop the socket this attempt opened, otherwise the slot keeps looking
    // like it is connecting forever
    this._teardown()
    this.log(`sign-in needed: ${message}`)
    this.emit('authRequired', message)
  }

  /** the user wants this account online (running or waiting for a fix). */
  wantsOnline() {
    return this.desired || this.standby
  }

  /**
   * the saved server settings can never work, so stop trying - but remember
   * that the user still wants the account online, so a later /server with a
   * java port brings it straight back instead of needing another /start.
   * @param {string} message
   */
  pauseForSettings(message) {
    this.lastReason = message
    this.misconfigured = message
    this.standby = true
    this.desired = false
    this._clearReconnect()
    this._clearWake()
    this.pausedUntil = 0
    this._teardown()
    this.store.setAccountAutostart(this.userId, this.accountKey, false)
    this.log(`paused, bad server settings: ${message}`)
    this._emitOffline(message)
    this.emit('misconfigured', message)
  }

  /**
   * the saved port is bedrock's. no retry can fix that.
   * @param {number} port
   */
  _handleBadPort(port) {
    this.pauseForSettings(bedrockPortMessage(port, this.config.MC_PORT))
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------
  start() {
    if (!this.account) {
      this._handleAuthFailure(new Error('no minecraft account is linked yet'))
      return this
    }

    this.desired = true
    this.standby = false
    this.authFailed = null
    this.misconfigured = null
    this._clearWake()
    this.pausedUntil = 0

    if (this.bot) this._teardown()
    this._connect()
    return this
  }

  /**
   * stop and stay down.
   * @param {{resumeInMs?: number}} [opts] resume automatically after this long
   */
  stop(opts = {}) {
    this.desired = false
    this.standby = false
    this._clearReconnect()
    this._teardown()
    this._emitOffline('stopped by the user')

    const resumeInMs = Math.max(0, Number(opts.resumeInMs) || 0)
    this.pausedUntil = resumeInMs ? Date.now() + resumeInMs : 0

    if (resumeInMs) {
      this.store.setAccountAutostart(this.userId, this.accountKey, true)
      this._clearWake()
      this.wakeTimer = setTimeout(() => {
        this.wakeTimer = null
        if (this.desired) return
        this.log('pause finished - reconnecting')
        this.start()
      }, resumeInMs)
    } else if (!this.authFailed) {
      this.store.setAccountAutostart(this.userId, this.accountKey, false)
    }

    return this
  }

  /**
   * Fully release timers and the connection (bot shutdown / slot revoked).
   *
   * This is not a user stop. The saved `autostart` intent is left untouched so
   * a restart resumes exactly the accounts that were running, and accounts the
   * user stopped stay stopped.
   */
  dispose() {
    this.desired = false
    this.standby = false
    this._clearReconnect()
    this._clearWake()
    this._teardown()
    this.disposed = true
    this.codeHandler = null
    this._joinAgent = null
    this.balanceWaiters = []
    this.removeAllListeners()
  }

  _clearWake() {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer)
      this.wakeTimer = null
    }
    this.pausedUntil = 0
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  _clearConnectTimer() {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer)
      this.connectTimer = null
    }
  }

  /**
   * Resolve the usual Minecraft SRV record before connecting through a proxy.
   * SOCKS5 cannot ask for SRV, so this one DNS lookup stays local (it reveals
   * the server name, never the account's exit IP).
   */
  _resolveTarget(host, port) {
    if (port !== 25565 || net.isIP(host) !== 0 || host === 'localhost') {
      return Promise.resolve({ host, port })
    }
    return dns.promises
      .resolveSrv(`_minecraft._tcp.${host}`)
      .then((addresses) => {
        const first = addresses && addresses[0]
        if (!first || !first.name) return { host, port }
        return { host: first.name, port: Number(first.port) || port }
      })
      .catch(() => ({ host, port }))
  }

  /**
   * Resolve a hostname to one address before opening the game socket. IPv4 is
   * preferred so the socket and the Mojang join use the same family; a server
   * that only publishes AAAA still falls back to IPv6.
   * @returns {Promise<{address: string, family: number}|null>}
   */
  _lookupAddress(host) {
    const literal = net.isIP(host)
    if (literal) return Promise.resolve({ address: host, family: literal })
    return new Promise((resolve) => {
      dns.lookup(host, { family: 4 }, (err, address, family) => {
        if (!err && address) return resolve({ address, family: family || 4 })
        dns.lookup(host, (err2, address2, family2) => {
          if (err2 || !address2) return resolve(null)
          resolve({ address: address2, family: family2 || 0 })
        })
      })
    })
  }

  /** report a failed socket open without throwing inside a promise chain. */
  _reportConnectError(client, err, label) {
    this.lastReason = err.message
    this.log(`${label} connection failed: ${err.message}`)
    try {
      if (typeof client.listenerCount === 'function' && client.listenerCount('error') > 0) {
        client.emit('error', err)
      } else {
        client.end(`${label} connection failed`)
      }
    } catch (_) { /* the socket is already gone */ }
  }

  /**
   * Open the Minecraft socket directly, preferring IPv4. The chosen local
   * address is recorded so the direct Mojang join can bind to it as well.
   */
  _connectDirect(client, host, port) {
    this.directLocalAddress = null
    this.directFamily = 0
    this._resolveTarget(host, port)
      .then((target) => this._lookupAddress(target.host).then((resolved) => ({ target, resolved })))
      .then(({ target, resolved }) => {
        if (!resolved) {
          throw new Error(`the address for ${target.host} could not be resolved`)
        }
        if (this.disposed) return
        let settled = false
        const socket = net.connect({
          host: resolved.address,
          port: target.port,
          family: resolved.family || undefined,
        })
        const timeout = Math.max(1000, Number(this.config.CONNECT_TIMEOUT) || 60_000)
        socket.setTimeout(timeout)
        const fail = (err) => {
          if (settled) return
          settled = true
          try {
            socket.destroy()
          } catch (_) { /* already gone */ }
          this._reportConnectError(client, err, 'direct')
        }
        socket.once('timeout', () => fail(new Error('the server did not answer in time')))
        socket.once('error', fail)
        socket.once('connect', () => {
          if (settled) return
          settled = true
          socket.setTimeout(0)
          socket.removeListener('error', fail)
          const localAddress = socket.localAddress || null
          const family = net.isIP(localAddress) || resolved.family || 0
          this.directLocalAddress = localAddress
          this.directFamily = family
          if (this._joinAgent && typeof this._joinAgent.bindTo === 'function') {
            this._joinAgent.bindTo(localAddress, family)
          }
          if (this.disposed) {
            try {
              socket.destroy()
            } catch (_) { /* already gone */ }
            return
          }
          // The socket is already connected, so minecraft-protocol's own
          // `connect` listener would never fire. setSocket first, then announce.
          client.setSocket(socket)
          client.emit('connect')
        })
      })
      .catch((err) => this._reportConnectError(client, err, 'direct'))
  }

  /** Open the Minecraft socket through this account's SOCKS5 proxy. */
  _connectThroughProxy(client, host, port, proxy) {
    this._resolveTarget(host, port)
      .then((target) =>
        socks5Connect({
          proxyHost: proxy.host,
          proxyPort: proxy.port,
          username: proxy.username,
          password: proxy.password,
          host: target.host,
          port: target.port,
          timeout: this.config.CONNECT_TIMEOUT,
          // Match the IPv4 join agent instead of letting the proxy choose IPv6.
          family: 4,
        })
      )
      .then((socket) => {
        if (this.disposed) {
          try {
            socket.destroy()
          } catch (_) { /* already gone */ }
          return
        }
        // The socket is already connected, so minecraft-protocol's own
        // `connect` listener would never fire. setSocket first, then announce.
        client.setSocket(socket)
        client.emit('connect')
      })
      .catch((err) => {
        this.lastReason = err.message
        this.log(`proxy connection failed: ${err.message}`)
        try {
          if (typeof client.listenerCount === 'function' && client.listenerCount('error') > 0) {
            client.emit('error', err)
          } else {
            client.end('proxy connection failed')
          }
        } catch (_) { /* the socket is already gone */ }
      })
  }

  /**
   * Start a login attempt, waiting in the per-route queue when another
   * account of this bot is already logging in to the same server.
   *
   * Firing several logins at one server in the same second makes Hugo SMP
   * treat all but the first account as a duplicate ("you are already online"),
   * so the actual socket is only opened inside `_connectNow`, after this
   * session holds the route permit.
   */
  _connect() {
    if (this.bot || this.disposed) return
    if (!this.account) {
      this._handleAuthFailure(new Error('no minecraft account is linked yet'))
      return
    }
    if (this.authFailed) {
      this.log('sign-in still needed - waiting for /auth')
      return
    }
    if (this._gatePending) return

    const settings = this.settings
    const host = settings.host || config.MC_HOST
    const port = Number(settings.port) || config.MC_PORT

    if (port === BEDROCK_PORT) {
      this._handleBadPort(port)
      return
    }

    const key = connectKey(host, port, this.proxy)
    const permit = this.connectQueue.tryAcquire(key, { priority: this.priority })
    if (permit) {
      this._connectNow(permit)
      return
    }

    const token = (this._gateToken = {})
    const ahead = this.connectQueue.waiting(key) + 1
    this.log(`login queue for ${host}:${port} - ${ahead} waiting for the server`)
    this._gatePending = this.connectQueue
      .acquire(key, {
        priority: this.priority,
        // never leave the row on "Queued" forever if a permit is leaked
        timeoutMs: Math.max(1000, Number(this.config.CONNECT_TIMEOUT) || 60_000),
      })
      .then((granted) => {
        this._gatePending = null
        // The user stopped, or a newer attempt replaced this wait.
        if (this._gateToken !== token || this.disposed || !this.desired || this.bot) {
          if (granted) granted.release()
          // An attempt that lost its turn only because a teardown cleared
          // `_gateToken` must still come back. Without this the slot stayed
          // silent forever ("connecting" in the dashboard, never online)
          // while the other accounts of the route kept eating its turn.
          this._retryAfterStarved()
          return
        }
        if (!granted) {
          this._gateToken = null
          this.log('login queue timed out - retrying')
          this._scheduleReconnect('login queue timeout')
          return
        }
        this._gateToken = null
        this._connectNow(granted)
      })
  }

  /** open the socket; `permit` is this account's serialised login slot. */
  _connectNow(permit) {
    if (this.disposed || !this.desired) {
      permit.release()
      return
    }
    if (!this.account) {
      permit.release()
      this._handleAuthFailure(new Error('no minecraft account is linked yet'))
      return
    }
    if (this.authFailed) {
      permit.release()
      this.log('sign-in still needed - waiting for /auth')
      return
    }

    const settings = this.settings
    const host = settings.host || config.MC_HOST
    const port = Number(settings.port) || config.MC_PORT
    const version = !settings.version || settings.version === 'auto' ? false : settings.version

    if (port === BEDROCK_PORT) {
      permit.release()
      this._handleBadPort(port)
      return
    }

    this._gatePermit = permit
    this.misconfigured = null
    this.log(
      `connecting to ${host}:${port} (${version || 'auto'})` +
        (this.proxy ? ` via proxy ${this.proxy.host}:${this.proxy.port}` : '')
    )
    this.store.updateAccountStats(this.userId, this.accountKey, {
      lastServer: `${host}:${port}`,
    })

    // A proxied first attempt keeps the direct join (some servers accept it).
    // A direct account always binds the join to the game socket's local IP.
    const directJoinAgent = this.proxy ? null : localHttpsAgent()
    this._joinAgent = directJoinAgent
    const joinAgent = this.proxy
      ? this.authViaProxy
        ? socksHttpsAgent({
            proxyHost: this.proxy.host,
            proxyPort: this.proxy.port,
            username: this.proxy.username,
            password: this.proxy.password,
            timeout: this.config.CONNECT_TIMEOUT,
            // Use the same IPv4 proxy egress as the game socket.
            family: 4,
          })
        : undefined
      : directJoinAgent

    let bot
    try {
      bot = this.createBot({
        host,
        port,
        username: 'pending',
        version,
        viewDistance: this.config.MC_VIEW_DISTANCE ?? 2,
        // The default connector does a direct TCP connect. When this account
        // has the proxy on, open the socket through the local
        // WARP SOCKS5 listener instead, then hand it to minecraft-protocol.
        connect: (client) =>
          this.proxy
            ? this._connectThroughProxy(client, host, port, this.proxy)
            : this._connectDirect(client, host, port),
        // When the proxy itself rejected the Mojang session, send the join
        // HTTPS call through the same SOCKS egress. Both then reach the
        // server from the same public IP, which `prevent-proxy-connections`
        // proxies require. Direct sessions use an agent pinned to the game
        // socket's local address so they share one public IP too.
        agent: joinAgent,
        auth: (client, options) => {
          this.auth()
            .then(({ username, uuid, accessToken }) => {
              const selectedProfile = { id: uuid, name: username }
              client.username = username
              client.session = {
                accessToken,
                selectedProfile,
                availableProfiles: [selectedProfile],
              }
              options.accessToken = accessToken
              options.haveCredentials = true
              options.connect(client)
            })
            .catch((err) => {
              this._handleAuthFailure(err)
              // never emit a bare 'error' on a client with no listener: that
              // throws inside the promise and becomes an unhandled rejection
              try {
                if (typeof client.listenerCount === 'function' && client.listenerCount('error') > 0) {
                  client.emit('error', err)
                } else {
                  client.end('sign-in failed')
                }
              } catch (_) { /* the socket is already gone */ }
            })
        },
        checkTimeoutInterval: 90_000,
        // mineflayer adds its own `bot.on('error', console.log)` unless this is
        // false. A server that sends one malformed packet (the orange pi saw
        // PartialReadError storms) would then dump a 10-line stack per packet
        // and fill the disk in a day. Our own handler below logs one line.
        logErrors: false,
        // hideErrors also stops protodef from console.log(e.stack) on a partial
        // packet. The error is still emitted to `bot.on('error')`.
        hideErrors: true,
        physicsEnabled: false,
        // Read chunks without decoding their contents while the slot never
        // reads the world. See afkPacketOverrides above.
        customPackets: this.config.MC_LOAD_WORLD === false ? afkPacketOverrides() : undefined,
      })
    } catch (err) {
      this.lastReason = err.message
      this.log(`could not create the connection: ${err.message}`)
      this._scheduleReconnect(err.message)
      return
    }

    this.bot = bot
    // Login packets can arrive before mineflayer injects its plugins.
    this._guardChatMessage(bot)

    // `minecraft-protocol` registers its own cheap `player_info` handler for
    // chat signing before mineflayer injects its plugins. Remember it now so
    // `_lightPlayerList` can drop only mineflayer's expensive handler.
    if (bot._client && typeof bot._client.listeners === 'function') {
      bot._protocolPlayerInfo = bot._client.listeners('player_info')
      bot._protocolPlayerRemove = bot._client.listeners('player_remove')
    }

    // AFK play never reads the world, so do not pay for it. mineflayer
    // injects its plugins asynchronously on `inject_allowed`, so the packet
    // listeners only exist after that event. Removing them stops prismarine
    // from parsing chunks and - the expensive part - from rebuilding
    // Block/Biome objects for every block change a busy server streams. That
    // bookkeeping pegged the Orange Pi's only core at 100% with two idle
    // accounts online. Physics is already off via physicsEnabled above.
    if (this.config.MC_LOAD_WORLD === false) {
      const stripWorld = () => {
        bot.physicsEnabled = false
        // A few plugins still call blockAt on animation/sign packets even
        // though the world is stripped. Make the lookup fail closed instead of
        // throwing out of a packet handler.
        if (typeof bot.blockAt === 'function' && !bot.__safeBlockAt) {
          const blockAt = bot.blockAt
          bot.blockAt = function (...args) {
            try {
              return blockAt.apply(this, args)
            } catch (_) {
              return null
            }
          }
          bot.__safeBlockAt = true
        }
        if (bot._client && typeof bot._client.removeAllListeners === 'function') {
          for (const packet of [
            'map_chunk',
            'map_chunk_bulk',
            'unload_chunk',
            'block_change',
            'multi_block_change',
            'explosion',
            'update_light',
            'update_sign',
            'open_sign_entity',
            'tile_entity_data',
          ]) {
            bot._client.removeAllListeners(packet)
          }
        }
      }
      if (typeof bot.once === 'function') bot.once('inject_allowed', stripWorld)
      else stripWorld()
    }

    // mineflayer's plugins (and therefore `bot.players` / the packet listeners)
    // only exist after `inject_allowed`, which fires before the world is sent.
    if (typeof bot.once === 'function') bot.once('inject_allowed', () => this._tuneBot(bot))
    else this._tuneBot(bot)

    // a slot that never spawns must not hang forever
    this._clearConnectTimer()
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null
      if (this.bot !== bot || this.online) return
      this.log('connect timed out - retrying')
      this._scheduleReconnect('connect timeout')
    }, this.config.CONNECT_TIMEOUT)
    if (typeof this.connectTimer.unref === 'function') this.connectTimer.unref()

    this._wireMacroEvents(bot)

    bot.once('spawn', () => {
      if (this.bot !== bot) return // stale client from a previous attempt

      // the login is complete - let the next queued account in
      this._releaseGate()
      this._clearConnectTimer()
      // Only a session that actually stayed up clears the backoff. A slot that
      // is kicked seconds after every spawn (a full server, a duplicate login,
      // a proxy backend timeout) must keep backing off instead of retrying
      // every 6 s forever.
      const lived = this.lastSpawnAt ? Date.now() - this.lastSpawnAt : 0
      if (lived === 0 || lived >= STABLE_SESSION_MS) {
        this.failures = 0
        this.lockFailures = 0
      }
      this.lastSpawnAt = Date.now()
      this.tokenRefreshes = 0
      this.proxyFailures = 0
      this.proxyTroubleReported = false
      this.username = bot.username
      this.onlineSince = Date.now()

      const stats = this.account?.stats || {}
      this.store.updateAccountStats(this.userId, this.accountKey, {
        sessionsStarted: (Number(stats.sessionsStarted) || 0) + 1,
        lastOnlineAt: this.onlineSince,
      })

      this.log(`online as ${bot.username}`)
      this.emit('online', bot.username)
    })

    // `messagestr` carries the text mineflayer has already stringified for its
    // own listeners. Listening to `message` and calling `toString()` again made
    // every chat line walk the component tree twice; profiling the live bot put
    // that duplicate work at several percent of the process' CPU across 15
    // accounts, and it is pure waste because the same string is one event away.
    bot.on('messagestr', (text, position) => {
      if (this.bot !== bot) return
      if (typeof text !== 'string' || !text) return
      this._handleMessage(text, position)
    })

    bot.on('kicked', (reason) => {
      if (this.bot !== bot) return
      const text = describeReason(reason)
      this.lastKick = text
      this.store.recordKick(this.userId, this.accountKey, text)
      this.emit('kick', text)
      // first line only - the full nbt reason repeats every retry and floods logs
      this.log(`kicked: ${text.split('\n')[0].trim()}`)
      if (PROFILE_NOT_FOUND.test(text)) {
 this._handleAuthFailure(new Error(text))
 return
 }
 this._notePremiumAuthKick(text)
      this._scheduleReconnect(text)
    })

    bot.on('end', (reason) => {
      if (this.bot !== bot) return
      this.log(`disconnected: ${reason || 'socket closed'}`)
      this._scheduleReconnect(reason || 'disconnected')
    })

    bot.on('error', (err) => {
      if (this.bot !== bot) return
      const message = err && err.message ? err.message : String(err)
      this.lastReason = message
      this.log(`error: ${message}`)
      if (PROFILE_NOT_FOUND.test(message)) {
 // The account has no Java profile (or it was removed). Another retry
 // cannot fix it, so ask for a fresh sign-in instead of looping.
 this._handleAuthFailure(new Error(message))
 return
 }
 if (TOKEN_EXPIRED_ERROR.test(message)) {
        // Drop the memoised profile even when 'end' follows without the
        // message, so the next auth refreshes the Minecraft token.
        this.authPromise = null
        this.authAt = 0
      }
      // 'end' usually follows and schedules the reconnect; only handle the
      // errors that arrive without one so we never double schedule.
      if (!bot._end) this._scheduleReconnect(message)
    })

    bot.on('death', () => {
      if (this.bot !== bot) return
      // The server broadcasts "Steve was slain by ..." just before the death
      // packet. Only use it when it arrived moments ago.
      const recent = this.lastDeathAt && Date.now() - this.lastDeathAt <= 15_000
      const message = recent && this.lastDeathMessage ? this.lastDeathMessage : null
      this.lastDeathMessage = null
      this.lastDeathAt = 0
      this.store.addStat(this.userId, this.accountKey, 'deaths', 1)
      this.emit('death', message || 'Died on the server.')
      this.log(`died${message ? `: ${message.split('\n')[0].slice(0, 120)}` : ''}`)
    })
  }

  /**
   * Cheap signals for the website's custom macro studio.
   *
   * Every listener here is a thin forward of an event mineflayer already
   * emitted, with a small payload and no world parsing of our own. Sounds are
   * throttled per session, and entity/block events are filtered before any
   * object is allocated so a busy server cannot make the Pi do extra work for
   * macros that nobody assigned.
   */
  /**
   * Cut the per-packet work that kept the Pi's single event loop ~85% busy with
   * 13 idle accounts. Profiling the live process showed `_playerFromUUID` at
   * 30% of all CPU and mineflayer's player-list handling at ~40%.
   *
   * Two changes, both invisible to macros and to the dashboard:
   *  - the uuid lookup uses a Map instead of a linear scan of the tab list;
   *  - a latency-only `player_info` sweep is dropped. It exists to refresh
   *    `player.ping`, which nothing here reads, yet it names every player on
   *    the server, so it triggered the scan (and a `playerUpdated` emit) once
   *    per player several times a second.
   */
  _guardChatMessage() {
    // The loader is patched once at module load; keep this hook for tests and
    // for any future caller that installs the loader later.
    guardPrismarineChat()
  }

  _tuneBot(bot) {
    if (!bot) return
    this._guardChatMessage(bot)
    this._fastPlayerLookup(bot)
    this._lightPlayerList(bot)
    this._stripUnusedPackets(bot)
    this._capChatHistory(bot)
    // `inject_allowed` can run before mineflayer's chat plugin creates the
    // history array, so enforce the cap again once the connection is up.
    if (typeof bot.once === 'function') {
      bot.once('login', () => this._capChatHistory(bot))
      bot.once('spawn', () => this._capChatHistory(bot))
    }
  }

  /**
   * minecraft-protocol keeps 1024 raw chat components per client for
   * `/report`. On a busy lobby those NBT trees are the largest JS-heap
   * consumer (each message can hold dozens of click/hover/extra objects).
   * AFK slots never report a chat message, so keep only the last 16 for
   * diagnostics instead of 1024.
   */
  _capChatHistory(bot) {
    const history = bot && bot._client && bot._client._lastChatHistory
    if (!history) return
    history.capacity = 16
    if (history.length > 16) history.splice(0, history.length - 16)
  }

  /**
   * Drop listeners for packets AFK farming never reads.
   *
   * The protocol layer still decodes them, but mineflayer would otherwise build
   * an object (often a `ChatMessage`) for every particle, scoreboard line, team
   * update, boss bar and title on a busy lobby, for every account. Sound, time,
   * health and entity packets are deliberately kept: the macro studio uses the
   * first two, the dashboard uses health, and the attack macro uses entities.
   */
  _stripUnusedPackets(bot) {
    const client = bot && bot._client
    if (!client || typeof client.removeAllListeners !== 'function') return
    for (const packet of [
      'world_particles',
      'scoreboard_objective',
      'scoreboard_score',
      'scoreboard_display_objective',
      'scoreboard_team',
      'teams',
      'boss_bar',
      'bossbar',
      'boss_bar_update',
      'title',
      'set_title_text',
      'set_title_subtitle',
      'set_title_time',
      'clear_titles',
      'spawn_position',
      'experience',
      'playerlist_header',
    ]) {
      client.removeAllListeners(packet)
    }
  }

  /**
   * O(1) `bot._playerFromUUID` for the lifetime of this connection.
   *
   * The index is maintained *incrementally*: an AFK lobby with 800+ players
   * has somebody joining or leaving every second, and rebuilding the whole map
   * on each of those events was measured at 15% of the process' CPU (more than
   * the scan it replaced). Only a replaced player table triggers a rebuild.
   */
  _fastPlayerLookup(bot) {
    if (typeof bot._playerFromUUID !== 'function' || !bot.players) return
    if (bot._fastPlayerIndex) return
    const index = new Map()
    /** uuids known not to be in the tab list, so a miss is not re-scanned */
    const missing = new Set()
    let table = bot.players
    const remember = (player) => {
      if (!player || !player.uuid) return
      index.set(player.uuid, player)
      missing.delete(player.uuid)
    }
    const forget = (player) => {
      if (!player || !player.uuid) return
      if (index.get(player.uuid) === player) index.delete(player.uuid)
    }
    const rebuild = () => {
      index.clear()
      missing.clear()
      table = bot.players || {}
      for (const name of Object.keys(table)) remember(table[name])
    }
    rebuild()
    bot._fastPlayerIndex = index
    bot._playerFromUUID = (uuid) => {
      if (table !== bot.players) rebuild()
      const hit = index.get(uuid)
      if (hit) return hit
      if (missing.has(uuid)) return undefined
      // mineflayer records every tab-list uuid in `bot.uuidToUsername`, so an
      // un-indexed player is found in O(1). Scanning 800 players on every miss
      // was the startup stall: each bot receives the whole tab list at once.
      const name = bot.uuidToUsername && bot.uuidToUsername[uuid]
      const player = name ? table[name] : null
      if (player) {
        remember(player)
        return player
      }
      missing.add(uuid)
      return undefined
    }
    if (typeof bot.on === 'function') {
      bot.on('playerJoined', remember)
      bot.on('playerLeft', forget)
    }
  }

  /**
   * Keep the tab list without mineflayer's per-entry entity scan.
   *
   * The stock `player_info` handler, for *every* entry of every packet, runs
   * `Object.values(bot.entities).find(e => e.type === 'player' && ...)`. On a
   * 600-player lobby with ~300 entities that is ~180k comparisons per packet,
   * per account, several times a minute - measured as the single largest CPU
   * cost in the process and the reason the web server stalled for seconds.
   *
   * AFK farming needs only two things from the tab list: a uuid -> username
   * map (so `named_entity_spawn` can name entities for the attack macro) and a
   * count for the heartbeat. Both are O(players) with no per-entry allocation.
   *
   * `minecraft-protocol` registers its own cheap `player_info` handler for chat
   * signing before mineflayer injects plugins. That handler is captured on the
   * bot and re-attached here, so signatures keep working.
   */
  _lightPlayerList(bot) {
    const client = bot && bot._client
    if (!client || typeof client.removeAllListeners !== 'function') return
    const players = bot.players || (bot.players = {})
    const names = bot.uuidToUsername || (bot.uuidToUsername = {})
    const protocolInfo = Array.isArray(bot._protocolPlayerInfo) ? bot._protocolPlayerInfo : []
    const protocolRemove = Array.isArray(bot._protocolPlayerRemove) ? bot._protocolPlayerRemove : []

    const add = (uuid, name) => {
      if (!uuid || !name) return
      names[uuid] = name
      if (players[name]) return
      const player = { uuid, username: name }
      players[name] = player
      if (typeof bot.emit === 'function') bot.emit('playerJoined', player)
    }

    const remove = (uuid) => {
      if (!uuid) return
      const name = names[uuid]
      delete names[uuid]
      if (!name) return
      const player = players[name]
      if (!player || player.uuid !== uuid) return
      delete players[name]
      if (typeof bot.emit === 'function') bot.emit('playerLeft', player)
    }

    client.removeAllListeners('player_info')
    // An AFK slot never shows a verified-chat badge, so it does not need to
    // turn every player's DER chat key into a KeyObject. On a 600-player tab
    // list that crypto work was several percent of the process during a
    // reconnect burst. The name index below still tracks joins and leaves.
    if (this.config.MC_LOAD_WORLD !== false) {
      for (const handler of protocolInfo) client.on('player_info', handler)
    }
    const indexer = (packet) => {
      const list = packet && packet.data
      if (!Array.isArray(list)) return
      bot.playerCount = list.length
      const action = packet.action
      if (action && typeof action === 'object') {
        // 1.19.3+ bitfield: names only arrive with `add_player`.
        if (!action.add_player) return
        for (const item of list) {
          const name = item && item.player && item.player.name
          if (name) add(item.uuid, name)
        }
        return
      }
      if (action !== 'add_player') return
      for (const item of list) {
        if (item && item.name) add(item.uuid, item.name)
      }
    }
    client.on('player_info', indexer)

    client.removeAllListeners('player_remove')
    if (this.config.MC_LOAD_WORLD !== false) {
      for (const handler of protocolRemove) client.on('player_remove', handler)
    }
    const removeIndexer = (packet) => {
      const list = packet && packet.players
      if (!Array.isArray(list)) return
      for (const uuid of list) remove(uuid)
    }
    client.on('player_remove', removeIndexer)

    // The protocol chat plugin can attach its player_info handler after
    // inject_allowed. Drop it again once login has settled: that handler turns
    // every player's DER chat key into a KeyObject, and an AFK slot never reads
    // the verified flag. Keep only the cheap name index above.
    const dropChatKeys = () => {
      if (this.config.MC_LOAD_WORLD !== false) return
      for (const handler of client.listeners('player_info')) {
        if (handler !== indexer) client.removeListener('player_info', handler)
      }
      for (const handler of client.listeners('player_remove')) {
        if (handler !== removeIndexer) client.removeListener('player_remove', handler)
      }
    }
    if (typeof client.once === 'function') {
      client.once('login', () => setImmediate(dropChatKeys))
    }
    if (typeof bot.once === 'function') bot.once('spawn', dropChatKeys)
  }

  _wireMacroEvents(bot) {
    if (!bot || typeof bot.on !== 'function') return

    bot.on('spawn', () => {
      if (this.bot !== bot) return
      const dimension = this._dimensionName(bot)
      // A second spawn without a reconnect is a respawn. Report the world
      // change first so a "world change" macro sees the new dimension.
      if (this.dimension && dimension && dimension !== this.dimension) {
        this.emit('world', { name: dimension })
      }
      if (dimension) this.dimension = dimension
      if (this.hasSpawned) this.emit('respawn')
      this.hasSpawned = true
    })

    bot.on('health', () => {
      if (this.bot !== bot) return
      this.emit('health', { health: Number(bot.health) || 0, food: Number(bot.food) || 0 })
    })

    bot.on('forcedMove', () => {
      if (this.bot !== bot) return
      const position = bot.entity && bot.entity.position
      this.emit('teleport', {
        x: position ? position.x : null,
        y: position ? position.y : null,
        z: position ? position.z : null,
      })
    })

    bot.on('windowOpen', (window) => {
      if (this.bot !== bot || !window) return
      const type = window.type === undefined || window.type === null ? '' : String(window.type)
      let title = ''
      try {
        title = window.title ? String(window.title) : ''
      } catch (_) {
        title = ''
      }
      let kind = 'window'
      if (/sign/i.test(type) || /sign/i.test(title)) kind = 'sign'
      else if (/dialog/i.test(type) || /dialog/i.test(title)) kind = 'dialog'
      this.emit('window', { kind, title: title.slice(0, 120), type: type.slice(0, 40) })
    })

    bot.on('playerJoined', (player) => {
      if (this.bot !== bot || !player) return
      this.emit('player', { joined: true, name: String(player.username || player.name || '') })
    })

    bot.on('playerLeft', (player) => {
      if (this.bot !== bot || !player) return
      this.emit('player', { joined: false, name: String(player.username || player.name || '') })
    })

    bot.on('entitySpawn', (entity) => {
      if (this.bot !== bot) return
      const payload = entityPayload(entity, 'spawn')
      if (payload) this.emit('entity', payload)
    })

    bot.on('entityGone', (entity) => {
      if (this.bot !== bot) return
      const payload = entityPayload(entity, 'gone')
      if (payload) this.emit('entity', payload)
    })

    // Read the raw block_change packet instead of letting mineflayer rebuild a
    // Block object for every change. `MC_LOAD_WORLD=false` strips the world
    // listeners on inject_allowed, so this one must be added afterwards; it
    // only allocates when a nearby block actually turns into air.
    const watchBlocks = () => {
      if (!bot._client || typeof bot._client.on !== 'function') return
      bot._client.on('block_change', (packet) => {
        if (this.bot !== bot || !packet) return
        const state = packet.type !== undefined ? packet.type : packet.blockId
        if (Number(state) !== 0) return
        const location = packet.location || packet.position
        const position = bot.entity && bot.entity.position
        if (!location || !position) return
        const dx = location.x - position.x
        const dy = location.y - position.y
        const dz = location.z - position.z
        if (dx * dx + dy * dy + dz * dz > 256) return
        // One lookup on the rare event, not per packet. The name can be empty
        // when world data is trimmed; an "any block" macro still matches.
        let name = ''
        try {
          const block = typeof bot.blockAt === 'function' ? bot.blockAt(location) : null
          if (block && block.name) name = block.name
        } catch (_) {
          name = ''
        }
        this.emit('blockBroken', { name })
      })
    }
    if (typeof bot.once === 'function') bot.once('inject_allowed', watchBlocks)
    else watchBlocks()

    // Sign editors are not windows in modern protocols, so mineflayer never
    // emits windowOpen for them. Forward the raw packet instead.
    const signOpen = () => {
      if (this.bot !== bot) return
      this.emit('window', { kind: 'sign', title: '', type: 'sign' })
    }
    if (bot._client && typeof bot._client.on === 'function') {
      bot._client.on('open_sign_entity', signOpen)
      bot._client.on('open_sign_editor', signOpen)
    }

    const sound = (name) => {
      if (this.bot !== bot) return
      const at = Date.now()
      if (at - this.lastSoundAt < 250) return
      this.lastSoundAt = at
      this.emit('sound', { name: String(name || '') })
    }
    bot.on('soundEffectHeard', (name) => sound(name))
    // Older protocol versions use the numeric hardcoded sound packet.
    bot.on('hardcodedSoundEffectHeard', (id) => sound(String(id)))
  }

  _dimensionName(bot) {
    const fromGame = bot && bot.game && bot.game.dimension
    if (fromGame) return String(fromGame)
    if (bot && bot.dimension) return String(bot.dimension)
    return ''
  }

  /** drop the socket without changing intent. */
  _teardown() {
    this._releaseGate()
    this._gateToken = null
    this._gatePending = null
    this._clearConnectTimer()

    const bot = this.bot
    this.bot = null
    this.hasSpawned = false
    this.dimension = null
    this.lastSoundAt = 0
    if (!bot) return

    if (this.onlineSince) {
      const spent = Math.max(0, Date.now() - this.onlineSince)
      this.onlineSince = 0
      const stats = this.account?.stats || {}
      this.store.updateAccountStats(this.userId, this.accountKey, {
        totalOnlineMs: (Number(stats.totalOnlineMs) || 0) + spent,
      })
    }

    // Mineflayer forwards raw socket errors to `bot.emit('error')`. A socket
    // that died while this session is being torn down (EPIPE / ECONNRESET)
    // would then hit an emitter with no listeners left, which Node turns into
    // an uncaught exception and the whole process exits. Keep one no-op error
    // listener on the bot (and the raw client) after clearing ours so a late
    // socket error is just ignored; the reconnect policy already covers it.
    bot.removeAllListeners()
    bot.on('error', () => {})
    if (bot._client && typeof bot._client.on === 'function') bot._client.on('error', () => {})

    try {
      bot.quit('reconnecting')
    } catch (_) {
      try {
        bot.end('reconnecting')
      } catch (_) { /* already gone */ }
    }
  }

  _emitOffline(reason) {
    // the cached balance is deliberately kept so /bal still answers offline
    this.store.updateAccountStats(this.userId, this.accountKey, { lastOfflineAt: Date.now() })
    this.emit('offline', reason)
  }

  /** give the serialised login slot back (safe to call more than once). */
  _releaseGate() {
    const permit = this._gatePermit
    this._gatePermit = null
    if (permit) permit.release()
  }

  /**
   * The proxy accepted the socket but rejected the Mojang session.
   *
   * This is the proxy's `offline_mode_player` answer, not a bot sign-in
   * failure: other servers on the same account still work. What failed is the
   * server's `hasJoined` lookup. When the game socket goes through WARP the
   * join HTTPS call still leaves directly, so a `prevent-proxy-connections`
   * server sees two different addresses and rejects it.
   *
   * Flip the join onto the same proxy for the next attempt. Direct sessions
   * (no proxy) are left completely untouched.
   */
  _notePremiumAuthKick(text) {
    if (!this.proxy) return
    const notice = String(text || '')
    const known = PREMIUM_AUTH_KICK.test(notice)

    if (!this.authViaProxyTried) {
      // A kick before this attempt ever spawned is almost always a login-phase
      // rejection. Even when the wording is unknown (a custom locale, a plugin
      // prefix, a translated Bungee build), trying the join through the same
      // egress once is harmless and is what fixes the IP mismatch.
      const loginKick =
        !this.hasSpawned && !SESSION_LOCK.test(notice) && !RATE_LIMIT.test(notice)
      if (!known && !loginKick) return
      this.authViaProxy = true
      this.authViaProxyTried = true
      this.log(
        'the server rejected the session over the proxy - retrying with the Mojang login through the same proxy'
      )
      return
    }

    // Only the recognised premium-auth answer earns the second explanation;
    // an unrelated repeated kick should not claim the proxy was tried.
    if (!known || this.authRejectedHint) return
    this.authRejectedHint = true
    this.log(
      'the server still rejected the session with the login routed through the proxy - it may block VPNs or need a whitelist/login command'
    )
  }

  /**
   * A SOCKS exit can keep its local port open after its WireGuard tunnel dies.
   * Every connect then hangs until CONNECT_TIMEOUT, and the slot loops on
   * "reconnecting" forever while the dashboard still shows a live proxy.
   *
   * Two such attempts in a row ask the slot manager to repair the exit (or
   * move the account to one that answers). The request is sent once per streak
   * so a permanently blocked exit cannot spam restarts.
   */
  _noteProxyTrouble(reason) {
    if (!this.proxy) return
    const text = String(reason || '')
    // A connect that never opened and a session that stopped answering are both
    // the exit's fault; a plain `socketClosed` after being online is not.
    if (!PROXY_TRANSPORT_ERROR.test(text) && !STALLED_SESSION.test(text)) return
    this.proxyFailures += 1
    if (this.proxyFailures < 2 || this.proxyTroubleReported) return
    this.proxyTroubleReported = true
    this.emit('proxyTrouble', {
      egress: this.proxy.egress,
      port: this.proxy.port,
      attempts: this.proxyFailures,
      reason: text,
    })
  }

  _scheduleReconnect(reason) {
    if (this.disposed || !this.desired) return
    // this attempt is over either way - free the login slot first so the other
    // accounts of this bot are not stuck behind a dead connection
    this._releaseGate()
    if (this.authFailed) {
      this.log('sign-in needed - not reconnecting')
      return
    }
    if (this.paused) {
      this.log(`paused, not reconnecting (${reason})`)
      return
    }
    if (this.reconnectTimer) return

    this._noteProxyTrouble(reason)
    this._teardown()
    this._emitOffline(reason)

    const tokenExpired = TOKEN_EXPIRED_ERROR.test(String(reason || ''))
    if (tokenExpired) {
      // The Minecraft token (not the Microsoft sign-in) expired. Forget the
      // memoised profile and retry quickly so prismarine-auth can refresh it
      // from its cache; only ask for /auth if that refresh also fails.
      this.authPromise = null
      this.authAt = 0
      if (this.tokenRefreshes >= 1) {
        this._handleAuthFailure(
          new Error('minecraft sign-in token expired - sign in again with /auth')
        )
        return
      }
      this.tokenRefreshes += 1
      this.failures = 0
      this.store.addStat(this.userId, this.accountKey, 'reconnects', 1)
      this.log(
        `minecraft token expired - refreshing it and retrying in ${Math.round(
          TOKEN_REFRESH_DELAY / 1000
        )}s`
      )
      this._armReconnect(TOKEN_REFRESH_DELAY)
      return
    }

    const sessionLocked = SESSION_LOCK.test(String(reason || ''))
    const rateLimited = RATE_LIMIT.test(String(reason || ''))
    const authProblem = /sign-in failed|invalid token|unauthorized|\b401\b/i.test(String(reason || ''))

    let delay
    if (sessionLocked) {
      // The old session is still held by the server. Retry quickly at first so
      // a normal start is not stuck behind the 60 s cap, but back off if the
      // lock does not clear: a permanently locked account (the player is on it
      // from another client, or a ghost session) must not log in every 10 s.
      const configured = Number(this.config.RECONNECT_SESSION_LOCK_DELAY)
      const base = Number.isFinite(configured) && configured >= 0 ? configured : 10_000
      const cap = Number(this.config.RECONNECT_MAX_DELAY) || 60_000
      this.lockFailures += 1
      const step = Math.min(Math.max(this.lockFailures - 1, 0), 3)
      const capped = Math.min(base * Math.pow(2, step), cap)
      // jitter so several locked accounts do not retry in the same instant
      delay = capped + Math.floor(Math.random() * Math.min(capped, 2_000))
      this.store.addStat(this.userId, this.accountKey, 'reconnects', 1)
      this.log(
        `the server still has the old session - retrying in ${Math.round(delay / 1000)}s`
      )
      if (this.lockFailures === 4) {
        this.log(
          'another client is still playing this account - waiting up to a minute between attempts'
        )
      }
    } else if (rateLimited) {
      // "You are logging in too fast" - the server is throttling this address.
      // A longer, jittered pause lets the limiter drain instead of re-tripping
      // it, and it is not a connection failure so the port hint stays off.
      this.failures = 0
      const configured = Number(this.config.RECONNECT_RATE_LIMIT_DELAY)
      const base = Number.isFinite(configured) && configured >= 0 ? configured : 30_000
      const jitterMax = Number(this.config.RECONNECT_RATE_LIMIT_JITTER_MS)
      const jitter = Number.isFinite(jitterMax) && jitterMax > 0
        ? Math.floor(Math.random() * jitterMax)
        : 0
      delay = base + jitter
      this.store.addStat(this.userId, this.accountKey, 'reconnects', 1)
      this.log(
        `the server is throttling logins - retrying in ${Math.round(delay / 1000)}s`
      )
    } else {
      this.failures += 1
      const base = authProblem ? this.config.AUTH_RETRY_DELAY : this.config.RECONNECT_DELAY
      const step = Math.min(Math.max(this.failures - 1, 0), 4)
      delay = Math.min(base * Math.pow(2, step), this.config.RECONNECT_MAX_DELAY)
      const stagger = this.config.RECONNECT_STAGGER_MS === undefined ? 8000 : this.config.RECONNECT_STAGGER_MS
      delay += reconnectStagger(this.accountKey, stagger)

      this.store.addStat(this.userId, this.accountKey, 'reconnects', 1)

      if (this.failures === 3) {
        this.log('three failed attempts in a row - check the port (/server), java servers are usually 25565')
      }

      this.log(
        `reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.failures})`
      )
    }

    this._armReconnect(delay)
  }

  /**
   * Come back after a login turn was lost.
   *
   * A teardown while this session was waiting in the route queue clears
   * `_gateToken`, so the granted permit was released without a new attempt.
   * The account still wants to be online, so arm the normal (jittered) retry
   * instead of leaving the slot silent.
   */
  _retryAfterStarved() {
    if (this.disposed || !this.desired || this.reconnectTimer || this.bot) return
    this._scheduleReconnect('the login turn was lost while waiting')
  }

  /** arm the single reconnect timer without duplicating the unref logic. */
  _armReconnect(delay) {
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.desired || this.disposed) return
      this._connect()
    }, delay)
    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref()
  }

  // -------------------------------------------------------------------------
  // death
  // -------------------------------------------------------------------------
  /**
   * Remember the death broadcast so the death packet can carry a readable
   * reason. Only lines that name this account and use a known death phrase.
   */
  _noteDeath(text) {
    if (!this.username) return
    const lower = String(text).toLowerCase()
    if (!lower.includes(String(this.username).toLowerCase())) return
    if (!DEATH_MESSAGE.test(text)) return
    this.lastDeathMessage = String(text).slice(0, 300)
    this.lastDeathAt = Date.now()
  }

  // -------------------------------------------------------------------------
  // balance
  // -------------------------------------------------------------------------
  _handleMessage(text, position) {
    const clean = stripFormatting(text).replace(/\s+/g, ' ').trim()
    if (!clean) return
    // Custom website macros can listen for a chat phrase. This is emitted for
    // every readable line (system and player) so a macro can match either.
    this.emit('chat', clean)
    this._noteDeath(clean)

    // A message that parses as money is always a balance reply, even when it
    // arrived without an explicit request. Store the server's own wording so
    // the dashboard shows exactly what the server said.
    const parsed = parseBalance(clean)
    if (parsed !== null) {
      this._recordBalance(clean)
      return
    }

    // While a /bal request is waiting, accept the server's next numeric reply
    // even when it is not in a format parseBalance recognises. This is what
    // makes custom balance commands work on other servers.
    if (!this.balanceWaiters.length) return

    const lower = clean.toLowerCase()
    const command = String(this.settings.balanceCommand || config.BALANCE_COMMAND)
      .trim()
      .toLowerCase()
      .replace(/^\//, '')
    if (lower.replace(/^\//, '') === command) return

    const hasNumber = /\d/.test(clean) || /[$£€]/.test(clean)
    if (!hasNumber) return

    const fromServer = position === 'system' || position === 'game_info'
    const looksLikeBalance = /\b(balance|money|coins?|wallet|bank|cash|tokens?|credits?)\b/i.test(clean)
    if (!fromServer && !looksLikeBalance) return

    this._recordBalance(clean)
  }

  _recordBalance(value) {
    this.store.recordBalance(this.userId, this.accountKey, value)
    this.emit('balance', value)
    this.log(`balance: ${String(value).slice(0, 160)}`)

    const waiters = this.balanceWaiters
    this.balanceWaiters = []
    for (const waiter of waiters) waiter.resolve(value)
  }

  /**
   * Ask the server for the balance right now and return its reply verbatim.
   * @returns {Promise<string>}
   */
  requestBalance(timeoutMs = config.BALANCE_TIMEOUT) {
    return new Promise((resolve, reject) => {
      if (!this.online) {
        reject(new Error('not connected to the server'))
        return
      }

      let timer = null
      const waiter = {
        resolve: (value) => {
          if (timer) clearTimeout(timer)
          resolve(value)
        },
      }

      timer = setTimeout(() => {
        this.balanceWaiters = this.balanceWaiters.filter((w) => w !== waiter)
        reject(new Error('timed out waiting for a balance reply'))
      }, timeoutMs)

      this.balanceWaiters.push(waiter)

      try {
        this.bot.chat(this.settings.balanceCommand || config.BALANCE_COMMAND)
      } catch (err) {
        if (timer) clearTimeout(timer)
        this.balanceWaiters = this.balanceWaiters.filter((w) => w !== waiter)
        reject(err)
      }
    })
  }

  /** last known balance, or null. */
  cachedBalance() {
    return this.account?.stats?.lastBalance ?? null
  }

  /** Current block position, used by diagnostics to tell AFK from the hub. */
  position() {
    const p = this.bot && this.bot.entity && this.bot.entity.position
    if (!p) return null
    return { x: p.x, y: p.y, z: p.z }
  }

  /**
   * Type one line into the game chat. Used by the website's Type in Chat
   * composer; the Discord DM relay keeps its own copy of the same rule so a
   * website request can never inject newlines into the Minecraft protocol.
   * @param {string} message
   * @param {number} [maxLength]
   * @returns {string} the text that was sent
   */
  sendChat(message, maxLength = config.CHAT_RELAY_MAX_LENGTH) {
    if (!this.online) throw new Error('not connected to the server')
    const limit = Math.max(1, Number(maxLength) || 240)
    const text = String(message ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit)
    if (!text) throw new Error('nothing to type')
    this.bot.chat(text)
    return text
  }
}

/**
 * Turn a mineflayer entity into the tiny payload the macro manager needs.
 * Returns null for entities no macro can act on, so we do not emit for every
 * arrow, experience orb or fishing hook on a busy server.
 */
function entityPayload(entity, event) {
  if (!entity) return null
  const name = String(entity.name || entity.displayName || '')
  const username = String(entity.username || '')
  let kind = null
  if (entity.type === 'player' || username) kind = 'player'
  else if (entity.type === 'mob' || entity.type === 'animal' || entity.type === 'hostile') kind = 'mob'
  else if (entity.type === 'object' && /item/i.test(name)) kind = 'item'
  if (!kind) return null
  return { event, kind, name, username }
}

/**
 * how to explain a bedrock port to a customer.
 * @param {number|string} port
 * @param {number} [javaPort=25565]
 */
function bedrockPortMessage(port, javaPort = 25565) {
  return (
    `${port} is the bedrock port, so a java account can never connect to it. ` +
    `set the java port with /server (usually ${javaPort}).`
  )
}

module.exports = { MinecraftSession, INTERACTIVE_AUTH_ERROR, SESSION_LOCK, RATE_LIMIT, PREMIUM_AUTH_KICK, BEDROCK_PORT, bedrockPortMessage }
