'use strict'

/**
 * Dev dashboard: three private access keys, Hugo SMP star economics, and the
 * automatic "one proxy per account" routing.
 *
 * The numbers come straight from the farm's payout terms:
 *
 *   2,500 shards = 1 skelly = 29,500,000 in-game
 *   $0.06 per 1,000,000 in-game
 *   1,000,000 in-game = 3,000,000 Donut SMP currency (3x)
 *
 * Shards are not estimated. The server announces every payout in chat, and one
 * `[HugoSMP] You received` line is exactly one shard, so `parseStarMessage`
 * credits one per line and the ledger matches the server after a restart.
 *
 * so one star is 11,800 in-game = $0.000708, and one account running all day
 * earns 1,440 stars = $1.01952. In Donut SMP currency one star is 35,400 D$ and
 * one skelly is 88,500,000 D$.
 *
 * Everything here is plain data + timers; the HTTP routes live in
 * `web/server.js` and the page lives in `web/public/dev.html`.
 */

const fs = require('fs')
const path = require('path')
const keyFormat = require('./keys')

const VERSION = 1

/**
 * Hugo SMP, applied to every dev account automatically. The version stays
 * `auto` so a Hugo update does not break every account at once.
 */
const HUGO = Object.freeze({ host: 'hugosmp.net', port: 25565, version: 'auto' })

/** Accounts one dev key may run. */
const DEV_ACCOUNTS = 50

const STARS_PER_SKELLY = 2500
const INGAME_PER_SKELLY = 29_500_000
const USD_PER_MILLION = 0.06
const DONUT_PER_HUGO = 3
const INGAME_PER_STAR = INGAME_PER_SKELLY / STARS_PER_SKELLY
const USD_PER_STAR = (INGAME_PER_STAR / 1_000_000) * USD_PER_MILLION
const DONUT_PER_STAR = Math.round(INGAME_PER_STAR * DONUT_PER_HUGO)
const DONUT_PER_SKELLY = Math.round(INGAME_PER_SKELLY * DONUT_PER_HUGO)

const ECONOMICS = Object.freeze({
  starsPerMinute: 1,
  starsPerSkelly: STARS_PER_SKELLY,
  ingamePerSkelly: INGAME_PER_SKELLY,
  usdPerMillion: USD_PER_MILLION,
  ingamePerStar: INGAME_PER_STAR,
  usdPerStar: USD_PER_STAR,
  donutPerHugo: DONUT_PER_HUGO,
  donutPerStar: DONUT_PER_STAR,
  donutPerSkelly: DONUT_PER_SKELLY,
  /** 1,440 minutes in a day, all of them paid. */
  usdPerAccountDay: USD_PER_STAR * 1440,
  donutPerAccountDay: DONUT_PER_STAR * 1440,
  minutesPerDay: 1440,
})

function dayKey(ms) {
  return new Date(Number(ms) || Date.now()).toISOString().slice(0, 10)
}

/**
 * One shard for one payout line.
 *
 * Hugo SMP renders the payout in the client's language and hides the object
 * without the server texture pack, so the bot sees `[HugoSMP] You received`
 * (English), `[HugoSMP] Du hast` (German) or `[HugoSMP] Je hebt` (Dutch), with
 * an optional `1 shard` / `1 Stern` / `1 ster` suffix when the pack is
 * installed. One line is one shard - never parse a number out of it.
 *
 * @param {string} text one chat line
 * @returns {number} 1 when the line is a payout, 0 otherwise
 */
function parseStarMessage(text) {
  const line = String(text || '').trim()
  // A player could type the same words. Player chat always starts with
  // `<name>`, and the payout is a system line, so ignore player chat outright.
  if (!line || line.startsWith('<')) return 0

  // Tolerate a rank/plugin prefix before the tag, not only a line that starts
  // with it. The payout itself is always a HugoSMP system line.
  const marker = line.match(/^.*?\[hugo\s*smp\]\s*/i)
  if (!marker) return 0

  // Hugo answers in the client's language, and this farm runs English, German
  // and Dutch clients (the kick lines already show all three). The texture
  // pack adds a `1 star` / `1 shard` suffix; without it only the receive
  // phrase is visible. One line is one payout - never parse a number from it.
  const tokens = line
    .slice(marker[0].length)
    .toLowerCase()
    .replace(/[()[\]{}.,!?;:…"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  if (!tokens.length) return 0

  // `verb: true` means the next token is the receive verb (`you received`);
  // German and Dutch already carry it in the prefix (`du hast`, `je hebt`).
  const prefixes = [
    { words: ['you', 'have'], verb: true },
    { words: ["you've"], verb: true },
    // Keep the one-word prefix last: `find` stops at the first match.
    { words: ['you'], verb: true },
    { words: ['du', 'hast'], verb: false },
    { words: ['je', 'hebt'], verb: false },
    { words: ['je', 'heb'], verb: false },
    { words: ['je', 'ontving'], verb: false },
    { words: ['je', 'ontvangt'], verb: false },
  ]
  const prefix = prefixes.find((entry) => entry.words.every((word, i) => tokens[i] === word))
  if (!prefix) return 0

  const rest = tokens.slice(prefix.words.length)
  if (prefix.verb) {
    const verb = rest.shift()
    if (!['received', 'got', 'earned'].includes(verb)) return 0
  }

  // Everything after the receive phrase must be the quantity and the
  // star/shard, a confirmation verb, or a small adverb. Anything else is a
  // different HugoSMP system line (`du hast etwas gekauft`, a kick, ...).
  const words = new Set([
    'a', 'an', 'the',
    'ein', 'eine', 'einen', 'einem', 'einer',
    'een',
    'star', 'stars', 'shard', 'shards',
    'stern', 'sterne', 'sternen', 'ster', 'sterren',
    'erhalten', 'bekommen', 'ontvangen', 'gekregen',
    'already', 'al', 'schon',
    // "(AFK)" / "for being AFK" tail on some payouts.
    'afk', 'for', 'being',
  ])
  return rest.every((token) => words.has(token) || /^\+?(?:\d+x?|x\d+)$/.test(token)) ? 1 : 0
}

function safeRead(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (_) {
    return null
  }
}

/** Coerce a stored session into `{stars, byAccount, startedAt}`. */
function sanitizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null
  const byAccount = {}
  for (const [key, value] of Object.entries(raw.byAccount || {})) {
    const count = Number(value)
    if (Number.isFinite(count) && count > 0) byAccount[key] = Math.trunc(count)
  }
  const startedAt = Number(raw.startedAt)
  return {
    stars: Math.max(0, Math.trunc(Number(raw.stars) || 0)),
    byAccount,
    startedAt: Number.isFinite(startedAt) && startedAt > 0 ? startedAt : null,
  }
}

function writeJson(file, payload) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2))
  fs.renameSync(tmp, file)
}

// ---------------------------------------------------------------------------
// Access keys
// ---------------------------------------------------------------------------

class DevAccess {
  /**
   * @param {{store?: object, file?: string, count?: number, now?: function,
   *          codeFactory?: function}} [options]
   */
  constructor(options = {}) {
    this.store = options.store || null
    this.file = options.file || path.join(__dirname, 'data', 'dev.json')
    this.count = Math.max(1, Number(options.count) || 3)
    this.now = options.now || Date.now
    this.codeFactory = options.codeFactory || keyFormat.generateCode
    /** @type {Array<{id: string, name: string, code: string, createdAt: number}>} */
    this.keys = []
    this.load()
  }

  load() {
    const data = safeRead(this.file)
    const stored = data && Array.isArray(data.keys) ? data.keys : []
    this.keys = stored
      .filter((entry) => entry && entry.code)
      .map((entry, index) => ({
        id: String(entry.id || `dev-${index + 1}`),
        name: String(entry.name || `Dev ${index + 1}`),
        code: keyFormat.normalizeCode(entry.code),
        createdAt: Number(entry.createdAt) || this.now(),
      }))
      .filter((entry) => entry.code)
    let changed = false
    while (this.keys.length < this.count) {
      const entry = this.createKey(this.keys.length)
      if (!entry) break
      this.keys.push(entry)
      changed = true
    }
    if (changed || !data) this.save()
    return this
  }

  /** Create one key in the bot's key table and return the dev record. */
  createKey(index) {
    const id = `dev-${index + 1}`
    const name = `Dev ${index + 1}`
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = keyFormat.normalizeCode(this.codeFactory())
      if (!code) continue
      if (this.store && typeof this.store.createKey === 'function') {
        try {
          this.store.createKey({
            code,
            plan: 'business',
            accounts: DEV_ACCOUNTS,
            // permanent: 0 means the whitelist never expires
            durationMs: 0,
            by: 'dev',
            note: 'dev dashboard',
          })
        } catch (_) {
          continue
        }
      }
      return { id, name, code, createdAt: this.now() }
    }
    return null
  }

  save() {
    try {
      writeJson(this.file, {
        version: VERSION,
        keys: this.keys.map(({ id, name, code, createdAt }) => ({ id, name, code, createdAt })),
      })
    } catch (err) {
      console.error('[dev] could not save the dev keys:', err.message)
    }
  }

  list() {
    return this.keys.map(({ id, name, createdAt }) => ({ id, name, createdAt }))
  }

  identityOf(raw) {
    const code = keyFormat.normalizeCode(raw)
    if (!code) return null
    return this.keys.find((entry) => entry.code === code) || null
  }

  identityById(id) {
    return this.keys.find((entry) => entry.id === String(id)) || null
  }

  /**
   * Make the bot-side user + permanent whitelist exist for this dev key.
   * Safe to call on every sign-in.
   * @returns {{id: string, name: string, code: string}|null}
   */
  ensureIdentity(entry) {
    if (!entry) return null
    if (!this.store) return entry
    const id = String(entry.id)
    this.store.user(id)

    let key = typeof this.store.key === 'function' ? this.store.key(entry.code) : null
    if (!key) {
      // users.json lost the key (fresh data folder) but dev.json still has it.
      try {
        this.store.createKey({
          code: entry.code,
          plan: 'business',
          accounts: DEV_ACCOUNTS,
          durationMs: 0,
          by: 'dev',
          note: 'dev dashboard',
        })
        key = this.store.key(entry.code)
      } catch (_) {
        return null
      }
    }
    if (!key || key.revoked) return null
    if (key.claimedBy && String(key.claimedBy) !== id) return null

    if (!key.claimedBy) {
      const claimed = this.store.claimKey(entry.code, id, { now: this.now() })
      if (!claimed.ok) return null
    }

    // Every dev account lives on Hugo SMP.
    const settings = this.store.settings(id)
    if (
      String(settings.host) !== HUGO.host ||
      Number(settings.port) !== HUGO.port ||
      String(settings.version) !== HUGO.version
    ) {
      this.store.updateSettings(id, HUGO)
    }
    return entry
  }

  /** Verify a key typed into the dev login form. */
  login(raw) {
    const entry = this.identityOf(raw)
    if (!entry) return null
    return this.ensureIdentity(entry)
  }
}

// ---------------------------------------------------------------------------
// Stars and money
// ---------------------------------------------------------------------------

class StarTracker {
  /**
   * The ledger behind the dev dashboard.
   *
   * One `[HugoSMP] You received` line is one shard. The ledger is credited from
   * those lines, so the totals survive restarts and never pay an account that
   * was offline.
   *
   * @param {{store: object, slots: object, ids: Array<string>, file?: string,
   *          now?: function, intervalMs?: number, maxDays?: number}} options
   */
  constructor(options = {}) {
    this.store = options.store
    this.slots = options.slots
    this.ids = (options.ids || []).map(String)
    this.file = options.file || path.join(__dirname, 'data', 'dev-stars.json')
    this.now = options.now || Date.now
    this.intervalMs = Math.max(1000, Number(options.intervalMs) || 60_000)
    this.maxDays = Math.max(7, Number(options.maxDays) || 120)
    this.timer = null
    this.saveTimer = null
    /** last chat line that looked like a payout, per identity (diagnostics only) */
    this.lastLines = new Map()
    /** the last few chat lines per identity, so support can see what the bot sees */
    this.recent = new Map()
    this.data = { version: VERSION, users: {} }
    this.load()
  }

  /** Remember one chat line (in or out) for the dev diagnostics. */
  note(id, authKey, text, at = this.now()) {
    const line = String(text || '').trim()
    if (!line) return
    const key = String(id)
    const list = this.recent.get(key) || []
    list.push({ at, authKey: String(authKey || ''), text: line.slice(0, 200) })
    while (list.length > 30) list.shift()
    this.recent.set(key, list)
  }

  load() {
    const data = safeRead(this.file)
    if (!data || typeof data !== 'object') return this
    const users = data.users && typeof data.users === 'object' ? data.users : {}
    for (const [id, entry] of Object.entries(users)) {
      if (!entry || typeof entry !== 'object') continue
      const days = {}
      for (const [day, bucket] of Object.entries(entry.days || {})) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !bucket) continue
        const byAccount = {}
        for (const [key, value] of Object.entries(bucket.byAccount || {})) {
          const count = Number(value)
          if (Number.isFinite(count) && count > 0) byAccount[key] = Math.trunc(count)
        }
        days[day] = { stars: Math.max(0, Math.trunc(Number(bucket.stars) || 0)), byAccount }
      }
      this.data.users[String(id)] = {
        lifetime: Math.max(0, Math.trunc(Number(entry.lifetime) || 0)),
        days,
        session: sanitizeSession(entry.session),
      }
    }
    return this
  }

  save() {
    try {
      writeJson(this.file, this.data)
    } catch (err) {
      console.error('[dev] could not save the star totals:', err.message)
    }
  }

  user(id, create = false) {
    const key = String(id)
    let user = this.data.users[key]
    if (!user && create) {
      user = this.data.users[key] = { lifetime: 0, days: {}, session: null }
    }
    return user || null
  }

  /** The current AFK session: counts since the accounts were last started. */
  sessionOf(id) {
    const user = this.user(id, false)
    return sanitizeSession(user && user.session) || { stars: 0, byAccount: {}, startedAt: null }
  }

  /**
   * Begin a fresh session (counters back to zero).
   *
   * Called by Start all (or the first start with no active session) after a
   * Stop all, so a full stop/start cycle starts counting again from zero.
   */
  startSession(id, at = this.now()) {
    const user = this.user(id, true)
    user.session = { stars: 0, byAccount: {}, startedAt: at }
    this.queueSave()
    return user.session
  }

  /** End the session and zero its counters. */
  endSession(id) {
    const user = this.user(id, true)
    user.session = { stars: 0, byAccount: {}, startedAt: null }
    this.queueSave()
    return user.session
  }

  /**
   * Remember the last line that looks like a payout.
   *
   * Not used for counting - only so the dashboard (and support) can see whether
   * the bot is actually receiving the server's message and what it looks like.
   */
  observe(id, authKey, text, at = this.now()) {
    const line = String(text || '').trim()
    if (!line) return
    // Keep a short rolling log of everything the bot hears. The dashboard only
    // shows the payout time, but this is what tells support whether the server
    // answered `/afk`, whether the account is still in the hub, and whether a
    // payout arrived in an unexpected wording.
    this.note(id, authKey, line, at)
    if (!/hugo\s*smp|you(?:'ve| have)? received/i.test(line)) return
    this.lastLines.set(String(id), {
      at,
      authKey: String(authKey || ''),
      text: line.slice(0, 200),
    })
  }

  bucket(id, at, create = false) {
    const user = this.user(id, create)
    if (!user) return null
    const day = dayKey(at)
    let bucket = user.days[day]
    if (!bucket && create) bucket = user.days[day] = { stars: 0, byAccount: {} }
    return bucket || null
  }

  /**
   * Credit the shard the server paid one account.
   *
   * Called for every `[HugoSMP] You received` line, so the ledger follows the
   * payout itself and an account that was offline cannot be overpaid.
   *
   * @param {string} id dev identity (`dev-1`..`dev-3`)
   * @param {string} authKey the account that received the payout
   * @param {number} stars shards to add (1 per payout line)
   * @param {number} [at]
   * @returns {number} shards added
   */
  credit(id, authKey, stars, at = this.now()) {
    const amount = Math.max(0, Math.trunc(Number(stars) || 0))
    if (!amount) return 0
    const key = String(id)
    const user = this.user(key, true)
    const bucket = this.bucket(key, at, true)
    bucket.stars += amount
    const account = String(authKey || '')
    if (account) {
      bucket.byAccount[account] = (Number(bucket.byAccount[account]) || 0) + amount
    }
    user.lifetime += amount
    // The page shows the session, so credit both counters on the same message.
    // A session that was ended by Stop all has `startedAt: null`; a payout
    // already in flight must not reopen it and undo the reset.
    if (!user.session) user.session = { stars: 0, byAccount: {}, startedAt: at }
    if (user.session.startedAt) {
      user.session.stars += amount
      if (account) {
        user.session.byAccount[account] = (Number(user.session.byAccount[account]) || 0) + amount
      }
    }
    this.queueSave()
    return amount
  }

  /**
   * One file write per burst.
   *
   * Fifty accounts can be paid in the same second after a restart, and a
   * synchronous rewrite per message would block the event loop the website
   * shares. Half a second of debounce loses at most that much on a hard kill.
   */
  queueSave() {
    if (this.saveTimer) return
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null
      this.save()
    }, 500)
    if (typeof this.saveTimer.unref === 'function') this.saveTimer.unref()
  }

  prune(at = this.now()) {
    const cutoff = dayKey(at - this.maxDays * 24 * 60 * 60 * 1000)
    let removed = false
    for (const user of Object.values(this.data.users)) {
      for (const day of Object.keys(user.days)) {
        if (day < cutoff) {
          delete user.days[day]
          removed = true
        }
      }
    }
    return removed
  }

  start() {
    if (this.timer) return this.timer
    // Payouts do the crediting now; the timer only drops old days.
    this.timer = setInterval(() => {
      try {
        if (this.prune()) this.queueSave()
      } catch (err) {
        console.error('[dev] star prune failed:', err.message)
      }
    }, this.intervalMs)
    if (typeof this.timer.unref === 'function') this.timer.unref()
    return this.timer
  }

  stop() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = null
      this.save()
    }
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }

  /** @returns {{day: string, starsToday: number, byAccount: object, starsTotal: number}} */
  view(id, at = this.now()) {
    const user = this.user(id, false)
    const day = user ? user.days[dayKey(at)] : null
    const session = this.sessionOf(id)
    return {
      day: dayKey(at),
      starsToday: day ? day.stars : 0,
      byAccount: day ? { ...day.byAccount } : {},
      starsTotal: user ? user.lifetime : 0,
      sessionStars: session.stars,
      sessionByAccount: { ...session.byAccount },
      sessionStartedAt: session.startedAt,
      lastLine: this.lastLines.get(String(id)) || null,
      recent: (this.recent.get(String(id)) || []).slice(),
    }
  }

  /**
   * The last `days` days, oldest first, with gaps filled in. The chart needs a
   * flat line for a day the bot was off, not a missing column.
   * @returns {Array<{day: string, stars: number}>}
   */
  history(id, days = 7, at = this.now()) {
    const user = this.user(id, false)
    const count = Math.max(1, Math.min(90, Math.trunc(Number(days) || 7)))
    const out = []
    for (let i = count - 1; i >= 0; i--) {
      const day = dayKey(at - i * 24 * 60 * 60 * 1000)
      const bucket = user ? user.days[day] : null
      out.push({ day, stars: bucket ? bucket.stars : 0 })
    }
    return out
  }
}

// ---------------------------------------------------------------------------
// One dedicated exit per account
// ---------------------------------------------------------------------------

class DevProxies {
  /**
   * @param {{store: object, egress: object}} options
   */
  constructor(options = {}) {
    this.store = options.store
    this.egress = options.egress
    /** true when `egress` is the authenticated upstream pool, not local WARP */
    this.external = options.external === true
    /** serialise assignments so two links never grab the same free exit */
    this.queue = Promise.resolve()
  }

  /** @returns {Promise<{ok: boolean, index?: number, port?: number, reason?: string}>} */
  ensure(userId, authKey) {
    const run = () => this._ensure(userId, authKey)
    const next = this.queue.then(run, run)
    this.queue = next.then(
      () => undefined,
      () => undefined
    )
    return next
  }

  async ensureAll(userId) {
    const results = []
    let accounts = []
    try {
      accounts = this.store.accounts(userId) || []
    } catch (_) {
      accounts = []
    }
    for (const account of accounts) {
      results.push({ authKey: account.authKey, ...(await this.ensure(userId, account.authKey)) })
    }
    return results
  }

  /** probe one exit without letting a transport error throw into `ensure`. */
  async _probe(index) {
    if (!this.egress || typeof this.egress.probe !== 'function') return { ok: true }
    try {
      const result = await this.egress.probe(index)
      return result && result.ok
        ? result
        : { ok: false, error: (result && result.error) || 'the exit did not answer' }
    } catch (err) {
      return { ok: false, error: err.message || 'the exit did not answer' }
    }
  }

  async _ensure(userId, authKey) {
    const id = String(userId)
    if (!this.egress) return { ok: false, reason: 'the proxy pool is not available' }
    const account = this.store.account(id, authKey)
    if (!account) return { ok: false, reason: 'that account is not linked' }

    // Exits another account of this identity already routes through. Two
    // accounts must never share one public IP: Hugo SMP kicks the second one
    // with "someone is already AFK on your IP", which looks like a broken
    // proxy and earns nothing.
    const used = new Set()
    for (const other of this.store.accounts(id) || []) {
      if (other.authKey === account.authKey) continue
      const proxy = other.proxy || {}
      const index = Number(proxy.egress)
      const samePool = (proxy.external === true) === this.external
      if (proxy.enabled === true && samePool && Number.isInteger(index)) used.add(index)
    }
    // The provider pool has no global claim table (it can exceed the 32-slot
    // local claim limit), so scan every dev account to keep exits unique across
    // all three keys, not just within one identity.
    if (this.external && typeof this.store.allAccounts === 'function') {
      for (const entry of this.store.allAccounts() || []) {
        if (String(entry.userId) === id && entry.account && entry.account.authKey === account.authKey) {
          continue
        }
        const proxy = (entry.account && entry.account.proxy) || {}
        const index = Number(proxy.egress)
        if (proxy.enabled === true && proxy.external === true && Number.isInteger(index)) {
          used.add(index)
        }
      }
    }

    const current = Number(account.proxy && account.proxy.egress)
    const savedPool = account.proxy && account.proxy.external === true
    if (
      account.proxy &&
      account.proxy.enabled === true &&
      savedPool === this.external &&
      Number.isInteger(current) &&
      this.egress.entry(current) &&
      !used.has(current)
    ) {
      const owner = this.external ? null : this.store.proxyOwner(current)
      if (this.external || !owner || String(owner) === id) {
        const health = await this._probe(current)
        if (health.ok) {
          if (!this.external) this.store.claimProxy(current, id)
          this.store.setAccountProxy(id, account.authKey, {
            enabled: true,
            egress: current,
            external: this.external,
            provider: this.external ? 'webshare' : null,
            exitIp: health.ip || account.proxy.exitIp || null,
            checkedAt: Date.now(),
          })
          return { ok: true, index: current, port: this.egress.entry(current).port, reused: true }
        }

        // The saved exit is dead. Repair it once; a dead WARP tunnel is the
        // usual cause and the restart keeps the account on the same address.
        if (typeof this.egress.recover === 'function') {
          const repaired = await this.egress.recover(current)
          if (repaired && repaired.ok) {
            if (!this.external) this.store.claimProxy(current, id)
            this.store.setAccountProxy(id, account.authKey, {
              enabled: true,
              egress: current,
              external: this.external,
              provider: this.external ? 'webshare' : null,
              exitIp: repaired.ip || health.ip || account.proxy.exitIp || null,
              checkedAt: Date.now(),
            })
            return {
              ok: true,
              index: current,
              port: this.egress.entry(current).port,
              reused: true,
              repaired: true,
            }
          }
        }

        // Still dead: do not hand the account a broken route. Release the
        // claim and fall through to a different exit. External providers have
        // no local claim to release.
        if (!this.external && typeof this.store.releaseProxy === 'function') {
          this.store.releaseProxy(current, id)
        }
        used.add(current)
      }
    }

    let index = null
    for (let i = 0; i < this.egress.count; i++) {
      if (!this.external) {
        const owner = this.store.proxyOwner(i)
        if (owner && String(owner) !== id) continue
      }
      if (used.has(i)) continue
      index = i
      break
    }

    let generated = false
    let probe = null
    if (index === null) {
      // The external provider list is fixed; a local WARP pool can grow.
      const added =
        !this.external && typeof this.egress.addExit === 'function' ? this.egress.addExit() : null
      if (!added) return { ok: false, reason: 'the proxy pool is full' }
      index = added.index
      generated = true
    }

    try {
      await this.egress.start(index)
      probe = await this.egress.probe(index)
    } catch (err) {
      if (generated && typeof this.egress.removeExit === 'function') {
        try {
          this.egress.removeExit(index)
        } catch (_) {
          /* best effort */
        }
      }
      return { ok: false, reason: err.message || 'the proxy did not start' }
    }
    if (!probe || !probe.ok) {
      if (generated && typeof this.egress.removeExit === 'function') {
        try {
          this.egress.removeExit(index)
        } catch (_) {
          /* best effort */
        }
      }
      return { ok: false, reason: (probe && probe.error) || 'the proxy did not answer' }
    }

    if (!this.external) {
      const claim = this.store.claimProxy(index, id)
      if (!claim.ok) return { ok: false, reason: claim.reason || 'that proxy is taken' }
    }

    this.store.setAccountProxy(id, authKey, {
      enabled: true,
      egress: index,
      external: this.external,
      provider: this.external ? 'webshare' : null,
      exitIp: probe.ip || null,
      checkedAt: Date.now(),
    })
    return { ok: true, index, port: this.egress.entry(index).port, generated }
  }
}

module.exports = {
  DevAccess,
  StarTracker,
  DevProxies,
  ECONOMICS,
  HUGO,
  DEV_ACCOUNTS,
  dayKey,
  parseStarMessage,
}
