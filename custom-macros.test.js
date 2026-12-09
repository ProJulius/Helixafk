'use strict'

/**
 * Custom website macros: normalization, per-user persistence and the manager
 * that runs join/timer/chat/death/manual triggers on fake sessions.
 *
 * Nothing here opens a socket, starts Discord or touches a real Minecraft
 * server. The sessions are plain objects; the sleep function is injected so
 * wait steps and stop conditions are deterministic.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const config = require('./config')
const { Store } = require('./store')
const {
  CustomMacroManager,
  TRIGGERS,
  ACTIONS,
  MAX_MACROS,
  MAX_STEPS,
  MAX_ACCOUNTS_PER_MACRO,
  MAX_NAME,
  normalizeCustomMacro,
  normalizeCustomMacroList,
} = require('./custom-macros')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

function delay(ms = 15) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function macro(id, overrides = {}) {
  return normalizeCustomMacro({
    id,
    name: `Macro ${id}`,
    trigger: { type: 'manual' },
    steps: [{ type: 'chat', text: 'hello' }],
    accounts: ['key1'],
    enabled: true,
    ...overrides,
  })
}

function makeSession(key, overrides = {}) {
  const session = {
    userId: '1',
    accountKey: key,
    username: `Player-${key}`,
    online: true,
    onlineSince: Date.now(),
    chat: [],
    stopped: false,
    logs: [],
    bot: { currentWindow: null },
    sendChat(text) {
      session.chat.push(text)
      return text
    },
    stop() {
      session.stopped = true
      session.online = false
    },
    log(message) {
      session.logs.push(message)
    },
    ...overrides,
  }
  return session
}

function makeSlots(sessions) {
  const emitter = new EventEmitter()
  emitter.activeSessions = () => sessions.filter((session) => session.online)
  emitter.accountSession = (userId, key) =>
    sessions.find(
      (session) => String(session.userId) === String(userId) && session.accountKey === key
    ) || null
  return emitter
}

function makeManager(store, slots, options = {}) {
  return new CustomMacroManager({
    store,
    slots,
    config: { ...config, CUSTOM_MACRO_SETTLE_MS: 0 },
    sleep: options.sleep || (async () => {}),
    now: options.now || (() => Date.now()),
    setInterval: options.setInterval || (() => ({ unref() {} })),
    clearInterval: options.clearInterval || (() => {}),
    setTimeout: options.setTimeout || ((fn) => setTimeout(fn, 0)),
    clearTimeout: options.clearTimeout || ((handle) => clearTimeout(handle)),
  })
}

;(async () => {
  // -------------------------------------------------------------------------
  console.log('\n--- catalogue ---')
  {
    check('a large trigger palette is offered', TRIGGERS.length >= 30)
    check('a large action palette is offered', ACTIONS.length >= 19)
    check('join is a trigger', TRIGGERS.some((entry) => entry.type === 'join'))
    check(
      'infinite is a trigger with a pause field',
      TRIGGERS.some(
        (entry) =>
          entry.type === 'infinite' &&
          entry.fields.some((field) => field.key === 'everySec' && field.default === 5)
      )
    )
    check('chat and wait are actions', ACTIONS.some((entry) => entry.type === 'chat') && ACTIONS.some((entry) => entry.type === 'wait'))
    check(
      'trigger types are unique',
      new Set(TRIGGERS.map((entry) => entry.type)).size === TRIGGERS.length
    )
    check(
      'action types are unique',
      new Set(ACTIONS.map((entry) => entry.type)).size === ACTIONS.length
    )
    check(
      'every catalogue entry has an icon, label and summary',
      [...TRIGGERS, ...ACTIONS].every(
        (entry) => entry.icon && entry.label && entry.summary && Array.isArray(entry.fields)
      )
    )
    check(
      'every field has a key, type and default',
      [...TRIGGERS, ...ACTIONS].every((entry) =>
        entry.fields.every(
          (field) =>
            field.key &&
            ['text', 'textarea', 'number', 'select'].includes(field.type) &&
            field.label &&
            field.default !== undefined
        )
      )
    )
    const badSelect = [...TRIGGERS, ...ACTIONS].find((entry) =>
      entry.fields.some(
        (field) =>
          field.type === 'select' &&
          !(field.options || []).some((option) => option.value === field.default)
      )
    )
    check('select defaults are valid options', !badSelect, badSelect && badSelect.type)
    check(
      'number defaults stay inside their range',
      [...TRIGGERS, ...ACTIONS].every((entry) =>
        entry.fields.every(
          (field) =>
            field.type !== 'number' ||
            (field.default >= field.min && field.default <= field.max)
        )
      )
    )
    check(
      'the popular triggers survived the expansion',
      ['join', 'timer', 'chat', 'death', 'manual', 'schedule', 'blockBroken', 'healthLow', 'respawn'].every(
        (type) => TRIGGERS.some((entry) => entry.type === type)
      )
    )
    check(
      'the popular actions survived the expansion',
      ['chat', 'wait', 'sell', 'stop', 'jump', 'equip', 'attack', 'reconnect', 'sleep'].every((type) =>
        ACTIONS.some((entry) => entry.type === type)
      )
    )
  }

  // -------------------------------------------------------------------------
  console.log('\n--- normalization ---')
  {
    check('an empty object is not a macro', normalizeCustomMacro(null) === null)
    check('a nameless macro is refused', normalizeCustomMacro({ steps: [] }) === null)

    const longName = normalizeCustomMacro({ name: `  ${'x'.repeat(200)}  ` })
    check('the name is trimmed', longName.name === 'x'.repeat(MAX_NAME))
    check('a new macro gets an id', /^cm_[a-f0-9]+$/.test(longName.id))

    const fallback = normalizeCustomMacro({ name: 'Fallback', trigger: { type: 'nope' } })
    check('an unknown trigger falls back to manual', fallback.trigger.type === 'manual')
    check('stop conditions default to off', fallback.stop.onDeath === false && fallback.stop.afterSec === 0)

    const timer = normalizeCustomMacro({
      name: 'Timer',
      trigger: { type: 'timer', everySec: 1 },
    })
    check('a timer is clamped up', timer.trigger.everySec === 10)
    const slow = normalizeCustomMacro({
      name: 'Slow',
      trigger: { type: 'timer', everySec: 9_999_999 },
    })
    check('a timer is clamped down', slow.trigger.everySec === 24 * 60 * 60)

    const loop = normalizeCustomMacro({ name: 'Loop', trigger: { type: 'infinite' } })
    check(
      'an infinite macro keeps its default pause',
      loop.trigger.type === 'infinite' && loop.trigger.everySec === 5
    )
    const fastLoop = normalizeCustomMacro({
      name: 'Fast loop',
      trigger: { type: 'infinite', everySec: 0 },
    })
    check('an infinite pause is clamped up', fastLoop.trigger.everySec === 1)

    const chatTrigger = normalizeCustomMacro({
      name: 'Chat',
      trigger: { type: 'chat', match: '  hello   there  ' },
    })
    check('chat match text is cleaned', chatTrigger.trigger.match === 'hello there')

    const steps = normalizeCustomMacro({
      name: 'Steps',
      steps: [
        { id: 'keep_me', type: 'chat', text: '  /home  ' },
        { type: 'wait', seconds: 0 },
        { type: 'unknown' },
        { type: 'chat', text: '   ' },
        null,
      ],
    })
    check('unknown and empty steps are dropped', steps.steps.length === 2)
    check('a chat step is trimmed', steps.steps[0].text === '/home')
    check('a step keeps its id', steps.steps[0].id === 'keep_me')
    check('a wait step is clamped up', steps.steps[1].seconds === 0.2)
    check('a slow wait is clamped down', normalizeCustomMacro({
      name: 'Wait',
      steps: [{ type: 'wait', seconds: 999 }],
    }).steps[0].seconds === 60)

    const newTriggers = normalizeCustomMacro({
      name: 'New triggers',
      trigger: { type: 'nightDay', phase: 'lunch' },
    })
    check('an invalid select falls back to its default', newTriggers.trigger.phase === 'night')

    const damage = normalizeCustomMacro({
      name: 'Damage',
      trigger: { type: 'damaged', min: 999 },
    })
    check('a new trigger number is clamped', damage.trigger.min === 19)

    const schedule = normalizeCustomMacro({
      name: 'Schedule',
      trigger: { type: 'schedule', at: ' 07:30 ' },
    })
    check('a schedule time is kept', schedule.trigger.at === '07:30')

    const move = normalizeCustomMacro({
      name: 'Move',
      steps: [{ type: 'move', direction: 'left', seconds: 999 }],
    })
    check('a move direction is kept', move.steps[0].direction === 'left')
    check('a move duration is clamped', move.steps[0].seconds === 10)

    const look = normalizeCustomMacro({
      name: 'Look',
      steps: [{ type: 'look', yaw: 999, pitch: -999 }],
    })
    check('a look yaw is clamped', look.steps[0].yaw === 180 && look.steps[0].pitch === -90)

    const sneak = normalizeCustomMacro({
      name: 'Sneak',
      steps: [{ type: 'sneak', on: 'maybe' }],
    })
    check('a toggle select falls back', sneak.steps[0].on === 'on')

    const missingItem = normalizeCustomMacro({
      name: 'Drop',
      steps: [{ type: 'drop', count: 5 }],
    })
    check('a required new step field is enforced', missingItem.steps.length === 0)

    const drop = normalizeCustomMacro({
      name: 'Drop',
      steps: [{ type: 'drop', item: 'cobblestone', count: 999 }],
    })
    check('a drop count is clamped', drop.steps[0].count === 64)

    const reconnect = normalizeCustomMacro({
      name: 'Reconnect',
      steps: [{ type: 'reconnect', seconds: 0 }],
    })
    check('a reconnect delay is clamped', reconnect.steps[0].seconds === 1)

    const manySteps = normalizeCustomMacro({
      name: 'Many',
      steps: Array.from({ length: MAX_STEPS + 5 }, () => ({ type: 'chat', text: 'x' })),
    })
    check('steps are capped', manySteps.steps.length === MAX_STEPS)

    const manyAccounts = normalizeCustomMacro({
      name: 'Accounts',
      accounts: ['key1', 'key1', ...Array.from({ length: 60 }, (_, i) => `key-${i}`)],
    })
    check('accounts are deduped', manyAccounts.accounts.filter((key) => key === 'key1').length === 1)
    check('accounts are capped', manyAccounts.accounts.length === MAX_ACCOUNTS_PER_MACRO)

    const stop = normalizeCustomMacro({
      name: 'Stop',
      stop: { onDeath: true, afterSec: 999_999 },
    })
    check('a stop condition is kept', stop.stop.onDeath === true)
    check('a stop time is capped', stop.stop.afterSec === 60 * 60)

    const disabled = normalizeCustomMacro({ name: 'Off', enabled: 'yes' })
    check('only a real boolean enables a macro', disabled.enabled === false)

    const list = normalizeCustomMacroList([
      normalizeCustomMacro({ id: 'cm_one', name: 'One' }),
      normalizeCustomMacro({ id: 'cm_one', name: 'Duplicate' }),
      normalizeCustomMacro({ id: 'cm_two', name: 'Two' }),
      null,
    ])
    check('the list drops duplicate ids', list.length === 2 && list[0].id === 'cm_one')
    const cappedList = normalizeCustomMacroList(
      Array.from({ length: MAX_MACROS + 5 }, (_, i) => ({ name: `M${i}` }))
    )
    check('the macro list is capped', cappedList.length === MAX_MACROS)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- store integration ---')
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-custom-macros-'))
    const file = path.join(dir, 'users.json')
    const store = new Store({ file, config })
    const user = '777'

    check('a user starts with no custom macros', store.customMacros(user).length === 0)

    const first = store.saveCustomMacro(user, {
      name: 'Welcome',
      trigger: { type: 'join' },
      steps: [{ type: 'chat', text: 'hello' }],
      accounts: ['key1'],
      enabled: true,
    })
    check('a macro saves', !!first && first.name === 'Welcome')
    check('it appears in the list', store.customMacros(user).length === 1)
    check('it can be read by id', store.customMacro(user, first.id)?.name === 'Welcome')

    const updated = store.saveCustomMacro(user, {
      ...first,
      id: first.id,
      name: 'Welcome v2',
      trigger: { type: 'timer', everySec: 30 },
    })
    check('an update keeps the id', updated.id === first.id)
    check('an update changes the name', updated.name === 'Welcome v2')
    check('an update keeps createdAt', updated.createdAt === first.createdAt)
    check('the trigger changed', store.customMacro(user, first.id)?.trigger.everySec === 30)

    check('an unknown id is refused', store.saveCustomMacro(user, { id: 'cm_missing', name: 'Nope' }) === null)

    const off = store.setCustomMacroEnabled(user, first.id, false)
    check('a macro can be switched off', off?.enabled === false)
    check('an unknown macro cannot be toggled', store.setCustomMacroEnabled(user, 'cm_missing', true) === null)

    for (let index = 1; index < MAX_MACROS; index += 1) {
      store.saveCustomMacro(user, { name: `Extra ${index}` })
    }
    check('the macro limit is enforced', store.customMacros(user).length === MAX_MACROS)
    check('one macro too many is refused', store.saveCustomMacro(user, { name: 'Too many' }) === null)

    check('a macro deletes', store.deleteCustomMacro(user, first.id) === true)
    check('deleting twice changes nothing', store.deleteCustomMacro(user, first.id) === false)
    check('the slot is free again', !!store.saveCustomMacro(user, { name: 'Back again' }))

    store.flush()
    const reloaded = new Store({ file, config })
    check('custom macros survive a reload', reloaded.customMacros(user).length === MAX_MACROS)
    check('the saved trigger survives', reloaded.customMacros(user).some((entry) => entry.name === 'Back again'))

    fs.rmSync(dir, { recursive: true, force: true })
  }

  // -------------------------------------------------------------------------
  console.log('\n--- manual runs and stop conditions ---')
  {
    const session = makeSession('key1')
    const slots = makeSlots([session])
    const list = [
      macro('cm_chat', {
        steps: [
          { type: 'chat', text: 'first' },
          { type: 'wait', seconds: 1 },
          { type: 'chat', text: 'second' },
        ],
      }),
    ]
    const store = { customMacros: () => list }
    const sleeps = []
    const manager = makeManager(store, slots, {
      sleep: async (ms) => {
        sleeps.push(ms)
      },
    })

    const result = await manager.runNow('cm_chat', { userId: '1' })
    check('a manual run succeeds', result.ok === true)
    check('every chat step is sent', session.chat.join('|') === 'first|second')
    check('the wait step sleeps', sleeps[0] === 1000)
    check('the result counts steps', result.results[0].steps === 3)

    const offline = makeSession('key2', { online: false })
    const offlineSlots = makeSlots([offline])
    const offlineManager = makeManager({ customMacros: () => [macro('cm_off', { accounts: ['key2'] })] }, offlineSlots)
    const offlineResult = await offlineManager.runNow('cm_off', { userId: '1' })
    check('an offline account is skipped', offlineResult.ok === false && /offline/i.test(offlineResult.reason))

    const unassigned = await manager.runNow('cm_chat', { userId: '1', authKeys: ['key9'] })
    check('unassigned accounts are ignored', unassigned.ok === false && /assign/i.test(unassigned.reason))

    check('an unknown macro is refused', (await manager.runNow('cm_nope', { userId: '1' })).ok === false)
    check('a run without an owner is refused', (await manager.runNow('cm_chat', {})).ok === false)

    // afterSec stops between steps.
    let clock = 1_000
    const timedSession = makeSession('key1')
    const timedManager = makeManager(
      {
        customMacros: () => [
          macro('cm_timed', {
            steps: [
              { type: 'wait', seconds: 2 },
              { type: 'chat', text: 'after' },
            ],
            stop: { onDeath: false, afterSec: 1 },
          }),
        ],
      },
      makeSlots([timedSession]),
      {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms
        },
      }
    )
    const timed = await timedManager.runNow('cm_timed', { userId: '1' })
    check(
      'a time limit stops the run',
      timed.ok === true && /time limit/i.test(timed.results[0].reason || '')
    )
    check('steps after the limit do not run', timedSession.chat.length === 0)

    // onDeath stops between steps.
    clock = 5_000
    const deathSession = makeSession('key1')
    let deathManager
    deathManager = makeManager(
      {
        customMacros: () => [
          macro('cm_death_stop', {
            steps: [
              { type: 'wait', seconds: 2 },
              { type: 'chat', text: 'after' },
            ],
            stop: { onDeath: true, afterSec: 0 },
          }),
        ],
      },
      makeSlots([deathSession]),
      {
        now: () => clock,
        sleep: async (ms) => {
          clock += ms
          deathManager.deaths.set('1:key1', clock)
        },
      }
    )
    const died = await deathManager.runNow('cm_death_stop', { userId: '1' })
    check(
      'a death stops the run',
      died.ok === true && /death/i.test(died.results[0].reason || '')
    )
    check('the chat after the death is skipped', deathSession.chat.length === 0)

    // A stop step disconnects and ends the run.
    const stopSession = makeSession('key1')
    const stopManager = makeManager(
      {
        customMacros: () => [
          macro('cm_stop', {
            steps: [
              { type: 'chat', text: 'before' },
              { type: 'stop' },
              { type: 'chat', text: 'after' },
            ],
          }),
        ],
      },
      makeSlots([stopSession])
    )
    const stopped = await stopManager.runNow('cm_stop', { userId: '1' })
    check('a stop step succeeds', stopped.ok === true)
    check('the stop step disconnects', stopSession.stopped === true)
    check('steps after a stop do not run', stopSession.chat.join('|') === 'before')

    // A sell step reports the built-in macro's failure instead of hiding it.
    const sellSession = makeSession('key1', {
      bot: {
        currentWindow: { title: 'crafting', type: 'minecraft:generic_9x3', inventoryStart: 9, slots: [] },
      },
    })
    const sellManager = makeManager(
      { customMacros: () => [macro('cm_sell', { steps: [{ type: 'sell' }] })] },
      makeSlots([sellSession])
    )
    const sell = await sellManager.runNow('cm_sell', { userId: '1' })
    check('a blocked sell fails visibly', sell.ok === false && !!sell.reason)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- busy lock ---')
  {
    let release
    const session = makeSession('key1')
    const manager = makeManager(
      {
        customMacros: () => [
          macro('cm_busy', {
            steps: [
              { type: 'wait', seconds: 5 },
              { type: 'chat', text: 'done' },
            ],
          }),
          macro('cm_quick', { steps: [{ type: 'chat', text: 'quick' }] }),
        ],
      },
      makeSlots([session]),
      {
        sleep: () =>
          new Promise((resolve) => {
            release = resolve
          }),
      }
    )

    const first = manager.runNow('cm_busy', { userId: '1' })
    const second = await manager.runNow('cm_busy', { userId: '1' })
    check('a second run is refused while busy', second.ok === false && /already running/i.test(second.reason))
    release()
    const finished = await first
    check('the first run finishes', finished.ok === true && session.chat.join('|') === 'done')
    const third = await manager.runNow('cm_quick', { userId: '1' })
    check('the lock is released', third.ok === true)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- triggers ---')
  {
    const session = makeSession('key1')
    const other = makeSession('key2')
    const slots = makeSlots([session, other])
    const list = [
      macro('cm_join', {
        trigger: { type: 'join' },
        steps: [{ type: 'chat', text: 'joined' }],
        accounts: ['key1'],
      }),
      macro('cm_chat_trigger', {
        trigger: { type: 'chat', match: 'welcome' },
        steps: [{ type: 'chat', text: 'replied' }],
        accounts: ['key1'],
      }),
      macro('cm_death_trigger', {
        trigger: { type: 'death' },
        steps: [{ type: 'chat', text: 'died' }],
        accounts: ['key1'],
      }),
      macro('cm_timer', {
        trigger: { type: 'timer', everySec: 10 },
        steps: [{ type: 'chat', text: 'tick' }],
        accounts: ['key1'],
      }),
      macro('cm_manual_only', {
        trigger: { type: 'manual' },
        steps: [{ type: 'chat', text: 'manual' }],
        accounts: ['key1'],
      }),
      macro('cm_disabled', {
        trigger: { type: 'join' },
        steps: [{ type: 'chat', text: 'disabled' }],
        accounts: ['key1'],
        enabled: false,
      }),
    ]
    let clock = 10_000
    const intervals = []
    const manager = makeManager({ customMacros: () => list }, slots, {
      now: () => clock,
      setInterval: (fn) => {
        intervals.push(fn)
        return { unref() {} }
      },
    })
    manager.start()
    check('the manager registers a timer', intervals.length === 1)

    slots.emit('online', { userId: '1', authKey: 'key1', username: 'Player-key1' })
    slots.emit('online', { userId: '1', authKey: 'key2', username: 'Player-key2' })
    await delay(20)
    check('join fires on an assigned account', session.chat.includes('joined'))
    check('join ignores unassigned accounts', !other.chat.includes('joined'))
    check('a disabled macro never runs', !session.chat.includes('disabled'))
    check('a manual macro never fires by itself', !session.chat.includes('manual'))

    slots.emit('chat', { userId: '1', authKey: 'key1', text: 'A welcome message appeared' })
    await delay(20)
    check('a chat trigger matches text', session.chat.includes('replied'))

    slots.emit('chat', { userId: '1', authKey: 'key1', text: 'nothing to see' })
    await delay(20)
    check('a non-matching chat is ignored', session.chat.filter((text) => text === 'replied').length === 1)

    manager.lastSent.set('1:key1', { text: 'replied', at: clock })
    slots.emit('chat', { userId: '1', authKey: 'key1', text: 'Player: replied welcome' })
    await delay(20)
    check('the macro does not answer its own echo', session.chat.filter((text) => text === 'replied').length === 1)
    manager.lastSent.clear()

    slots.emit('death', { userId: '1', authKey: 'key1', message: 'Player died' })
    await delay(20)
    check('a death trigger fires', session.chat.includes('died'))

    intervals[0]()
    check('the first timer tick only starts the clock', !session.chat.includes('tick'))
    clock += 10_000
    intervals[0]()
    await delay(20)
    check('the timer fires at its interval', session.chat.includes('tick'))
    clock += 5_000
    intervals[0]()
    await delay(20)
    check('the timer does not fire early', session.chat.filter((text) => text === 'tick').length === 1)

    manager.stop()
    const before = session.chat.length
    slots.emit('online', { userId: '1', authKey: 'key1', username: 'Player-key1' })
    await delay(20)
    check('stopping the manager unhooks its listeners', session.chat.length === before)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- infinite trigger ---')
  {
    const session = makeSession('key1')
    const other = makeSession('key2')
    const slots = makeSlots([session, other])
    const list = [
      macro('cm_infinite', {
        trigger: { type: 'infinite', everySec: 5 },
        steps: [{ type: 'chat', text: 'loop' }],
        accounts: ['key1'],
      }),
      macro('cm_infinite_empty', {
        trigger: { type: 'infinite', everySec: 5 },
        steps: [],
        accounts: ['key1'],
      }),
    ]
    let clock = 1_000
    const intervals = []
    const manager = makeManager({ customMacros: () => list }, slots, {
      now: () => clock,
      setInterval: (fn) => {
        intervals.push(fn)
        return { unref() {} }
      },
    })
    manager.start()

    intervals[0]()
    await delay(20)
    check('an infinite macro waits before its first run', !session.chat.includes('loop'))

    clock += 5_000
    intervals[0]()
    check(
      'an empty infinite macro never queues',
      !Array.from(manager.pending).some((key) => key.startsWith('cm_infinite_empty'))
    )
    await delay(20)
    check('an infinite macro starts looping after the pause', session.chat.includes('loop'))

    clock += 2_000
    intervals[0]()
    await delay(20)
    check(
      'the loop respects its pause between runs',
      session.chat.filter((text) => text === 'loop').length === 1
    )

    clock += 3_000
    intervals[0]()
    await delay(20)
    check(
      'the loop runs again after the pause',
      session.chat.filter((text) => text === 'loop').length === 2
    )
    check('an unassigned account never joins the loop', !other.chat.includes('loop'))

    manager.stop()
  }

  // -------------------------------------------------------------------------
  console.log('\n--- expanded triggers ---')
  {
    const clock = { at: 10_000 }
    const bot = {
      currentWindow: null,
      health: 20,
      food: 20,
      heldItem: { name: 'diamond_pickaxe', durabilityUsed: 1500, maxDurability: 1561 },
      inventory: {
        slots: [null, null, null],
        items: () => [],
        emptySlotCount: () => 0,
      },
      entity: { position: { x: 0, y: 64, z: 0 } },
      time: { timeOfDay: 1000 },
      registry: { blocksByName: { diamond_ore: { id: 56 } } },
      findBlock: () => ({ name: 'diamond_ore', position: { x: 1, y: 64, z: 0 } }),
    }
    const session = makeSession('key1', { bot })
    const other = makeSession('key2')
    const slots = makeSlots([session, other])
    const list = [
      macro('cm_disconnect', {
        trigger: { type: 'disconnect' },
        steps: [{ type: 'chat', text: 'bye' }],
      }),
      macro('cm_world', {
        trigger: { type: 'worldChange' },
        steps: [{ type: 'chat', text: 'world' }],
      }),
      macro('cm_tp', {
        trigger: { type: 'teleported' },
        steps: [{ type: 'chat', text: 'tp' }],
      }),
      macro('cm_damaged', {
        trigger: { type: 'damaged', min: 3 },
        steps: [{ type: 'chat', text: 'hurt' }],
      }),
      macro('cm_low', {
        trigger: { type: 'healthLow', health: 8 },
        steps: [{ type: 'chat', text: 'low' }],
      }),
      macro('cm_hunger', {
        trigger: { type: 'hungerLow', food: 8 },
        steps: [{ type: 'chat', text: 'hungry' }],
      }),
      macro('cm_respawn', {
        trigger: { type: 'respawn' },
        steps: [{ type: 'chat', text: 'back' }],
      }),
      macro('cm_mob', {
        trigger: { type: 'mobAppears', name: 'zomb' },
        steps: [{ type: 'chat', text: 'mob' }],
      }),
      macro('cm_player_join', {
        trigger: { type: 'playerJoins', name: 'steve' },
        steps: [{ type: 'chat', text: 'hello player' }],
      }),
      macro('cm_player_leave', {
        trigger: { type: 'playerLeaves', name: 'steve' },
        steps: [{ type: 'chat', text: 'goodbye player' }],
      }),
      macro('cm_sign', {
        trigger: { type: 'signOpens' },
        steps: [{ type: 'chat', text: 'sign' }],
      }),
      macro('cm_block', {
        trigger: { type: 'blockBroken', block: 'diamond' },
        steps: [{ type: 'chat', text: 'mined' }],
      }),
      macro('cm_sound', {
        trigger: { type: 'soundPlays', match: 'anvil' },
        steps: [{ type: 'chat', text: 'clang' }],
      }),
      macro('cm_full', {
        trigger: { type: 'inventoryFull', slots: 2 },
        steps: [{ type: 'chat', text: 'full' }],
      }),
      macro('cm_tool', {
        trigger: { type: 'itemDurability', percent: 10 },
        steps: [{ type: 'chat', text: 'tool' }],
      }),
      macro('cm_night', {
        trigger: { type: 'nightDay', phase: 'night' },
        steps: [{ type: 'chat', text: 'night' }],
      }),
      macro('cm_ore', {
        trigger: { type: 'blockInRange', block: 'diamond_ore', radius: 4 },
        steps: [{ type: 'chat', text: 'ore' }],
      }),
      macro('cm_idle', {
        trigger: { type: 'botStopsMoving', forSec: 1 },
        steps: [{ type: 'chat', text: 'idle' }],
      }),
    ]
    const intervals = []
    const manager = makeManager({ customMacros: () => list }, slots, {
      now: () => clock.at,
      setInterval: (fn) => {
        intervals.push(fn)
        return { unref() {} }
      },
    })
    manager.start()

    slots.emit('offline', { userId: '1', authKey: 'key1', reason: 'test' })
    slots.emit('world', { userId: '1', authKey: 'key1', name: 'minecraft:the_nether' })
    slots.emit('teleport', { userId: '1', authKey: 'key1', x: 1, y: 2, z: 3 })
    slots.emit('respawn', { userId: '1', authKey: 'key1' })
    slots.emit('entity', { userId: '1', authKey: 'key1', event: 'spawn', kind: 'mob', name: 'zombie' })
    slots.emit('player', { userId: '1', authKey: 'key1', joined: true, name: 'Steve' })
    slots.emit('player', { userId: '1', authKey: 'key1', joined: false, name: 'Steve' })
    slots.emit('window', { userId: '1', authKey: 'key1', kind: 'sign', title: '', type: '' })
    slots.emit('blockBroken', { userId: '1', authKey: 'key1', name: 'diamond_ore' })
    slots.emit('sound', { userId: '1', authKey: 'key1', name: 'block.anvil.land' })
    slots.emit('sound', { userId: '1', authKey: 'key1', name: 'block.anvil.land' })
    await delay(30)

    check('a disconnect trigger fires', session.chat.includes('bye'))
    check('a world trigger fires', session.chat.includes('world'))
    check('a teleport trigger fires', session.chat.includes('tp'))
    check('a respawn trigger fires', session.chat.includes('back'))
    check('a mob appears trigger fires', session.chat.includes('mob'))
    check('a player joins trigger fires', session.chat.includes('hello player'))
    check('a player leaves trigger fires', session.chat.includes('goodbye player'))
    check('a sign trigger fires', session.chat.includes('sign'))
    check('a block broken trigger fires', session.chat.includes('mined'))
    check(
      'noisy sounds are coalesced',
      session.chat.filter((text) => text === 'clang').length === 1,
      `sent ${session.chat.filter((text) => text === 'clang').length}`
    )
    check('an unassigned account sees nothing', other.chat.length === 0)

    slots.emit('health', { userId: '1', authKey: 'key1', health: 20, food: 20 })
    slots.emit('health', { userId: '1', authKey: 'key1', health: 15, food: 20 })
    await delay(20)
    check('a damaged trigger fires', session.chat.includes('hurt'))
    slots.emit('health', { userId: '1', authKey: 'key1', health: 8, food: 5 })
    await delay(20)
    check('a low health trigger fires', session.chat.includes('low'))
    check('a low hunger trigger fires', session.chat.includes('hungry'))

    intervals[0]()
    await delay(20)
    check('an inventory trigger fires', session.chat.includes('full'))
    check('a durability trigger fires', session.chat.includes('tool'))
    check('a block in range trigger fires', session.chat.includes('ore'))

    clock.at += 2000
    bot.time.timeOfDay = 14_000
    intervals[0]()
    await delay(20)
    check('a night trigger fires', session.chat.includes('night'))

    clock.at += 2000
    intervals[0]()
    await delay(20)
    check('a stand still trigger fires', session.chat.includes('idle'))

    manager.stop()
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
