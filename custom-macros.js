'use strict'

/**
 * Customer-built macros for the website's macro studio.
 *
 * A custom macro is a small linear visual script:
 *
 *   trigger -> one or more ordered steps -> optional stop conditions
 *
 * It is saved per website account in `data/users.json`, assigned to one or more
 * linked Minecraft accounts, and only ever runs on those accounts.
 *
 * The expansion keeps the Raspberry Pi cool:
 *  - every trigger is either an event forwarded by `mc.js` or a cheap state
 *    check on the single shared 1-second tick;
 *  - state scans only run while at least one enabled macro of that type is
 *    assigned to an online account;
 *  - the per-user macro list is cached for a second, so a burst of chat or
 *    entities does not re-read and re-normalize the store;
 *  - noisy triggers have a per-account cooldown and the per-session lock stops
 *    runs from stacking;
 *  - entity/sound/block listeners only allocate a small payload; mineflayer has
 *    already parsed the packet at that point.
 */

const crypto = require('crypto')
const config = require('./config')
const { sellCycle } = require('./macros')

// Hard storage ceiling. Plans decide the usable allowance (Business and
// legacy grants are unlimited in practice); this only stops runaway files.
const MAX_MACROS = 500
const MAX_STEPS = 20
const MAX_ACCOUNTS_PER_MACRO = 50
const MAX_NAME = 48
const MAX_CHAT = 240
const MAX_MATCH = 120
const MIN_TIMER_SEC = 10
const MAX_TIMER_SEC = 24 * 60 * 60
const MIN_WAIT_SEC = 0.2
const MAX_WAIT_SEC = 60
const MAX_RUN_SEC = 60 * 60
const TICK_MS = 1000
const DEFAULT_SETTLE_MS = 2500
const CHAT_ECHO_MS = 4000
const MACRO_CACHE_MS = 1000
const EVENT_COOLDOWN_MS = 1000
const NOISY_COOLDOWN_MS = 1500
const SOUND_FORWARD_MS = 250

// ---------------------------------------------------------------------------
// field builders - the same descriptors are sent to the browser, so the editor
// renders the inspector from the catalogue instead of hard-coding every type.
// ---------------------------------------------------------------------------
function num(key, label, min, max, value, extra = {}) {
  return { key, label, type: 'number', min, max, default: value, ...extra }
}

function text(key, label, maxLength, extra = {}) {
  return { key, label, type: 'text', default: '', maxLength, ...extra }
}

function area(key, label, maxLength, extra = {}) {
  return { key, label, type: 'textarea', default: '', maxLength, ...extra }
}

function pick(key, label, options, value, extra = {}) {
  return { key, label, type: 'select', options, default: value, ...extra }
}

const ON_OFF = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
]
const DIRECTIONS = [
  { value: 'forward', label: 'Forward' },
  { value: 'back', label: 'Back' },
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
]
const PHASES = [
  { value: 'day', label: 'Day' },
  { value: 'night', label: 'Night' },
]

// ---------------------------------------------------------------------------
// triggers
// ---------------------------------------------------------------------------
const TRIGGERS = [
  {
    type: 'infinite',
    label: 'Infinite',
    summary: 'Runs the steps again and again while the account is online. No trigger needed.',
    icon: 'repeat',
    fields: [
      num('everySec', 'Pause between runs', 1, 3600, 5, {
        suffix: ' s',
        hint: 'The pause starts after a run finishes.',
      }),
    ],
  },
  {
    type: 'join',
    label: 'Join',
    summary: 'Once, when an assigned account joins the server.',
    icon: 'join',
    fields: [],
  },
  {
    type: 'disconnect',
    label: 'Disconnect',
    summary: 'When an assigned account drops off the server.',
    icon: 'disconnect',
    fields: [],
  },
  {
    type: 'worldChange',
    label: 'World change',
    summary: 'When the server moves the account to another dimension.',
    icon: 'world',
    fields: [],
  },
  {
    type: 'schedule',
    label: 'Schedule',
    summary: 'Once a day at a time you choose.',
    icon: 'schedule',
    fields: [
      text('at', 'Time (24h)', 5, {
        required: true,
        placeholder: '12:00',
        hint: 'Runs once a day at this time on the bot machine (HH:MM).',
      }),
    ],
  },
  {
    type: 'called',
    label: 'Called',
    summary: 'When a chat line contains a name you choose.',
    icon: 'called',
    fields: [
      text('match', 'Name to listen for', 60, {
        placeholder: 'empty = your account name',
        hint: 'Leave empty to fire when somebody types this account name.',
      }),
    ],
  },
  {
    type: 'damaged',
    label: 'Damaged',
    summary: 'When the account loses health.',
    icon: 'damaged',
    fields: [num('min', 'Minimum damage', 1, 19, 1, { suffix: ' HP' })],
  },
  {
    type: 'mobLeaves',
    label: 'Mob leaves',
    summary: 'When a mob disappears from view.',
    icon: 'mob',
    fields: [text('name', 'Mob name', 60, { placeholder: 'empty = any mob' })],
  },
  {
    type: 'playerDisappears',
    label: 'Player disappears',
    summary: 'When a player leaves your view distance.',
    icon: 'player',
    fields: [text('name', 'Player name', 60, { placeholder: 'empty = any player' })],
  },
  {
    type: 'playerLeaves',
    label: 'Player leaves',
    summary: 'When a player leaves the server.',
    icon: 'player',
    fields: [text('name', 'Player name', 60, { placeholder: 'empty = any player' })],
  },
  {
    type: 'itemAppears',
    label: 'Item appears',
    summary: 'When a dropped item appears near the account.',
    icon: 'item',
    fields: [text('name', 'Item name', 60, { placeholder: 'empty = any item' })],
  },
  {
    type: 'teleported',
    label: 'Teleported',
    summary: 'When the server teleports the account.',
    icon: 'teleport',
    fields: [],
  },
  {
    type: 'signOpens',
    label: 'Sign opens',
    summary: 'When a sign editor opens.',
    icon: 'sign',
    fields: [],
  },
  {
    type: 'botStopsMoving',
    label: 'Bot stops moving',
    summary: 'When the account has stood still for a while.',
    icon: 'idle',
    fields: [num('forSec', 'Standing still for', 1, 60, 5, { suffix: ' s' })],
  },
  {
    type: 'nightDay',
    label: 'Night / day',
    summary: 'When the world turns from day to night or back.',
    icon: 'night',
    fields: [pick('phase', 'Phase', PHASES, 'night')],
  },
  {
    type: 'blockBroken',
    label: 'Block broken',
    summary: 'When a block is broken near the account.',
    icon: 'block',
    fields: [text('block', 'Block name', 48, { placeholder: 'empty = any block' })],
  },
  {
    type: 'timer',
    label: 'Timer',
    summary: 'Repeats while an assigned account is online.',
    icon: 'timer',
    fields: [num('everySec', 'Repeat every', MIN_TIMER_SEC, MAX_TIMER_SEC, 60, { suffix: ' s' })],
  },
  {
    type: 'death',
    label: 'Death',
    summary: 'When an assigned account dies.',
    icon: 'death',
    fields: [],
  },
  {
    type: 'chat',
    label: 'Chat message',
    summary: 'When a chat message contains your text.',
    icon: 'chat',
    fields: [
      text('match', 'Message contains', MAX_MATCH, {
        required: true,
        placeholder: 'e.g. welcome',
        hint: 'Case-insensitive. System and player chat both count.',
      }),
    ],
  },
  {
    type: 'mobAppears',
    label: 'Mob appears',
    summary: 'When a mob comes into view.',
    icon: 'mob',
    fields: [text('name', 'Mob name', 60, { placeholder: 'empty = any mob' })],
  },
  {
    type: 'playerAppears',
    label: 'Player appears',
    summary: 'When a player comes into view.',
    icon: 'player',
    fields: [text('name', 'Player name', 60, { placeholder: 'empty = any player' })],
  },
  {
    type: 'playerJoins',
    label: 'Player joins',
    summary: 'When a player joins the server.',
    icon: 'player',
    fields: [text('name', 'Player name', 60, { placeholder: 'empty = any player' })],
  },
  {
    type: 'inventoryFull',
    label: 'Inventory full',
    summary: 'When only a few inventory slots are free.',
    icon: 'inventory',
    fields: [num('slots', 'Free slots at or below', 0, 10, 0)],
  },
  {
    type: 'itemDisappears',
    label: 'Item disappears',
    summary: 'When a dropped item disappears or is picked up.',
    icon: 'item',
    fields: [text('name', 'Item name', 60, { placeholder: 'empty = any item' })],
  },
  {
    type: 'windowOpens',
    label: 'Window opens',
    summary: 'When a chest, menu, shop or other window opens.',
    icon: 'window',
    fields: [text('match', 'Title contains', 80, { placeholder: 'empty = any window' })],
  },
  {
    type: 'dialogOpens',
    label: 'Dialog opens',
    summary: 'When a server dialog or custom menu opens.',
    icon: 'dialog',
    fields: [],
  },
  {
    type: 'blockInRange',
    label: 'Block in range',
    summary: 'While a chosen block is within reach.',
    icon: 'block',
    fields: [
      text('block', 'Block name', 48, { required: true, placeholder: 'e.g. diamond_ore' }),
      num('radius', 'Search radius', 1, 8, 4, { suffix: ' blocks' }),
    ],
  },
  {
    type: 'itemDurability',
    label: 'Tool durability',
    summary: 'When the held tool is nearly worn out.',
    icon: 'durability',
    fields: [num('percent', 'Durability at or below', 1, 100, 10, { suffix: '%' })],
  },
  {
    type: 'soundPlays',
    label: 'Sound plays',
    summary: 'When a named sound is heard.',
    icon: 'sound',
    fields: [text('match', 'Sound name contains', 80, { placeholder: 'empty = any sound' })],
  },
  {
    type: 'healthLow',
    label: 'Health low',
    summary: 'When health reaches a threshold.',
    icon: 'health',
    fields: [num('health', 'Health at or below', 1, 19, 6, { suffix: ' HP' })],
  },
  {
    type: 'hungerLow',
    label: 'Hunger low',
    summary: 'When hunger reaches a threshold.',
    icon: 'hunger',
    fields: [num('food', 'Hunger at or below', 1, 19, 6)],
  },
  {
    type: 'respawn',
    label: 'Respawn',
    summary: 'When the account respawns after a death.',
    icon: 'respawn',
    fields: [],
  },
  {
    type: 'manual',
    label: 'Manual',
    summary: 'Only when you press Run now.',
    icon: 'manual',
    fields: [],
  },
]

// ---------------------------------------------------------------------------
// actions
// ---------------------------------------------------------------------------
const ACTIONS = [
  {
    type: 'chat',
    label: 'Send chat',
    summary: 'Type a message or /command into the game.',
    icon: 'chat',
    fields: [
      area('text', 'Message or command', MAX_CHAT, {
        required: true,
        placeholder: 'e.g. /home or hello world',
        hint: 'Sent exactly as written. Prefix with / to run a command.',
      }),
    ],
  },
  {
    type: 'wait',
    label: 'Wait',
    summary: 'Pause before the next step.',
    icon: 'timer',
    fields: [
      num('seconds', 'Pause for', MIN_WAIT_SEC, MAX_WAIT_SEC, 1, { step: 0.1, suffix: ' s' }),
    ],
  },
  {
    type: 'sell',
    label: 'Auto sell',
    summary: 'Run the Hugo SMP /sell cycle.',
    icon: 'sell',
    fields: [],
  },
  {
    type: 'stop',
    label: 'Stop account',
    summary: 'Disconnect this account.',
    icon: 'stop',
    fields: [],
  },
  {
    type: 'halt',
    label: 'End macro',
    summary: 'Stop this run without disconnecting.',
    icon: 'halt',
    fields: [],
  },
  {
    type: 'jump',
    label: 'Jump',
    summary: 'Jump once.',
    icon: 'jump',
    fields: [],
  },
  {
    type: 'sneak',
    label: 'Sneak',
    summary: 'Turn sneaking on or off.',
    icon: 'sneak',
    fields: [pick('on', 'Sneak', ON_OFF, 'on')],
  },
  {
    type: 'sprint',
    label: 'Sprint',
    summary: 'Turn sprinting on or off.',
    icon: 'sprint',
    fields: [pick('on', 'Sprint', ON_OFF, 'on')],
  },
  {
    type: 'move',
    label: 'Move',
    summary: 'Walk in one direction for a moment.',
    icon: 'move',
    fields: [
      pick('direction', 'Direction', DIRECTIONS, 'forward'),
      num('seconds', 'For', 0.1, 10, 0.6, { step: 0.1, suffix: ' s' }),
    ],
  },
  {
    type: 'look',
    label: 'Look',
    summary: 'Turn the camera to a yaw and pitch.',
    icon: 'look',
    fields: [
      num('yaw', 'Yaw', -180, 180, 0, { suffix: '\u00b0' }),
      num('pitch', 'Pitch', -90, 90, 0, { suffix: '\u00b0' }),
    ],
  },
  {
    type: 'equip',
    label: 'Equip item',
    summary: 'Put an inventory item in the hand.',
    icon: 'equip',
    fields: [text('item', 'Item name', 64, { required: true, placeholder: 'e.g. diamond_pickaxe' })],
  },
  {
    type: 'drop',
    label: 'Drop item',
    summary: 'Drop items from the inventory.',
    icon: 'drop',
    fields: [
      text('item', 'Item name', 64, { required: true, placeholder: 'e.g. cobblestone' }),
      num('count', 'Count', 1, 64, 1),
    ],
  },
  {
    type: 'use',
    label: 'Use held item',
    summary: 'Right-click the item in the hand.',
    icon: 'use',
    fields: [],
  },
  {
    type: 'attack',
    label: 'Attack',
    summary: 'Hit the nearest matching mob or player.',
    icon: 'attack',
    fields: [
      text('name', 'Target name', 60, { placeholder: 'empty = any mob or player' }),
      num('radius', 'Reach', 1, 8, 4, { suffix: ' blocks' }),
    ],
  },
  {
    type: 'eat',
    label: 'Eat',
    summary: 'Eat food from the inventory.',
    icon: 'eat',
    fields: [],
  },
  {
    type: 'respawn',
    label: 'Respawn',
    summary: 'Respawn after a death.',
    icon: 'respawn',
    fields: [],
  },
  {
    type: 'reconnect',
    label: 'Reconnect',
    summary: 'Disconnect, then come back automatically.',
    icon: 'reconnect',
    fields: [num('seconds', 'Come back after', 1, 300, 5, { suffix: ' s' })],
  },
  {
    type: 'sleep',
    label: 'Sleep in bed',
    summary: 'Use the nearest bed within 8 blocks.',
    icon: 'sleep',
    fields: [],
  },
  {
    type: 'still',
    label: 'Stop moving',
    summary: 'Release every movement key.',
    icon: 'idle',
    fields: [],
  },
]

const TRIGGER_BY_TYPE = new Map(TRIGGERS.map((entry) => [entry.type, entry]))
const ACTION_BY_TYPE = new Map(ACTIONS.map((entry) => [entry.type, entry]))
const TRIGGER_TYPES = new Set(TRIGGER_BY_TYPE.keys())
const ACTION_TYPES = new Set(ACTION_BY_TYPE.keys())

// ---------------------------------------------------------------------------
// normalization
// ---------------------------------------------------------------------------
function clampText(value, max) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max)
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, min), max)
}

function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`
}

function validId(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{3,64}$/i.test(value)
}

function normalizeFieldValue(raw, field) {
  const value = raw === null || raw === undefined ? undefined : raw
  if (field.type === 'number') {
    const step = Number(field.step) > 0 ? Number(field.step) : 1
    const clamped = clampNumber(value, field.min, field.max, field.default)
    const snapped = Math.round(clamped / step) * step
    return Math.round(snapped * 1000) / 1000
  }
  if (field.type === 'select') {
    const allowed = new Set((field.options || []).map((option) => option.value))
    const text = String(value === undefined ? '' : value)
    return allowed.has(text) ? text : field.default
  }
  return clampText(value, field.maxLength || MAX_MATCH)
}

function normalizeFields(raw, info, required) {
  const out = {}
  for (const field of info.fields || []) {
    out[field.key] = normalizeFieldValue(raw ? raw[field.key] : undefined, field)
  }
  if (required) {
    for (const field of info.fields || []) {
      if (field.required && !String(out[field.key] || '').trim()) return null
    }
  }
  return out
}

function normalizeTrigger(raw) {
  const type = raw && TRIGGER_TYPES.has(raw.type) ? raw.type : 'manual'
  const info = TRIGGER_BY_TYPE.get(type)
  return { type, ...normalizeFields(raw, info, false) }
}

function normalizeStep(raw, index) {
  if (!raw || typeof raw !== 'object') return null
  const type = ACTION_TYPES.has(raw.type) ? raw.type : null
  if (!type) return null

  const info = ACTION_BY_TYPE.get(type)
  const fields = normalizeFields(raw, info, true)
  if (!fields) return null

  return {
    id: validId(raw.id) ? raw.id : `st_${index}_${type}`,
    type,
    ...fields,
  }
}

function normalizeStop(raw) {
  const out = { onDeath: false, afterSec: 0 }
  if (!raw || typeof raw !== 'object') return out
  out.onDeath = raw.onDeath === true
  out.afterSec = Math.round(clampNumber(raw.afterSec, 0, MAX_RUN_SEC, 0))
  return out
}

function normalizeAccounts(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  for (const value of raw) {
    const key = clampText(value, 128)
    if (!key || out.includes(key)) continue
    out.push(key)
    if (out.length >= MAX_ACCOUNTS_PER_MACRO) break
  }
  return out
}

/**
 * Coerce anything stored or posted into a safe macro, or null when it has no
 * usable name. Unknown trigger/action types are dropped rather than trusted.
 */
function normalizeCustomMacro(raw, options = {}) {
  if (!raw || typeof raw !== 'object') return null
  const name = clampText(raw.name, MAX_NAME)
  if (!name) return null

  const now = Number(options.now) || Date.now()
  const steps = []
  if (Array.isArray(raw.steps)) {
    for (const entry of raw.steps) {
      if (steps.length >= MAX_STEPS) break
      const step = normalizeStep(entry, steps.length)
      if (step) steps.push(step)
    }
  }

  return {
    id: validId(raw.id) ? raw.id : randomId('cm'),
    name,
    trigger: normalizeTrigger(raw.trigger),
    steps,
    accounts: normalizeAccounts(raw.accounts),
    stop: normalizeStop(raw.stop),
    enabled: raw.enabled === true,
    createdAt: Number(raw.createdAt) > 0 ? Math.trunc(Number(raw.createdAt)) : now,
    updatedAt: Number(raw.updatedAt) > 0 ? Math.trunc(Number(raw.updatedAt)) : now,
  }
}

function normalizeCustomMacroList(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const entry of raw) {
    const macro = normalizeCustomMacro(entry)
    if (!macro || seen.has(macro.id)) continue
    seen.add(macro.id)
    out.push(macro)
    if (out.length >= MAX_MACROS) break
  }
  return out
}

function triggerLabel(trigger) {
  return (TRIGGER_BY_TYPE.get(trigger && trigger.type) || TRIGGERS[0]).label
}

function assignedTo(macro, authKey) {
  return !!(macro && Array.isArray(macro.accounts) && macro.accounts.includes(String(authKey)))
}

function includesText(value, needle) {
  const text = String(value || '').toLowerCase()
  const match = String(needle || '').trim().toLowerCase()
  if (!match) return true
  return text.includes(match)
}

function control(bot, name, on) {
  if (!bot || typeof bot.setControlState !== 'function') return
  bot.setControlState(name, !!on)
}

function stopControl(bot, name) {
  if (!bot || typeof bot.setControlState !== 'function') return
  try {
    bot.setControlState(name, false)
  } catch (_) {
    /* a closed connection must not turn a clean run into a crash */
  }
}

function blockId(bot, name) {
  const wanted = String(name || '').trim().replace(/^minecraft:/i, '')
  if (!wanted) return null
  const registry = bot && bot.registry && bot.registry.blocksByName
  if (!registry) return null
  const entry = registry[wanted] || registry[`minecraft:${wanted}`]
  return entry ? entry.id : null
}

function findInventoryItem(bot, name) {
  const needle = String(name || '').trim().toLowerCase()
  const inventory = bot && bot.inventory
  if (!inventory || typeof inventory.items !== 'function') return null
  const items = inventory.items()
  if (!needle) return items[0] || null
  return (
    items.find((item) => String(item.name || '').toLowerCase() === needle) ||
    items.find((item) => String(item.name || '').toLowerCase().includes(needle)) ||
    null
  )
}

function freeSlots(bot) {
  const inventory = bot && bot.inventory
  if (!inventory) return -1
  if (typeof inventory.emptySlotCount === 'function') return inventory.emptySlotCount()
  const slots = Array.isArray(inventory.slots) ? inventory.slots : []
  return slots.filter((slot) => !slot).length
}

function durabilityPercent(item) {
  if (!item) return null
  const used = Number(item.durabilityUsed)
  const max = Number(item.maxDurability)
  if (!Number.isFinite(used) || !Number.isFinite(max) || max <= 0) return null
  return Math.max(0, Math.min(100, Math.round(((max - used) / max) * 100)))
}

function timePhase(bot) {
  const clock = bot && bot.time
  if (!clock) return null
  const value = Number(clock.timeOfDay)
  if (!Number.isFinite(value)) return null
  const normalized = ((value % 24000) + 24000) % 24000
  return normalized >= 13000 && normalized < 23000 ? 'night' : 'day'
}

function distance(a, b) {
  if (!a || !b) return Infinity
  const dx = Number(a.x) - Number(b.x)
  const dy = Number(a.y) - Number(b.y)
  const dz = Number(a.z) - Number(b.z)
  if (![dx, dy, dz].every(Number.isFinite)) return Infinity
  return Math.sqrt(dx * dx + dy * dy + dz * dz)
}

/**
 * Runs custom macros on the live slots. Kept separate from `MacroManager`
 * (which repeats the built-in toggles) so a custom script cannot change the
 * built-in auto-sell timing or keep a connection alive by itself.
 */
class CustomMacroManager {
  constructor(options = {}) {
    this.store = options.store
    this.slots = options.slots
    this.config = options.config || config
    this.sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.now = options.now || Date.now
    this.setInterval = options.setInterval || setInterval
    this.clearInterval = options.clearInterval || clearInterval
    this.setTimeout = options.setTimeout || setTimeout
    this.clearTimeout = options.clearTimeout || clearTimeout
    this.timer = null
    this.started = false
    this.busy = new Set()
    this.pending = new Set()
    this.queues = new Map()
    this.pumping = new Set()
    this.lastTimer = new Map()
    this.lastInfinite = new Map()
    this.lastSent = new Map()
    this.deaths = new Map()
    this.lastTrigger = new Map()
    this.lastSchedule = new Map()
    this.lastState = new Map()
    this.lastVitals = new Map()
    this.lastPhase = new Map()
    this.lastPos = new Map()
    this.stillSince = new Map()
    this.lastSoundAt = new Map()
    this.macroCache = new Map()
    this.handlers = []
    this.timers = new Set()
  }

  get settleMs() {
    const value = Number(this.config.CUSTOM_MACRO_SETTLE_MS)
    return Math.max(0, Number.isFinite(value) ? value : DEFAULT_SETTLE_MS)
  }

  start() {
    if (this.started || !this.slots || typeof this.slots.on !== 'function') return this
    this.started = true
    this._listen('online', (payload) => this._onOnline(payload))
    this._listen('offline', (payload) => this._onOffline(payload))
    this._listen('death', (payload) => this._onDeath(payload))
    this._listen('chat', (payload) => this._onChat(payload))
    this._listen('health', (payload) => this._onHealth(payload))
    this._listen('respawn', (payload) => this._onSimple(payload, 'respawn'))
    this._listen('entity', (payload) => this._onEntity(payload))
    this._listen('player', (payload) => this._onPlayer(payload))
    this._listen('window', (payload) => this._onWindow(payload))
    this._listen('teleport', (payload) => this._onSimple(payload, 'teleported'))
    this._listen('world', (payload) => this._onSimple(payload, 'worldChange'))
    this._listen('blockBroken', (payload) => this._onBlockBroken(payload))
    this._listen('sound', (payload) => this._onSound(payload))
    this.timer = this.setInterval(() => this._tick(), TICK_MS)
    if (this.timer && typeof this.timer.unref === 'function') this.timer.unref()
    return this
  }

  stop() {
    this.started = false
    if (this.timer) {
      this.clearInterval(this.timer)
      this.timer = null
    }
    for (const { event, handler } of this.handlers) {
      if (typeof this.slots.off === 'function') this.slots.off(event, handler)
      else if (typeof this.slots.removeListener === 'function') this.slots.removeListener(event, handler)
    }
    this.handlers = []
    for (const handle of this.timers) {
      this.clearTimeout(handle)
    }
    this.timers.clear()
    this.busy.clear()
    this.pending.clear()
    this.queues.clear()
    this.pumping.clear()
    this.lastTimer.clear()
    this.lastSent.clear()
    this.deaths.clear()
    this.lastTrigger.clear()
    this.lastSchedule.clear()
    this.lastState.clear()
    this.lastVitals.clear()
    this.lastPhase.clear()
    this.lastPos.clear()
    this.stillSince.clear()
    this.lastSoundAt.clear()
    this.macroCache.clear()
  }

  _listen(event, handler) {
    this.slots.on(event, handler)
    this.handlers.push({ event, handler })
  }

  _schedule(fn) {
    const handle = this.setTimeout(() => {
      this.timers.delete(handle)
      Promise.resolve()
        .then(fn)
        .catch(() => {})
    }, this.settleMs)
    if (handle && typeof handle.unref === 'function') handle.unref()
    this.timers.add(handle)
    return handle
  }

  _macros(userId) {
    if (!this.store || typeof this.store.customMacros !== 'function') return []
    try {
      return this.store.customMacros(userId)
    } catch (_) {
      return []
    }
  }

  /** one-second cache: entity/chat bursts must not re-normalize the store. */
  _macroList(userId) {
    const key = String(userId)
    const at = this.now()
    const cached = this.macroCache.get(key)
    if (cached && at - cached.at < MACRO_CACHE_MS) return cached.list
    const list = this._macros(key)
    this.macroCache.set(key, { at, list })
    return list
  }

  _enabled(userId, trigger) {
    return this._macroList(userId).filter(
      (macro) => macro.enabled && macro.trigger && macro.trigger.type === trigger
    )
  }

  _session(userId, authKey) {
    if (!this.slots || typeof this.slots.accountSession !== 'function') return null
    return this.slots.accountSession(userId, authKey)
  }

  _lockKey(userId, authKey) {
    return `${String(userId)}:${String(authKey)}`
  }

  /**
   * Serialise macro runs per account. Triggers that arrive while that account
   * is already running are queued once (never stacked), so a burst of sounds
   * or a tick with several matching state triggers cannot starve the others.
   * Manual "Run now" still refuses when the account is busy.
   */
  _queueRun(userId, authKey, macroId, source) {
    const lock = this._lockKey(userId, authKey)
    const key = `${macroId}:${authKey}`
    if (this.pending.has(key)) return
    this.pending.add(key)
    let queue = this.queues.get(lock)
    if (!queue) {
      queue = []
      this.queues.set(lock, queue)
    }
    queue.push(() =>
      this.runMacro(macroId, { userId, authKeys: [authKey], source }).finally(() => {
        this.pending.delete(key)
      })
    )
    this._pump(lock)
  }

  _pump(lock) {
    if (this.pumping.has(lock)) return
    const queue = this.queues.get(lock)
    if (!queue || !queue.length) {
      this.queues.delete(lock)
      return
    }
    this.pumping.add(lock)
    const run = queue.shift()
    Promise.resolve()
      .then(run)
      .catch(() => {})
      .then(() => {
        this.pumping.delete(lock)
        this._pump(lock)
      })
  }

  _cooldown(macro, authKey, type, ms = EVENT_COOLDOWN_MS) {
    const key = `${macro.id}:${authKey}:${type}`
    const at = this.now()
    const last = this.lastTrigger.get(key)
    if (last !== undefined && at - last < ms) return true
    this.lastTrigger.set(key, at)
    return false
  }

  _dispatch(userId, authKey, type, filter, options = {}) {
    if (!userId || !authKey) return
    const list = this._enabled(userId, type)
    if (!list.length) return
    for (const macro of list) {
      if (!assignedTo(macro, authKey)) continue
      if (filter && !filter(macro)) continue
      if (this._cooldown(macro, authKey, type, options.cooldown || EVENT_COOLDOWN_MS)) continue
      const run = () => this._queueRun(userId, authKey, macro.id, type)
      if (options.settle) this._schedule(run)
      else run()
    }
  }

  _onOnline(payload) {
    if (!payload) return
    this._dispatch(payload.userId, payload.authKey, 'join', null, { settle: true })
  }

  _onOffline(payload) {
    if (!payload) return
    this._dispatch(payload.userId, payload.authKey, 'disconnect')
  }

  _onSimple(payload, type) {
    if (!payload) return
    this._dispatch(payload.userId, payload.authKey, type)
  }

  _onDeath(payload) {
    if (!payload) return
    const userId = payload.userId
    const authKey = payload.authKey
    if (!userId || !authKey) return
    this.deaths.set(this._lockKey(userId, authKey), this.now())
    this._dispatch(userId, authKey, 'death')
  }

  _onChat(payload) {
    if (!payload) return
    const userId = payload.userId
    const authKey = payload.authKey
    const text = String(payload.text || '')
    if (!userId || !authKey || !text) return
    if (this._isOwnEcho(userId, authKey, text)) return

    this._dispatch(userId, authKey, 'chat', (macro) =>
      includesText(text, macro.trigger.match)
    )

    // The session lookup walks the store for every chat line of every account
    // (~2% of the Pi's CPU); skip it when no 'called' macro could use it.
    if (!this._enabled(userId, 'called').length) return
    const session = this._session(userId, authKey)
    const username = (session && session.username) || payload.username || ''
    this._dispatch(userId, authKey, 'called', (macro) => {
      const needle = String(macro.trigger.match || '').trim() || String(username || '')
      return !!needle && includesText(text, needle)
    })
  }

  _onHealth(payload) {
    if (!payload) return
    const userId = payload.userId
    const authKey = payload.authKey
    if (!userId || !authKey) return
    const lock = this._lockKey(userId, authKey)
    const health = Number(payload.health)
    const food = Number(payload.food)
    const previous = this.lastVitals.get(lock)
    this.lastVitals.set(lock, { health, food })
    if (!previous) return

    if (Number.isFinite(health) && Number.isFinite(previous.health)) {
      const lost = previous.health - health
      if (lost >= 0.5) {
        this._dispatch(userId, authKey, 'damaged', (macro) => lost >= (Number(macro.trigger.min) || 1))
      }
      this._dispatch(
        userId,
        authKey,
        'healthLow',
        (macro) => health <= Number(macro.trigger.health) && previous.health > Number(macro.trigger.health)
      )
    }
    if (Number.isFinite(food) && Number.isFinite(previous.food)) {
      this._dispatch(
        userId,
        authKey,
        'hungerLow',
        (macro) => food <= Number(macro.trigger.food) && previous.food > Number(macro.trigger.food)
      )
    }
  }

  _onEntity(payload) {
    if (!payload) return
    const event = payload.event === 'gone' ? 'gone' : 'spawn'
    const kind = String(payload.kind || '')
    let type = null
    if (kind === 'player') type = event === 'spawn' ? 'playerAppears' : 'playerDisappears'
    else if (kind === 'mob') type = event === 'spawn' ? 'mobAppears' : 'mobLeaves'
    else if (kind === 'item') type = event === 'spawn' ? 'itemAppears' : 'itemDisappears'
    if (!type) return
    const name = payload.name || payload.username || ''
    this._dispatch(
      payload.userId,
      payload.authKey,
      type,
      (macro) => includesText(name, macro.trigger.name),
      { cooldown: NOISY_COOLDOWN_MS }
    )
  }

  _onPlayer(payload) {
    if (!payload) return
    const type = payload.joined === false ? 'playerLeaves' : 'playerJoins'
    this._dispatch(
      payload.userId,
      payload.authKey,
      type,
      (macro) => includesText(payload.name, macro.trigger.name),
      { cooldown: NOISY_COOLDOWN_MS }
    )
  }

  _onWindow(payload) {
    if (!payload) return
    const kind = String(payload.kind || 'window')
    const title = String(payload.title || '')
    if (kind === 'sign') this._dispatch(payload.userId, payload.authKey, 'signOpens')
    else if (kind === 'dialog') this._dispatch(payload.userId, payload.authKey, 'dialogOpens')
    this._dispatch(
      payload.userId,
      payload.authKey,
      'windowOpens',
      (macro) => includesText(`${title} ${payload.type || ''}`, macro.trigger.match),
      { cooldown: NOISY_COOLDOWN_MS }
    )
  }

  _onBlockBroken(payload) {
    if (!payload) return
    this._dispatch(
      payload.userId,
      payload.authKey,
      'blockBroken',
      (macro) => includesText(payload.name, macro.trigger.block),
      { cooldown: NOISY_COOLDOWN_MS }
    )
  }

  _onSound(payload) {
    if (!payload) return
    const userId = payload.userId
    const authKey = payload.authKey
    if (!userId || !authKey) return
    // The Pi sees far more sounds than any macro needs. Coalesce at the source.
    const lock = this._lockKey(userId, authKey)
    const at = this.now()
    const last = this.lastSoundAt.get(lock)
    if (last !== undefined && at - last < SOUND_FORWARD_MS) return
    this.lastSoundAt.set(lock, at)
    this._dispatch(
      userId,
      authKey,
      'soundPlays',
      (macro) => includesText(payload.name, macro.trigger.match),
      { cooldown: NOISY_COOLDOWN_MS }
    )
  }

  _isOwnEcho(userId, authKey, text) {
    const entry = this.lastSent.get(this._lockKey(userId, authKey))
    if (!entry) return false
    if (this.now() - entry.at > CHAT_ECHO_MS) return false
    return String(text).toLowerCase().includes(String(entry.text).toLowerCase())
  }

  // -------------------------------------------------------------------------
  // shared 1-second tick - timers, schedule and cheap state triggers
  // -------------------------------------------------------------------------
  _tick() {
    if (!this.slots || typeof this.slots.activeSessions !== 'function') return
    const at = this.now()
    const grouped = new Map()
    let sessions
    try {
      sessions = this.slots.activeSessions()
    } catch (_) {
      return
    }

    for (const session of sessions) {
      if (!session || !session.online || !session.userId || !session.accountKey) continue
      const userId = String(session.userId)
      const authKey = String(session.accountKey)
      let byType = grouped.get(userId)
      if (!byType) {
        byType = new Map()
        for (const macro of this._macroList(userId)) {
          if (!macro.enabled || !macro.trigger) continue
          const type = macro.trigger.type
          if (!byType.has(type)) byType.set(type, [])
          byType.get(type).push(macro)
        }
        grouped.set(userId, byType)
      }

      const list = (type) => byType.get(type) || []
      const locked = list('timer').filter((macro) => assignedTo(macro, authKey))
      for (const macro of locked) {
        const key = `${macro.id}:${authKey}`
        const interval = Math.max(MIN_TIMER_SEC, Number(macro.trigger.everySec) || 60) * 1000
        const last = this.lastTimer.get(key)
        if (last === undefined) {
          this.lastTimer.set(key, at)
          continue
        }
        if (at - last < interval) continue
        this.lastTimer.set(key, at)
        this._queueRun(userId, authKey, macro.id, 'timer')
      }

      for (const macro of list('schedule').filter((entry) => assignedTo(entry, authKey))) {
        this._checkSchedule(macro, userId, authKey, at)
      }

      for (const macro of list('infinite').filter((entry) => assignedTo(entry, authKey))) {
        if (!macro.steps.length) continue
        const key = `${macro.id}:${authKey}`
        const interval = Math.max(1, Number(macro.trigger.everySec) || 5) * 1000
        const last = this.lastInfinite.get(key)
        if (last === undefined) {
          this.lastInfinite.set(key, at)
          continue
        }
        if (at - last < interval) continue
        this.lastInfinite.set(key, at)
        this._queueRun(userId, authKey, macro.id, 'infinite')
      }

      const bot = session.bot
      if (!bot) continue
      if (list('inventoryFull').length) this._checkInventory(userId, authKey, bot, list('inventoryFull'))
      if (list('itemDurability').length) this._checkDurability(userId, authKey, bot, list('itemDurability'))
      if (list('blockInRange').length) this._checkBlocks(userId, authKey, bot, list('blockInRange'))
      if (list('nightDay').length) this._checkPhase(userId, authKey, bot, list('nightDay'))
      if (list('botStopsMoving').length) this._checkIdle(userId, authKey, bot, list('botStopsMoving'), at)
    }
  }

  _stateFire(userId, authKey, macro, type, cooldown = 2000) {
    const key = `${macro.id}:${authKey}:${type}`
    const at = this.now()
    const last = this.lastState.get(key)
    if (last !== undefined && at - last < cooldown) return
    this.lastState.set(key, at)
    this._queueRun(userId, authKey, macro.id, type)
  }

  _checkSchedule(macro, userId, authKey, at) {
    const wanted = String(macro.trigger.at || '')
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(wanted)) return
    const date = new Date(at)
    const stamp = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${wanted}`
    const current = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
    if (current !== wanted) return
    const key = `${macro.id}:${authKey}`
    if (this.lastSchedule.get(key) === stamp) return
    this.lastSchedule.set(key, stamp)
    this._queueRun(userId, authKey, macro.id, 'schedule')
  }

  _checkInventory(userId, authKey, bot, macros) {
    const free = freeSlots(bot)
    if (free < 0) return
    for (const macro of macros) {
      if (!assignedTo(macro, authKey)) continue
      if (free <= Number(macro.trigger.slots)) this._stateFire(userId, authKey, macro, 'inventoryFull')
    }
  }

  _checkDurability(userId, authKey, bot, macros) {
    const percent = durabilityPercent(bot.heldItem)
    if (percent === null) return
    for (const macro of macros) {
      if (!assignedTo(macro, authKey)) continue
      if (percent <= Number(macro.trigger.percent)) this._stateFire(userId, authKey, macro, 'itemDurability')
    }
  }

  _checkBlocks(userId, authKey, bot, macros) {
    for (const macro of macros) {
      if (!assignedTo(macro, authKey)) continue
      const id = blockId(bot, macro.trigger.block)
      if (id === null || typeof bot.findBlock !== 'function') continue
      const radius = Math.max(1, Number(macro.trigger.radius) || 4)
      let found = null
      try {
        found = bot.findBlock({ matching: id, maxDistance: radius })
      } catch (_) {
        found = null
      }
      if (found) this._stateFire(userId, authKey, macro, 'blockInRange')
    }
  }

  _checkPhase(userId, authKey, bot, macros) {
    const phase = timePhase(bot)
    if (!phase) return
    const lock = this._lockKey(userId, authKey)
    const previous = this.lastPhase.get(lock)
    this.lastPhase.set(lock, phase)
    if (!previous || previous === phase) return
    for (const macro of macros) {
      if (!assignedTo(macro, authKey)) continue
      if (String(macro.trigger.phase) === phase) this._stateFire(userId, authKey, macro, 'nightDay', 5000)
    }
  }

  _checkIdle(userId, authKey, bot, macros, at) {
    const position = bot.entity && bot.entity.position
    if (!position) return
    const lock = this._lockKey(userId, authKey)
    const previous = this.lastPos.get(lock)
    this.lastPos.set(lock, { x: position.x, y: position.y, z: position.z })
    if (!previous) {
      this.stillSince.set(lock, at)
      return
    }
    const moved = distance(position, previous)
    if (moved > 0.3) {
      this.stillSince.set(lock, at)
      return
    }
    const since = this.stillSince.get(lock) || at
    for (const macro of macros) {
      if (!assignedTo(macro, authKey)) continue
      const wait = Math.max(1, Number(macro.trigger.forSec) || 5) * 1000
      if (at - since >= wait) this._stateFire(userId, authKey, macro, 'botStopsMoving', wait)
    }
  }

  /**
   * Run one macro now.
   * @param {string} macroId
   * @param {{userId: string, authKeys?: string[], source?: string}} options
   */
  async runNow(macroId, options = {}) {
    return this.runMacro(macroId, { ...options, source: options.source || 'manual' })
  }

  async runMacro(macroId, options = {}) {
    const userId = options.userId
    if (!userId) return { ok: false, reason: 'No account owner.' }
    const macro = this._macros(userId).find((entry) => entry.id === macroId)
    if (!macro) return { ok: false, reason: 'That macro no longer exists.' }

    const requested = Array.isArray(options.authKeys) && options.authKeys.length
      ? options.authKeys.map(String)
      : macro.accounts
    const targets = []
    for (const authKey of requested) {
      if (!assignedTo(macro, authKey)) continue
      if (!targets.includes(authKey)) targets.push(authKey)
    }

    if (!targets.length) {
      return { ok: false, reason: 'Assign at least one account to this macro first.', results: [] }
    }

    const results = []
    for (const authKey of targets) {
      results.push(await this._runOne(macro, userId, authKey, options.source || 'manual'))
    }
    return {
      ok: results.some((entry) => entry.ok),
      reason: results.every((entry) => entry.ok)
        ? null
        : results.find((entry) => !entry.ok)?.reason || 'Some accounts failed.',
      results,
    }
  }

  async _runOne(macro, userId, authKey, source) {
    const session = this._session(userId, authKey)
    const label = (session && (session.username || session.accountKey)) || authKey
    if (!session || !session.online) {
      return { authKey, account: label, ok: false, reason: 'That account is offline.' }
    }

    const lock = this._lockKey(userId, authKey)
    if (this.busy.has(lock)) {
      return { authKey, account: label, ok: false, reason: 'This account is already running a macro.' }
    }

    this.busy.add(lock)
    const startedAt = this.now()
    let completed = 0
    try {
      for (const step of macro.steps) {
        if (!session.online) {
          return { authKey, account: label, ok: false, reason: 'The account disconnected.', steps: completed }
        }
        if (macro.stop.afterSec && this.now() - startedAt >= macro.stop.afterSec * 1000) {
          return { authKey, account: label, ok: true, reason: 'Time limit reached.', steps: completed }
        }
        if (macro.stop.onDeath) {
          const deathAt = this.deaths.get(lock) || 0
          if (deathAt >= startedAt) {
            return { authKey, account: label, ok: true, reason: 'Stopped after a death.', steps: completed }
          }
        }

        const outcome = await this._runStep(session, step, lock)
        completed++
        if (outcome === 'halt') {
          return { authKey, account: label, ok: true, steps: completed, source }
        }
      }
      return { authKey, account: label, ok: true, steps: completed, source }
    } catch (err) {
      const reason = err && err.message ? err.message : String(err)
      try {
        session.log?.(`custom macro "${macro.name}": ${reason}`)
      } catch (_) {
        /* logging must never hide the real result */
      }
      return { authKey, account: label, ok: false, reason, steps: completed }
    } finally {
      this.busy.delete(lock)
    }
  }

  _bot(session) {
    const bot = session && session.bot
    if (!bot) throw new Error('That account is not connected.')
    if (typeof bot.chat !== 'function' && typeof session.sendChat !== 'function') {
      throw new Error('That account cannot act right now.')
    }
    return bot
  }

  async _runStep(session, step, lock) {
    const bot = this._bot(session)
    switch (step.type) {
      case 'chat':
        this._sendChat(session, lock, step.text)
        return null
      case 'wait':
        await this.sleep(Math.max(0, Number(step.seconds) || 0) * 1000)
        return null
      case 'sell': {
        const result = await sellCycle(session, { config: this.config, sleep: this.sleep })
        if (result && result.reason && !result.moved && !result.confirmed) {
          throw new Error(result.reason)
        }
        return null
      }
      case 'stop':
        if (typeof session.stop === 'function') session.stop()
        return 'halt'
      case 'halt':
        return 'halt'
      case 'jump':
        control(bot, 'jump', true)
        try {
          await this.sleep(200)
        } finally {
          stopControl(bot, 'jump')
        }
        return null
      case 'sneak':
        control(bot, 'sneak', step.on !== 'off')
        return null
      case 'sprint':
        control(bot, 'sprint', step.on !== 'off')
        return null
      case 'move': {
        const direction = ['forward', 'back', 'left', 'right'].includes(step.direction)
          ? step.direction
          : 'forward'
        control(bot, direction, true)
        try {
          await this.sleep(Math.max(0.1, Number(step.seconds) || 0.6) * 1000)
        } finally {
          stopControl(bot, direction)
        }
        return null
      }
      case 'still':
        if (typeof bot.clearControlStates === 'function') bot.clearControlStates()
        return null
      case 'look': {
        if (typeof bot.look !== 'function') throw new Error('This account cannot turn right now.')
        const yaw = (clampNumber(step.yaw, -180, 180, 0) * Math.PI) / 180
        const pitch = (clampNumber(step.pitch, -90, 90, 0) * Math.PI) / 180
        await bot.look(yaw, pitch, true)
        return null
      }
      case 'equip': {
        const item = findInventoryItem(bot, step.item)
        if (!item) throw new Error(`No ${step.item} in the inventory.`)
        if (typeof bot.equip !== 'function') throw new Error('This account cannot equip items.')
        await bot.equip(item, 'hand')
        return null
      }
      case 'drop': {
        const item = findInventoryItem(bot, step.item)
        if (!item) throw new Error(`No ${step.item} in the inventory.`)
        const count = Math.max(1, Math.min(Number(step.count) || 1, Number(item.count) || 1))
        if (typeof bot.toss === 'function') await bot.toss(item.type, null, count)
        else if (typeof bot.tossStack === 'function') await bot.tossStack(item)
        else throw new Error('This account cannot drop items.')
        return null
      }
      case 'use':
        if (typeof bot.activateItem !== 'function') throw new Error('This account cannot use items.')
        await bot.activateItem()
        return null
      case 'attack': {
        if (!bot.entity || !bot.entity.position) throw new Error('The account has no position yet.')
        const radius = Math.max(1, Number(step.radius) || 4)
        const needle = String(step.name || '').trim().toLowerCase()
        const match = (entity) => {
          if (!entity || entity === bot.entity || !entity.position) return false
          if (distance(entity.position, bot.entity.position) > radius) return false
          if (entity.type !== 'mob' && entity.type !== 'player') return false
          if (!needle) return true
          return (
            String(entity.name || '').toLowerCase().includes(needle) ||
            String(entity.username || '').toLowerCase().includes(needle)
          )
        }
        let target = null
        if (typeof bot.nearestEntity === 'function') target = bot.nearestEntity(match)
        if (!target && bot.entities) {
          let best = Infinity
          for (const entity of Object.values(bot.entities)) {
            if (!match(entity)) continue
            const d = distance(entity.position, bot.entity.position)
            if (d < best) {
              best = d
              target = entity
            }
          }
        }
        if (!target) throw new Error('No matching target is within reach.')
        await bot.attack(target)
        return null
      }
      case 'eat': {
        if (typeof bot.consume !== 'function') throw new Error('This account cannot eat right now.')
        let held = bot.heldItem
        if (!held) {
          const foods = typeof bot.inventory?.items === 'function'
            ? bot.inventory.items().filter((item) => item.food || /apple|bread|beef|pork|chicken|mutton|carrot|potato|melon|berry|stew|fish/i.test(item.name || ''))
            : []
          if (foods.length && typeof bot.equip === 'function') {
            await bot.equip(foods[0], 'hand')
            held = foods[0]
          }
        }
        if (!held) throw new Error('No food in the inventory.')
        await bot.consume()
        return null
      }
      case 'respawn':
        if (typeof bot.respawn === 'function') await bot.respawn()
        else this._sendChat(session, lock, '/respawn')
        return null
      case 'reconnect':
        if (typeof session.stop !== 'function') throw new Error('This account cannot reconnect right now.')
        session.stop({ resumeInMs: Math.max(1, Number(step.seconds) || 5) * 1000 })
        return 'halt'
      case 'sleep': {
        if (typeof bot.sleep !== 'function' || typeof bot.findBlock !== 'function') {
          throw new Error('This account cannot sleep right now.')
        }
        const registry = bot.registry && bot.registry.blocksByName
        const ids = registry
          ? Object.keys(registry)
              .filter((name) => name.endsWith('_bed'))
              .map((name) => registry[name].id)
          : []
        const bed = bot.findBlock({ matching: ids, maxDistance: 8 })
        if (!bed) throw new Error('No bed is within 8 blocks.')
        await bot.sleep(bed)
        return null
      }
      default:
        throw new Error(`Unknown step "${step.type}".`)
    }
  }

  _sendChat(session, lock, text) {
    const value = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT)
    if (!value) throw new Error('The chat step is empty.')
    if (typeof session.sendChat === 'function') session.sendChat(value, MAX_CHAT)
    else if (session.bot && typeof session.bot.chat === 'function') session.bot.chat(value)
    else throw new Error('That account cannot send chat right now.')
    this.lastSent.set(lock, { text: value, at: this.now() })
  }
}

module.exports = {
  CustomMacroManager,
  TRIGGERS,
  ACTIONS,
  MAX_MACROS,
  MAX_STEPS,
  MAX_ACCOUNTS_PER_MACRO,
  MAX_NAME,
  MAX_CHAT,
  MAX_MATCH,
  MIN_TIMER_SEC,
  MAX_TIMER_SEC,
  MIN_WAIT_SEC,
  MAX_WAIT_SEC,
  MAX_RUN_SEC,
  EVENT_COOLDOWN_MS,
  NOISY_COOLDOWN_MS,
  normalizeCustomMacro,
  normalizeCustomMacroList,
  triggerLabel,
}
