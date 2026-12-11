'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const {
  CashoutManager,
  CashoutStore,
  cleanMainUsername,
  findShopStarSlot,
  findSkeletonSlot,
  findConfirmSlot,
  isNoStarsMessage,
} = require('./web/cashout')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-cashout-'))
const USER = 'dev-cashout-test'
const MAIN = 'MainGuy'

function item(name, displayName, lore) {
  return { name, displayName, customName: displayName, lore: lore || [] }
}

function makeWindow(kind, items) {
  const slots = new Array(90).fill(null)
  for (const [slot, value] of Object.entries(items)) slots[Number(slot)] = value
  return { kind, slots, inventoryStart: 54 }
}

function makeBot(options) {
  class FakeBot extends EventEmitter {
    constructor() {
      super()
      this.currentWindow = null
      this.bought = 0
      this.successes = options.successes
      this.noStarsMessage = options.noStarsMessage || 'Du hast nicht genug Sterne.'
      this.noStarsVia = options.noStarsVia || 'chat'
      this.spawnerCount = Number(options.spawners) || 0
      this.inventory = {
        items: () => Array.from({ length: this.spawnerCount }, () => ({ name: 'spawner' })),
      }
    }

    open(kind) {
      if (this.stallShop) return
      let win = null
      if (kind === 'shop') {
        win = makeWindow('shop', {
          4: item('gray_stained_glass_pane', 'Empty'),
          16: item('nether_star', 'Stars', ['Open the Stars shop']),
        })
      } else if (kind === 'stars') {
        win = makeWindow('stars', {
          13: item('spawner', 'Skeleton Spawner', ['Kaufpreis: 2,500 Stars']),
        })
      } else if (kind === 'confirm') {
        win = makeWindow('confirm', {
          11: item('lime_stained_glass_pane', 'Kaufen', ['Kaufpreis: 2,500 Stars']),
          15: item('red_stained_glass_pane', 'Abbrechen', []),
        })
      }
      this.currentWindow = win
      if (win) this.emit('windowOpen', win)
    }

    closeWindow() {
      this.currentWindow = null
    }

    clickWindow(slot) {
      const win = this.currentWindow
      if (!win) throw new Error('no window')
      if (win.kind === 'shop' && slot === 16) {
        this.open('stars')
        return
      }
      if (win.kind === 'stars' && slot === 13) {
        this.open('confirm')
        return
      }
      if (win.kind === 'confirm' && slot === 11) {
        this.bought += 1
        if (this.bought <= this.successes) {
          this.currentWindow = null
          this.spawnerCount += 1
          this.owner.emit('chat', 'Kauf erfolgreich.')
        } else if (this.noStarsVia === 'actionBar') {
          this.emit('actionBar', this.noStarsMessage)
        } else if (this.noStarsVia === 'silent') {
          this.currentWindow = null
        } else {
          this.owner.emit('chat', this.noStarsMessage)
        }
        return
      }
      throw new Error('unexpected click ' + slot)
    }
  }
  return new FakeBot()
}

function makeSession(options) {
  const session = new EventEmitter()
  session.online = true
  session.hasSpawned = true
  session.bot = makeBot(options)
  session.bot.owner = session
  session.sent = []
  session.afk = 0
  session.shopMisses = Number(options.shopMisses) || 0
  session.sendChat = (text) => {
    session.sent.push(text)
    if (text === '/shop') {
      if (session.shopMisses > 0) {
        session.shopMisses -= 1
        return
      }
      setTimeout(() => session.bot.open('shop'), 1)
    }
    if (text === '/afk') session.afk += 1
    if (String(text).startsWith('/tpa ')) setTimeout(() => session.emit('death'), 5)
    return text
  }
  return session
}

function managerFor(session, successes, extra = {}) {
  const settings = new CashoutStore({ file: path.join(root, 'cashout-' + Math.random() + '.json') })
  const store = {
    accounts: () => [
      { authKey: 'a1', username: 'AltOne', edition: 'java' },
      { authKey: 'main', username: MAIN, edition: 'java' },
      { authKey: 'bed', username: 'BedKid', edition: 'bedrock', parentAuthKey: 'a1' },
    ],
  }
  const stopped = []
  const started = []
  const slots = {
    accountSession: (userId, ref) => (String(ref) === 'a1' ? session : null),
    startAccount: (userId, ref) => {
      started.push(String(ref))
      return { ok: true, session }
    },
    stopAccount: (userId, ref) => {
      stopped.push(String(ref))
      return { ok: true }
    },
    stopped,
    started,
  }
  return new CashoutManager({
    slots,
    store,
    settings,
    concurrency: 1,
    maxPurchases: 10,
    windowMs: 250,
    shopAttempts: 3,
    shopRetryMs: 5,
    clickSettleMs: 1,
    confirmWaitMs: 5,
    spawnWaitMs: 1,
    startTimeoutMs: 1000,
    afkDelayMs: 5,
    deathTimeoutMs: 1000,
    mainReleaseDelayMs: 1,
    mainReleasePollMs: 1,
    mainReleaseTimeoutMs: 1000,
    mainJoinGraceMs: 1,
    ...extra,
  })
}

function waitFor(predicate, timeoutMs) {
  const started = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      let ok = false
      try {
        ok = predicate()
      } catch (_) {
        ok = false
      }
      if (ok) return resolve(true)
      if (Date.now() - started > timeoutMs) return reject(new Error('timed out'))
      setTimeout(tick, 10)
    }
    tick()
  })
}

async function main() {
  check('clean username accepts a normal name', cleanMainUsername('MainGuy') === 'MainGuy')
  check('clean username rejects spaces', cleanMainUsername('Main Guy') === null)

  const shop = makeWindow('shop', { 16: item('nether_star', 'Stars') })
  const stars = makeWindow('stars', { 13: item('spawner', 'Skeleton Spawner') })
  const confirm = makeWindow('confirm', { 11: item('lime_stained_glass_pane', 'Kaufen', ['Kaufpreis: 2,500 Stars']) })
  check('finds the shop star', findShopStarSlot(shop) === 16)
  check('finds the skeleton spawner', findSkeletonSlot(stars) === 13)
  const nbtSpawner = makeWindow('stars', { 22: { name: 'spawner', nbt: { type: 'minecraft:skeleton' } } })
  check('finds a spawner whose mob type is only in NBT', findSkeletonSlot(nbtSpawner) === 22)
  const componentSpawner = makeWindow('stars', {
    23: { name: 'spawner', components: { 'minecraft:entity_data': { id: 'minecraft:skeleton' } } },
  })
  check('finds a spawner whose mob type is only in item components', findSkeletonSlot(componentSpawner) === 23)
  const zombieSpawner = makeWindow('stars', {
    24: { name: 'spawner', components: { 'minecraft:entity_data': { id: 'minecraft:zombie' } } },
  })
  check('does not mistake another mob spawner for a skeleton', findSkeletonSlot(zombieSpawner) === -1)
  check('finds the lime confirm pane', findConfirmSlot(confirm) === 11)
  check('does not confuse the red cancel pane', findConfirmSlot(makeWindow('confirm', { 15: item('red_stained_glass_pane', 'Abbrechen') })) === -1)
  check('detects German no-stars chat', isNoStarsMessage('Du hast nicht genug Sterne.'))
  check('detects English no-stars chat', isNoStarsMessage("You don't have any Stars left."))
  check('detects German insufficient-stars chat', isNoStarsMessage('Du besitzt nicht genügend Sterne.'))
  check('detects German singular no-star chat', isNoStarsMessage('Du hast keinen Stern.'))
  check('detects Hugo 2500-star purchase rejection', isNoStarsMessage('[HugoSMP] You need 2500 Stars to buy this.'))
  check('detects Hugo rejection with a thousands comma', isNoStarsMessage('You need 2,500 Stars to buy this.'))
  check('detects Hugo rejection without punctuation', isNoStarsMessage('You need 2500 Stars to buy this'))
  check('detects the German equivalent of the purchase rejection', isNoStarsMessage('Du brauchst 2500 Sterne, um dies zu kaufen.'))
  check('ignores a normal purchase line', !isNoStarsMessage('Kauf erfolgreich.'))
  check('ignores a price line', !isNoStarsMessage('You need 2,500 Stars for this.'))

  const file = path.join(root, 'main.json')
  const first = new CashoutStore({ file })
  first.set(USER, MAIN)
  const second = new CashoutStore({ file })
  check('saves the main username once', second.get(USER) === MAIN)
  first.set(USER, 'OtherMain')
  const third = new CashoutStore({ file })
  check('re-saving replaces the saved main username', third.get(USER) === 'OtherMain')

  const previewManager = managerFor(makeSession({ successes: 0 }), 0)
  previewManager.saveMainUsername(USER, MAIN)
  const preview = previewManager.snapshot(USER)
  check('lists linked accounts before a run', preview.running === false && preview.accounts.length === 3, `accounts=${JSON.stringify(preview.accounts)}`)
  check('previews the linked alt as ready', preview.accounts.find((a) => a.authKey === 'a1').phase === 'queued')
  check('previews the main account as skipped', preview.accounts.find((a) => a.authKey === 'main').phase === 'skipped')
  check('previews the bedrock child as skipped', preview.accounts.find((a) => a.authKey === 'bed').phase === 'skipped')
  check('counts linked accounts before a run', preview.summary.total === 3 && preview.summary.purchases === 0)
  check('does not hold AFK before a run', previewManager.holdsAfk(USER, 'a1') === false)

  const session = makeSession({ successes: 2 })
  const completions = []
  const manager = managerFor(session, 2, {
    onRunComplete: (userId, result) => completions.push({ userId, ...result }),
  })
  const started = manager.start(USER, MAIN)
  check('starts a cashout job', started.ok === true && started.state.running === true)
  check('start persists the main username', manager.settings.get(USER) === MAIN)
  check('stops the linked main account so the user can log in', manager.slots.stopped.includes('main'), `stopped=${JSON.stringify(manager.slots.stopped)}`)
  check('suppresses AFK while the job owns the account', manager.holdsAfk(USER, 'a1') === true)
  await waitFor(() => manager.snapshot(USER).running === false, 5000)
  await waitFor(() => manager.slots.started.includes('main'), 2000)
  const state = manager.snapshot(USER)
  const alt = state.accounts.find((a) => a.authKey === 'a1')
  check('buys two skellies then stops on no-stars', session.bot.bought === 3, `bought=${session.bot.bought} state=${JSON.stringify(alt)} sent=${JSON.stringify(session.sent)}`)
  check('reports the completed purchase total once', completions.length === 1 && completions[0].completed === true && completions[0].purchases === 2, `completions=${JSON.stringify(completions)}`)
  check('resets the skellie counter after cashout', alt.purchases === 0, `state=${JSON.stringify(alt)}`)
  check('marks the completed cashout and session reset', /Cashed out.*Session reset/.test(alt.message), `state=${JSON.stringify(alt)}`)
  check('sends exactly one TPA', session.sent.filter((line) => line === '/tpa ' + MAIN).length === 1)
  check('returns to AFK after the death', session.afk === 1)
  check('does not buy on the linked main account', state.accounts.find((a) => a.authKey === 'main').purchases === 0)
  check('restarts the linked main account after cashout', manager.slots.started.includes('main'), `started=${JSON.stringify(manager.slots.started)}`)
  check('shows the main account rejoining', /rejoining/.test(state.accounts.find((a) => a.authKey === 'main').message), `main=${JSON.stringify(state.accounts.find((a) => a.authKey === 'main'))}`)
  check('skips the bedrock child', state.accounts.find((a) => a.authKey === 'bed').phase === 'skipped')

  const externalSession = makeSession({ successes: 0 })
  const externalManager = managerFor(externalSession, 0)
  externalManager.start(USER, 'SomeOtherMain')
  await waitFor(() => externalManager.snapshot(USER).running === false, 5000)
  check('does not stop a linked account when the main name is external', !externalManager.slots.stopped.includes('main'), `stopped=${JSON.stringify(externalManager.slots.stopped)}`)
  check('treats a non-main linked account as a normal alt', externalManager.slots.started.includes('main'), `started=${JSON.stringify(externalManager.slots.started)}`)
  check('sends the external main the TPA', externalSession.sent.includes('/tpa SomeOtherMain'), `sent=${JSON.stringify(externalSession.sent)}`)

  const waitingSession = makeSession({ successes: 0 })
  waitingSession.bot.players = { [MAIN]: { username: MAIN } }
  const waitingManager = managerFor(waitingSession, 0)
  waitingManager.start(USER, MAIN)
  await waitFor(() => waitingManager.snapshot(USER).running === false, 5000)
  await new Promise((resolve) => setTimeout(resolve, 150))
  check('waits while the human main is still visible', !waitingManager.slots.started.includes('main'), `started=${JSON.stringify(waitingManager.slots.started)}`)
  delete waitingSession.bot.players[MAIN]
  await waitFor(() => waitingManager.slots.started.includes('main'), 2000)
  check('rejoins once the human main logs off', waitingManager.slots.started.includes('main'), `started=${JSON.stringify(waitingManager.slots.started)}`)

  const retrySession = makeSession({ successes: 1, shopMisses: 1 })
  const retryManager = managerFor(retrySession, 1)
  retryManager.start(USER, MAIN)
  await waitFor(() => retryManager.snapshot(USER).running === false, 5000)
  const retryState = retryManager.snapshot(USER).accounts.find((a) => a.authKey === 'a1')
  check('retries /shop when the first request is ignored', retrySession.sent.filter((line) => line === '/shop').length >= 2, `sent=${JSON.stringify(retrySession.sent)}`)
  check('resets after a purchase made through a shop retry', retryState.purchases === 0 && /Session reset/.test(retryState.message), `state=${JSON.stringify(retryState)}`)

  const noShopSession = makeSession({ successes: 1 })
  noShopSession.bot.stallShop = true
  const noShopManager = managerFor(noShopSession, 1)
  noShopManager.start(USER, MAIN)
  await waitFor(() => noShopManager.snapshot(USER).running === false, 5000)
  const noShopState = noShopManager.snapshot(USER).accounts.find((a) => a.authKey === 'a1')
  check('tries the shop three times before failing', noShopSession.sent.filter((line) => line === '/shop').length === 3, `sent=${JSON.stringify(noShopSession.sent)}`)
  check('names a missing shop window in the error', /No window opened/.test(noShopState.message), `message=${noShopState.message}`)

  const emptySession = makeSession({ successes: 0 })
  const emptyManager = managerFor(emptySession, 0)
  emptyManager.start(USER, MAIN)
  await waitFor(() => emptyManager.snapshot(USER).running === false, 5000)
  const emptyState = emptyManager.snapshot(USER)
  check('still TPAs when the account has no stars', emptySession.sent.includes('/tpa ' + MAIN))
  check('records zero purchases when broke', emptyState.accounts.find((a) => a.authKey === 'a1').purchases === 0, `state=${JSON.stringify(emptyState.accounts.find((a) => a.authKey === 'a1'))} bought=${emptySession.bot.bought}`)
  check('returns a no-stars account to AFK', emptySession.afk === 1)

  const hugoSession = makeSession({
    successes: 0,
    noStarsMessage: '[HugoSMP] You need 2500 Stars to buy this.',
  })
  const hugoManager = managerFor(hugoSession, 0)
  hugoManager.start(USER, MAIN)
  await waitFor(() => hugoManager.snapshot(USER).running === false, 5000)
  const hugoState = hugoManager.snapshot(USER).accounts.find((a) => a.authKey === 'a1')
  check('does not count Hugo’s rejection as a purchase', hugoState.purchases === 0, `state=${JSON.stringify(hugoState)}`)
  check('stops after one rejected confirmation', hugoSession.bot.bought === 1, `bought=${hugoSession.bot.bought}`)
  check('still TPAs after Hugo’s rejection', hugoSession.sent.includes('/tpa ' + MAIN))

  const actionBarSession = makeSession({
    successes: 0,
    noStarsMessage: '[HugoSMP] You need 2500 Stars to buy this.',
    noStarsVia: 'actionBar',
  })
  const actionBarManager = managerFor(actionBarSession, 0)
  actionBarManager.start(USER, MAIN)
  await waitFor(() => actionBarManager.snapshot(USER).running === false, 5000)
  const actionBarState = actionBarManager.snapshot(USER).accounts.find((a) => a.authKey === 'a1')
  check('detects Hugo’s rejection on the action bar', actionBarState.purchases === 0, `state=${JSON.stringify(actionBarState)}`)
  check('strips Minecraft formatting from the rejection', isNoStarsMessage('[HugoSMP] \u00a77You need \u00a7e2500 \u00a77Stars \u00a77to buy this.'))
  check('stops after one action-bar rejection', actionBarSession.bot.bought === 1, `bought=${actionBarSession.bot.bought}`)

  const silentSession = makeSession({ successes: 0, noStarsVia: 'silent', spawners: 1 })
  const silentManager = managerFor(silentSession, 0)
  silentManager.start(USER, MAIN)
  await waitFor(() => silentManager.snapshot(USER).running === false, 8000)
  const silentState = silentManager.snapshot(USER).accounts.find((a) => a.authKey === 'a1')
  check('does not count a closed window with no readable rejection', silentState.purchases === 0, `state=${JSON.stringify(silentState)}`)
  check('stops after one unconfirmed purchase', silentSession.bot.bought === 1, `bought=${silentSession.bot.bought}`)
  check('returns to AFK after an unconfirmed purchase', silentSession.afk >= 1, `afk=${silentSession.afk}`)
  check('still TPAs after an unconfirmed purchase', silentSession.sent.includes('/tpa ' + MAIN))

  let refusedStops = 0
  const skipManager = new CashoutManager({
    slots: { stopAccount: () => { refusedStops += 1; return { ok: true } } },
    store: { accounts: () => [{ authKey: 'main', username: MAIN, edition: 'java' }] },
    settings: new CashoutStore({ file: path.join(root, 'skip.json') }),
  })
  const skippedAll = skipManager.start(USER, MAIN)
  check('refuses a run with no eligible Java account', skippedAll.ok === false && /No Java/.test(skippedAll.error))
  check('does not stop the main when the run is refused', refusedStops === 0, `stops=${refusedStops}`)

  const stalled = makeSession({ successes: 1 })
  stalled.bot.stallShop = true
  let completedStops = 0
  const stalledManager = managerFor(stalled, 1, {
    onRunComplete: (userId, result) => {
      if (result.completed) completedStops += 1
    },
  })
  stalledManager.start(USER, MAIN)
  await waitFor(() => stalled.sent.includes('/shop'), 1000)
  check('a stalled shop still owns the account', stalledManager.holdsAfk(USER, 'a1') === true)
  const stopped = stalledManager.stop(USER)
  check('stop ends the cashout job immediately', stopped.running === false)
  await new Promise((resolve) => setTimeout(resolve, 900))
  const stoppedState = stalledManager.snapshot(USER).accounts[0]
  check('stop puts a stalled account back in AFK', stalled.afk === 1, `afk=${stalled.afk}`)
  check(
    'stop marks the account done once AFK is restored',
    stoppedState.phase === 'done' && /AFK/.test(stoppedState.message),
    `phase=${stoppedState.phase} message=${stoppedState.message}`
  )
  check('does not reset the session for a stopped run', completedStops === 0, `completedStops=${completedStops}`)

  // TPA at once: three alts cash out together, but only tpaLimit may have a
  // /tpa open; the next waits until one of those is dead.
  async function tpaRun(limit) {
    let open = 0
    let most = 0
    const sessions = {}
    for (const key of ['t1', 't2', 't3']) {
      const s = makeSession({ successes: 0 })
      const send = s.sendChat
      s.sendChat = (text) => {
        if (!String(text).startsWith('/tpa ')) return send(text)
        s.sent.push(text)
        open += 1
        most = Math.max(most, open)
        setTimeout(() => {
          open -= 1
          s.emit('death')
        }, 80)
        return text
      }
      sessions[key] = s
    }
    const settings = new CashoutStore({ file: path.join(root, 'tpa-' + limit + '.json') })
    if (limit) settings.setTpaLimit(USER, limit)
    const tpaManager = new CashoutManager({
      slots: {
        accountSession: (userId, ref) => sessions[String(ref)] || null,
        startAccount: () => ({ ok: true }),
        stopAccount: () => ({ ok: true }),
      },
      store: {
        accounts: () => [
          { authKey: 't1', username: 'AltA', edition: 'java' },
          { authKey: 't2', username: 'AltB', edition: 'java' },
          { authKey: 't3', username: 'AltC', edition: 'java' },
        ],
      },
      settings,
      concurrency: 3,
      windowMs: 250,
      clickSettleMs: 1,
      confirmWaitMs: 5,
      spawnWaitMs: 1,
      afkDelayMs: 5,
      mainReleasePollMs: 1,
      mainJoinGraceMs: 1,
    })
    const result = tpaManager.start(USER, 'SomeOtherMain')
    let sawWaiting = false
    await waitFor(() => {
      const snap = tpaManager.snapshot(USER)
      if (snap.accounts.some((a) => a.phase === 'waiting-tpa')) sawWaiting = true
      return snap.running === false
    }, 8000)
    const tpas = Object.values(sessions).filter((s) => s.sent.some((line) => line === '/tpa SomeOtherMain')).length
    return { result, most, tpas, sawWaiting, limitShown: tpaManager.snapshot(USER).tpaLimit, saved: settings.getTpaLimit(USER) }
  }
  const one = await tpaRun(1)
  check('TPA at once 1: never more than one open /tpa', one.most === 1 && one.tpas === 3, JSON.stringify(one))
  check('TPA at once 1: the others show waiting for a slot', one.sawWaiting === true)
  check('saving the main username keeps the TPA limit', one.saved === 1 && one.limitShown === 1, JSON.stringify(one))
  const all = await tpaRun(0)
  check('default TPA at once is 3', all.most === 3 && all.limitShown === 3, JSON.stringify(all))
  let rejected = false
  try {
    new CashoutStore({ file: path.join(root, 'tpa-bad.json') }).setTpaLimit(USER, 4)
  } catch (_) {
    rejected = true
  }
  check('rejects a TPA limit above 3', rejected)

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exitCode = fail ? 1 : 0
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
