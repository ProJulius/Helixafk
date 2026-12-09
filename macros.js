'use strict'

/**
 * the macro catalogue behind the panel's "macros" button.
 *
 * a macro is a per-account toggle. when it is on for an account, the manager
 * repeats it on that account while it is online, until the user turns it off.
 * toggles live on each account in the store (`users[id].accounts[].macros`) so
 * they survive restarts, and a host guard keeps a server-specific macro from
 * firing on the wrong server.
 *
 * the mineflayer work is deliberately kept here (not in mc.js) so a broken
 * macro can never affect connecting, auth or the balance reader.
 */

const config = require('./config')

/**
 * @typedef {{key: string, id: string, label: string, summary: string, hosts: string[]}} Macro
 */

/** every macro the macros panel offers. */
const MACRO_LIST = [
  {
    key: 'autoSell',
    id: 'auto-sell',
    kind: 'repeat',
    label: 'Auto Sell (Hugo SMP)',
    summary:
      'Runs /sell, drops your whole inventory into the sell GUI and clicks the paper confirm button. It repeats every 5 seconds until you turn it off.',
    hosts: ['hugo'],
  },
]

/**
 * toggles that are not repeated cycles: they react to something else (a dm in
 * the bot's inbox) so they have no interval and the macro manager never runs
 * them. they still share the same per-user store and the same dm panel.
 */
const TOGGLE_LIST = [
  {
    key: 'chatRelay',
    id: 'type-in-chat',
    kind: 'relay',
    label: 'Type in Chat',
    summary:
      'Anything you DM the bot is typed into the chat of the selected accounts that are online. The bot answers in the DM so you know it went through.',
    hosts: [],
  },
]

/** every toggle the macros dm shows, repeat macros first. */
const ALL_TOGGLES = [...MACRO_LIST, ...TOGGLE_LIST]

const MACRO_KEYS = ALL_TOGGLES.map((macro) => macro.key)

function blankMacros() {
  const out = {}
  for (const key of MACRO_KEYS) out[key] = false
  return out
}

/** coerce whatever was on disk into exactly the known toggles. */
function normalizeMacros(raw) {
  const out = blankMacros()
  if (!raw || typeof raw !== 'object') return out
  for (const key of MACRO_KEYS) out[key] = !!raw[key]
  return out
}

function macroFor(key) {
  return ALL_TOGGLES.find((macro) => macro.key === key) || null
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)))
}

function positive(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : fallback
}

/**
 * a macro that names hosts only runs when the account's server matches one of
 * them - the default server is donutsmp.net, and blasting /sell there would be
 * a mistake.
 */
function macroAllowsSession(session, macro, cfg = config) {
  if (!session) return false
  const configured = cfg && Array.isArray(cfg.AUTO_SELL_HOST_MATCH) ? cfg.AUTO_SELL_HOST_MATCH : null
  const patterns = configured !== null ? configured : (macro && macro.hosts) || []
  if (!patterns.length) return true
  const host = String(session.settings?.host || '')
    .trim()
    .toLowerCase()
  if (!host) return false
  return patterns.some((pattern) => host.includes(String(pattern).toLowerCase()))
}

/** strip minecraft colour codes and any json leftovers from a title. */
function readable(value) {
  return String(value || '')
    .replace(/§[0-9a-fk-or]/gi, ' ')
    .replace(/[{}"\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function itemLabel(item) {
  if (!item) return ''
  const parts = []
  if (item.customName) parts.push(readable(item.customName))
  if (item.displayName) parts.push(readable(item.displayName))
  const nbtDisplay = item.nbt?.value?.display?.value
  if (nbtDisplay) {
    if (typeof nbtDisplay === 'string') parts.push(readable(nbtDisplay))
    else if (nbtDisplay.name) parts.push(readable(nbtDisplay.name))
  }
  return parts.filter(Boolean).join(' ')
}

/**
 * the paper in the sell gui is the confirm button. match the item type first
 * (that is what the servers ship) and fall back to a renamed confirm/accept
 * item, in case hugo smp re-skins it.
 */
function isConfirmItem(item) {
  if (!item) return false
  if (String(item.name || '').toLowerCase() === 'paper') return true
  return /(^|[^a-z])(confirm|sell|accept)([^a-z]|$)/i.test(itemLabel(item))
}

/** where the player's own 36 slots start inside an open window. */
function inventoryStart(window) {
  if (!window) return 0
  if (Number.isInteger(window.inventoryStart)) return window.inventoryStart
  const size = Array.isArray(window.slots) ? window.slots.length : 0
  return Math.max(0, size - 36)
}

function windowTitle(window) {
  if (!window) return ''
  if (window.title) return readable(window.title)
  return readable(window.type)
}

/**
 * a sell gui is recognised by its title or by the paper confirm button. any
 * other open menu is left alone so a chest or a shop never gets emptied.
 */
function looksLikeSellWindow(window) {
  if (!window) return false
  if (/sell/i.test(windowTitle(window))) return true
  const end = inventoryStart(window)
  const slots = Array.isArray(window.slots) ? window.slots : []
  for (let slot = 0; slot < end; slot++) {
    if (isConfirmItem(slots[slot])) return true
  }
  return false
}

/**
 * click one slot, but never let a server that stops answering hold the macro
 * forever. mineflayer's clickWindow can wait on a window transaction that never
 * arrives, and that would keep the session busy and stop every later round.
 */
function clickSlot(bot, slot, button, mode, timeoutMs) {
  const result = Promise.resolve().then(() => bot.clickWindow(slot, button, mode))
  const limit = positive(timeoutMs, 1500)
  if (!limit) return result
  return new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      reject(new Error('the click timed out'))
    }, limit)
    result.then(
      (value) => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        if (done) return
        done = true
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

/**
 * shift-click every item of the player's inventory into the container half of
 * the window. shift-click is mouse mode 1; a plain click would pick the stack up
 * instead of moving it.
 * @returns {Promise<number>} how many slots were asked to move
 */
async function depositInventory(bot, window, options = {}) {
  const sleep = options.sleep || defaultSleep
  const clickDelayMs = positive(options.clickDelayMs, 120)
  const clickTimeoutMs = positive(options.clickTimeoutMs, 1500)
  let moved = 0
  if (!bot || typeof bot.clickWindow !== 'function' || !window) return moved

  const end = Array.isArray(window.slots) ? window.slots.length : 0
  for (let slot = inventoryStart(window); slot < end; slot++) {
    const live = bot.currentWindow
    if (!live || !Array.isArray(live.slots)) break
    if (!live.slots[slot]) continue
    try {
      await clickSlot(bot, slot, 0, 1, clickTimeoutMs)
      moved++
    } catch (_) {
      // the server closed the gui or refused the click; stop moving items
      break
    }
    if (clickDelayMs) await sleep(clickDelayMs)
  }
  return moved
}

/**
 * click the paper/the confirm item inside the container half of the window.
 * @returns {Promise<number>} how many confirm slots were clicked
 */
async function confirmSale(bot, window, options = {}) {
  const sleep = options.sleep || defaultSleep
  const clickDelayMs = positive(options.clickDelayMs, 120)
  const clickTimeoutMs = positive(options.clickTimeoutMs, 1500)
  let confirmed = 0
  if (!bot || typeof bot.clickWindow !== 'function' || !window) return confirmed

  const end = inventoryStart(window)
  for (let slot = 0; slot < end; slot++) {
    const live = bot.currentWindow
    if (!live || !Array.isArray(live.slots)) break
    if (!isConfirmItem(live.slots[slot])) continue
    try {
      await clickSlot(bot, slot, 0, 0, clickTimeoutMs)
      confirmed++
    } catch (_) {
      break
    }
    if (clickDelayMs) await sleep(clickDelayMs)
  }
  return confirmed
}

/**
 * one auto sell cycle: /sell, wait for the gui, move everything, confirm.
 *
 * @param {{bot: object, online: boolean, config?: object}} session
 * @param {{sleep?: function, config?: object}} [options]
 * @returns {Promise<{skipped: boolean, reason: string|null, moved: number, confirmed: number}>}
 */
async function sellCycle(session, options = {}) {
  const cfg = options.config || (session && session.config) || config
  const sleep = options.sleep || defaultSleep
  const timing = {
    command: cfg.AUTO_SELL_COMMAND || '/sell',
    openDelayMs: positive(cfg.AUTO_SELL_OPEN_DELAY_MS, 300),
    windowWaitMs: positive(cfg.AUTO_SELL_WINDOW_WAIT_MS, 2000),
    windowPollMs: Math.max(1, positive(cfg.AUTO_SELL_WINDOW_POLL_MS, 100)),
    clickDelayMs: positive(cfg.AUTO_SELL_CLICK_DELAY_MS, 120),
    clickTimeoutMs: positive(cfg.AUTO_SELL_CLICK_TIMEOUT_MS, 1500),
    closeDelayMs: positive(cfg.AUTO_SELL_CLOSE_DELAY_MS, 300),
  }

  const out = { skipped: false, reason: null, moved: 0, confirmed: 0 }
  const bot = session && session.bot
  if (!bot || !session.online) {
    out.skipped = true
    out.reason = 'the account is offline'
    return out
  }

  // a leftover sell gui from the previous round is reused; any other menu means
  // the player (or another macro) is doing something, so leave it alone
  let window = bot.currentWindow
  const reusedWindow = !!window
  if (window && !looksLikeSellWindow(window)) {
    out.skipped = true
    out.reason = `a different menu is open (${windowTitle(window) || 'unknown'}), leaving it alone`
    return out
  }

  if (!window) {
    try {
      bot.chat(timing.command)
    } catch (err) {
      out.reason = `could not run ${timing.command}: ${err.message}`
      return out
    }
    // the requested 0.3 s pause, then keep an eye out for a slower server
    await sleep(timing.openDelayMs)
    window = bot.currentWindow
    for (let waited = 0; !window && waited < timing.windowWaitMs; waited += timing.windowPollMs) {
      await sleep(timing.windowPollMs)
      window = bot.currentWindow
    }
  }

  if (!window) {
    out.reason = 'the sell gui did not open'
    return out
  }

  out.moved = await depositInventory(bot, window, {
    sleep,
    clickDelayMs: timing.clickDelayMs,
    clickTimeoutMs: timing.clickTimeoutMs,
  })

  // a freshly opened sell gui with nothing to deposit is closed straight away
  // instead of clicking confirm on an empty sale. that empty confirm was what
  // spammed the server every 5 s and made the macro look like it never stops.
  if (out.moved === 0 && !reusedWindow) {
    out.skipped = true
    const opened = bot.currentWindow
    if (opened && typeof bot.closeWindow === 'function') {
      try {
        bot.closeWindow(opened)
      } catch (_) {
        /* already closed */
      }
    }
    return out
  }

  const current = bot.currentWindow
  if (!current) {
    out.reason = 'the sell gui closed while items were moving'
    return out
  }

  out.confirmed = await confirmSale(bot, current, {
    sleep,
    clickDelayMs: timing.clickDelayMs,
    clickTimeoutMs: timing.clickTimeoutMs,
  })

  if (out.moved > 0 && out.confirmed === 0) {
    out.reason = 'the paper confirm item was not in the sell gui'
  }

  // the server normally closes the confirmed gui; if it does not, close it so
  // the next cycle starts from /sell again instead of reusing a dead menu. a
  // menu that still holds freshly deposited items is left alone so the next
  // round can confirm them.
  await sleep(timing.closeDelayMs)
  const leftover = bot.currentWindow
  if (
    leftover &&
    looksLikeSellWindow(leftover) &&
    (out.confirmed > 0 || out.moved === 0) &&
    typeof bot.closeWindow === 'function'
  ) {
    try {
      bot.closeWindow(leftover)
    } catch (_) {
      /* already closed */
    }
  }

  return out
}

/**
 * runs every enabled macro on every online account, once per interval.
 *
 * the manager never touches a session that is offline or already busy, so a
 * slow sell gui cannot stack cycles, and turning a macro off stops new cycles
 * immediately while letting the current one finish.
 */
class MacroManager {
  constructor(options = {}) {
    this.store = options.store
    this.slots = options.slots
    this.config = options.config || config
    this.sleep = options.sleep || defaultSleep
    this.setInterval = options.setInterval || setInterval
    this.clearInterval = options.clearInterval || clearInterval
    this.timer = null
    this.busy = new Set()
    this.noted = new Set()
  }

  get intervalMs() {
    const value = Number(this.config.AUTO_SELL_INTERVAL_MS)
    return Math.max(1000, Number.isFinite(value) ? value : 5000)
  }

  /**
   * @param {{runNow?: boolean}} [options]
   */
  start(options = {}) {
    if (this.timer) return this.timer
    this.timer = this.setInterval(() => {
      this.tick().catch(() => {})
    }, this.intervalMs)
    if (typeof this.timer.unref === 'function') this.timer.unref()
    if (options.runNow !== false) this.tick().catch(() => {})
    return this.timer
  }

  stop() {
    if (this.timer) {
      this.clearInterval(this.timer)
      this.timer = null
    }
    this.busy.clear()
    this.noted.clear()
  }

  /** run one round of every enabled macro. resolves with how many ran. */
  async tick() {
    const sessions =
      this.slots && typeof this.slots.activeSessions === 'function'
        ? this.slots.activeSessions()
        : []

    const jobs = []
    for (const session of sessions) {
      if (!session || !session.online) continue

      // a slot that just joined is left alone until it has settled, so a macro
      // can never run during the join/lobby phase or interrupt a reconnect
      const settleMs = Math.max(0, Number(this.config.MACRO_SETTLE_MS) || 0)
      const since = Number(session.onlineSince) || 0
      if (settleMs && since && Date.now() - since < settleMs) continue

      let enabled = false
      try {
        const perAccount =
          typeof this.store.accountMacros === 'function'
            ? this.store.accountMacros(session.userId, session.accountKey)
            : null
        enabled = perAccount
          ? !!perAccount.autoSell
          : !!this.store.macros(session.userId).autoSell
      } catch (_) {
        enabled = false
      }
      if (!enabled) {
        this._clearNotes(session)
        continue
      }

      const macro = macroFor('autoSell')
      if (!macroAllowsSession(session, macro, this.config)) {
        this._noteOnce(
          session,
          `${macro.label} only runs on a hugo smp server, this account is on ${session.settings?.host || 'an unknown server'}`
        )
        continue
      }

      if (this.busy.has(session.slotId)) continue
      this.busy.add(session.slotId)

      jobs.push(
        (async () => {
          try {
            const result = await this.runAutoSell(session)
            if (result && result.reason) {
              this._noteOnce(session, `${macro.label}: ${result.reason}`)
            } else if (result && result.confirmed) {
              this._clearNotes(session)
              session.log?.(`${macro.label}: moved ${result.moved} stack(s) and confirmed the sale`)
            }
          } catch (err) {
            this._noteOnce(session, `${macro.label} failed: ${err.message}`)
          } finally {
            this.busy.delete(session.slotId)
          }
        })()
      )
    }

    await Promise.allSettled(jobs)
    return jobs.length
  }

  runAutoSell(session, options = {}) {
    return sellCycle(session, {
      config: this.config,
      sleep: this.sleep,
      ...options,
    })
  }

  _noteOnce(session, message) {
    const key = `${session.slotId}|${message}`
    if (this.noted.has(key)) return
    this.noted.add(key)
    session.log?.(message)
  }

  _clearNotes(session) {
    const prefix = `${session.slotId}|`
    for (const key of [...this.noted]) {
      if (key.startsWith(prefix)) this.noted.delete(key)
    }
  }
}

module.exports = {
  MACRO_LIST,
  TOGGLE_LIST,
  ALL_TOGGLES,
  MACRO_KEYS,
  MacroManager,
  blankMacros,
  normalizeMacros,
  macroFor,
  macroAllowsSession,
  isConfirmItem,
  looksLikeSellWindow,
  windowTitle,
  inventoryStart,
  depositInventory,
  confirmSale,
  clickSlot,
  sellCycle,
}
