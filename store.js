'use strict'

/**
 * the whole persistent state of the bot:
 *  - who is whitelisted (and until when, and how many accounts they may link)
 *  - who is blacklisted
 *  - every user's linked minecraft accounts, each with its own autostart + stats
 *  - their server settings (shared by all their accounts)
 *  - redeem keys (the alternative to whitelisting)
 *  - which panel message the bot should keep editing
 *
 * one json file, written atomically, with a short debounce so a busy slot does
 * not hammer the disk on every event.
 */

const fs = require('fs')
const path = require('path')
const config = require('./config')
const { generateCode, normalizeCode } = require('./keys')
const { blankMacros, normalizeMacros } = require('./macros')
const {
  normalizeCustomMacro,
  normalizeCustomMacroList,
  MAX_MACROS: MAX_CUSTOM_MACROS,
} = require('./custom-macros')
const { normalizeWebhookUrl } = require('./alerts')
const plans = require('./plans')

const VERSION = 3

/** Bedrock speaks RakNet over UDP, so it has its own default port. */
const DEFAULT_BEDROCK_PORT = 19132

function nowMs() {
  return Date.now()
}

function isActive(entry, now) {
  if (!entry) return false
  return entry.expiresAt === null || entry.expiresAt === undefined || entry.expiresAt > now
}

function clampText(value, max) {
  if (value === null || value === undefined) return ''
  return String(value).trim().slice(0, max)
}

function clampAccounts(value, cfg = config) {
  const max = Math.max(1, Number(cfg.MAX_ACCOUNTS_PER_USER) || 1)
  const n = Number(value)
  if (!Number.isFinite(n)) return Math.max(1, Number(cfg.DEFAULT_ACCOUNTS_PER_USER) || 1)
  return Math.min(Math.max(Math.trunc(n), 1), max)
}

/**
 * Stacked licenses are allowed to exceed MAX_ACCOUNTS_PER_USER (each key still
 * caps at that on its own), but the whole pool can never pass MAX_ACCOUNTS.
 */
function clampTotalAccounts(value, cfg = config) {
  const max = Math.max(1, Number(cfg.MAX_ACCOUNTS) || 100)
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.min(Math.max(Math.trunc(n), 0), max)
}

function blankStats() {
  return {
    sessionsStarted: 0,
    reconnects: 0,
    totalOnlineMs: 0,
    lastStartedAt: null,
    lastOnlineAt: null,
    lastOfflineAt: null,
    lastBalance: null,
    lastBalanceAt: null,
    lastServer: null,
    lastKick: null,
    lastKickAt: null,
    deaths: 0,
  }
}

/**
 * Webhook alerts are shared by every account of one user. Missing fields fall
 * back to "on", so an old record without the object starts with everything
 * enabled as soon as a webhook URL is added.
 */
function sanitizeAlerts(value, base) {
  const out = { join: true, leave: true, kick: true, death: true }
  for (const key of Object.keys(out)) {
    if (base && base[key] !== undefined) out[key] = base[key] !== false
    if (value && value[key] !== undefined) out[key] = value[key] === true || value[key] === 'true'
  }
  return out
}

/**
 * A per-account server override only keeps the fields the customer actually
 * changed. Everything it leaves out still follows the shared user settings,
 * so `/server` in Discord keeps working for accounts that never customised.
 */
function sanitizeAccountOverrides(value) {
  if (!value || typeof value !== 'object') return null
  const out = {}
  if (typeof value.host === 'string' && value.host.trim()) out.host = value.host.trim().toLowerCase()
  if (value.port !== undefined && value.port !== null) {
    const port = Number(value.port)
    if (Number.isInteger(port) && port >= 1 && port <= 65535) out.port = port
  }
  if (typeof value.version === 'string' && value.version.trim()) {
    out.version = value.version.trim().toLowerCase()
  }
  if (typeof value.balanceCommand === 'string' && value.balanceCommand.trim()) {
    out.balanceCommand = value.balanceCommand.trim()
  }
  if (value.edition === 'java' || value.edition === 'bedrock') out.edition = value.edition
  if (value.bedrockOffline !== undefined && value.bedrockOffline !== null) {
    out.bedrockOffline = value.bedrockOffline === true || value.bedrockOffline === 'true'
  }
  return Object.keys(out).length ? out : null
}

function blankProxy() {
  return {
    enabled: false,
    egress: null,
    external: false,
    provider: null,
    exitIp: null,
    checkedAt: null,
  }
}

/**
 * One proxy exit belongs to one identity at a time. The map is persisted next
 * to the users so two browsers cannot reserve the same exit, even across a
 * restart. Shape: { "0": { userId: "web-...", at: 123 }, ... }.
 */
function sanitizeProxyClaims(value) {
  const out = {}
  if (!value || typeof value !== 'object') return out
  for (const [rawIndex, claim] of Object.entries(value)) {
    const index = Number(rawIndex)
    if (!Number.isInteger(index) || index < 0 || index >= 32) continue
    if (!claim || typeof claim !== 'object' || !claim.userId) continue
    out[String(index)] = {
      userId: String(claim.userId),
      at: Number(claim.at) || nowMs(),
    }
  }
  return out
}

/**
 * The WARP proxy setting for one account. `egress` is the index of the local
 * SOCKS5 listener; `exitIp` is the last address Cloudflare reported for it,
 * kept so the dashboard can show it without a new request.
 */
function sanitizeAccountProxy(value) {
  const out = blankProxy()
  if (!value || typeof value !== 'object') return out
  out.enabled = value.enabled === true || value.enabled === 'true'
  // `null` means direct on purpose: Number(null) would silently become proxy 0.
  if (value.egress !== null && value.egress !== undefined && value.egress !== '') {
    const egress = Number(value.egress)
    // Local WARP claims are limited to 32; the authenticated provider pool is
    // larger and is stored on the same account setting without a claim. Only an
    // explicitly external setting may use an index above the local range.
    const limit = value.external === true ? 1024 : 32
    if (Number.isInteger(egress) && egress >= 0 && egress < limit) out.egress = egress
  }
  out.external = value.external === true
  out.provider = value.provider === 'webshare' ? 'webshare' : null
  if (typeof value.exitIp === 'string') out.exitIp = clampText(value.exitIp, 64) || null
  const checkedAt = Number(value.checkedAt)
  if (Number.isFinite(checkedAt) && checkedAt > 0) out.checkedAt = Math.trunc(checkedAt)
  return out
}

function sanitizeSettings(patch, base) {  const out = { ...base }

  if (patch.host !== undefined) {
    const host = String(patch.host).trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9.\-_]{0,252}[a-z0-9]$/.test(host) || host.length < 2) {
      throw new Error('that server address does not look valid')
    }
    out.host = host
  }

  if (patch.port !== undefined && patch.port !== null) {
    const port = Number(patch.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('port must be 1-65535')
    out.port = port
  }

  if (patch.version !== undefined && patch.version !== null) {
    const version = String(patch.version).trim().toLowerCase()
    if (/^(auto|detect|default)$/.test(version)) {
      out.version = 'auto'
    } else if (/^[0-9]+(\.[0-9]+){1,2}$/.test(version)) {
      out.version = version
    } else {
      throw new Error('version should look like 1.21.11, or say auto')
    }
  }

  if (patch.balanceCommand !== undefined && patch.balanceCommand !== null) {
    const command = String(patch.balanceCommand).trim()
    if (!command || command.length > 64) throw new Error('balance command must be 1-64 characters')
    if (/[\r\n]/.test(command)) throw new Error('balance command cannot contain newlines')
    out.balanceCommand = command.startsWith('/') ? command : `/${command}`
  }

  if (patch.edition !== undefined && patch.edition !== null) {
    const edition = String(patch.edition).trim().toLowerCase()
    if (edition !== 'java' && edition !== 'bedrock') {
      throw new Error('edition must be java or bedrock')
    }
    out.edition = edition
  }

  if (patch.bedrockOffline !== undefined && patch.bedrockOffline !== null) {
    out.bedrockOffline = patch.bedrockOffline === true || patch.bedrockOffline === 'true'
  }

  if (patch.webhookUrl !== undefined) {
    out.webhookUrl = normalizeWebhookUrl(patch.webhookUrl)
  }

  out.alerts = sanitizeAlerts(patch.alerts, out.alerts)

  return out
}

class Store {
  constructor(options = {}) {
    this.file = options.file || config.USERS_FILE
    this.config = options.config || config
    this.codeFactory = options.codeFactory || generateCode
    this.data = this._blankData()
    this._timer = null
    this._dirty = false
    this.load()
  }

  _blankData() {
    return { version: VERSION, users: {}, keys: {}, panel: null, proxyClaims: {} }
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------
  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && parsed.users && typeof parsed.users === 'object') {
        this.data = {
          version: VERSION,
          users: parsed.users,
          keys: parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {},
          panel: parsed.panel || null,
          proxyClaims: sanitizeProxyClaims(parsed.proxyClaims),
        }
        for (const user of Object.values(this.data.users)) this._migrate(user)
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // keep the broken file instead of silently throwing away real data
        try {
          fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`)
        } catch (_) { /* best effort */ }
        console.warn(`[store] could not read ${this.file}: ${err.message} - starting fresh`)
      }
      this.data = this._blankData()
    }
  }

  save() {
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
    this._dirty = false
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    fs.renameSync(tmp, this.file)
  }

  /** debounced write - at most one write every 250 ms. */
  saveSoon() {
    this._dirty = true
    if (this._timer) return
    this._timer = setTimeout(() => {
      this._timer = null
      if (!this._dirty) return
      try {
        this.save()
      } catch (err) {
        console.warn(`[store] save failed: ${err.message}`)
      }
    }, 250)
    if (typeof this._timer.unref === 'function') this._timer.unref()
  }

  flush() {
    if (this._dirty || this._timer) this.save()
  }

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------
  _defaultSettings() {
    return {
      host: this.config.MC_HOST,
      port: this.config.MC_PORT,
      version: this.config.MC_VERSION,
      // `java` keeps every existing account on mineflayer. `bedrock` connects
      // the same account through bedrock-protocol instead.
      edition: 'java',
      // Bedrock servers that do not use Xbox Live (offline mode).
      bedrockOffline: false,
      balanceCommand: this.config.BALANCE_COMMAND,
      /** customer's own Discord channel webhook; empty disables alerts */
      webhookUrl: '',
      alerts: sanitizeAlerts(),
    }
  }

  _blankUser(id) {
    return {
      discordId: String(id),
      whitelist: null,
      blacklist: null,
      settings: this._defaultSettings(),
      accounts: [],
      macros: blankMacros(),
      customMacros: [],
      createdAt: nowMs(),
    }
  }

  /**
   * Bring a record from any older shape up to VERSION 3:
   *  - v2 stored one `minecraft` link, flat `stats` and a flat `autostart`
   *  - v1 was the same without keys/panel
   */
  _migrate(user) {
    if (!user || typeof user !== 'object') return user

    if (!Array.isArray(user.accounts)) {
      const legacy = user.minecraft && typeof user.minecraft === 'object' ? user.minecraft : {}
      const accounts = []
      if (legacy.username) {
        accounts.push({
          authKey: `user-${user.discordId}`,
          username: legacy.username,
          uuid: legacy.uuid || null,
          linkedAt: legacy.linkedAt || null,
          autostart: !!user.autostart,
          stats: { ...blankStats(), ...(user.stats || {}) },
        })
      }
      user.accounts = accounts
      delete user.minecraft
      delete user.stats
      delete user.autostart
    }

    const storedSettings = { ...this._defaultSettings(), ...(user.settings || {}) }
    if (storedSettings.webhookUrl) {
      try {
        storedSettings.webhookUrl = normalizeWebhookUrl(storedSettings.webhookUrl)
      } catch (_) {
        // A hand-edited or old bad URL must never stop users.json from loading.
        storedSettings.webhookUrl = ''
      }
    }
    storedSettings.alerts = sanitizeAlerts(storedSettings.alerts)
    user.settings = sanitizeSettings({}, storedSettings)
    user.macros = normalizeMacros(user.macros)
    user.customMacros = normalizeCustomMacroList(user.customMacros)
    user.accounts = (user.accounts || [])
      .filter((account) => account && account.authKey)
      .map((account) => ({
        authKey: String(account.authKey),
        username: account.username || null,
        uuid: account.uuid || null,
        linkedAt: account.linkedAt || null,
        autostart: !!account.autostart,
        // a Bedrock sub-account points at the Java account it was created from
        // and shares that account's Microsoft sign-in cache
        parentAuthKey: account.parentAuthKey ? String(account.parentAuthKey) : null,
        // web dashboard only: a private display name, never sent to the game
        label: clampText(account.label, 40) || null,
        // optional per-account server override (host/port/version/balance
        // command); accounts without one follow the shared user settings
        server: sanitizeAccountOverrides(account.server),
        // route only this account through a local WARP egress
        proxy: sanitizeAccountProxy(account.proxy),
        // older versions kept one global toggle set. it carries over to the
        // accounts that already existed; accounts linked later start clean.
        macros: normalizeMacros(account.macros === undefined ? user.macros : account.macros),
        stats: { ...blankStats(), ...(account.stats || {}) },
      }))

    if (user.whitelist) {
      user.whitelist.note = clampText(user.whitelist.note, 200)
      if (Array.isArray(user.whitelist.grants)) {
        // Stacked keys may add up past the per-key limit, so keep the cached
        // summary in step with the grants instead of clamping it to 10.
        const summary = this._summaryFromGrants(
          this._whitelistGrants(user.whitelist),
          nowMs()
        )
        user.whitelist.accounts = summary.accounts
        user.whitelist.expiresAt = summary.expiresAt
      } else {
        user.whitelist.accounts = clampAccounts(user.whitelist.accounts, this.config)
      }
    }
    if (user.blacklist && !user.blacklist.reason) user.blacklist.reason = 'no reason given'

    return user
  }

  /** read a user without creating one. */
  peek(id) {
    const user = this.data.users[String(id)] || null
    return user ? this._migrate(user) : null
  }

  /** read a user, creating the record on first touch. */
  user(id) {
    const key = String(id)
    if (!this.data.users[key]) {
      this.data.users[key] = this._blankUser(key)
      this.saveSoon()
    }
    return this._migrate(this.data.users[key])
  }

  settings(id) {
    return this.user(id).settings
  }

  /** a fully merged copy that is never written back (safe for lookups). */
  preview(id) {
    const key = String(id)
    const base = this._blankUser(key)
    const stored = this.data.users[key]
    if (!stored) return base
    const merged = this._migrate(stored)
    return {
      ...base,
      ...merged,
      settings: { ...base.settings, ...(merged.settings || {}) },
      accounts: (merged.accounts || []).map((account) => ({
        ...account,
        stats: { ...blankStats(), ...(account.stats || {}) },
      })),
    }
  }

  updateSettings(id, patch) {
    const user = this.user(id)
    user.settings = sanitizeSettings(patch, user.settings)
    this.saveSoon()
    return user.settings
  }

  /**
   * The settings one account actually connects with: the shared user settings
   * with that account's own overrides on top.
   */
  accountSettings(id, ref) {
    const user = this.user(id)
    const account = this.account(id, ref)
    if (!account) return { ...user.settings }
    return { ...user.settings, ...(account.server || {}) }
  }

  /**
   * Save per-account server settings. Only the fields present in `patch` are
   * pinned to this account; the rest keep following the shared settings.
   * @returns {object|null} the resolved settings, or null for an unknown account
   */
  setAccountSettings(id, ref, patch) {
    // Resolve against the current effective settings first: the accessors
    // rebuild account objects, so fetch the record to mutate afterwards.
    const resolved = sanitizeSettings(patch, this.accountSettings(id, ref))
    const account = this.account(id, ref)
    if (!account) return null
    const next = { ...(account.server || {}) }
    for (const key of ['host', 'port', 'version', 'balanceCommand', 'edition', 'bedrockOffline']) {
      if (patch[key] !== undefined && patch[key] !== null) next[key] = resolved[key]
    }
    // A Bedrock child must stay Bedrock; otherwise it would try to sign in as a
    // Java account with tokens that belong to the parent.
    if (account.parentAuthKey) next.edition = 'bedrock'
    account.server = Object.keys(next).length ? next : null
    this.saveSoon()
    return { ...resolved, ...(account.parentAuthKey ? { edition: 'bedrock' } : {}) }
  }

  /** drop a custom server so the account follows the shared settings again. */
  clearAccountSettings(id, ref) {
    const account = this.account(id, ref)
    if (!account) return null
    account.server = account.parentAuthKey
      ? { edition: 'bedrock', port: DEFAULT_BEDROCK_PORT }
      : null
    this.saveSoon()
    return { ...this.user(id).settings }
  }

  // -------------------------------------------------------------------------
  // Macros
  // -------------------------------------------------------------------------
  /**
   * The union of every account's toggles. Kept for the stats/DM previews and
   * for backwards compatibility; a macro is actually stored per account.
   */
  macros(id) {
    const out = blankMacros()
    const accounts = this.accounts(id)
    // A user with no linked account can still carry the legacy user-level
    // toggles (that is what `/auth` used to set before macros were per account).
    if (!accounts.length) return normalizeMacros(this.user(id).macros)
    for (const account of accounts) {
      const state = account.macros || {}
      for (const key of Object.keys(out)) out[key] = out[key] || !!state[key]
    }
    return out
  }

  /**
   * One account's macro toggles, always the full known set.
   * @returns {object|null} null when the account is not linked
   */
  accountMacros(id, ref) {
    const account = this.account(id, ref)
    if (!account) return null
    if (!account.macros) account.macros = blankMacros()
    return account.macros
  }

  /**
   * Flip one macro toggle for one account.
   * @returns {object|null} the account's new toggles, or null when unknown
   */
  setAccountMacro(id, ref, key, enabled) {
    const account = this.account(id, ref)
    if (!account) return null
    if (!account.macros) account.macros = blankMacros()
    if (!Object.prototype.hasOwnProperty.call(account.macros, key)) return null
    account.macros[key] = !!enabled
    this.saveSoon()
    return account.macros
  }

  /**
   * flip one macro toggle on every linked account. Kept for the slash-command
   * helpers; the panel sets one account at a time.
   * @returns {object|null} the new aggregate toggles, or null for an unknown macro
   */
  setMacro(id, key, enabled) {
    const accounts = this.accounts(id)
    if (!accounts.length) {
      const user = this.user(id)
      if (!Object.prototype.hasOwnProperty.call(user.macros, key)) return null
      user.macros[key] = !!enabled
      this.saveSoon()
      return user.macros
    }

    let known = false
    for (const account of accounts) {
      if (this.setAccountMacro(id, account.authKey, key, enabled) !== null) known = true
    }
    return known ? this.macros(id) : null
  }

  // -------------------------------------------------------------------------
  // Custom macros (the website's macro studio)
  // -------------------------------------------------------------------------
  /** Every saved visual macro for one user, in creation order. */
  customMacros(id) {
    return normalizeCustomMacroList(this.user(id).customMacros)
  }

  customMacro(id, macroId) {
    return this.customMacros(id).find((macro) => macro.id === String(macroId)) || null
  }

  /**
   * How many custom macros this user's active plan allows. `Infinity` means
   * unlimited (Business and legacy full-access grants); 0 means no access.
   */
  customMacroLimit(id, now = nowMs()) {
    const plan = this.accessView(id, now).plan
    return plan ? plan.macros : 0
  }

  /**
   * Create or replace one custom macro.
   * @param {{limit?: number}} options `limit` is the plan's macro allowance;
   *   the store's hard storage cap still applies.
   * @returns {object|null} the saved macro, or null for an unknown update/limit
   */
  saveCustomMacro(id, raw, options = {}) {
    if (!raw || typeof raw !== 'object') return null
    const user = this.user(id)
    const list = normalizeCustomMacroList(user.customMacros)
    const wantedId = raw.id === undefined || raw.id === null ? null : String(raw.id)
    const index = wantedId ? list.findIndex((macro) => macro.id === wantedId) : -1
    const requested = Number(options.limit)
    const ceiling = Math.min(
      Number.isFinite(requested) ? Math.max(0, Math.trunc(requested)) : MAX_CUSTOM_MACROS,
      MAX_CUSTOM_MACROS
    )

    // An update must name a macro this user already owns; a new macro must fit
    // the plan allowance and the hard storage cap.
    if (wantedId && index < 0) return null
    if (index < 0 && list.length >= ceiling) return null

    const macro = normalizeCustomMacro(raw, { now: nowMs() })
    if (!macro) return null

    if (index >= 0) {
      macro.createdAt = list[index].createdAt || macro.createdAt
      macro.updatedAt = nowMs()
      list[index] = macro
    } else {
      list.push(macro)
    }

    user.customMacros = list
    this.saveSoon()
    return macro
  }

  /** @returns {boolean} whether a macro was removed */
  deleteCustomMacro(id, macroId) {
    const user = this.user(id)
    const list = normalizeCustomMacroList(user.customMacros)
    const next = list.filter((macro) => macro.id !== String(macroId))
    if (next.length === list.length) return false
    user.customMacros = next
    this.saveSoon()
    return true
  }

  /** Flip a saved macro on or off without touching its script. */
  setCustomMacroEnabled(id, macroId, enabled) {
    const user = this.user(id)
    const list = normalizeCustomMacroList(user.customMacros)
    const macro = list.find((entry) => entry.id === String(macroId))
    if (!macro) return null
    macro.enabled = !!enabled
    macro.updatedAt = nowMs()
    user.customMacros = list
    this.saveSoon()
    return macro
  }

  // -------------------------------------------------------------------------
  // Access lists
  // -------------------------------------------------------------------------
  /**
   * @param {{by: string, durationMs?: number, accounts?: number, note?: string, now?: number}} options
   */
  whitelist(id, options = {}) {
    const now = options.now || nowMs()
    const durationMs =
      options.durationMs === undefined ? this.config.DEFAULT_WHITELIST_MS : options.durationMs
    const user = this.user(id)
    user.whitelist = {
      addedBy: String(options.by || 'unknown'),
      addedAt: now,
      expiresAt: durationMs === 0 ? null : now + durationMs,
      accounts: clampAccounts(options.accounts, this.config),
      note: clampText(options.note, 200),
    }
    // a whitelist overrides a blacklist on purpose, so clear it explicitly
    user.blacklist = null
    this.saveSoon()
    return user.whitelist
  }

  unwhitelist(id) {
    const user = this.user(id)
    const had = !!user.whitelist
    user.whitelist = null
    this.saveSoon()
    return had
  }

  /**
   * @param {{by: string, reason?: string, durationMs?: number, now?: number}} options
   */
  blacklist(id, options = {}) {
    const now = options.now || nowMs()
    const durationMs =
      options.durationMs === undefined || options.durationMs === null ? 0 : options.durationMs
    const user = this.user(id)
    user.blacklist = {
      addedBy: String(options.by || 'unknown'),
      addedAt: now,
      expiresAt: durationMs === 0 ? null : now + durationMs,
      reason: clampText(options.reason, 200) || 'no reason given',
    }
    user.whitelist = null
    this.saveSoon()
    return user.blacklist
  }

  unblacklist(id) {
    const user = this.user(id)
    const had = !!user.blacklist
    user.blacklist = null
    this.saveSoon()
    return had
  }

  /**
   * The per-key grants behind a whitelist. Older data (and manual whitelists)
   * have a single implicit grant, so every caller can work with one shape.
   * @param {object|null} entry
   * @returns {Array<{code: string|null, accounts: number, addedAt: number|null,
   *                  expiresAt: number|null, note: string}>}
   */
  _whitelistGrants(entry) {
    if (!entry) return []
    const stored = Array.isArray(entry.grants) ? entry.grants : []
    const grants = []
    for (const grant of stored) {
      if (!grant) continue
      const accounts = Number(grant.accounts)
      grants.push({
        code: grant.code ? String(grant.code) : null,
        accounts: Number.isFinite(accounts) ? Math.max(1, Math.trunc(accounts)) : 1,
        plan: plans.normalizePlan(grant.plan),
        addedAt: Number(grant.addedAt) || null,
        expiresAt:
          grant.expiresAt === null || grant.expiresAt === undefined
            ? null
            : Number(grant.expiresAt),
        note: grant.note ? String(grant.note) : '',
      })
    }
    if (grants.length) return grants

    const by = String(entry.addedBy || '')
    const accounts = Number(entry.accounts)
    return [
      {
        code: by.startsWith('key:') ? by.slice(4) : null,
        accounts: Number.isFinite(accounts) ? Math.max(1, Math.trunc(accounts)) : 1,
        // A manual whitelist has no plan on purpose: it is full access.
        plan: plans.normalizePlan(entry.plan),
        addedAt: Number(entry.addedAt) || null,
        expiresAt:
          entry.expiresAt === null || entry.expiresAt === undefined
            ? null
            : Number(entry.expiresAt),
        note: entry.note ? String(entry.note) : '',
      },
    ]
  }

  /**
   * Sum the grants that are still active. A permanent grant keeps the whole
   * stack alive forever; otherwise the latest expiry is the one that counts.
   * @param {Array<object>} grants
   * @param {number} now
   */
  _summaryFromGrants(grants, now = nowMs()) {
    const active = grants.filter((grant) => isActive(grant, now))
    let accounts = 0
    let permanent = false
    let latest = null
    for (const grant of grants) {
      if (grant.expiresAt !== null && grant.expiresAt !== undefined) {
        latest = latest === null ? grant.expiresAt : Math.max(latest, grant.expiresAt)
      }
    }
    for (const grant of active) {
      accounts += Math.max(1, Math.trunc(Number(grant.accounts) || 1))
      if (grant.expiresAt === null || grant.expiresAt === undefined) permanent = true
    }
    return {
      active: active.length > 0,
      activeGrants: active,
      accounts: clampTotalAccounts(accounts, this.config),
      expiresAt: active.length === 0 ? latest : permanent ? null : latest,
    }
  }

  /**
   * @returns {{whitelist: {active: boolean, expired: boolean, entry: object|null,
   *            grants: Array<object>, accounts: number, expiresAt: number|null,
   *            plan: object|null},
   *            plan: object|null,
   *            blacklist: {active: boolean, expired: boolean, entry: object|null}}}
   */
  accessView(id, now = nowMs()) {
    const user = this.peek(id)
    const whitelist = user?.whitelist || null
    const blacklist = user?.blacklist || null
    const grants = this._whitelistGrants(whitelist)
    const summary = this._summaryFromGrants(grants, now)
    // A grant without a plan is a legacy/manual grant and still means full
    // access. Otherwise every active grant adds its perks to the stack: slots
    // are summed below and macros/proxies are combined by `plans.combinedPlan`.
    const plan = summary.active
      ? summary.activeGrants.some((grant) => !grant.plan)
        ? plans.LEGACY
        : plans.combinedPlan(summary.activeGrants.map((grant) => grant.plan))
      : null
    return {
      whitelist: {
        entry: whitelist,
        grants: grants.map((grant) => ({ ...grant, active: isActive(grant, now) })),
        accounts: summary.accounts,
        expiresAt: summary.expiresAt,
        plan,
        active: !!whitelist && summary.active,
        expired: !!whitelist && !summary.active,
      },
      plan,
      blacklist: {
        entry: blacklist,
        active: isActive(blacklist, now),
        expired: !!blacklist && !isActive(blacklist, now),
      },
    }
  }

  /** how many accounts this user may link right now (0 = no whitelist access). */
  allowedAccounts(id, now = nowMs()) {
    const view = this.accessView(id, now)
    if (view.blacklist.active) return 0
    if (view.whitelist.active) {
      return clampTotalAccounts(view.whitelist.accounts, this.config)
    }
    return 0
  }

  /**
   * Drop expired grants (and whole expired entries).
   * @returns {{unwhitelisted: string[], unblacklisted: string[], prunedGrants: string[]}}
   */
  pruneExpired(now = nowMs()) {
    const unwhitelisted = []
    const unblacklisted = []
    const prunedGrants = []

    for (const [id, user] of Object.entries(this.data.users)) {
      if (user.whitelist) {
        const grants = this._whitelistGrants(user.whitelist)
        const active = grants.filter((grant) => isActive(grant, now))
        if (!active.length) {
          user.whitelist = null
          unwhitelisted.push(id)
        } else if (Array.isArray(user.whitelist.grants) && active.length !== grants.length) {
          // One key ran out while another still pays for the account. Keep the
          // access, drop only the dead grant and lower the account allowance.
          const summary = this._summaryFromGrants(active, now)
          user.whitelist.grants = active
          user.whitelist.accounts = summary.accounts
          user.whitelist.expiresAt = summary.expiresAt
          prunedGrants.push(id)
        }
      }
      if (user.blacklist && !isActive(user.blacklist, now)) {
        user.blacklist = null
        unblacklisted.push(id)
      }
    }

    if (unwhitelisted.length || unblacklisted.length || prunedGrants.length) this.saveSoon()
    return { unwhitelisted, unblacklisted, prunedGrants }
  }

  // -------------------------------------------------------------------------
  // Minecraft accounts
  // -------------------------------------------------------------------------
  /** @returns {Array<object>} the live account records for one user */
  accounts(id) {
    return this.user(id).accounts
  }

  /** find one account by cache key or minecraft username (case-insensitive). */
  account(id, ref) {
    if (!ref) return null
    const wanted = String(ref).trim().toLowerCase()
    if (!wanted) return null
    const accounts = this.peek(id)?.accounts || []
    const byKey = accounts.find((account) => account.authKey.toLowerCase() === wanted)
    if (byKey) return byKey
    const named = accounts.filter(
      (account) => (account.username || '').toLowerCase() === wanted
    )
    // A Bedrock child can share its parent's gamertag. Resolve the root first so
    // an existing username reference keeps pointing at the Java account.
    return named.find((account) => !account.parentAuthKey) || named[0] || null
  }

  /** the next unused cache key for this user. */
  nextAuthKey(id) {
    const key = String(id)
    const accounts = this.peek(key)?.accounts || []
    if (!accounts.length) return `user-${key}`
    const used = new Set(accounts.map((account) => account.authKey))
    let n = accounts.length + 1
    while (used.has(`user-${key}-${n}`)) n++
    return `user-${key}-${n}`
  }

  /**
   * Move one account onto another cache key.
   *
   * A re-link signs in under a fresh key. When the old key no longer holds a
   * Microsoft sign-in, the tokens that just arrived are the only working ones,
   * so the account has to follow them - otherwise every start asks Microsoft
   * for a device code that nobody can see.
   *
   * Bedrock children point at their parent by key, so they move too.
   *
   * @returns {object|null} the moved account, or null when it cannot move
   */
  rekeyAccount(id, fromKey, toKey) {
    const user = this.user(id)
    const from = String(fromKey || '')
    const to = String(toKey || '')
    if (!from || !to || from === to) return null
    const account = user.accounts.find((entry) => entry.authKey === from)
    if (!account) return null
    // never merge two rows onto one key
    if (user.accounts.some((entry) => entry.authKey === to)) return null
    account.authKey = to
    for (const child of user.accounts) {
      if (child.parentAuthKey === from) child.parentAuthKey = to
    }
    this.saveSoon()
    return account
  }

  /**
   * Link a new account. Re-signing in with an account that is already linked
   * refreshes it instead of adding a duplicate.
   * @returns {{account: object, added: boolean}}
   */
  addAccount(id, authKey, profile) {
    const user = this.user(id)
    const username = profile.username || null
    const key = authKey ? String(authKey) : null

    // Re-signing in with the same cache key refreshes that record in place.
    const byKey = key
      ? user.accounts.find(
          (account) => account.authKey === key && !account.parentAuthKey
        )
      : null
    if (byKey) {
      if (username) byKey.username = username
      byKey.uuid = profile.uuid || byKey.uuid || null
      byKey.linkedAt = nowMs()
      this.saveSoon()
      return { account: byKey, added: false }
    }

    // A username identifies one Microsoft account, so only root accounts are
    // candidates. Bedrock children share the parent's sign-in but are separate
    // Minecraft accounts and must never be refreshed by a Java link.
    const existing = username
      ? user.accounts.find(
          (account) =>
            !account.parentAuthKey &&
            (account.username || '').toLowerCase() === String(username).toLowerCase()
        )
      : null

    if (existing) {
      existing.username = username
      existing.uuid = profile.uuid || existing.uuid || null
      existing.linkedAt = nowMs()
      this.saveSoon()
      return { account: existing, added: false }
    }

    const account = {
      authKey: authKey || this.nextAuthKey(id),
      username,
      uuid: profile.uuid || null,
      linkedAt: nowMs(),
      autostart: false,
      label: null,
      server: null,
      proxy: blankProxy(),
      macros: blankMacros(),
      stats: blankStats(),
      parentAuthKey: null,
    }
    user.accounts.push(account)
    this.saveSoon()
    return { account, added: true }
  }

  /**
   * Create the Bedrock Edition sub-account of one Java account.
   *
   * It shares the parent's Microsoft sign-in cache (so there is no second
   * device code) but is a separate Minecraft account with its own macros,
   * stats and slot. Creating one never consumes another plan allowance.
   *
   * @returns {{ok: boolean, account?: object, added?: boolean, reason?: string}}
   */
  addBedrockAccount(id, parentRef) {
    const user = this.user(id)
    const parent = this.account(id, parentRef)
    if (!parent) return { ok: false, reason: 'that account is not linked' }
    if (parent.parentAuthKey) {
      return { ok: false, reason: 'that account is already a Bedrock account' }
    }

    const existing = user.accounts.find(
      (account) => account.parentAuthKey === parent.authKey
    )
    if (existing) return { ok: true, account: existing, added: false }

    const account = {
      authKey: this.nextAuthKey(id),
      username: parent.username || null,
      uuid: null,
      linkedAt: nowMs(),
      autostart: false,
      label: null,
      // Bedrock is RakNet over UDP: the TCP proxy exits cannot carry it, so the
      // child pins its edition and starts on the Bedrock default port.
      server: { edition: 'bedrock', port: DEFAULT_BEDROCK_PORT },
      proxy: blankProxy(),
      macros: blankMacros(),
      stats: blankStats(),
      parentAuthKey: parent.authKey,
    }
    user.accounts.push(account)
    this.saveSoon()
    return { ok: true, account, added: true }
  }

  /** every Bedrock sub-account created from one Java account. */
  bedrockChildren(id, parentRef) {
    const parent = this.account(id, parentRef)
    if (!parent || parent.parentAuthKey) return []
    return this.accounts(id).filter(
      (account) => account.parentAuthKey === parent.authKey
    )
  }

  /** linked accounts that own a Microsoft sign-in (Bedrock children excluded). */
  rootAccounts(id) {
    return this.accounts(id).filter((account) => !account.parentAuthKey)
  }

  /** @returns {object|null} the removed account (and its Bedrock children) */
  removeAccount(id, ref) {
    const user = this.user(id)
    const account = this.account(id, ref)
    if (!account) {
      // last one by name/key, or nothing
      return null
    }
    const keys = new Set([account.authKey])
    if (!account.parentAuthKey) {
      // A Bedrock child is meaningless without its Java parent, so unlinking
      // the parent removes the whole pair in one write.
      for (const entry of user.accounts) {
        if (entry.parentAuthKey === account.authKey) keys.add(entry.authKey)
      }
    }
    user.accounts = user.accounts.filter((entry) => !keys.has(entry.authKey))
    this.saveSoon()
    return account
  }

  clearAccounts(id) {
    const user = this.user(id)
    const removed = user.accounts.slice()
    user.accounts = []
    this.saveSoon()
    return removed
  }

  setAccountAutostart(id, ref, value) {
    const account = this.account(id, ref)
    if (!account) return false
    account.autostart = !!value
    this.saveSoon()
    return account.autostart
  }

  /**
   * Turn the proxy on/off for one account. The egress index and the last exit
   * IP are stored next to the toggle.
   * @returns {object|null} the saved proxy settings
   */
  setAccountProxy(id, ref, patch) {
    const account = this.account(id, ref)
    if (!account) return null
    account.proxy = sanitizeAccountProxy({ ...(account.proxy || {}), ...(patch || {}) })
    this.saveSoon()
    return account.proxy
  }

  // -------------------------------------------------------------------------
  // Exclusive proxy exits
  // -------------------------------------------------------------------------
  /** every claim, keyed by egress index. */
  proxyClaims() {
    if (!this.data.proxyClaims || typeof this.data.proxyClaims !== 'object') {
      this.data.proxyClaims = {}
    }
    return this.data.proxyClaims
  }

  /** the identity that owns one exit, or null when it is still free. */
  proxyOwner(index) {
    const claim = this.proxyClaims()[String(Number(index))]
    return claim && claim.userId ? String(claim.userId) : null
  }

  /** exits reserved by one identity, lowest index first. */
  proxyClaimsFor(id) {
    const owner = String(id)
    return Object.entries(this.proxyClaims())
      .filter(([, claim]) => claim && String(claim.userId) === owner)
      .map(([index]) => Number(index))
      .filter((index) => Number.isInteger(index))
      .sort((a, b) => a - b)
  }

  /**
   * Reserve one exit for an identity. A second identity is refused, which is
   * what keeps every customer on a different exit IP.
   * @returns {{ok: boolean, reason?: string, index?: number}}
   */
  claimProxy(index, id) {
    const value = Number(index)
    if (!Number.isInteger(value) || value < 0) {
      return { ok: false, reason: 'unknown proxy' }
    }
    const owner = this.proxyOwner(value)
    if (owner && owner !== String(id)) {
      return { ok: false, reason: 'that proxy is already assigned to another account' }
    }
    if (!owner) {
      this.proxyClaims()[String(value)] = { userId: String(id), at: nowMs() }
      this.saveSoon()
    }
    return { ok: true, index: value }
  }

  /** drop one reservation, but only when this identity owns it. */
  releaseProxy(index, id) {
    const key = String(Number(index))
    const claim = this.proxyClaims()[key]
    if (!claim || String(claim.userId) !== String(id)) return false
    delete this.proxyClaims()[key]
    this.saveSoon()
    return true
  }

  /** drop every reservation held by one identity (expired plan, revoke). */
  releaseProxies(id) {
    const owner = String(id)
    let removed = 0
    for (const [index, claim] of Object.entries(this.proxyClaims())) {
      if (claim && String(claim.userId) === owner) {
        delete this.proxyClaims()[index]
        removed++
      }
    }
    if (removed) this.saveSoon()
    return removed
  }

  /**
   * A private display name for the web dashboard ("Primary account").
   * The bot itself never uses it; it only changes what the site shows.
   * @returns {object|null} the updated account
   */
  setAccountLabel(id, ref, label) {
    const account = this.account(id, ref)
    if (!account) return null
    account.label = clampText(label, 40) || null
    this.saveSoon()
    return account
  }

  updateAccountStats(id, ref, patch) {
    const account = this.account(id, ref)
    if (!account) return null
    Object.assign(account.stats, patch)
    this.saveSoon()
    return account.stats
  }

  addStat(id, ref, stat, delta) {
    const account = this.account(id, ref)
    if (!account) return 0
    account.stats[stat] = (Number(account.stats[stat]) || 0) + delta
    this.saveSoon()
    return account.stats[stat]
  }

  recordBalance(id, ref, value) {
    // Raw server replies are stored as text; older numeric balances stay
    // numbers so both formats can be displayed.
    const stored = typeof value === 'string' ? clampText(value, 300) : value
    return this.updateAccountStats(id, ref, { lastBalance: stored, lastBalanceAt: nowMs() })
  }

  recordKick(id, ref, reason) {
    return this.updateAccountStats(id, ref, {
      lastKick: clampText(reason, 300) || 'unknown reason',
      lastKickAt: nowMs(),
    })
  }

  // -------------------------------------------------------------------------
  // Redeem keys
  // -------------------------------------------------------------------------
  keys() {
    return Object.values(this.data.keys)
  }

  key(code) {
    const normalized = normalizeCode(code)
    if (!normalized) return null
    return this.data.keys[normalized] || null
  }

  /**
   * The Discord account a license key belongs to, if any. New keys have no
   * owner until somebody redeems one; legacy keys may still carry an ownerId
   * from an older build.
   * @returns {string|null}
   */
  keyOwner(code) {
    const key = this.key(code)
    if (!key) return null
    return key.ownerId || key.claimedBy || null
  }

  /**
   * @param {{by: string, durationMs?: number, accounts?: number, plan?: string,
   *          note?: string, now?: number, code?: string}} options
   *   Keys are never tied to a Discord account. The first person who redeems
   *   one on the website claims it, which keeps username/password accounts and
   *   Discord accounts completely separate.
   *
   *   `plan` sets the perks and the default account count. Passing `accounts`
   *   overrides only the count, so Business + 3 accounts is a valid key. A key
   *   without a plan is a legacy key with full access.
   */
  createKey(options = {}) {
    const now = options.now || nowMs()
    const durationMs =
      options.durationMs === undefined ? this.config.DEFAULT_WHITELIST_MS : options.durationMs
    const planId = plans.normalizePlan(options.plan)
    if (options.plan !== undefined && options.plan !== null && !planId) {
      throw new Error('unknown plan')
    }
    const plan = planId ? plans.getPlan(planId) : null
    const accountDefault = plan ? plan.accounts : this.config.DEFAULT_ACCOUNTS_PER_USER

    let code = normalizeCode(options.code) || normalizeCode(this.codeFactory())
    let guard = 0
    while (this.data.keys[code] && guard++ < 100) {
      if (options.code) throw new Error('that key already exists')
      code = normalizeCode(this.codeFactory())
    }
    if (!code) throw new Error('could not generate a key code')
    if (this.data.keys[code]) throw new Error('could not generate a unique key')

    const entry = {
      code,
      createdBy: String(options.by || 'unknown'),
      createdAt: now,
      durationMs,
      // An explicit account count overrides the plan default; the plan perks
      // stay exactly what the plan says.
      accounts: clampAccounts(
        options.accounts === undefined || options.accounts === null
          ? accountDefault
          : options.accounts,
        this.config
      ),
      plan: planId,
      note: clampText(options.note, 200),
      // Only legacy keys created by an older build still carry an owner.
      // New keys are never pre-linked to a Discord account.
      ownerId: null,
      ownerName: null,
      claimedBy: null,
      claimedAt: null,
      revoked: false,
    }
    this.data.keys[code] = entry
    this.saveSoon()
    return entry
  }

  /**
   * Turn a key into (or add it to) a whitelist for one user.
   *
   * Keys stack: redeeming another key appends its accounts and its own expiry,
   * so only the grants that ran out disappear later. Manual whitelists are not
   * key-based, so redeeming a key there replaces the manual entry.
   * @returns {{ok: boolean, reason?: string, key?: object, whitelist?: object}}
   */
  claimKey(code, userId, options = {}) {
    const now = options.now || nowMs()
    const key = this.key(code)
    if (!key) return { ok: false, reason: 'that key does not exist' }
    if (key.revoked) return { ok: false, reason: 'that key was revoked' }
    if (key.claimedBy) return { ok: false, reason: 'that key was already used' }
    // A legacy key may still carry an ownerId from an older build. It is only
    // shown in /key list now: redemption never links anybody to Discord, so
    // the first person who enters the code claims it.

    const view = this.accessView(userId, now)
    if (view.blacklist.active) return { ok: false, reason: 'you are blacklisted from the bot' }

    const user = this.user(userId)
    const existing = user.whitelist
    const keyBased =
      !!existing &&
      (Array.isArray(existing.grants) || String(existing.addedBy || '').startsWith('key:'))
    const kept = keyBased
      ? this._whitelistGrants(existing).filter((grant) => isActive(grant, now))
      : []

    const durationMs =
      key.durationMs === undefined || key.durationMs === null
        ? this.config.DEFAULT_WHITELIST_MS
        : key.durationMs
    const planId = plans.normalizePlan(key.plan)
    const plan = planId ? plans.getPlan(planId) : null
    const accounts =
      key.accounts === undefined || key.accounts === null
        ? plan
          ? plan.accounts
          : this.config.DEFAULT_ACCOUNTS_PER_USER
        : key.accounts
    const grant = {
      code: key.code,
      accounts: clampAccounts(accounts, this.config),
      plan: planId,
      addedAt: now,
      expiresAt: durationMs === 0 ? null : now + durationMs,
      note: clampText(key.note, 200),
    }

    key.claimedBy = String(userId)
    key.claimedAt = now
    const grants = [...kept, grant]
    const summary = this._summaryFromGrants(grants, now)
    user.whitelist = {
      addedBy: `key:${key.code}`,
      addedAt: now,
      expiresAt: summary.expiresAt,
      accounts: summary.accounts,
      note: grant.note || (existing && existing.note) || '',
      grants,
    }
    // a whitelist overrides a blacklist on purpose, so clear it explicitly
    user.blacklist = null
    this.saveSoon()
    return { ok: true, key, whitelist: user.whitelist, grant }
  }

  /**
   * Remove one key's grant from every account that redeemed it.
   * @param {string} code
   * @param {number} now
   * @param {{dryRun?: boolean}} options
   * @returns {string[]} affected user ids
   */
  _removeKeyGrants(code, now = nowMs(), options = {}) {
    const normalized = normalizeCode(code)
    if (!normalized) return []
    const affected = []
    for (const [id, user] of Object.entries(this.data.users)) {
      const entry = user.whitelist
      if (!entry) continue
      const grants = this._whitelistGrants(entry)
      if (!grants.some((grant) => grant.code === normalized)) continue
      affected.push(id)
      if (options.dryRun) continue

      const next = grants.filter((grant) => grant.code !== normalized)
      if (!next.length) {
        user.whitelist = null
        continue
      }
      const summary = this._summaryFromGrants(next, now)
      if (!summary.active) {
        user.whitelist = null
        continue
      }
      entry.grants = next
      entry.accounts = summary.accounts
      entry.expiresAt = summary.expiresAt
    }
    return affected
  }

  /**
   * Revoke a key and pull its grant from every account that redeemed it.
   * The returned key carries a non-enumerable `affected` list of user ids.
   */
  revokeKey(code) {
    const key = this.key(code)
    if (!key) return null
    key.revoked = true
    const affected = this._removeKeyGrants(key.code)
    this.saveSoon()
    Object.defineProperty(key, 'affected', {
      value: affected,
      enumerable: false,
      configurable: true,
    })
    return key
  }

  /**
   * Revoke every key except one. Used by `/key revokeall` and `admin.js`.
   * @param {string|null} exceptCode the code to keep
   * @param {{dryRun?: boolean, now?: number}} options
   * @returns {{except: string|null, kept: object|null, revoked: string[],
   *            alreadyRevoked: string[], affected: string[], total: number}}
   */
  revokeKeysExcept(exceptCode, options = {}) {
    const kept = exceptCode ? this.key(exceptCode) : null
    // A typo in the exception must never turn into "revoke everything".
    if (exceptCode && !kept) throw new Error('that key does not exist')
    const now = options.now || nowMs()
    const revoked = []
    const alreadyRevoked = []
    const affected = new Set()
    for (const key of this.keys()) {
      if (kept && key.code === kept.code) continue
      if (key.revoked) alreadyRevoked.push(key.code)
      else revoked.push(key.code)
      for (const id of this._removeKeyGrants(key.code, now, { dryRun: !!options.dryRun })) {
        affected.add(id)
      }
      if (!options.dryRun) key.revoked = true
    }
    if (!options.dryRun) this.saveSoon()
    return {
      except: kept ? kept.code : null,
      kept,
      revoked,
      alreadyRevoked,
      affected: [...affected],
      total: this.keys().length,
    }
  }

  deleteKey(code) {
    const normalized = normalizeCode(code)
    if (!this.data.keys[normalized]) return false
    delete this.data.keys[normalized]
    this.saveSoon()
    return true
  }

  // -------------------------------------------------------------------------
  // Panel pointer
  // -------------------------------------------------------------------------
  panel() {
    return this.data.panel || null
  }

  setPanel(panel) {
    this.data.panel = panel || null
    this.saveSoon()
    return this.data.panel
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------
  list() {
    return Object.values(this.data.users).map((user) => this._migrate(user))
  }

  /** every linked minecraft account in the whole bot. */
  allAccounts() {
    const out = []
    for (const user of this.list()) {
      for (const account of user.accounts) out.push({ userId: user.discordId, account })
    }
    return out
  }

  totalAccounts() {
    return this.allAccounts().length
  }

  /** active entries only, newest expiry last. */
  listWhitelisted(now = nowMs()) {
    return this.list()
      .filter((user) => isActive(user.whitelist, now))
      .sort((a, b) => {
        const ae = a.whitelist.expiresAt ?? Number.MAX_SAFE_INTEGER
        const be = b.whitelist.expiresAt ?? Number.MAX_SAFE_INTEGER
        return ae - be
      })
  }

  listBlacklisted(now = nowMs()) {
    return this.list().filter((user) => isActive(user.blacklist, now))
  }

  counts(now = nowMs()) {
    const users = this.list()
    return {
      users: users.length,
      whitelisted: users.filter((user) => isActive(user.whitelist, now)).length,
      blacklisted: users.filter((user) => isActive(user.blacklist, now)).length,
      linked: users.reduce(
        (sum, user) => sum + user.accounts.filter((account) => !!account.username).length,
        0
      ),
      keys: this.keys().filter((key) => !key.claimedBy && !key.revoked).length,
    }
  }
}

module.exports = {
  Store,
  isActive,
  sanitizeSettings,
  sanitizeAccountProxy,
  clampAccounts,
  blankStats,
  VERSION,
}
