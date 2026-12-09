'use strict'

/**
 * Minecraft: Bedrock Edition support.
 *
 * This is a small sibling of `MinecraftSession` built on `bedrock-protocol`.
 * It exposes exactly the surface the slot manager, the dashboard and the
 * macros expect, so an account can switch edition without touching anything
 * else. Bedrock speaks RakNet over UDP, so the WARP SOCKS5 exits (TCP only)
 * are deliberately ignored: a Bedrock account always connects directly.
 *
 * `bedrock-protocol` is loaded lazily. The Java bot never pays its startup
 * cost, and the test suite can inject `createClient` without the dependency
 * being installed.
 */

const { EventEmitter } = require('events')
const config = require('./config')
const authModule = require('./auth')
const { Titles } = require('prismarine-auth')
const { parseBalance, stripFormatting } = require('./balance')
const { describeReason } = require('./kick')

const DEFAULT_BEDROCK_PORT = 19132

/** A death broadcast, same shape mineflayer's version checks for. */
const DEATH_MESSAGE =
  /was slain|was shot|was killed|drowned|blew up|hit the ground|burned to death|withered away|starved to death|fell into|died|was pricked|walked into|suffocated|was squashed/i

const INTERACTIVE_AUTH_ERROR =
  /expired_token|expired|invalid_grant|invalid client|AADSTS|unauthorized|\b401\b/i

let cachedProtocol = null

/** Load `bedrock-protocol` only when a Bedrock account actually connects. */
function loadProtocol() {
  if (!cachedProtocol) cachedProtocol = require('bedrock-protocol')
  return cachedProtocol
}

const numberOr = (value, fallback) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/**
 * One Bedrock connection, owned by one Discord user and one linked account.
 *
 * emits the same events as `MinecraftSession`: 'online', 'offline', 'balance',
 * 'kick', 'authRequired', 'log', 'misconfigured', 'death', 'chat'.
 */
class BedrockSession extends EventEmitter {
  constructor(options = {}) {
    super()

    this.edition = 'bedrock'
    this.userId = String(options.userId)
    this.accountKey = String(options.authKey || options.accountKey || '')
    this.store = options.store
    this.config = options.config || config
    this.auth = options.auth || authModule
    this.proxy = null // UDP cannot use the TCP proxy exits

    // Injection points for tests / other embedders.
    this.createClient =
      options.createClient || ((opts) => loadProtocol().createClient(opts))

    this.client = null
    this.username = null
    this.desired = false
    this.standby = false
    this.pausedUntil = 0
    this.wakeTimer = null
    this.reconnectTimer = null
    this.connectTimer = null

    this.failures = 0
    this.onlineSince = 0
    this.lastKick = null
    this.lastReason = null
    this.authFailed = null
    this.misconfigured = null
    this.hasSpawned = false
    this.dimension = null
    this.lastSoundAt = 0
    this.lastDeathMessage = null
    this.lastDeathAt = 0

    this.codeHandler = null
    this.disposed = false
    this._spawned = false
    /** the settings fingerprint this attempt used, so an edition change can stop it */
    this._attempt = null
    this.balanceWaiters = []
    this.setMaxListeners(50)
  }

  // -------------------------------------------------------------------------
  // state
  // -------------------------------------------------------------------------
  get online() {
    return !!this.client && this._spawned
  }

  get connecting() {
    return !!this.client && !this._spawned
  }

  get paused() {
    return Date.now() < this.pausedUntil
  }

  get settings() {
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

  wantsOnline() {
    return this.desired || this.standby
  }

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

    if (this.client) this._teardown()
    this._connect()
    return this
  }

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

  dispose() {
    this.desired = false
    this.standby = false
    this._clearReconnect()
    this._clearWake()
    this._teardown()
    this.disposed = true
    this.codeHandler = null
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

  /** a sign-in failure that needs the user, not another retry. */
  _handleAuthFailure(err) {
    const message = err && err.message ? err.message : String(err)
    this.lastReason = message
    this.authFailed = message
    this.desired = false
    this._clearReconnect()
    this._teardown()
    this.log(`sign-in needed: ${message}`)
    this.emit('authRequired', message)
  }

  // -------------------------------------------------------------------------
  // connection
  // -------------------------------------------------------------------------
  _connect() {
    if (this.client || this.disposed) return
    if (!this.account) {
      this._handleAuthFailure(new Error('no minecraft account is linked yet'))
      return
    }
    if (this.authFailed) {
      this.log('sign-in still needed - waiting for /auth')
      return
    }
    if (this.reconnectTimer) return

    const settings = this.settings
    const host = settings.host || config.MC_HOST
    const port = numberOr(settings.port, DEFAULT_BEDROCK_PORT) || DEFAULT_BEDROCK_PORT
    const account = this.account
    const parentKey =
      account && account.parentAuthKey ? String(account.parentAuthKey) : null
    const offlineName =
      (account && account.username) || `Helix${String(this.accountKey).slice(-6)}`
    const cacheUser =
      this.auth && typeof this.auth.cacheKey === 'function'
        ? this.auth.cacheKey(parentKey || this.accountKey)
        : parentKey || this.accountKey
    const offline = settings.bedrockOffline === true
    // Offline servers show the gamertag. A Bedrock child signs in with the
    // prismarine-auth cache key of the Java account it was created from, so it
    // reuses those Microsoft tokens instead of asking for a second code.
    const username = offline || !parentKey ? offlineName : cacheUser
    const version = !settings.version || settings.version === 'auto' ? undefined : settings.version

    this._attempt = `${settings.edition}:${host}:${port}:${version || 'auto'}:${offline}`
    this.lastReason = null
    this.log(
      `connecting to ${host}:${port} (bedrock ${version || 'auto'}${offline ? ', offline' : ''})`
    )
    this.store.updateAccountStats(this.userId, this.accountKey, {
      lastServer: `${host}:${port}`,
    })

    const options = {
      host,
      port,
      username,
      offline,
      profilesFolder: this.config.AUTH_CACHE_DIR,
      connectTimeout: numberOr(this.config.CONNECT_TIMEOUT, 60_000),
      // The Pi has no reliable C++ toolchain; the JS RakNet backend is slower
      // but needs no native build.
      raknetBackend: this.config.BEDROCK_RAKNET_BACKEND || 'jsp-raknet',
      conLog: (line) => this.log(`[bedrock] ${String(line).split('\n')[0].trim()}`),
      onMsaCode: (data) => {
        if (!data) return
        const code = data.user_code || data.userCode || ''
        const url = data.verification_uri || data.verificationUri || 'https://microsoft.com/link'
        this.log(`bedrock sign-in: open ${url} and enter code ${code}`)
        try {
          if (this.codeHandler) this.codeHandler(data)
        } catch (_) {
          /* a broken callback must not break the sign-in */
        }
      },
    }
    if (parentKey) {
      // The parent Java account signed in through the sisu flow. Using the same
      // flow and cache key lets the child authenticate without a second code.
      options.flow = 'sisu'
      options.authTitle = Titles.MinecraftNintendoSwitch
      options.deviceType = 'Nintendo'
    }
    if (version) options.version = version

    let client
    try {
      client = this.createClient(options)
    } catch (err) {
      this.lastReason = err.message
      this.log(`could not create the connection: ${err.message}`)
      // A missing module is not a network hiccup: retrying every 60 s for days
      // just floods the log. Stop the slot until the code is installed.
      if (err && err.code === 'MODULE_NOT_FOUND') {
        this.pauseForSettings(
          'bedrock-protocol is not installed on the host - run `npm install` (or `npm install bedrock-protocol`) to use this account'
        )
        return
      }
      this._scheduleReconnect(err.message)
      return
    }

    if (!client || typeof client.on !== 'function') {
      this.log('bedrock-protocol did not return a client')
      this._scheduleReconnect('bedrock client missing')
      return
    }

    this.client = client
    this._spawned = false

    this._clearConnectTimer()
    this.connectTimer = setTimeout(() => {
      this.connectTimer = null
      if (this.client !== client || this.online) return
      this.log('connect timed out - retrying')
      this._scheduleReconnect('connect timeout')
    }, numberOr(this.config.CONNECT_TIMEOUT, 60_000))
    if (typeof this.connectTimer.unref === 'function') this.connectTimer.unref()

    client.on('join', () => {
      if (this.client !== client) return
      if (client.username) this.username = client.username
      this.log(`joined the server${this.username ? ` as ${this.username}` : ''}`)
    })

    client.on('spawn', () => {
      if (this.client !== client) return
      if (this._spawned) return
      this._spawned = true
      this.hasSpawned = true
      this._clearConnectTimer()
      this.failures = 0
      this.username = client.username || this.username || username
      this.onlineSince = Date.now()

      const stats = this.account?.stats || {}
      this.store.updateAccountStats(this.userId, this.accountKey, {
        sessionsStarted: (Number(stats.sessionsStarted) || 0) + 1,
        lastOnlineAt: this.onlineSince,
      })

      this.log(`online as ${this.username}`)
      this.emit('online', this.username)
    })

    client.on('text', (packet) => {
      if (this.client !== client || !packet) return
      const text = packet.message ?? packet.parameters?.[0] ?? ''
      this._handleMessage(String(text), packet.type === 'chat' ? 'chat' : 'system')
    })

    client.on('kick', (packet) => {
      if (this.client !== client) return
      // bedrock-protocol's kick packet wraps the text in `message`
      const reason =
        packet && typeof packet === 'object' && packet.message !== undefined
          ? packet.message
          : packet
      const text = describeReason(reason)
      this.lastKick = text
      this.store.recordKick(this.userId, this.accountKey, text)
      this.emit('kick', text)
      this.log(`kicked: ${text.split('\n')[0].trim()}`)
      this._scheduleReconnect(text)
    })

    client.on('close', () => {
      if (this.client !== client) return
      this.log('disconnected: socket closed')
      this._scheduleReconnect('disconnected')
    })

    client.on('error', (err) => {
      if (this.client !== client) return
      const message = err && err.message ? err.message : String(err)
      this.lastReason = message
      this.log(`error: ${message}`)
      if (INTERACTIVE_AUTH_ERROR.test(message)) {
        this._handleAuthFailure(
          new Error('bedrock sign-in expired - select the account again or use offline mode')
        )
        return
      }
      this._scheduleReconnect(message)
    })
  }

  _scheduleReconnect(reason) {
    if (this.disposed || !this.desired) return
    if (this.authFailed) {
      this.log('sign-in needed - not reconnecting')
      return
    }
    if (this.paused) {
      this.log(`paused, not reconnecting (${reason})`)
      return
    }
    if (this.reconnectTimer) return

    this._teardown()
    this._emitOffline(reason)

    this.failures += 1
    const base = numberOr(this.config.RECONNECT_DELAY, 6_000)
    const max = numberOr(this.config.RECONNECT_MAX_DELAY, 60_000)
    const delay = Math.min(base * Math.pow(2, Math.min(this.failures - 1, 4)), max)
    this.store.addStat(this.userId, this.accountKey, 'reconnects', 1)
    this.log(`reconnecting in ${Math.round(delay / 1000)}s (attempt ${this.failures})`)

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.desired || this.disposed) return
      this._connect()
    }, delay)
    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref()
  }

  _teardown() {
    this._clearConnectTimer()
    const client = this.client
    this.client = null
    this._spawned = false
    this.hasSpawned = false
    this.dimension = null
    if (!client) return

    if (this.onlineSince) {
      const spent = Math.max(0, Date.now() - this.onlineSince)
      this.onlineSince = 0
      const stats = this.account?.stats || {}
      this.store.updateAccountStats(this.userId, this.accountKey, {
        totalOnlineMs: (Number(stats.totalOnlineMs) || 0) + spent,
      })
    }

    // A late socket error on an emitter with no listener would become an
    // uncaught exception and take the whole website down.
    try {
      if (typeof client.removeAllListeners === 'function') client.removeAllListeners()
      if (typeof client.on === 'function') client.on('error', () => {})
    } catch (_) { /* already gone */ }

    try {
      if (typeof client.disconnect === 'function') client.disconnect('reconnecting')
      else if (typeof client.close === 'function') client.close()
    } catch (_) { /* already gone */ }
  }

  _emitOffline(reason) {
    this.store.updateAccountStats(this.userId, this.accountKey, { lastOfflineAt: Date.now() })
    this.emit('offline', reason)
  }

  // -------------------------------------------------------------------------
  // messages / balance / chat
  // -------------------------------------------------------------------------
  _handleMessage(text, position) {
    const clean = stripFormatting(text).replace(/\s+/g, ' ').trim()
    if (!clean) return
    this.emit('chat', clean)

    if (
      this.username &&
      clean.toLowerCase().includes(String(this.username).toLowerCase()) &&
      DEATH_MESSAGE.test(clean) &&
      Date.now() - this.lastDeathAt > 5_000
    ) {
      this.lastDeathAt = Date.now()
      this.store.addStat(this.userId, this.accountKey, 'deaths', 1)
      this.emit('death', clean)
      this.log(`died: ${clean.slice(0, 120)}`)
    }

    const parsed = parseBalance(clean)
    if (parsed !== null) {
      this._recordBalance(clean)
      return
    }

    if (!this.balanceWaiters.length) return

    const lower = clean.toLowerCase()
    const command = String(this.settings.balanceCommand || config.BALANCE_COMMAND)
      .trim()
      .toLowerCase()
      .replace(/^\//, '')
    if (lower.replace(/^\//, '') === command) return

    const hasNumber = /\d/.test(clean)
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
        this._sendText(this.settings.balanceCommand || config.BALANCE_COMMAND)
      } catch (err) {
        if (timer) clearTimeout(timer)
        this.balanceWaiters = this.balanceWaiters.filter((w) => w !== waiter)
        reject(err)
      }
    })
  }

  cachedBalance() {
    return this.account?.stats?.lastBalance ?? null
  }

  /** Send one chat line through the Bedrock client. */
  _sendText(message) {
    if (!this.online || !this.client) throw new Error('not connected to the server')
    this.client.queue('text', {
      type: 'chat',
      needs_translation: false,
      source_name: this.username || '',
      xuid: '',
      platform_chat_id: '',
      filtered_message: '',
      message: String(message),
    })
  }

  /**
   * Type one line into game chat. Same trimming rule as the Java session so
   * a website request cannot inject newlines into the protocol.
   */
  sendChat(message, maxLength = config.CHAT_RELAY_MAX_LENGTH) {
    if (!this.online) throw new Error('not connected to the server')
    const limit = Math.max(1, Number(maxLength) || 240)
    const text = String(message ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, limit)
    if (!text) throw new Error('nothing to type')
    this._sendText(text)
    return text
  }
}

module.exports = { BedrockSession, DEFAULT_BEDROCK_PORT, loadProtocol }
