'use strict'

/**
 * Auto cashout for the dev farm.
 *
 * Every saved Java account leaves AFK with `/spawn`, buys skeleton spawners
 * through the Hugo shop GUI, then sends `/tpa <main>` so the user can accept
 * the request on their main account and kill the alts. After the death and
 * automatic respawn the account types `/afk` again.
 *
 * The GUI is matched by item id/NBT/display text, never by a fixed slot. The
 * server is localised (the screenshots are German), so title strings are only
 * a fallback. The purchase loop ends when the server says the account is out
 * of stars, or when the safety cap is reached.
 */

const fs = require('fs')
const path = require('path')

const STARS_PER_SKELLY = 2500
const MAX_PURCHASES = 100
const MAIN_USERNAME_RE = /^[A-Za-z0-9_]{1,16}$/

function cleanMainUsername(value) {
  const name = String(value === null || value === undefined ? '' : value).trim()
  return MAIN_USERNAME_RE.test(name) ? name : null
}

function itemName(item) {
  if (!item || item.name === null || item.name === undefined) return ''
  return String(item.name).replace(/^minecraft:/i, '').toLowerCase()
}

function itemText(item) {
  if (!item) return ''
  const parts = []
  const add = (value) => {
    if (value === null || value === undefined) return
    if (Array.isArray(value)) {
      for (const entry of value) add(entry)
      return
    }
    if (typeof value === 'object') {
      // Chat components can be nested. The text/translate keys are enough for
      // matching; JSON.stringify also keeps a plain NBT name searchable.
      if (value.text !== undefined) add(value.text)
      if (value.translate !== undefined) add(value.translate)
      if (value.extra !== undefined) add(value.extra)
      if (value.with !== undefined) add(value.with)
      if (value.name !== undefined) add(value.name)
      return
    }
    parts.push(String(value))
  }
  add(item.name)
  add(item.displayName)
  add(item.customName)
  add(item.lore)
  // Some spawner items only carry the mob type in NBT, not in the display name.
  if (item.nbt && typeof item.nbt === 'object') add(JSON.stringify(item.nbt))
  else add(item.nbt)
  // Modern Minecraft (1.20.5+) moved custom spawner data into item components;
  // on Hugo the spawner display name is just "Spawner", so the entity id lives
  // here as minecraft:entity_data / block_entity_data.
  if (item.components !== null && item.components !== undefined) {
    try {
      add(JSON.stringify(item.components))
    } catch (_) {
      /* components can contain cyclic protocol objects; names/NBT still apply */
    }
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim().toLowerCase()
}

function containerEnd(window) {
  const slots = window && Array.isArray(window.slots) ? window.slots : []
  const start = Number(window && window.inventoryStart)
  if (Number.isFinite(start) && start > 0 && start <= slots.length) return start
  return slots.length
}

function findSlot(window, test) {
  const slots = window && Array.isArray(window.slots) ? window.slots : []
  const end = containerEnd(window)
  for (let i = 0; i < end; i++) {
    if (slots[i] && test(slots[i], i)) return i
  }
  return -1
}

/** the nether star that opens the Stars shop */
function isShopStar(item) {
  const name = itemName(item)
  const text = itemText(item)
  return name === 'nether_star' || /nether star|stars shop|sterne shop/.test(text)
}

/** the skeleton spawner product */
function isSkeletonSpawner(item) {
  const name = itemName(item)
  const text = itemText(item)
  if (!/skeleton|skelett|skelet/.test(text)) return false
  return name === 'spawner' || name.endsWith('_spawner') || /spawner/.test(text)
}

/** the green/lime confirm pane, never the red cancel pane */
function isConfirmPane(item) {
  const name = itemName(item)
  const text = itemText(item)
  if (name !== 'lime_stained_glass_pane' && name !== 'green_stained_glass_pane') return false
  // Some Hugo variants leave the lime pane unnamed (only custom_data NBT), so
  // requiring "buy"/"kaufen" in the text missed the real confirmation and
  // reported "No lime confirm pane" while the pane was visibly there. Color is
  // the reliable signal; only reject an explicitly cancelled/closed pane.
  const label = /kauf|buy|kopen|confirm|best(?:ä|ae)tig|purchase|acquista|acheter|comprar/.test(text)
  if (label) return true
  return !/cancel|abbrechen|zur(?:ü|ue)ck|schlie(?:ß|ss)en|close/.test(text)
}

function findShopStarSlot(window) {
  return findSlot(window, isShopStar)
}

function findSkeletonSlot(window) {
  return findSlot(window, isSkeletonSpawner)
}

function findConfirmSlot(window) {
  return findSlot(window, isConfirmPane)
}

function itemSummary(item) {
  if (!item) return null
  const out = {
    name: item.name,
    displayName: item.displayName,
    customName: item.customName,
    lore: item.lore,
  }
  if (item.nbt && typeof item.nbt === 'object') out.nbt = item.nbt
  if (item.components !== null && item.components !== undefined) out.components = item.components
  return out
}

function windowTitle(window) {
  const title = window && window.title
  if (typeof title === 'string') return title.slice(0, 80)
  if (title && typeof title === 'object') {
    const text = title.text !== undefined ? title.text : title.translate
    if (text !== undefined && text !== null) return String(text).slice(0, 80)
  }
  return String((window && window.type) || 'window').slice(0, 80)
}

function describeWindow(window, maxItems) {
  const limit = Math.max(1, Number(maxItems) || 10)
  const items = []
  const slots = window && Array.isArray(window.slots) ? window.slots : []
  const end = containerEnd(window)
  for (let i = 0; i < end && items.length < limit; i++) {
    const item = slots[i]
    if (!item) continue
    let text = ''
    try {
      text = itemText(item)
    } catch (_) {
      text = ''
    }
    items.push('#' + i + ' ' + itemName(item) + (text ? ' ' + text.slice(0, 80) : ''))
  }
  return { title: windowTitle(window), items }
}

function cleanServerText(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/\u00a7[0-9a-fk-orx]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function isTpaRejection(value) {
  const text = cleanServerText(value).toLowerCase()
  if (!text) return false
  // These are the failure replies a teleport plugin sends when the request was
  // not created. Deliberately ignore success lines such as "request sent" and
  // "already sent" (the latter still means a request exists).
  return /\b(?:is|are|isn'?t|aren'?t)?\s*not\s+online\b|\boffline\b|\bnicht\s+online\b|\bnot\s+found\b|\bnicht\s+gefunden\b|\bunknown\s+player\b|\bunbekannter\s+spieler\b|\b(?:doesn'?t|does\s+not)\s+exist\b|\bexistiert\s+nicht\b|\b(?:cannot|could\s+not|can'?t)\s+find\b|\b(?:please\s+wait|wait\s+\d+|cooldown|too\s+fast|slow\s+down)\b|\b(?:bitte\s+warte|warte\s+\d+|zu\s+schnell|zu\s+viele\s+anfragen)\b|\b(?:disabled|deactivated|deaktiviert)\b|\b(?:yourself|dir\s+selbst|dich\s+selbst)\b/.test(text)
}

function isNoStarsMessage(value) {
  const text = cleanServerText(value).toLowerCase()
  if (!text) return false
  const mentionsStars = /star|stern|sterren|étoile|etoile|estrella|stella|estrela/.test(text)
  if (!mentionsStars) return false
  // Hugo's actual rejection is a positive sentence, not a "not enough" phrase:
  //   [HugoSMP] You need 2500 Stars to buy this.
  // Do not match the normal price lore ("You need 2,500 Stars for this.").
  if (
    /(?:you|du|sie)\s+(?:need|brauchst|brauchen|ben(?:ö|oe)tigst|ben(?:ö|oe)tigen)\s+[\d.,]+\s+(?:more\s+)?(?:stars?|sterne?)\b.*\b(?:to\s+buy|kaufen|kauf)\b/.test(text)
  ) {
    return true
  }
  if (
    /not enough|don'?t have|do not have|can'?t afford|cannot afford|insufficient|no (?:more|remaining|stars?)|kein(?:e|en|em|er)?|nicht genug|nicht gen(?:u|ü)gend|nicht ausreichend|zu wenig|niet genoeg|geen |pas assez|no tienes|non hai|n(?:ã|a)o tem/.test(text)
  ) {
    return true
  }
  return /\b(?:0|zero)\s+(?:stars?|sterne?|sterren?)\b/.test(text)
}

// Cashout runs 3 accounts at once (see concurrency), so more TPAs than that never happen.
const MAX_TPA_LIMIT = 3

class CashoutStore {
  constructor(options = {}) {
    this.file = options.file || path.join(__dirname, '..', 'data', 'cashout.json')
    this.now = typeof options.now === 'function' ? options.now : Date.now
    this.data = { version: 1, users: {} }
    this.load()
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (parsed && typeof parsed === 'object' && parsed.users && typeof parsed.users === 'object') {
        this.data = { version: 1, users: parsed.users }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // A damaged file must not stop the bot; keep the main username empty
        // and let the next save replace it.
        this.data = { version: 1, users: {} }
      }
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = this.file + '.tmp-' + process.pid + '-' + Date.now()
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    fs.renameSync(tmp, this.file)
  }

  get(userId) {
    const entry = this.data.users[String(userId)]
    return entry && typeof entry.mainUsername === 'string' ? entry.mainUsername : null
  }

  set(userId, value) {
    const name = cleanMainUsername(value)
    if (!name) throw new Error('Enter a Minecraft username (letters, numbers and _ only).')
    this.data.users[String(userId)] = { ...this.data.users[String(userId)], mainUsername: name, updatedAt: this.now() }
    this.save()
    return name
  }

  /** How many accounts may have a /tpa open at once (1-3), or null when never saved. */
  getTpaLimit(userId) {
    const entry = this.data.users[String(userId)]
    return entry && Number.isInteger(entry.tpaLimit) ? entry.tpaLimit : null
  }

  setTpaLimit(userId, value) {
    const limit = Number(value)
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TPA_LIMIT) {
      throw new Error('TPA at once must be a whole number from 1 to ' + MAX_TPA_LIMIT + '.')
    }
    this.data.users[String(userId)] = { ...this.data.users[String(userId)], tpaLimit: limit, updatedAt: this.now() }
    this.save()
    return limit
  }
}

function errorText(err) {
  return String(err && err.message ? err.message : err || 'Cashout failed.').slice(0, 300)
}

class CashoutManager {
  constructor(options = {}) {
    this.slots = options.slots
    this.store = options.store
    this.settings = options.settings || new CashoutStore({ file: options.file, now: options.now })
    this.now = typeof options.now === 'function' ? options.now : Date.now
    this.sleep = typeof options.sleep === 'function' ? options.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    // Cap simultaneous cashouts: the site shares this Node process, and
    // signing every account in at once starves the event loop (lag).
    this.concurrency = Math.max(1, Math.floor(Number(options.concurrency)) || 3)
    this.maxPurchases = Math.max(1, Number(options.maxPurchases) || MAX_PURCHASES)
    this.windowMs = Math.max(250, Number(options.windowMs) || 5000)
    this.clickSettleMs = Math.max(0, Number(options.clickSettleMs) || 250)
    this.confirmWaitMs = Math.max(50, Number(options.confirmWaitMs) || 1200)
    this.spawnWaitMs = Math.max(0, Number(options.spawnWaitMs) || 2000)
    // Hugo does not always honour /spawn immediately (join/teleport cooldown),
    // and a silent no-op leaves the account in an AFK arena where /shop is
    // unavailable. Try again until the player really stands at the survival
    // spawn before opening the shop.
    this.spawnAttempts = Math.max(1, Number(options.spawnAttempts) || 5)
    this.spawnRetryMs = Math.max(0, Number(options.spawnRetryMs) || 8000)
    // A star click can be swallowed by server lag and leave the category menu
    // on screen. Reopen the shop and click it again instead of reporting the
    // row as permanently broken.
    this.purchaseAttempts = Math.max(1, Number(options.purchaseAttempts) || 3)
    this.shopAttempts = Math.max(1, Number(options.shopAttempts) || 3)
    this.shopRetryMs = Math.max(0, Number(options.shopRetryMs) || 2500)
    // /afk can briefly disconnect while the arena moves the account. Wait for
    // the automatic reconnect/spawn before the next /shop, otherwise the retry
    // runs against a dead connection.
    this.afkWaitMs = Math.max(1000, Number(options.afkWaitMs) || 15000)
    this.startTimeoutMs = Math.max(1000, Number(options.startTimeoutMs) || 120000)
    this.afkDelayMs = Math.max(0, Number(options.afkDelayMs) || 7000)
    this.deathTimeoutMs = Math.max(1000, Number(options.deathTimeoutMs) || 20 * 60 * 1000)
    this.onAccountStart = typeof options.onAccountStart === 'function' ? options.onAccountStart : null
    this.onRunComplete = typeof options.onRunComplete === 'function' ? options.onRunComplete : null
    this.mainReleaseDelayMs = Math.max(0, Number(options.mainReleaseDelayMs) || 10000)
    this.mainReleasePollMs = Math.max(1, Number(options.mainReleasePollMs) || 2000)
    this.mainReleaseTimeoutMs = Math.max(1000, Number(options.mainReleaseTimeoutMs) || 5 * 60 * 1000)
    this.mainJoinTimeoutMs = Math.max(1000, Number(options.mainJoinTimeoutMs) || 5 * 60 * 1000)
    // Hugo's tab list is per server. The alts sit in an AFK arena while the
    // human main usually joins the lobby, so the main is often invisible even
    // though they are on the network. Wait only a short grace period, then
    // send the TPA and let the server's rejection (if any) be the truth.
    this.mainJoinGraceMs = Math.max(0, Number(options.mainJoinGraceMs) || 30000)
    this.tpaAttempts = Math.max(1, Number(options.tpaAttempts) || 3)
    this.tpaReplyWaitMs = Math.max(0, Number(options.tpaReplyWaitMs) || 900)
    this.tpaRetryMs = Math.max(0, Number(options.tpaRetryMs) || 5000)
    this.runtime = new Map()
  }

  mainUsername(userId) {
    return this.settings.get(String(userId))
  }

  isRunning(userId) {
    const runtime = this.runtime.get(String(userId))
    return !!(runtime && runtime.running)
  }

  saveMainUsername(userId, value) {
    return this.settings.set(String(userId), value)
  }

  tpaLimit(userId) {
    return this.settings.getTpaLimit(String(userId)) || MAX_TPA_LIMIT
  }

  saveTpaLimit(userId, value) {
    return this.settings.setTpaLimit(String(userId), value)
  }

  _skipReason(account, mainUsername) {
    const username = String(account.username || account.authKey || 'account')
    if (mainUsername && username.toLowerCase() === mainUsername.toLowerCase()) return 'main-account'
    if (account.edition === 'bedrock' || account.parentAuthKey) return 'bedrock'
    return null
  }

  /** Linked accounts shown before Start, so the page never claims none are linked. */
  _previewAccounts(userId, mainUsername) {
    const accounts = this.store && typeof this.store.accounts === 'function' ? this.store.accounts(String(userId)) || [] : []
    return accounts.map((account) => {
      const username = String(account.username || account.authKey || 'account')
      const skip = this._skipReason(account, mainUsername)
      return {
        authKey: String(account.authKey),
        username,
        phase: skip ? 'skipped' : 'queued',
        message:
          skip === 'main-account'
            ? 'Main account — will stop so you can log in.'
            : skip === 'bedrock'
              ? 'Bedrock child skipped.'
              : 'Ready to start.',
        purchases: 0,
        starsSpent: 0,
        updatedAt: null,
      }
    })
  }

  /** true while the AFK timer must stay out of this account's way */
  holdsAfk(userId, authKey) {
    const runtime = this.runtime.get(String(userId))
    if (!runtime || !runtime.running) return false
    const entry = runtime.accounts.get(String(authKey))
    if (!entry || entry.skip) return false
    return entry.phase !== 'done' && entry.phase !== 'error'
  }

  snapshot(userId) {
    const id = String(userId)
    const runtime = this.runtime.get(id)
    const mainUsername = (runtime && runtime.mainUsername) || this.mainUsername(id)
    if (!runtime) {
      const accounts = this._previewAccounts(id, mainUsername)
      return {
        mainUsername: mainUsername || null,
        tpaLimit: this.tpaLimit(id),
        running: false,
        scope: 'all',
        startedAt: null,
        finishedAt: null,
        summary: { total: accounts.length, done: 0, waiting: 0, errors: 0, purchases: 0, starsSpent: 0 },
        accounts,
      }
    }
    const accounts = [...runtime.accounts.values()].map((entry) => ({
      authKey: entry.authKey,
      username: entry.username,
      phase: entry.phase,
      message: entry.message || '',
      purchases: entry.purchases,
      starsSpent: entry.starsSpent,
      updatedAt: entry.updatedAt,
    }))
    const summary = {
      total: accounts.length,
      done: accounts.filter((a) => a.phase === 'done').length,
      waiting: accounts.filter((a) => a.phase === 'waiting-tpa' || a.phase === 'waiting-main' || a.phase === 'waiting-death' || a.phase === 'respawning').length,
      errors: accounts.filter((a) => a.phase === 'error').length,
      purchases: accounts.reduce((sum, a) => sum + a.purchases, 0),
      starsSpent: accounts.reduce((sum, a) => sum + a.starsSpent, 0),
    }
    return {
      mainUsername: mainUsername || null,
      tpaLimit: runtime.tpaLimit,
      running: !!runtime.running,
      scope: runtime.selection ? 'single' : 'all',
      startedAt: runtime.startedAt || null,
      finishedAt: runtime.finishedAt || null,
      summary,
      accounts,
    }
  }

  start(userId, value, options = {}) {
    const id = String(userId)
    const mainUsername = cleanMainUsername(value || this.mainUsername(id))
    if (!mainUsername) return { ok: false, error: 'Enter your main account username first.' }
    const active = this.runtime.get(id)
    if (active && active.running) return { ok: false, error: 'Cashout is already running.' }
    const accounts = typeof this.store.accounts === 'function' ? this.store.accounts(id) : []
    if (!accounts.length) return { ok: false, error: 'No Minecraft accounts are linked.' }
    const requested = Array.isArray(options && options.authKeys)
      ? new Set(options.authKeys.map((key) => String(key || '').trim()).filter(Boolean))
      : null
    if (requested && !requested.size) return { ok: false, error: 'Choose an account to cash out.' }
    const known = new Set(accounts.map((account) => String(account.authKey)))
    if (requested) {
      for (const key of requested) {
        if (!known.has(key)) return { ok: false, error: 'That account is not linked.' }
      }
    }
    try {
      this.settings.set(id, mainUsername)
    } catch (err) {
      return { ok: false, error: errorText(err) }
    }

    const runtime = {
      id,
      mainUsername,
      running: true,
      stopped: false,
      startedAt: this.now(),
      finishedAt: null,
      accounts: new Map(),
      queue: [],
      next: 0,
      mainEntry: null,
      selection: requested ? [...requested] : null,
      tpaLimit: this.tpaLimit(id),
      tpaOpen: 0,
    }
    for (const account of accounts) {
      const username = String(account.username || account.authKey || 'account')
      const authKey = String(account.authKey)
      const selected = !requested || requested.has(authKey)
      const skip = this._skipReason(account, mainUsername)
      // Single-account runs only own the selected alt plus the saved main. Every
      // other linked account is left completely alone, including its AFK timer.
      if (!selected && skip !== 'main-account') continue
      const entry = {
        authKey,
        username,
        phase: skip ? 'skipped' : 'queued',
        message: skip === 'main-account' ? 'Main account — log in when the cashout starts.' : skip === 'bedrock' ? 'Bedrock child skipped.' : 'Queued.',
        purchases: 0,
        starsSpent: 0,
        updatedAt: this.now(),
        skip: !!skip,
        skipReason: skip || null,
        lastChat: [],
        cancelDeath: null,
      }
      runtime.accounts.set(authKey, entry)
      if (skip === 'main-account') runtime.mainEntry = entry
      if (!skip) runtime.queue.push(entry)
    }
    if (!runtime.queue.length) {
      const only = requested && requested.size === 1 ? runtime.accounts.get([...requested][0]) : null
      if (only && only.skipReason === 'main-account') {
        return { ok: false, error: 'That account is the main destination. Choose another account.' }
      }
      if (only && only.skipReason === 'bedrock') {
        return { ok: false, error: 'Bedrock accounts cannot cash out.' }
      }
      return { ok: false, error: 'No Java accounts to cash out.' }
    }
    this.runtime.set(id, runtime)
    this._stopMainAccount(runtime)
    Promise.resolve()
      .then(() => this._run(runtime))
      .catch((err) => {
        runtime.running = false
        runtime.finishedAt = this.now()
        for (const entry of runtime.queue) {
          if (entry.phase !== 'done' && entry.phase !== 'error') {
            entry.phase = 'error'
            entry.message = errorText(err)
            entry.updatedAt = this.now()
          }
        }
      })
    return { ok: true, state: this.snapshot(id) }
  }

  stop(userId) {
    const id = String(userId)
    const runtime = this.runtime.get(id)
    if (runtime) {
      runtime.stopped = true
      runtime.running = false
      runtime.finishedAt = this.now()
      for (const entry of runtime.accounts.values()) {
        if (typeof entry.cancelDeath === 'function') entry.cancelDeath()
        if (entry.phase !== 'done' && entry.phase !== 'error' && !entry.skip) {
          entry.message = 'Stopped.'
          entry.updatedAt = this.now()
        }
      }
      // Do not leave a stopped run sitting in the shop GUI. Give the current
      // click a moment to unwind, then put every online account back in AFK.
      const restoreTimer = setTimeout(() => this._restoreAfk(runtime), 800)
      if (restoreTimer && typeof restoreTimer.unref === 'function') restoreTimer.unref()
    }
    return this.snapshot(id)
  }

  /**
   * Walk the real shop menus without buying anything. This is a dev-only
   * diagnostic: it opens /shop, clicks the star, then clicks the skeleton
   * spawner so the confirmation menu is visible, but it never clicks the
   * confirmation pane. It always closes the GUI and restores /afk.
   */
  async probeShop(userId, authKey, options = {}) {
    const id = String(userId)
    const buy = !!(options && options.buy)
    const spawn = !(options && options.spawn === false)
    const active = this.runtime.get(id)
    if (active && active.running) {
      return { ok: false, stage: 'start', error: 'Stop the cashout job before probing the shop.', windows: [] }
    }
    const session = this.slots.accountSession(id, authKey)
    if (!session || !session.online || !session.bot) {
      return { ok: false, stage: 'account', error: 'The account is not online.', windows: [] }
    }
    // Optional diagnostic hold: pretend this one account is mid-cashout so the
    // 7s /afk timer cannot move it out of the hub while the probe is running.
    // Create it only after the session check, otherwise an offline probe leaves
    // a fake running runtime behind and blocks every later probe/cashout.
    const hold = options && options.hold === true
    if (hold) {
      this.runtime.set(id, {
        id,
        running: true,
        stopped: false,
        accounts: new Map([[String(authKey), { skip: false, phase: 'shopping' }]]),
      })
    }
    const trace = this._traceWindows(session, 54)
    const bot = session.bot
    const events = []
    const listeners = []
    const record = (kind, value, extra) => {
      if (events.length >= 200) events.shift()
      events.push({ at: Date.now(), kind, value: cleanServerText(value), extra: extra === undefined ? null : extra })
    }
    const listen = (name, fn) => {
      if (!bot || typeof bot.on !== 'function') return
      bot.on(name, fn)
      listeners.push([name, fn])
    }
    const rawMessage = (message) => {
      try {
        return message && message.json ? JSON.stringify(message.json).slice(0, 4000) : null
      } catch (_) {
        return null
      }
    }
    const position = () => {
      try {
        const p = bot.entity.position
        return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10 }
      } catch (_) {
        return null
      }
    }
    listen('chat', (message) => record('chat', message))
    listen('actionBar', (message) => record('actionBar', message))
    listen('title', (text, type) => record('title', text, type))
    listen('message', (message, pos) => record('message', message, { position: pos, json: rawMessage(message), text: message && message.toString ? message.toString() : null }))
    listen('messagestr', (text, pos) => record('messagestr', text, pos))
    listen('windowOpen', (window) => record('windowOpen', window && windowTitle(window), {
      type: window && window.type,
      slots: window && window.slots ? window.slots.length : 0,
    }))
    listen('windowClose', (window) => record('windowClose', window && windowTitle(window)))
    const countSpawners = () => {
      try {
        return bot.inventory.items().filter((item) => String(item.name || '').includes('spawner')).length
      } catch (_) {
        return null
      }
    }
    const stages = []
    let stage = 'spawn'
    try {
      this._closeWindow(session)
      if (spawn) {
        record('position', 'before spawn', position())
        const spawnEntry = { phase: 'shop', message: '', updatedAt: null }
        try {
          await this._goToSpawn({ stopped: false }, spawnEntry, session)
        } catch (err) {
          return { ok: false, stage: 'spawn', error: err.message, stages, events, windows: trace.seen }
        }
        stages.push('spawn')
        record('position', 'after spawn', position())
        record('spawn-message', spawnEntry.message)
        this._closeWindow(session)
      }

      stage = 'shop'
      record('position', 'before shop', position())
      const shopWaiter = this._waitWindow(session, () => true, this.windowMs, true)
      record('command', '/shop')
      session.sendChat('/shop')
      const shop = await shopWaiter.promise
      stages.push('shop')
      const starSlot = findShopStarSlot(shop)
      if (starSlot < 0) {
        return { ok: false, stage, error: 'No nether star in the shop window.', windows: trace.seen }
      }

      stage = 'stars'
      const starsWaiter = this._waitWindow(session, () => true, this.windowMs, true)
      await this._click(session, starSlot)
      const stars = await starsWaiter.promise
      stages.push('stars')
      const spawnerSlot = findSkeletonSlot(stars)
      if (spawnerSlot < 0) {
        return { ok: false, stage, error: 'No skeleton spawner in the Stars window.', windows: trace.seen }
      }

      stage = 'confirm'
      const confirmWaiter = this._waitWindow(session, () => true, this.windowMs, true)
      await this._click(session, spawnerSlot)
      const confirm = await confirmWaiter.promise
      stages.push('confirm')
      const confirmSlot = findConfirmSlot(confirm)
      if (buy && confirmSlot >= 0) {
        const inventoryBefore = countSpawners()
        await this._click(session, confirmSlot)
        await this.sleep(Math.max(3500, this.confirmWaitMs + 2000))
        const inventoryAfter = countSpawners()
        const current = bot.currentWindow
        return {
          ok: true,
          stage: 'done',
          error: null,
          buy: true,
          starSlot,
          spawnerSlot,
          confirmSlot,
          confirmItem: itemSummary(confirm.slots[confirmSlot]),
          inventoryBefore,
          inventoryAfter,
          bought: inventoryBefore !== null && inventoryAfter !== null ? inventoryAfter > inventoryBefore : null,
          currentWindow: current ? { title: windowTitle(current), type: current.type, slots: current.slots ? current.slots.length : 0 } : null,
          stages,
          events,
          windows: trace.seen,
        }
      }
      return {
        ok: confirmSlot >= 0,
        stage: confirmSlot >= 0 ? 'done' : 'confirm',
        error: confirmSlot >= 0 ? null : 'No lime confirm pane in the confirmation window.',
        starSlot,
        spawnerSlot,
        confirmSlot,
        confirmItem: itemSummary(confirm.slots[confirmSlot]),
        events,
        stages,
        windows: trace.seen,
      }
    } catch (err) {
      return { ok: false, stage, error: err.message, stages, events, windows: trace.seen }
    } finally {
      for (const [name, fn] of listeners) {
        try { bot.removeListener(name, fn) } catch (_) { /* best effort */ }
      }
      this._closeWindow(session)
      trace.close()
      try { session.sendChat('/afk') } catch (_) { /* best effort */ }
      if (hold && this.runtime.get(id) && this.runtime.get(id).accounts && this.runtime.get(id).accounts.has(String(authKey))) {
        this.runtime.delete(id)
      }
    }
  }

  async _run(runtime) {
    if (this.runtime.get(runtime.id) !== runtime) return
    const entries = runtime.queue
    const workers = []
    const count = Math.min(this.concurrency, entries.length)
    for (let i = 0; i < count; i++) workers.push(this._worker(runtime))
    await Promise.all(workers)
    const purchases = entries.reduce((sum, entry) => sum + entry.purchases, 0)
    const starsSpent = entries.reduce((sum, entry) => sum + entry.starsSpent, 0)
    const completed = !runtime.stopped && entries.length > 0 && entries.every((entry) => entry.phase === 'done')
    const full = !runtime.selection
    runtime.running = false
    runtime.finishedAt = this.now()
    if (this.onRunComplete) {
      try {
        this.onRunComplete(runtime.id, { completed, purchases, starsSpent, full })
      } catch (err) {
        console.error('[cashout] could not finish the session reset:', err.message)
      }
    }
    // A full cashout moves the spawned skellies out of the farm. Start the next
    // readout from zero instead of leaving this run's purchases on screen. A
    // single-account run must not wipe the other accounts' session totals.
    if (completed) {
      for (const entry of entries) {
        entry.purchases = 0
        entry.starsSpent = 0
        this._set(entry, 'done', full ? 'Cashed out. Session reset.' : 'Cashed out. Session kept.')
      }
      if (runtime.mainEntry) {
        this._set(runtime.mainEntry, 'resuming', 'Waiting for you to log off the main account…')
        this._resumeMain(runtime).catch((err) => {
          if (this.runtime.get(runtime.id) === runtime) {
            this._set(runtime.mainEntry, 'error', errorText(err))
          }
        })
      }
    }
  }

  async _worker(runtime) {
    while (!runtime.stopped && this.runtime.get(runtime.id) === runtime) {
      const entry = runtime.queue[runtime.next++]
      if (!entry) return
      await this._cashoutOne(runtime, entry)
    }
  }

  _set(entry, phase, message) {
    entry.phase = phase
    entry.message = message
    entry.updatedAt = this.now()
  }

  /** Current rounded position, or null when there is no entity yet. */
  _position(session) {
    try {
      const p = session && session.bot && session.bot.entity && session.bot.entity.position
      if (!p) return null
      return { x: Number(p.x), y: Number(p.y), z: Number(p.z) }
    } catch (_) {
      return null
    }
  }

  /**
   * The survival spawn observed on HugoSMP is around x=2061, y=67, z=0.
   * The AFK arenas are thousands of blocks away (or have a very large z), and
   * the lobby is higher up at y=74 near x=0. /shop only answers once the
   * account is back on the survival world, so this is the success check for
   * /spawn; it deliberately avoids depending on a menu title.
   */
  _looksLikeSurvivalSpawn(position) {
    if (!position) return false
    const { x, y, z } = position
    if (![x, y, z].every((value) => Number.isFinite(value))) return false
    return y >= 60 && y <= 72 && x >= 1000 && x <= 3000 && Math.abs(z) < 500
  }

  /**
   * Leave the AFK arena. /spawn is silently ignored while the server still has
   * the account in a join/teleport cooldown, which used to make the following
   * /shop fail with "no window". Retry until the position is the survival
   * spawn instead of trusting the first command.
   */
  async _goToSpawn(runtime, entry, session) {
    const current = this._position(session)
    if (this._looksLikeSurvivalSpawn(current)) return true
    // A test double (or a join that has not produced an entity yet) has no
    // position to verify. Send the command once and let the shop attempt be
    // the source of truth instead of looping on an invisible position.
    if (!current) {
      this._closeWindow(session)
      session.sendChat('/spawn')
      await this.sleep(this.spawnWaitMs)
      return true
    }
    for (let attempt = 1; attempt <= this.spawnAttempts; attempt++) {
      if (runtime.stopped) return false
      this._closeWindow(session)
      try {
        session.sendChat('/spawn')
      } catch (err) {
        throw new Error('Could not send /spawn: ' + err.message)
      }
      await this.sleep(this.spawnWaitMs)
      if (this._looksLikeSurvivalSpawn(this._position(session))) return true
      if (attempt < this.spawnAttempts) await this.sleep(this.spawnRetryMs)
    }
    throw new Error(
      'The server did not move the account out of AFK (/spawn). Try again in a minute.'
    )
  }

  async _cashoutOne(runtime, entry) {
    let session = null
    let tpaSlot = false
    const releaseTpa = () => {
      if (!tpaSlot) return
      tpaSlot = false
      runtime.tpaOpen -= 1
    }
    try {
      if (runtime.stopped) return
      this._set(entry, 'starting', 'Starting account…')
      session = await this._ensureSession(runtime, entry)
      if (!session) return
      if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
      if (this.onAccountStart) {
        try {
          this.onAccountStart(runtime.id, entry.authKey, entry)
        } catch (_) {
          /* the ledger is advisory here; the cashout still has to run */
        }
      }

      // /shop answers from the AFK arena itself. /spawn moves the account to
      // the lobby and closes the menu, which was the real reason the shop
      // "never opened" for most alts. Leave the account where it is and only
      // reroll the AFK arena if /shop is silent.
      await this._buyAll(runtime, entry, session)
      if (runtime.stopped) return

  // /spawn is attempted silently inside _waitForMainBriefly below. The row
       // Give the human a short window to log in, but do not require the main
       // to appear in the alts' tab list: the tab list only contains players on
       // the same Hugo sub-server, so a real main in the lobby looks offline to
       // an alt sitting in an AFK arena. Send the request and trust the server's
       // rejection if the name really is not online.
       // Only tpaLimit accounts may have a /tpa open at once (fewer teleports
       // look less like a bot farm). A slot frees once that account is dead.
       while (runtime.tpaOpen >= runtime.tpaLimit) {
         if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
         if (entry.phase !== 'waiting-tpa') {
           this._set(entry, 'waiting-tpa', 'Waiting for a TPA slot (' + runtime.tpaLimit + ' at a time)…')
         }
         await this.sleep(Math.max(100, this.mainReleasePollMs))
       }
       if (runtime.stopped) return
       runtime.tpaOpen += 1
       tpaSlot = true

       this._set(entry, 'waiting-main', 'Waiting for ' + runtime.mainUsername + ' to join the server…')
       await this._waitForMainBriefly(runtime, session)
       if (runtime.stopped) return

       this._set(entry, 'tpa', 'Sending /tpa ' + runtime.mainUsername + '…')
       const death = this._watchDeath(runtime, entry, session)
       let died = false
       death.promise.then(() => {
         died = true
       })
       let rejection = null
       try {
         for (let attempt = 1; attempt <= this.tpaAttempts; attempt++) {
           if (runtime.stopped) {
             death.cancel()
             return
           }
           if (died) break
           if (attempt > 1) {
             this._set(entry, 'tpa', 'The server rejected /tpa; retrying (' + (attempt - 1) + '/' + (this.tpaAttempts - 1) + ')…')
             await this.sleep(this.tpaRetryMs)
             if (runtime.stopped) {
               death.cancel()
               return
             }
           }
        const reply = this._watchTpa(entry, session)
        try {
        session.sendChat('/tpa ' + runtime.mainUsername)
        } catch (err) {
        reply.close()
        death.cancel()
        throw err
        }
        await this.sleep(this.tpaReplyWaitMs)
        rejection = reply.failure()
        reply.close()
          if (!rejection || died) break
          if (attempt >= this.tpaAttempts) {
            death.cancel()
            throw new Error('The server rejected /tpa: ' + rejection)
          }
        }
      } catch (err) {
        death.cancel()
        throw err
      }
      if (rejection && !died) {
        // The loop only gets here when a retry slipped through while the death
        // watcher was already firing; the row still reflects the real outcome.
        death.cancel()
        throw new Error('The server rejected /tpa: ' + rejection)
      }
      this._set(entry, 'waiting-death', 'TPA sent. Accept it on ' + runtime.mainUsername + ' and kill this account.')
      const result = await death.promise
      releaseTpa()
      if (result === 'death') await this._returnToAfk(runtime, entry, session)
      else if (result === 'offline') this._set(entry, 'error', 'The account disconnected before the TPA could be accepted.')
      else if (result === 'timeout') this._set(entry, 'error', 'TPA sent, but the account was not killed in time.')
    } catch (err) {
      if (!runtime.stopped && this.runtime.get(runtime.id) === runtime) {
        this._set(entry, 'error', errorText(err))
        if (session) this._restoreOne(session)
      }
    } finally {
      releaseTpa()
      if (session) this._closeWindow(session)
    }
  }

  async _ensureSession(runtime, entry) {
    let session = this.slots.accountSession(runtime.id, entry.authKey)
    if (!session) {
      const result = this.slots.startAccount(runtime.id, entry.authKey)
      if (!result || !result.ok) throw new Error((result && result.reason) || 'Could not start this account.')
      session = result.session || this.slots.accountSession(runtime.id, entry.authKey)
    }
    if (!session) throw new Error('The account session is not available.')
    const readyNow = () => session.online && session.bot && session.hasSpawned !== false
    if (!readyNow()) {
      const ready = await this._waitUntil(readyNow, this.startTimeoutMs, runtime)
      if (!ready) throw new Error('The account did not come online in time.')
    }
    // Give the server a moment to register the spawn command before /spawn.
    await this.sleep(500)
    return session
  }

  async _waitUntil(test, timeoutMs, runtime) {
    const started = this.now()
    while (this.now() - started < timeoutMs) {
      if (runtime.stopped) return false
      if (test()) return true
      await this.sleep(250)
    }
    return false
  }

  _closeWindow(session) {
    const bot = session && session.bot
    if (!bot || !bot.currentWindow) return
    try {
      bot.closeWindow(bot.currentWindow)
    } catch (_) {
      /* already closed */
    }
  }

  _traceWindows(session, maxItems) {
    const bot = session && session.bot
    const seen = []
    const onOpen = (window) => {
      try {
        if (seen.length < 12) seen.push(describeWindow(window, maxItems))
      } catch (_) {
        /* diagnostics must never break the purchase */
      }
    }
    if (bot && typeof bot.on === 'function') bot.on('windowOpen', onOpen)
    return {
      seen,
      close: () => {
        if (bot && typeof bot.removeListener === 'function') bot.removeListener('windowOpen', onOpen)
      },
    }
  }

  _shopFailure(entry, windows, stage) {
    const labels = []
    for (const window of windows || []) {
      const suffix = window.items && window.items.length ? ' (' + window.items.slice(0, 4).join(', ') + ')' : ''
      const label = (window.title + suffix).slice(0, 220)
      if (!labels.includes(label)) labels.push(label)
    }
    const opened = labels.length ? ' Opened: ' + labels.slice(0, 3).join('; ') : ' No window opened.'
    const chat = (entry.lastChat || [])
      .slice(-6)
      .map((line) => String(line).slice(0, 140))
      .join(' / ')
    const menu = stage === 'stars' ? 'Stars shop' : stage === 'confirm' ? 'purchase confirmation' : 'shop'
    console.log('[cashout] ' + menu + ' failed for ' + (entry.username || entry.authKey) + ':' + opened + (chat ? ' | chat: ' + chat : ''))
    return new Error('The server did not open the ' + menu + ' menu.' + opened)
  }

  async _openShopWindow(session) {
    this._closeWindow(session)
    const waiter = this._waitWindow(session, (window) => findShopStarSlot(window) >= 0, this.windowMs)
    try {
      session.sendChat('/shop')
    } catch (err) {
      waiter.cancel()
      throw err
    }
    return waiter.promise
  }

  _watchChat(entry, session) {
    let noStars = false
    const onChat = (text) => {
      const line = String(text === null || text === undefined ? '' : text).trim()
      if (!line) return
      entry.lastChat.push(line)
      if (entry.lastChat.length > 20) entry.lastChat.shift()
      if (isNoStarsMessage(line)) noStars = true
    }
    if (session && typeof session.on === 'function') session.on('chat', onChat)
    // Hugo sends this rejection on the action bar, not in normal chat. Mineflayer
    // exposes that as a separate `actionBar` event, so listen to it (and titles)
    // here rather than relying only on the chat stream.
    const bot = session && session.bot
    const onAction = (message) => {
      const text = message && typeof message.toString === 'function' ? message.toString() : String(message || '')
      onChat(cleanServerText(text))
    }
    const onTitle = (text) => onChat(cleanServerText(text))
    if (bot && typeof bot.on === 'function') {
      bot.on('actionBar', onAction)
      bot.on('title', onTitle)
    }
    return {
      hasNoStars: () => noStars,
      close: () => {
        if (session && typeof session.removeListener === 'function') session.removeListener('chat', onChat)
        if (bot && typeof bot.removeListener === 'function') {
          bot.removeListener('actionBar', onAction)
          bot.removeListener('title', onTitle)
        }
      },
    }
  }

  /** Watch the short reply window after /tpa so a rejection is not shown as sent. */
  _watchTpa(entry, session) {
    let failure = null
    const capture = (value) => {
      const line = cleanServerText(value)
      if (!line) return
      entry.lastChat.push(line)
      if (entry.lastChat.length > 20) entry.lastChat.shift()
      if (!failure && isTpaRejection(line)) failure = line
    }
    const onChat = (text) => capture(text)
    const bot = session && session.bot
    const onAction = (message) => {
      const text = message && typeof message.toString === 'function' ? message.toString() : String(message || '')
      capture(text)
    }
    if (session && typeof session.on === 'function') session.on('chat', onChat)
    if (bot && typeof bot.on === 'function') bot.on('actionBar', onAction)
    return {
      failure: () => failure,
      close: () => {
        if (session && typeof session.removeListener === 'function') session.removeListener('chat', onChat)
        if (bot && typeof bot.removeListener === 'function') bot.removeListener('actionBar', onAction)
      },
    }
  }

  _waitWindow(session, predicate, timeoutMs, fresh = false) {
    const bot = session && session.bot
    let timer = null
    let done = false
    let resolvePromise = null
    let rejectPromise = null
    const cleanup = () => {
      if (timer) clearTimeout(timer)
      if (bot && typeof bot.removeListener === 'function') bot.removeListener('windowOpen', onOpen)
    }
    const finish = (fn, value) => {
      if (done) return
      done = true
      cleanup()
      fn(value)
    }
    const onOpen = (window) => {
      if (predicate(window)) finish(resolvePromise, window)
    }
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
      if (!bot || typeof bot.on !== 'function') {
        finish(reject, new Error('The account has no Minecraft connection.'))
        return
      }
      bot.on('windowOpen', onOpen)
      timer = setTimeout(() => finish(rejectPromise, new Error('The server did not open the expected shop menu.')), timeoutMs)
      if (timer && typeof timer.unref === 'function') timer.unref()
    })
    // Callers that bail out early (e.g. sendChat throws because the account
    // dropped) never await this; without a handler the rejection crashes into
    // crash.log as "unhandled rejection". Awaiting callers still see it.
    promise.catch(() => {})
    if (!fresh) {
      const current = bot && bot.currentWindow
      if (current && predicate(current)) finish(resolvePromise, current)
    }
    return {
      promise,
      cancel: () => finish(resolvePromise, null),
    }
  }

  async _click(session, slot) {
    if (!Number.isInteger(slot) || slot < 0) throw new Error('The expected shop button was not found.')
    const bot = session && session.bot
    if (!bot || !bot.currentWindow) throw new Error('The shop menu closed before the click.')
    await bot.clickWindow(slot, 0, 0)
    await this.sleep(this.clickSettleMs)
  }

  async _buyAll(runtime, entry, session) {
    const trace = this._traceWindows(session)
    try {
      return await this._buyAllInner(runtime, entry, session, trace)
    } finally {
      trace.close()
    }
  }

  _spawnerCount(session) {
    try {
      const inventory = session && session.bot && session.bot.inventory
      if (!inventory || typeof inventory.items !== 'function') return null
      return inventory.items().filter((item) => String(item && item.name || '').includes('spawner')).length
    } catch (_) {
      return null
    }
  }

  async _buyAllInner(runtime, entry, session, trace) {
    let purchases = 0
    while (!runtime.stopped && purchases < this.maxPurchases) {
      this._set(entry, 'shopping', 'Opening /shop…')
      const chat = this._watchChat(entry, session)
      let stage = 'shop'
      try {
        let shop = null
        let lastErr = null
        for (let attempt = 1; attempt <= this.shopAttempts && !runtime.stopped; attempt++) {
          if (attempt > 1) {
            this._set(entry, 'shopping', 'Shop did not open — retrying (' + attempt + '/' + this.shopAttempts + ')…')
          }
          try {
            shop = await this._openShopWindow(session)
          } catch (err) {
            lastErr = err
          }
          if (shop) break
          if (attempt < this.shopAttempts && !runtime.stopped) {
            await this.sleep(this.shopRetryMs)
            // Some AFK arenas do not answer /shop. Reroll the arena with
            // /afk (the command that put us there) and try again; never use
            // /spawn here because it closes the shop and drops us in the
            // lobby. Skip this when the session has no position (unit tests).
            if (this._position(session)) {
              try {
                session.sendChat('/afk')
              } catch (_) {
                /* the next /shop attempt will surface a dead connection */
              }
              await this._waitUntil(() => session.online && session.bot && this._position(session), this.afkWaitMs, runtime)
              await this.sleep(this.spawnWaitMs)
            }
          }
        }
        if (!shop) {
          if (runtime.stopped) throw new Error('Stopped.')
          if (lastErr && /no Minecraft connection|not connected|socket/i.test(lastErr.message)) throw lastErr
          throw this._shopFailure(entry, trace.seen, 'shop')
        }
        stage = 'stars'
        let stars = null
        let lastStarErr = null
        for (let attempt = 1; attempt <= this.purchaseAttempts && !runtime.stopped; attempt++) {
          if (attempt > 1) {
            this._set(entry, 'shopping', 'Stars menu did not open — retrying (' + attempt + '/' + this.purchaseAttempts + ')…')
          }
          const starSlot = findShopStarSlot(shop)
          if (starSlot < 0) {
            lastStarErr = new Error('The shop star button was not found.')
            break
          }
          const starsWindow = this._waitWindow(session, (window) => findSkeletonSlot(window) >= 0, this.windowMs, true)
          try {
            await this._click(session, starSlot)
            stars = await starsWindow.promise
            break
          } catch (err) {
            starsWindow.cancel()
            lastStarErr = err
            this._closeWindow(session)
            if (attempt >= this.purchaseAttempts || runtime.stopped) break
            await this.sleep(this.shopRetryMs)
            try {
              shop = await this._openShopWindow(session)
            } catch (openErr) {
              lastStarErr = openErr
              break
            }
          }
        }
        if (!stars) {
          if (runtime.stopped) throw new Error('Stopped.')
          throw lastStarErr || new Error('The server did not open the Stars shop menu.')
        }
        if (chat.hasNoStars()) {
          this._set(entry, 'shopping', 'No stars left.')
          break
        }
        const spawnerSlot = findSkeletonSlot(stars)
        this._set(entry, 'buying', 'Buying a skeleton spawner…')
        stage = 'confirm'
        const confirmWindow = this._waitWindow(session, (window) => findConfirmSlot(window) >= 0, this.windowMs, true)
        try {
          await this._click(session, spawnerSlot)
        } catch (err) {
          confirmWindow.cancel()
          throw err
        }
        let confirm = null
        try {
          confirm = await confirmWindow.promise
        } catch (err) {
          if (chat.hasNoStars()) {
            this._set(entry, 'shopping', 'No stars left.')
            break
          }
          // The server sometimes returns to the shop root instead of opening
          // the lime confirmation. That means the purchase did not happen;
          // report zero purchases and let the account proceed to the TPA
          // instead of showing a permanent error for this row.
          if (!session.online) throw err
          this._set(entry, 'shopping', 'Purchase confirmation did not open — nothing was bought.')
          break
        }
        if (!confirm || runtime.stopped) throw new Error('Stopped.')
        if (chat.hasNoStars()) {
          this._set(entry, 'shopping', 'No stars left.')
          break
        }
        const spawnersBefore = this._spawnerCount(session)
        await this._click(session, findConfirmSlot(confirm))
        // Hugo's rejection text is not readable on some versions: mineflayer
        // only receives the `[HugoSMP]` prefix, even though the client renders
        // the full sentence. The reliable signal is the inventory: a real
        // purchase adds a spawner, while a rejected click closes the window
        // and leaves the inventory unchanged. Do not count the latter.
        const deadline = Date.now() + Math.max(this.confirmWaitMs, 2500)
        let spawnersAfter = spawnersBefore
        while (!runtime.stopped && !chat.hasNoStars() && Date.now() < deadline) {
          spawnersAfter = this._spawnerCount(session)
          if (spawnersBefore !== null && spawnersAfter !== null && spawnersAfter > spawnersBefore) break
          await this.sleep(100)
        }
        spawnersAfter = this._spawnerCount(session)
        if (runtime.stopped) throw new Error('Stopped.')
        if (chat.hasNoStars()) {
          this._set(entry, 'shopping', 'No stars left.')
          break
        }
        if (spawnersBefore !== null && spawnersAfter !== null && spawnersAfter <= spawnersBefore) {
          this._set(entry, 'shopping', 'No stars left.')
          break
        }
        purchases += 1
        entry.purchases = purchases
        entry.starsSpent = purchases * STARS_PER_SKELLY
        entry.updatedAt = this.now()
        this._set(entry, 'shopping', 'Bought ' + purchases + ' skell' + (purchases === 1 ? 'y' : 'ies') + '.')
      } catch (err) {
        if (chat.hasNoStars()) {
          this._set(entry, 'shopping', 'No stars left.')
          break
        }
        if (/The server did not open the expected shop menu/.test(err.message)) {
          throw this._shopFailure(entry, trace.seen, stage)
        }
        throw err
      } finally {
        chat.close()
        this._closeWindow(session)
      }
      if (runtime.stopped) return
    }
    if (purchases >= this.maxPurchases) {
      this._set(entry, 'shopping', 'Stopped at the ' + this.maxPurchases + '-purchase safety cap.')
    }
  }

  _watchDeath(runtime, entry, session) {
    let done = false
    let timer = null
    let resolvePromise = null
    const finish = (value) => {
      if (done) return
      done = true
      if (timer) clearTimeout(timer)
      if (session && typeof session.removeListener === 'function') {
        session.removeListener('death', onDeath)
        session.removeListener('offline', onOffline)
      }
      entry.cancelDeath = null
      if (resolvePromise) resolvePromise(value)
    }
    const onDeath = () => finish('death')
    const onOffline = () => finish('offline')
    const promise = new Promise((resolve) => {
      resolvePromise = resolve
      if (session && typeof session.once === 'function') {
        session.once('death', onDeath)
        session.once('offline', onOffline)
      }
      timer = setTimeout(() => finish('timeout'), this.deathTimeoutMs)
      if (timer && typeof timer.unref === 'function') timer.unref()
    })
    entry.cancelDeath = () => finish('cancelled')
    return { promise, cancel: () => finish('cancelled') }
  }

  /**
   * Free the saved main username before the alts send their TPA requests.
   * When the main is one of the farm accounts, the bot is occupying the exact
   * name the user needs to sign in with. Stop only that account; the alts keep
   * running and the main is brought back after the cashout completes.
   */
  _stopMainAccount(runtime) {
    const entry = runtime.mainEntry
    if (!entry) return
    try {
      if (this.slots && typeof this.slots.stopAccount === 'function') {
        this.slots.stopAccount(runtime.id, entry.authKey)
      }
    } catch (_) {
      /* the next snapshot will show it if the session could not be stopped */
    }
    this._set(entry, 'skipped', 'Main account — log in, accept the TPA, and kill the alts.')
  }

  /** True while the human main can still be seen by one of the AFK alts. */
  _mainVisible(runtime) {
    const target = String(runtime.mainUsername || '').toLowerCase()
    if (!target) return false
    for (const entry of runtime.queue) {
      const session = this.slots.accountSession(runtime.id, entry.authKey)
      const players = session && session.bot && session.bot.players
      if (!players) continue
      for (const name of Object.keys(players)) {
        if (String(name).toLowerCase() === target) return true
      }
    }
    return false
  }

  /** Type /spawn without touching the row status. Returns true when sent. */
  _nudgeSpawn(session) {
    const current = this._position(session)
    if (!current || this._looksLikeSurvivalSpawn(current)) return false
    try {
      this._closeWindow(session)
      session.sendChat('/spawn')
    } catch (_) {
      return false
    }
    return true
  }

  /**
   * Wait for the main, silently retrying /spawn while the account is still in
   * the AFK arena. The row never advertises the move: it stays on
   * "Waiting for main" and the TPA is still sent even if /spawn is ignored.
   */
  async _waitForMainBriefly(runtime, session) {
    const deadline = this.now() + this.mainJoinGraceMs
    let nextSpawnAt = this.now()
    while (!runtime.stopped && this.runtime.get(runtime.id) === runtime) {
      if (this._mainVisible(runtime)) return true
      if (session && this.now() >= nextSpawnAt) {
        this._nudgeSpawn(session)
        nextSpawnAt = this.now() + this.spawnRetryMs
      }
      if (this.now() >= deadline) return false
      await this.sleep(Math.max(100, this.mainReleasePollMs))
    }
    return false
  }

  /** Wait until the human main is on the server so /tpa is not rejected. */
  async _waitForMain(runtime) {
    const deadline = this.now() + this.mainJoinTimeoutMs
    while (!runtime.stopped && this.runtime.get(runtime.id) === runtime) {
      if (this._mainVisible(runtime)) return true
      if (this.now() >= deadline) return false
      await this.sleep(Math.max(100, this.mainReleasePollMs))
    }
    return false
  }

  /**
   * Bring the linked main account back after the cashout is fully finished.
   * The human needs a moment to log off before the bot can use the same name;
   * keep checking the alts' tab lists so the bot does not kick them off.
   */
  async _resumeMain(runtime) {
    const entry = runtime.mainEntry
    if (!entry) return
    await this.sleep(this.mainReleaseDelayMs)
    if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
    const deadline = this.now() + this.mainReleaseTimeoutMs
    while (this._mainVisible(runtime)) {
      if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
      if (this.now() >= deadline) {
        this._set(entry, 'skipped', 'Main account still online. Log off, then start it from the farm.')
        return
      }
      await this.sleep(this.mainReleasePollMs)
    }
    if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
    this._set(entry, 'starting', 'Main account rejoining…')
    const result = this.slots.startAccount(runtime.id, entry.authKey)
    if (!result || !result.ok) {
      this._set(entry, 'error', (result && result.reason) || 'Could not restart the main account.')
      return
    }
    this._set(entry, 'queued', 'Main account rejoining; it will type /afk after joining.')
  }

  /** Put every still-online account back in AFK after a stop or a hard error. */
  _restoreAfk(runtime) {
    if (runtime.running || this.runtime.get(runtime.id) !== runtime) return
    for (const entry of runtime.accounts.values()) {
      if (entry.skip || entry.phase === 'done') continue
      const session = this.slots.accountSession(runtime.id, entry.authKey)
      if (session && session.online && this._restoreOne(session)) {
        this._set(entry, 'done', 'Stopped and back in AFK.')
      }
    }
  }

  _restoreOne(session) {
    this._closeWindow(session)
    try {
      session.sendChat('/afk')
      return true
    } catch (_) {
      /* the connection dropped while stopping */
      return false
    }
  }

  async _returnToAfk(runtime, entry, session) {
    if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
    this._set(entry, 'respawning', 'Killed. Waiting to respawn, then /afk…')
    await this.sleep(this.afkDelayMs)
    if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
    if (!session.online || !session.bot) {
      const ready = await this._waitUntil(() => session.online && session.bot, 30000, runtime)
      if (!ready) throw new Error('The account disconnected before it could return to AFK.')
    }
    if (runtime.stopped || this.runtime.get(runtime.id) !== runtime) return
    session.sendChat('/afk')
    this._set(entry, 'done', 'Back in AFK.')
  }
}

module.exports = {
  CashoutManager,
  CashoutStore,
  STARS_PER_SKELLY,
  cleanMainUsername,
  itemName,
  itemText,
  findShopStarSlot,
  findSkeletonSlot,
  findConfirmSlot,
  isNoStarsMessage,
}
