'use strict'

const { EventEmitter } = require('events')
const config = require('./config')
const { MinecraftSession, BEDROCK_PORT, bedrockPortMessage } = require('./mc')
const { BedrockSession } = require('./bedrock')
const { ConnectQueue } = require('./connect-queue')
const load = require('./load')
const owners = require('./owners')
const { WebAccounts } = require('./web/accounts')

/**
 * owns one MinecraftSession per (discord user, linked minecraft account) pair.
 *
 * rules:
 *  - a user needs an active whitelist entry (or be the owner) to run anything
 *  - the whitelist says how many of their linked accounts may run at once
 *  - an active blacklist always wins, even over a whitelist
 *  - MAX_SLOTS accounts may be online at once across the whole bot
 *  - expired access is swept every ACCESS_SWEEP_INTERVAL, and slots whose
 *    access ran out (or that exceed the account limit) are stopped live
 *
 * emits: 'online' ({userId, authKey, username}), 'offline' ({userId, authKey, reason}),
 *        'balance' ({userId, authKey, value}), 'kick' ({userId, authKey, reason}),
 *        'authRequired' ({userId, authKey, message}), 'log' ({userId, authKey, message}),
 *        'misconfigured' ({userId, authKey, message}),
 *        and the custom-macro forwards 'chat', 'death', 'health', 'respawn',
 *        'entity', 'player', 'window', 'teleport', 'world', 'blockBroken', 'sound'
 */
class SlotManager extends EventEmitter {
  constructor(options = {}) {
    super()
    this.config = options.config || config
    this.store = options.store
    /** optional EgressManager: maps an account's proxy setting to a SOCKS5 port */
    this.egress = options.egress || null
    /** optional authenticated upstream pool for dev accounts */
    this.externalEgress = options.externalEgress || null
    /**
     * Optional predicate: when it returns true the account may not connect
     * without its own working exit. Dev dashboard accounts use this so a
     * missing proxy can never leak the host IP or earn nothing because another
     * account on the same address is already AFK.
     */
    this.requiresProxy =
      typeof options.requiresProxy === 'function' ? options.requiresProxy : null
    /**
     * One login queue for every account this bot runs. Servers such as Hugo
     * SMP kick all but the first of several simultaneous logins from the same
     * address, so sessions to one route are staggered by a few seconds.
     */
    this.connectQueue =
      options.connectQueue ||
      new ConnectQueue({
        gapMs: Number(this.config.CONNECT_STAGGER_MS) || 0,
        jitterMs: Number(this.config.CONNECT_STAGGER_JITTER_MS) || 0,
        /**
         * Per-route gaps do nothing when every account has its own proxy exit,
         * so a restart released the whole fleet in one burst. That burst parsed
         * 15 lobbies at once, stalled the event loop for seconds, and the
         * server started timing the sessions out - which made them log in
         * again. One process-wide gap keeps the loop responsive, and it widens
         * while the loop is already stalled.
         */
        globalGapMs: () => {
          const base = Number(this.config.CONNECT_STAGGER_MS) || 0
          if (!base) return 0
          return base + Math.round(load.pressure() * 6000)
        },
      })
    this.sessionFactory =
      options.sessionFactory ||
      ((spec) => {
        // The saved edition decides the protocol class. A Java account keeps
        // using mineflayer exactly as before; only `bedrock` opts in to the
        // extra UDP stack.
        let edition = 'java'
        try {
          const settings =
            this.store && typeof this.store.accountSettings === 'function'
              ? this.store.accountSettings(spec.userId, spec.authKey)
              : null
          if (settings && settings.edition === 'bedrock') edition = 'bedrock'
        } catch (_) {
          edition = 'java'
        }
        if (edition === 'bedrock') {
          return new BedrockSession({
            userId: spec.userId,
            authKey: spec.authKey,
            store: this.store,
            config: this.config,
          })
        }
        return new MinecraftSession({
          userId: spec.userId,
          authKey: spec.authKey,
          store: this.store,
          config: this.config,
          proxy: spec.proxy || null,
          connectQueue: this.connectQueue,
          // A dev account is only allowed to run on its own exit, so it never
          // shares an address with another login. Let it skip the stagger.
          priority: !!(this.requiresProxy && this.requiresProxy(String(spec.userId))),
        })
      })

    /** @type {Map<string, MinecraftSession>} keyed by `userId:authKey` */
    this.sessions = new Map()
    this.sweepTimer = null
    /** one proxy repair per user at a time */
    this.proxyRecoveries = new Map()
    /** when each exit was last restarted, so a repeat failure moves instead */
    this.proxyRepairs = new Map()
    /** generation of the current staggered resume; bumped to cancel it */
    this._startupRun = 0
    /** @type {Set<any>} timers waiting to resume one account */
    this._startupTimers = new Set()
    this.setMaxListeners(100)
  }

  get maxSlots() {
    return Number(this.config.MAX_SLOTS) || 25
  }

  get maxAccounts() {
    return Number(this.config.MAX_ACCOUNTS) || 100
  }

  ownerIds() {
    // Resolved once: the accounts file is loaded at boot, and a deploy restarts
    // the bot, so a newly granted username is picked up on the next start.
    if (this._ownerIds) return this._ownerIds
    let accounts = null
    if (owners.EXTRA_USERNAMES.length) {
      try {
        accounts = new WebAccounts({ file: this.config.WEB_ACCOUNTS_FILE })
      } catch (_) {
        accounts = null
      }
    }
    this._ownerIds = owners.resolveOwnerIds({ config: this.config, accounts })
    return this._ownerIds
  }

  isOwner(userId) {
    return this.ownerIds().has(String(userId))
  }

  /**
   * How many proxy exits this user may use. Owners are unlimited; otherwise the
   * active plan decides (0 means the proxy page stays closed).
   * @returns {number} a finite count or Infinity
   */
  proxyLimit(userId) {
    if (this.isOwner(userId)) return Infinity
    const view = this.store.accessView(String(userId))
    const plan = view && view.plan
    return plan ? plan.proxies : 0
  }

  /** true when this egress is this user's own exit and inside their plan. */
  proxyAllowed(userId, index) {
    const value = Number(index)
    if (!Number.isInteger(value) || value < 0) return false
    const limit = this.proxyLimit(userId)
    if (limit === 0) return false
    const id = String(userId)
    // An exit already reserved by somebody else is never usable, even when it
    // falls inside this plan's numeric range. That is the whole point of the
    // exclusive pool: two customers must never share one public IP.
    const owner =
      typeof this.store.proxyOwner === 'function' ? this.store.proxyOwner(value) : null
    if (owner) return owner === id
    // Owners no longer inherit the whole free pool: they only use an exit they
    // explicitly generated (which arrives here as their own claim above).
    if (limit === Infinity) return !this.isOwner(id)
    const claims =
      typeof this.store.proxyClaimsFor === 'function' ? this.store.proxyClaimsFor(id) : []
    return claims.length < limit
  }

  /**
   * can this user run slots right now, and how many accounts at once?
   * @returns {{ok: boolean, reason: string, allowed: number}}
   */
  access(userId) {
    const id = String(userId)
    const view = this.store.accessView(id)

    if (view.blacklist.active) {
      return { ok: false, reason: 'you are blacklisted', allowed: 0 }
    }
    if (this.isOwner(id)) {
      return {
        ok: true,
        reason: 'owner',
        allowed: Math.max(1, Number(this.config.MAX_ACCOUNTS_PER_USER) || 1),
      }
    }
    if (view.whitelist.active) {
      return {
        ok: true,
        reason: 'whitelisted',
        allowed: Number(view.whitelist.accounts ?? view.whitelist.entry?.accounts) || 1,
      }
    }
    if (view.whitelist.expired) {
      return { ok: false, reason: 'your whitelist expired', allowed: 0 }
    }
    return { ok: false, reason: 'you are not whitelisted', allowed: 0 }
  }

  allowedAccounts(userId) {
    return this.access(userId).allowed
  }

  // -------------------------------------------------------------------------
  // lookups
  // -------------------------------------------------------------------------
  /** how many slots are reserved right now (from start until stop). */
  onlineCount() {
    let count = 0
    for (const session of this.sessions.values()) {
      if (session.desired) count++
    }
    return count
  }

  activeSessions() {
    return [...this.sessions.values()]
  }

  sessionsFor(userId) {
    const id = String(userId)
    return this.activeSessions().filter((session) => session.userId === id)
  }

  get(slotId) {
    return this.sessions.get(String(slotId)) || null
  }

  /** find one of a user's sessions by account username, cache key or slot id. */
  accountSession(userId, ref) {
    const id = String(userId)
    if (!ref) return null
    const wanted = String(ref).trim().toLowerCase()
    if (wanted.includes(':')) {
      const direct = this.get(wanted)
      if (direct) return direct
    }
    return (
      this.sessionsFor(id).find(
        (session) =>
          session.accountKey.toLowerCase() === wanted ||
          (session.account?.username || '').toLowerCase() === wanted ||
          (session.username || '').toLowerCase() === wanted
      ) || null
    )
  }

  // -------------------------------------------------------------------------
  // lifecycle
  // -------------------------------------------------------------------------
  /** the SOCKS5 route this account should use right now, or null. */
  proxyFor(userId, authKey) {
    const account = this.store.account(userId, authKey)
    if (!account) return null
    // A downgrade must also take effect for an account that was routed before
    // the key changed: a disallowed egress reconnects directly.
    const setting = account.proxy || {}
    // Direct accounts must never reserve an exit. `Number(null)` is 0, so
    // without this guard an account that is not using a proxy would silently
    // claim exit 0 and keep it away from a paying customer.
    if (setting.enabled !== true) return null
    if (setting.egress === null || setting.egress === undefined) return null
    // Dev accounts use the authenticated provider list, not the local WARP
    // pool. It has its own credentials and needs no global proxy claim.
    if (setting.external === true) {
      if (!this.externalEgress || typeof this.externalEgress.proxyFor !== 'function') return null
      return this.externalEgress.proxyFor(setting)
    }
    // When the provider pool is configured, a dev account must not silently
    // fall back to a stale local WARP exit (for example when every provider
    // endpoint is already assigned). Refuse instead, so a staged rollout cannot
    // put an account on the host IP by accident.
    if (
      this.externalEgress &&
      this.requiresProxy &&
      this.requiresProxy(String(userId))
    ) {
      return null
    }
    if (!this.egress || typeof this.egress.proxyFor !== 'function') return null
    if (!this.proxyAllowed(userId, setting.egress)) return null
    // Claim the exit the first time this account actually uses it, so a
    // dashboard that has not been opened cannot let another customer reserve
    // the same public IP.
    if (typeof this.store.claimProxy === 'function') {
      const claim = this.store.claimProxy(setting.egress, userId)
      if (!claim.ok) return null
    }
    return this.egress.proxyFor(setting)
  }

  /**
   * A proxied account kept timing out through its exit: repair the exit, and
   * when that does not help move the account to another exit that answers.
   *
   * The first report for an exit restarts it (a dead WireGuard tunnel is the
   * usual cause). A second report within ten minutes skips the restart, because
   * a listener that just came back up and still cannot reach the server means
   * the exit itself is blocked.
   *
   * @returns {Promise<{ok: boolean, action?: string, egress?: number, reason?: string}>}
   */
  async recoverProxy(userId, authKey, info = {}) {
    if (!this.egress && !this.externalEgress) return { ok: false, reason: 'no proxy pool' }
    const id = String(userId)
    const key = String(authKey)
    const account = this.store.account(id, key)
    if (!account) return { ok: false, reason: 'unknown account' }

    const setting = account.proxy || {}
    if (setting.enabled !== true) return { ok: false, reason: 'this account is not proxied' }
    const current = Number(setting.egress)
    if (!Number.isInteger(current)) return { ok: false, reason: 'unknown proxy' }
    const external = setting.external === true
    const pool = external ? this.externalEgress : this.egress
    if (!pool) return { ok: false, reason: 'no proxy pool' }

    if (this.proxyRecoveries.has(id)) return this.proxyRecoveries.get(id)

    const job = (async () => {
      const session = this.sessions.get(`${id}:${key}`) || null
      const log = (message) => {
        if (session) session.log(message)
        this.emit('log', { userId: id, authKey: key, message })
      }

      const previous = this.proxyRepairs.get(current) || { count: 0, at: 0 }
      const justRepaired = Date.now() - previous.at < 10 * 60_000
      if (!justRepaired && typeof pool.recover === 'function') {
        const repair = await pool.recover(current)
        this.proxyRepairs.set(current, { count: previous.count + 1, at: Date.now() })
        if (repair && repair.ok) {
          log(`proxy ${current + 1} had a dead tunnel - restarted it (${repair.ip || 'ok'})`)
          return { ok: true, action: 'restarted', egress: current }
        }
      }

      const replacement = await this.nextHealthyEgress(id, current, { pool, external })
      if (replacement === null) {
        log(`proxy ${current + 1} does not answer and no other exit does - retrying`)
        return { ok: false, reason: 'no healthy proxy exit' }
      }

      if (typeof this.store.setAccountProxy === 'function') {
        this.store.setAccountProxy(id, key, {
          enabled: true,
          egress: replacement,
          external,
          provider: external ? 'webshare' : null,
          exitIp: null,
          checkedAt: null,
        })
      }
      if (session) {
        session.proxy = pool.proxyFor({ enabled: true, egress: replacement, external })
        // a fresh route deserves a fresh failure streak
        session.proxyFailures = 0
        session.proxyTroubleReported = false
      }
      log(`proxy ${current + 1} did not answer - switched to proxy ${replacement + 1}`)
      return { ok: true, action: 'moved', from: current, egress: replacement }
    })().finally(() => this.proxyRecoveries.delete(id))

    this.proxyRecoveries.set(id, job)
    return job
  }

  /**
   * The first other exit this user may use whose probe answers.
   *
   * The current claim is released first: a one-proxy plan only allows a single
   * claim, so holding it would hide every candidate from `proxyAllowed()`.
   * When nothing answers the old exit is claimed again so the account stays
   * routed where the customer put it.
   */
  async nextHealthyEgress(userId, current, options = {}) {
    const pool = options.pool || this.egress
    const external = options.external === true
    if (!pool || typeof pool.probe !== 'function') return null
    const id = String(userId)
    const count = Number(pool.count) || 0
    const release = (index) => {
      if (!external && typeof this.store.releaseProxy === 'function') {
        this.store.releaseProxy(index, id)
      }
    }
    const used = new Set()
    if (external) {
      for (const account of this.store.accounts(id) || []) {
        const proxy = account.proxy || {}
        if (proxy.enabled === true && proxy.external === true && Number.isInteger(Number(proxy.egress))) {
          used.add(Number(proxy.egress))
        }
      }
    }

    release(current)
    for (let index = 0; index < count; index++) {
      if (index === current) continue
      if (external) {
        if (used.has(index)) continue
      } else {
        const claim =
          typeof this.store.claimProxy === 'function' ? this.store.claimProxy(index, id) : { ok: true }
        if (!claim.ok) continue
        if (!this.proxyAllowed(id, index)) {
          release(index)
          continue
        }
      }
      const result = await pool.probe(index)
      if (result && result.ok) return index
      release(index)
    }

    if (!external && typeof this.store.claimProxy === 'function') this.store.claimProxy(current, id)
    return null
  }

  ensure(userId, authKey) {
    const id = String(userId)
    const key = String(authKey)
    const slotId = `${id}:${key}`
    const proxy = this.proxyFor(id, key)
    let edition = 'java'
    try {
      const settings =
        this.store && typeof this.store.accountSettings === 'function'
          ? this.store.accountSettings(id, key)
          : null
      if (settings && settings.edition === 'bedrock') edition = 'bedrock'
    } catch (_) {
      edition = 'java'
    }

    let existing = this.sessions.get(slotId)
    if (existing && existing.edition && existing.edition !== edition) {
      // Switching between Java and Bedrock replaces the protocol object
      // instead of trying to reuse one that cannot speak the other protocol.
      this.sessions.delete(slotId)
      existing.dispose()
      existing = null
    }
    if (existing) {
      // the proxy toggle can change while the session exists, so the
      // next reconnect must use the setting that is saved right now.
      existing.proxy = proxy
      return existing
    }

    const session = this.sessionFactory({ userId: id, authKey: key, store: this.store, proxy })
    this.sessions.set(slotId, session)

    session.on('online', (username) => {
      this.store.updateAccountStats(id, key, {
        lastServer: `${session.settings.host}:${session.settings.port}`,
      })
      this.emit('online', { userId: id, authKey: key, username })
    })
    session.on('offline', (reason) => this.emit('offline', { userId: id, authKey: key, reason }))
    session.on('balance', (value) => this.emit('balance', { userId: id, authKey: key, value }))
    session.on('kick', (reason) => this.emit('kick', { userId: id, authKey: key, reason }))
    session.on('death', (message) => this.emit('death', { userId: id, authKey: key, message }))
    session.on('chat', (text) => this.emit('chat', { userId: id, authKey: key, text }))
    // tiny forwards for custom macros - the payloads are already flat objects
    session.on('health', (data) => this.emit('health', { userId: id, authKey: key, ...data }))
    session.on('respawn', () => this.emit('respawn', { userId: id, authKey: key }))
    session.on('entity', (data) => this.emit('entity', { userId: id, authKey: key, ...data }))
    session.on('player', (data) => this.emit('player', { userId: id, authKey: key, ...data }))
    session.on('window', (data) => this.emit('window', { userId: id, authKey: key, ...data }))
    session.on('teleport', (data) => this.emit('teleport', { userId: id, authKey: key, ...data }))
    session.on('world', (data) => this.emit('world', { userId: id, authKey: key, ...data }))
    session.on('blockBroken', (data) => this.emit('blockBroken', { userId: id, authKey: key, ...data }))
    session.on('sound', (data) => this.emit('sound', { userId: id, authKey: key, ...data }))
    session.on('authRequired', (message) =>
      this.emit('authRequired', { userId: id, authKey: key, message })
    )
    session.on('misconfigured', (message) =>
      this.emit('misconfigured', { userId: id, authKey: key, message })
    )
    session.on('log', (message) => this.emit('log', { userId: id, authKey: key, message }))
    // a proxied account whose exit never answers must not loop forever
    session.on('proxyTrouble', (info) => {
      this.recoverProxy(id, key, info).catch(() => {})
    })

    return session
  }

  /**
   * start one account.
   * @returns {{ok: boolean, reason?: string, session?: MinecraftSession}}
   */
  startAccount(userId, ref) {
    const access = this.access(userId)
    if (!access.ok) return { ok: false, reason: access.reason }

    const account = this.store.account(userId, ref)
    if (!account) return { ok: false, reason: 'that account is not linked - use /auth' }

    // a bedrock port is a dead end: no retry can ever fix it, so refuse to
    // start and let /server replace it instead of looping on socketClosed
    const settings =
      typeof this.store.accountSettings === 'function'
        ? this.store.accountSettings(userId, account.authKey)
        : this.store.settings(userId)
    const port = Number(settings.port) || Number(this.config.MC_PORT)
    if (port === BEDROCK_PORT && settings.edition !== 'bedrock') {
      const reason = bedrockPortMessage(port, this.config.MC_PORT)
      const existingBad = this.accountSession(userId, account.authKey)
      if (existingBad) {
        if (existingBad.desired) existingBad.stop()
        // keep the intent so fixing the port brings the account straight back
        existingBad.pauseForSettings(reason)
      } else {
        this.store.setAccountAutostart(userId, account.authKey, false)
      }
      return { ok: false, reason, misconfigured: true }
    }

    // Dev accounts may only ever connect through their own exit. Refusing here
    // (rather than connecting direct) keeps the host IP private and avoids the
    // "someone is already AFK on your IP" state where nothing is earned.
    if (
      this.requiresProxy &&
      this.requiresProxy(String(userId)) &&
      settings.edition !== 'bedrock' &&
      !this.proxyFor(userId, account.authKey)
    ) {
      return {
        ok: false,
        reason: 'This account needs its own proxy before it can run.',
        needsProxy: true,
      }
    }

    const existing = this.accountSession(userId, account.authKey)
    if (existing && (existing.online || existing.connecting)) {
      return { ok: true, session: existing, reason: 'already running' }
    }

    // the requester's own reservation must not count against the cap
    const reserved =
      this.onlineCount() - (existing && existing.desired ? 1 : 0)
    if (reserved >= this.maxSlots) {
      return { ok: false, reason: `all ${this.maxSlots} slots are in use right now` }
    }

    const session = this.ensure(userId, account.authKey)
    this.store.setAccountAutostart(userId, account.authKey, true)
    session.start()
    return { ok: true, session }
  }

  /**
   * start every linked account this user is allowed to run.
   * @returns {{ok: boolean, started: string[], skipped: Array<{account: string, reason: string}>, reason?: string, allowed: number}}
   */
  startAll(userId) {
    const access = this.access(userId)
    if (!access.ok) {
      return { ok: false, reason: access.reason, started: [], skipped: [], allowed: 0 }
    }

    const accounts = this.store.accounts(userId)
    if (!accounts.length) {
      return {
        ok: false,
        reason: 'no minecraft account is linked - use /auth',
        started: [],
        skipped: [],
        allowed: access.allowed,
      }
    }

    const started = []
    const skipped = []
    let misconfigured = false

    // The plan limit counts Microsoft accounts, not editions. A Bedrock child
    // inherits its parent's slot, and is skipped together with the parent when
    // that parent is over the limit.
    const roots = accounts.filter((account) => !account.parentAuthKey)
    const allowedRoots = new Set(
      roots
        .slice(0, Math.max(0, Number(access.allowed) || 0))
        .map((account) => account.authKey)
    )

    accounts.forEach((account) => {
      const label = account.username || account.authKey
      const rootKey = account.parentAuthKey || account.authKey
      if (!allowedRoots.has(rootKey)) {
        skipped.push({ account: label, reason: 'over your account limit' })
        return
      }
      const result = this.startAccount(userId, account.authKey)
      if (result.ok) started.push(label)
      else {
        if (result.misconfigured) misconfigured = true
        skipped.push({ account: label, reason: result.reason || 'could not start' })
      }
    })

    return { ok: started.length > 0, reason: started.length ? undefined : skipped[0]?.reason || 'could not start', started, skipped, allowed: access.allowed, misconfigured }
  }

  /**
   * stop one account.
   * @param {{resumeInMs?: number}} [opts]
   */
  stopAccount(userId, ref, opts = {}) {
    const session = this.accountSession(userId, ref)
    if (session) {
      const wasRunning = session.desired || session.online || session.connecting
      session.stop(opts)
      return { ok: wasRunning, session }
    }

    const account = this.store.account(userId, ref)
    if (account) this.store.setAccountAutostart(userId, account.authKey, false)
    return { ok: false, reason: 'that account is not running' }
  }

  /**
   * stop every account of one user.
   * @param {{resumeInMs?: number}} [opts]
   */
  stopAll(userId, opts = {}) {
    const sessions = this.sessionsFor(userId)
    const accounts = this.store.accounts(userId)

    if (!sessions.length) {
      for (const account of accounts) {
        this.store.setAccountAutostart(userId, account.authKey, false)
      }
      if (!opts.resumeInMs) return { ok: false, reason: 'nothing was running' }
    }

    const stopped = []
    for (const session of sessions) {
      if (session.desired || session.online || session.connecting) {
        session.stop(opts)
        stopped.push(session.account?.username || session.accountKey)
      } else if (opts.resumeInMs) {
        session.stop(opts)
      }
    }
    return { ok: stopped.length > 0, stopped, reason: stopped.length ? undefined : 'nothing was running' }
  }

  /** stop and destroy one slot (revoked access, kicked user, logout). */
  dropAccount(userId, ref, reason = 'slot released') {
    const session = this.accountSession(userId, ref)
    if (!session) {
      const account = this.store.account(userId, ref)
      if (account) this.store.setAccountAutostart(userId, account.authKey, false)
      return false
    }
    this.sessions.delete(session.slotId)
    // dropping a slot (revoked access, kick, logout) is a real stop: it must
    // stay down after a restart.
    this.store.setAccountAutostart(userId, session.accountKey, false)
    session.dispose()
    this.emit('offline', { userId: String(userId), authKey: session.accountKey, reason })
    return true
  }

  /** stop and destroy every slot of one user. */
  dropUser(userId, reason = 'slot released') {
    const sessions = this.sessionsFor(userId)
    for (const session of sessions) {
      this.sessions.delete(session.slotId)
      session.dispose()
      this.emit('offline', { userId: String(userId), authKey: session.accountKey, reason })
    }
    for (const account of this.store.accounts(userId)) {
      this.store.setAccountAutostart(userId, account.authKey, false)
    }
    // Access is gone (expired, revoked, blacklisted), so this identity must
    // not keep an exit reserved for a dashboard it can no longer use. The
    // next dashboard load re-claims a still-free exit after a renewal.
    if (typeof this.store.releaseProxies === 'function') this.store.releaseProxies(userId)
    return sessions.length
  }

  /**
   * start every slot the user asked to keep online (after a bot restart).
   *
   * A restart used to fire every saved login in the same second. Each one
   * parses a fresh lobby on the single JS thread, so the whole fleet stalled
   * the event loop for ~18 s and the website felt frozen. `staggerMs` spaces
   * the resumes; the returned list is what will be started.
   */
  resumeAll(options = {}) {
    const staggerMs = Math.max(0, Number(options.staggerMs ?? this.config.STARTUP_STAGGER_MS) || 0)
    const run = ++this._startupRun
    for (const timer of this._startupTimers) clearTimeout(timer)
    this._startupTimers.clear()
    const started = []
    let queued = 0
    for (const user of this.store.list()) {
      const access = this.access(user.discordId)
      if (!access.ok) {
        for (const account of user.accounts) {
          this.store.setAccountAutostart(user.discordId, account.authKey, false)
        }
        continue
      }
      // A Bedrock child inherits its parent's plan slot, so the limit is
      // applied to roots and children follow their root.
      const roots = user.accounts.filter((account) => !account.parentAuthKey)
      const allowedRoots = new Set(
        roots
          .slice(0, Math.max(0, Number(access.allowed) || 0))
          .map((account) => account.authKey)
      )
      for (const account of user.accounts) {
        if (!account.autostart) continue
        if (this.onlineCount() + queued >= this.maxSlots) break
        const rootKey = account.parentAuthKey || account.authKey
        if (!allowedRoots.has(rootKey)) continue
        const key = `${user.discordId}:${account.authKey}`
        if (staggerMs > 0) {
          // reserve the slot now so the plan limit and the returned list stay
          // right even though the login itself happens later
          queued += 1
          started.push(key)
          const timer = setTimeout(() => {
            this._startupTimers.delete(timer)
            if (run !== this._startupRun) return
            const live = this.store.account(user.discordId, account.authKey)
            // stopped from the dashboard while this timer was waiting
            if (!live || !live.autostart) return
            this.startAccount(user.discordId, account.authKey)
          }, queued * staggerMs)
          this._startupTimers.add(timer)
          if (typeof timer.unref === 'function') timer.unref()
          continue
        }
        const result = this.startAccount(user.discordId, account.authKey)
        if (result.ok) started.push(key)
      }
    }
    return started
  }

  /**
   * enforce expiry and account limits:
   *  - forget stale whitelists/blacklists
   *  - stop slots whose user has no access any more
   *  - stop the extra slots when the allowed account count was lowered
   * @returns {{unwhitelisted: string[], unblacklisted: string[], dropped: string[]}}
   */
  sweep(now = Date.now()) {
    const pruned = this.store.pruneExpired(now)
    const dropped = new Set()

    for (const id of [...new Set([...pruned.unwhitelisted, ...pruned.unblacklisted])]) {
      if (!this.access(id).ok) {
        if (this.dropUser(id, 'access expired')) dropped.add(id)
      }
    }

    for (const user of this.store.list()) {
      const access = this.access(user.discordId)
      const running = this.sessionsFor(user.discordId).filter((session) => session.desired)

      if (!access.ok) {
        for (const session of running) {
          this.dropAccount(user.discordId, session.accountKey, access.reason)
          dropped.add(user.discordId)
        }
        continue
      }

      if (running.length) {
        // The plan limit counts Microsoft sign-ins, not editions. A Bedrock
        // child shares its parent's slot, so keep the whole family together and
        // only drop roots that are over the limit.
        const allowed = Math.max(0, Number(access.allowed) || 0)
        const keptRoots = new Set()
        for (const session of running) {
          const account = this.store.account(user.discordId, session.accountKey)
          const rootKey =
            account && account.parentAuthKey ? account.parentAuthKey : session.accountKey
          if (keptRoots.has(rootKey) || keptRoots.size < allowed) {
            keptRoots.add(rootKey)
            continue
          }
          this.dropAccount(user.discordId, session.accountKey, 'over the account limit')
          dropped.add(user.discordId)
        }
      }
    }

    const result = { ...pruned, dropped: [...dropped] }
    this.emit('sweep', result)
    return result
  }

  startSweeper() {
    if (this.sweepTimer) return this.sweepTimer
    const interval = Math.max(1000, Number(this.config.ACCESS_SWEEP_INTERVAL) || 60_000)
    this.sweepTimer = setInterval(() => {
      try {
        this.sweep()
      } catch (err) {
        this.emit('log', { userId: 'system', authKey: 'system', message: `access sweep failed: ${err.message}` })
      }
    }, interval)
    if (typeof this.sweepTimer.unref === 'function') this.sweepTimer.unref()
    return this.sweepTimer
  }

  stopSweeper() {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer)
      this.sweepTimer = null
    }
  }

  disposeAll() {
    this.stopSweeper()
    // cancel any staggered resume still waiting: the process is shutting down
    this._startupRun += 1
    for (const timer of this._startupTimers) clearTimeout(timer)
    this._startupTimers.clear()
    for (const slotId of [...this.sessions.keys()]) {
      const session = this.sessions.get(slotId)
      this.sessions.delete(slotId)
      session?.dispose()
    }
  }

  /** counts for the panel, /slots and /userstats. */
  summary(now = Date.now()) {
    const counts = this.store.counts(now)
    const active = this.activeSessions()
    return {
      ...counts,
      online: active.filter((session) => session.online).length,
      running: active.filter((session) => session.desired).length,
      maxSlots: this.maxSlots,
      maxAccounts: this.maxAccounts,
      totalAccounts: this.store.totalAccounts(),
    }
  }
}

module.exports = { SlotManager }
