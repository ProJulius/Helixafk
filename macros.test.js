'use strict'

/**
 * the macro layer: the auto sell cycle (mineflayer window work, all faked) and
 * the manager that repeats enabled macros on online accounts.
 *
 * nothing here touches the network, discord or a real minecraft server.
 */

const fs = require('fs')
const path = require('path')

const config = require('./config')
const {
  MACRO_LIST,
  TOGGLE_LIST,
  ALL_TOGGLES,
  MacroManager,
  blankMacros,
  normalizeMacros,
  macroFor,
  macroAllowsSession,
  isConfirmItem,
  looksLikeSellWindow,
  inventoryStart,
  sellCycle,
} = require('./macros')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

/** what the shipped config says, read before any mutation. */
const SHIPPED = (() => {
  const source = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8')
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', '__filename', '__dirname', source)(
    mod,
    mod.exports,
    require,
    path.join(__dirname, 'config.js'),
    __dirname
  )
  return mod.exports
})()

function sleepLog() {
  const calls = []
  const sleep = async (ms) => {
    calls.push(ms)
  }
  sleep.calls = calls
  return sleep
}

function makeWindow(options = {}) {
  return {
    title: options.title === undefined ? 'sell items' : options.title,
    type: options.type || 'minecraft:generic_9x3',
    inventoryStart: options.inventoryStart === undefined ? 27 : options.inventoryStart,
    slots: new Array(options.size || 63).fill(null),
  }
}

/** a make-believe mineflayer bot; shift-clicks really move items around. */
function makeBot(options = {}) {
  const bot = {
    currentWindow: options.window || null,
    chatLog: [],
    clicks: [],
    closed: [],
    chat(message) {
      bot.chatLog.push(message)
      if (options.openOnChat !== false && options.window) {
        bot.currentWindow = options.window
      }
    },
    async clickWindow(slot, button, mode) {
      bot.clicks.push({ slot, button, mode })
      if (options.refuseSlot === slot) throw new Error('the server refused the click')
      const window = bot.currentWindow
      if (!window) throw new Error('no window is open')
      if (mode !== 1) return
      const item = window.slots[slot]
      if (!item) return
      for (let index = 0; index < window.inventoryStart; index++) {
        if (!window.slots[index]) {
          window.slots[index] = item
          window.slots[slot] = null
          return
        }
      }
    },
    closeWindow(window) {
      bot.closed.push(window)
      bot.currentWindow = null
    },
  }
  return bot
}

function makeSession(bot, options = {}) {
  return {
    bot,
    online: options.online !== false,
    config,
    userId: options.userId || '111',
    slotId: options.slotId || '111:user-111',
    settings: { host: options.host || 'hugosmp.net', port: 25565 },
    logs: [],
    log(message) {
      this.logs.push(message)
    },
  }
}

;(async () => {
  // -------------------------------------------------------------------------
  console.log('--- shipped macro config ---')
  check('auto sell repeats every 5 seconds', SHIPPED.AUTO_SELL_INTERVAL_MS === 5000, String(SHIPPED.AUTO_SELL_INTERVAL_MS))
  check('auto sell runs /sell', SHIPPED.AUTO_SELL_COMMAND === '/sell', SHIPPED.AUTO_SELL_COMMAND)
  check('waits 0.3 s after /sell', SHIPPED.AUTO_SELL_OPEN_DELAY_MS === 300, String(SHIPPED.AUTO_SELL_OPEN_DELAY_MS))
  check('only runs on hugo hosts', Array.isArray(SHIPPED.AUTO_SELL_HOST_MATCH) && SHIPPED.AUTO_SELL_HOST_MATCH.includes('hugo'))
  check('macros wait for the slot to settle first', SHIPPED.MACRO_SETTLE_MS >= 5000, String(SHIPPED.MACRO_SETTLE_MS))
  check(
    'a session lock retries far sooner than the 60 s cap',
    SHIPPED.RECONNECT_SESSION_LOCK_DELAY > 0 && SHIPPED.RECONNECT_SESSION_LOCK_DELAY <= 15000,
    String(SHIPPED.RECONNECT_SESSION_LOCK_DELAY)
  )

  // -------------------------------------------------------------------------
  console.log('\n--- the catalogue ---')
  {
    check('one repeat macro ships', MACRO_LIST.length === 1, String(MACRO_LIST.length))
    const autoSell = macroFor('autoSell')
    check('it is the auto sell macro', !!autoSell)
    check('it names hugo smp', autoSell.label === 'Auto Sell (Hugo SMP)', autoSell.label)
    check('every key starts off', blankMacros().autoSell === false)
    check('normalising junk gives the defaults', normalizeMacros(null).autoSell === false)
    check('normalising keeps a real toggle', normalizeMacros({ autoSell: true }).autoSell === true)
    check('normalising drops unknown keys', !('hello' in normalizeMacros({ hello: true })))
    check('unknown macros are null', macroFor('nope') === null)

    check('one relay toggle ships', TOGGLE_LIST.length === 1, String(TOGGLE_LIST.length))
    const relay = macroFor('chatRelay')
    check('it is type in chat', !!relay && relay.label === 'Type in Chat', relay?.label)
    check('it is a relay, not a repeat cycle', relay?.kind === 'relay')
    check('the dm lists repeat macros first', ALL_TOGGLES[0].key === 'autoSell')
    check('type in chat starts off', blankMacros().chatRelay === false)
    check('normalising keeps type in chat', normalizeMacros({ chatRelay: true }).chatRelay === true)
    check('normalising defaults it off', normalizeMacros({ autoSell: true }).chatRelay === false)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- host guard ---')
  {
    const autoSell = macroFor('autoSell')
    check('hugosmp.net is allowed', macroAllowsSession(makeSession(makeBot()), autoSell, config) === true)
    check('play.hugosmp.net is allowed', macroAllowsSession(makeSession(makeBot(), { host: 'play.hugosmp.net' }), autoSell, config))
    check(
      'donutsmp.net is not',
      macroAllowsSession(makeSession(makeBot(), { host: 'donutsmp.net' }), autoSell, config) === false
    )
    const openConfig = { ...config, AUTO_SELL_HOST_MATCH: [] }
    check(
      'an empty host list allows every server',
      macroAllowsSession(makeSession(makeBot(), { host: 'donutsmp.net' }), autoSell, openConfig) === true
    )
  }

  // -------------------------------------------------------------------------
  console.log('\n--- item and window detection ---')
  {
    check('paper is the confirm item', isConfirmItem({ name: 'paper' }))
    check('a renamed confirm item counts', isConfirmItem({ name: 'map', displayName: '§aConfirm Sale' }))
    check('a renamed sell item counts', isConfirmItem({ name: 'lime_dye', customName: '{"text":"Sell All"}' }))
    check('random blocks do not', isConfirmItem({ name: 'diamond' }) === false)
    check('nothing is not a confirm item', isConfirmItem(null) === false)

    const titled = makeWindow({ title: '§8Sell Items' })
    check('a sell title is a sell window', looksLikeSellWindow(titled))
    const paperOnly = makeWindow({ title: 'shop' })
    paperOnly.slots[26] = { name: 'paper' }
    check('a paper confirm slot is a sell window', looksLikeSellWindow(paperOnly))
    const chest = makeWindow({ title: 'chest' })
    chest.slots[0] = { name: 'diamond' }
    check('a chest is not a sell window', looksLikeSellWindow(chest) === false)
    check('inventory start comes from the window', inventoryStart({ slots: new Array(63).fill(null), inventoryStart: 27 }) === 27)
    check('inventory start falls back to 36 slots from the end', inventoryStart({ slots: new Array(45).fill(null) }) === 9)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- one sell cycle ---')
  {
    const window = makeWindow()
    window.slots[27] = { name: 'cobblestone', count: 64 }
    window.slots[28] = { name: 'dirt', count: 12 }
    window.slots[30] = { name: 'oak_log', count: 5 }
    window.slots[26] = { name: 'paper', count: 1 }

    const bot = makeBot({ window })
    bot.currentWindow = null
    const sleep = sleepLog()
    const result = await sellCycle(makeSession(bot), { sleep })

    check('ran /sell once', bot.chatLog.length === 1 && bot.chatLog[0] === '/sell', bot.chatLog.join(','))
    check('waited 0.3 s after /sell', sleep.calls[0] === 300, JSON.stringify(sleep.calls.slice(0, 3)))
    const shifts = bot.clicks.filter((click) => click.mode === 1)
    check('moved every inventory stack', shifts.length === 3, JSON.stringify(bot.clicks))
    check('shift-clicked the player slots', shifts.map((c) => c.slot).join(',') === '27,28,30', shifts.map((c) => c.slot).join(','))
    check('used left-shift, not a pickup', shifts.every((click) => click.button === 0))
    const confirms = bot.clicks.filter((click) => click.mode === 0)
    check('clicked the paper confirm once', confirms.length === 1, JSON.stringify(confirms))
    check('clicked the paper slot', confirms[0]?.slot === 26, String(confirms[0]?.slot))
    check('reported what it moved', result.moved === 3 && result.confirmed === 1, JSON.stringify(result))
    check('closed the leftover sell gui', bot.closed.length === 1 && bot.currentWindow === null)
    check('paused between clicks', sleep.calls.includes(config.AUTO_SELL_CLICK_DELAY_MS))
  }

  // -------------------------------------------------------------------------
  console.log('\n--- sell cycle edge cases ---')
  {
    const noGui = makeBot({ window: null })
    const sleep = sleepLog()
    const result = await sellCycle(makeSession(noGui), { sleep })
    check('still runs /sell', noGui.chatLog.includes('/sell'))
    check('explains the missing gui', result.reason === 'the sell gui did not open', result.reason)
    check('polled while waiting', sleep.calls.filter((ms) => ms === 100).length >= 10, String(sleep.calls.length))

    const chest = makeWindow({ title: 'chest' })
    chest.slots[0] = { name: 'diamond', count: 64 }
    const cautious = makeBot({ window: chest })
    cautious.currentWindow = chest
    const cautiousResult = await sellCycle(makeSession(cautious), { sleep: sleepLog() })
    check('leaves another menu alone', cautiousResult.skipped === true, JSON.stringify(cautiousResult))
    check('never types /sell over it', cautious.chatLog.length === 0)
    check('never clicks the chest', cautious.clicks.length === 0)

    const offlineBot = makeBot({ window: makeWindow() })
    const offline = await sellCycle(makeSession(offlineBot, { online: false }), { sleep: sleepLog() })
    check('offline accounts do nothing', offline.skipped === true && offlineBot.chatLog.length === 0)

    const leftOpen = makeWindow()
    leftOpen.slots[27] = { name: 'sand', count: 3 }
    leftOpen.slots[26] = { name: 'paper' }
    const reuseBot = makeBot({ window: leftOpen })
    reuseBot.currentWindow = leftOpen
    await sellCycle(makeSession(reuseBot), { sleep: sleepLog() })
    check('a leftover sell gui is reused', reuseBot.chatLog.length === 0)
    check('and confirmed again', reuseBot.clicks.some((click) => click.slot === 26 && click.mode === 0))

    const stubborn = makeWindow()
    stubborn.slots[26] = { name: 'paper' }
    const stubbornBot = makeBot({ window: stubborn })
    stubbornBot.closeWindow = undefined // the server may not let us close
    const stubbornResult = await sellCycle(makeSession(stubbornBot), { sleep: sleepLog() })
    check('works without closeWindow', stubbornResult.confirmed === 1, JSON.stringify(stubbornResult))

    const noPaper = makeWindow()
    noPaper.slots[27] = { name: 'dirt', count: 5 }
    const noPaperBot = makeBot({ window: noPaper })
    noPaperBot.currentWindow = noPaper
    const noPaperResult = await sellCycle(makeSession(noPaperBot), { sleep: sleepLog() })
    check('explains a missing confirm item', /paper confirm/.test(noPaperResult.reason || ''), String(noPaperResult.reason))
    check('keeps deposited items for the next round', noPaperBot.currentWindow === noPaper)

    const empty = makeWindow()
    const emptyBot = makeBot({ window: empty })
    emptyBot.currentWindow = empty
    const emptyResult = await sellCycle(makeSession(emptyBot), { sleep: sleepLog() })
    check('an empty leftover gui is closed', emptyBot.currentWindow === null)
    check('and reports no change', emptyResult.moved === 0 && emptyResult.confirmed === 0, JSON.stringify(emptyResult))

    // a freshly opened sell gui with nothing in the inventory must not click the
    // confirm button on an empty sale (that spammed the server every 5 s)
    const freshEmpty = makeWindow()
    const freshEmptyBot = makeBot({ window: freshEmpty })
    freshEmptyBot.currentWindow = null
    const freshEmptyResult = await sellCycle(makeSession(freshEmptyBot), { sleep: sleepLog() })
    check(
      'an empty fresh sell is never confirmed',
      freshEmptyResult.confirmed === 0 && freshEmptyBot.clicks.length === 0,
      JSON.stringify({ result: freshEmptyResult, clicks: freshEmptyBot.clicks })
    )
    check('and the empty sell gui is closed', freshEmptyBot.currentWindow === null)

    // a server that never acknowledges a click must not hang the macro forever
    const stuckWindow = makeWindow()
    stuckWindow.slots[27] = { name: 'dirt', count: 1 }
    const stuckBot = makeBot({ window: stuckWindow })
    stuckBot.currentWindow = stuckWindow
    stuckBot.clickWindow = () => new Promise(() => {})
    const stuck = await sellCycle(makeSession(stuckBot), {
      sleep: sleepLog(),
      config: { ...config, AUTO_SELL_CLICK_TIMEOUT_MS: 30 },
    })
    check('a stuck click times out', stuck.moved === 0 && stuck.confirmed === 0, JSON.stringify(stuck))
    check('and the gui is cleaned up', stuckBot.currentWindow === null)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- the manager ---')
  {
    const sessions = [
      makeSession(makeBot({ window: null }), { userId: '111', slotId: '111:a', host: 'hugosmp.net' }),
      makeSession(makeBot({ window: null }), { userId: '222', slotId: '222:a', host: 'hugosmp.net' }),
      makeSession(makeBot({ window: null }), { userId: '111', slotId: '111:b', online: false, host: 'hugosmp.net' }),
      makeSession(makeBot({ window: null }), { userId: '333', slotId: '333:a', host: 'donutsmp.net' }),
    ]

    const store = {
      macros: (userId) => ({ autoSell: userId === '111' || userId === '333' }),
    }

    const ran = []
    const manager = new MacroManager({
      store,
      slots: { activeSessions: () => sessions },
      config,
      sleep: async () => {},
    })
    manager.runAutoSell = async (session) => {
      ran.push(session.slotId)
      return { skipped: false, confirmed: 1, moved: 2 }
    }

    const count = await manager.tick()
    check('only enabled, online, matching accounts run', count === 1, String(count))
    check('the right account ran', ran.length === 1 && ran[0] === '111:a', ran.join(','))
    check('the off user was skipped', !ran.includes('222:a'))
    check('the offline session was skipped', !ran.includes('111:b'))
    check('the wrong server was skipped', !ran.includes('333:a'))
    check('the wrong server is explained once', sessions[3].logs.length === 1, JSON.stringify(sessions[3].logs))
    await manager.tick()
    check('and not repeated every round', sessions[3].logs.length === 1, JSON.stringify(sessions[3].logs))
    check('the successful run was logged', sessions[0].logs.some((line) => /moved 2 stack/.test(line)), JSON.stringify(sessions[0].logs))

    ran.length = 0
    manager.busy.add('111:a')
    const busyCount = await manager.tick()
    check('a busy account is not started twice', busyCount === 0 && ran.length === 0, `${busyCount}/${ran.length}`)
    manager.busy.clear()

    // a slot that just joined must be left alone until it has settled, so the
    // macro can never run during the join/lobby phase
    const settling = makeSession(makeBot({ window: null }), {
      userId: '111',
      slotId: '111:c',
      host: 'hugosmp.net',
    })
    settling.onlineSince = Date.now()
    const settleManager = new MacroManager({
      store: { macros: () => ({ autoSell: true }) },
      slots: { activeSessions: () => [settling] },
      config,
      sleep: async () => {},
    })
    let settledRan = false
    settleManager.runAutoSell = async () => {
      settledRan = true
      return { skipped: true, confirmed: 0, moved: 0 }
    }
    const settleCount = await settleManager.tick()
    check('a slot that just joined is not touched', settleCount === 0 && settledRan === false)
    settling.onlineSince = Date.now() - (Number(config.MACRO_SETTLE_MS) + 1000)
    const settledCount = await settleManager.tick()
    check('and it runs once it has settled', settledCount === 1 && settledRan === true)

    // a failing macro must never escape into the manager
    manager.runAutoSell = async () => {
      throw new Error('boom')
    }
    const failureCount = await manager.tick()
    check('a failing macro is contained', failureCount === 1)
    check('and logged', sessions[0].logs.some((line) => /failed: boom/.test(line)), JSON.stringify(sessions[0].logs))

    let captured = null
    let cleared = false
    const timerManager = new MacroManager({
      store,
      slots: { activeSessions: () => [] },
      config,
      setInterval: (fn, ms) => {
        captured = { fn, ms }
        return { unref() {} }
      },
      clearInterval: () => {
        cleared = true
      },
    })
    timerManager.start({ runNow: false })
    check('the interval is the 5 s macro interval', captured?.ms === 5000, String(captured?.ms))
    timerManager.stop()
    check('stop clears it', cleared === true && timerManager.timer === null)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- store integration ---')
  {
    const os = require('os')
    const { Store } = require('./store')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-macros-'))
    const store = new Store({ file: path.join(dir, 'users.json'), config })

    check('new users start with every macro off', store.macros('111').autoSell === false)
    const next = store.setMacro('111', 'autoSell', true)
    check('the toggle is saved', next.autoSell === true && store.macros('111').autoSell === true)
    check('unknown macros are refused', store.setMacro('111', 'nope', true) === null)
    check('preview carries the toggles', store.preview('111').macros.autoSell === true)
    check('type in chat exists and starts off', store.macros('111').chatRelay === false)
    check('type in chat can be switched on', store.setMacro('111', 'chatRelay', true).chatRelay === true)

    store.flush()
    const reloaded = new Store({ file: path.join(dir, 'users.json'), config })
    check('the toggle survives a reload', reloaded.macros('111').autoSell === true)
    check('type in chat survives too', reloaded.macros('111').chatRelay === true)

    fs.rmSync(dir, { recursive: true, force: true })
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
