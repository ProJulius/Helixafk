'use strict'

/**
 * Dev dashboard core: the three access keys, the Hugo SMP star ledger, the
 * one-exit-per-account router, and the numbers the page renders.
 *
 * Everything runs against a real Store in a temp folder, so the tests exercise
 * the same whitelist/claim code the bot uses.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const { Store } = require('./store')
const { DevAccess, StarTracker, DevProxies, ECONOMICS, HUGO, dayKey, parseStarMessage } = require('./dev')
const { buildState, attachDevSlots, routeDevAccounts, beginSessionIfIdle, startAllAccounts, stopAllAccounts } = require('./web/dev')
const { SlotManager } = require('./slots')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-dev-'))
const usersFile = path.join(root, 'users.json')

const testConfig = {
  USERS_FILE: usersFile,
  DEFAULT_WHITELIST_MS: 30 * 24 * 60 * 60 * 1000,
  DEFAULT_ACCOUNTS_PER_USER: 1,
  MAX_ACCOUNTS_PER_USER: 100,
  MAX_ACCOUNTS: 100,
}

let seq = 0
const codeFactory = () => {
  seq += 1
  return `0000-0000-0000-000${seq}`
}

const newStore = () => new Store({ file: usersFile, config: testConfig })

function fakeEgress(count) {
  const exits = []
  for (let i = 0; i < count; i++) exits.push({ index: i, port: 1080 + i, profile: `warp${i}` })
  return {
    exits,
    get count() {
      return this.exits.length
    },
    entry(index) {
      return this.exits[index] || null
    },
    addExit() {
      const entry = { index: this.exits.length, port: 1080 + this.exits.length }
      this.exits.push(entry)
      return entry
    },
    removeExit(index) {
      this.exits.splice(index, 1)
    },
    isRunning(index) {
      return Number(index) >= 0 && Number(index) < this.exits.length
    },
    exitIps: new Map(),
    async start() {},
    async probe(index) {
      const result = { ok: true, ip: `10.9.0.${this.exits.length}`, at: Date.now() }
      this.exitIps.set(Number(index), result)
      return result
    },
  }
}

async function main() {
console.log('--- economics ---')
check('a star is 11,800 in-game', ECONOMICS.ingamePerStar === 11_800)
check('a star is $0.000708', Math.abs(ECONOMICS.usdPerStar - 0.000708) < 1e-12)
check('a day pays 1,440 stars', ECONOMICS.minutesPerDay === 1440)
check('an account makes $1.01952 a day', Math.abs(ECONOMICS.usdPerAccountDay - 1.01952) < 1e-12)
check('2,500 stars is one skelly', ECONOMICS.starsPerSkelly === 2500)
check('a skelly is 29.5M in-game', ECONOMICS.ingamePerSkelly === 29_500_000)
check('a skelly is $1.77', Math.abs((ECONOMICS.ingamePerSkelly / 1e6) * ECONOMICS.usdPerMillion - 1.77) < 1e-12)
check('1M Hugo is exactly 3M donut', ECONOMICS.donutPerHugo === 3)
check('a star is 35,400 donut', ECONOMICS.donutPerStar === 35_400)
check('a skelly is 88.5M donut', ECONOMICS.donutPerSkelly === 88_500_000)
check('Hugo SMP is forced on', HUGO.host === 'hugosmp.net' && HUGO.port === 25565)

console.log('\n--- dev access keys ---')
{
  const store = newStore()
  const access = new DevAccess({
    store,
    file: path.join(root, 'dev.json'),
    count: 3,
    codeFactory,
  })

  check('three keys are created', access.keys.length === 3)
  check('every key is unique', new Set(access.keys.map((k) => k.code)).size === 3)
  check('keys are grouped like license keys', /^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/.test(access.keys[0].code))
  check('dev.json is written', fs.existsSync(path.join(root, 'dev.json')))

  const first = access.keys[0]
  const identity = access.login(first.code)
  check('a dev key signs in', !!identity && identity.id === first.id)
  check('the key is claimed by the dev user', store.key(first.code).claimedBy === first.id)
  check('the dev user is whitelisted', store.accessView(first.id).whitelist.active === true)
  check('the whitelist never expires', store.accessView(first.id).whitelist.expiresAt === null)
  check('the whitelist allows the dev pool', store.allowedAccounts(first.id) >= 50)
  const settings = store.settings(first.id)
  check('Hugo SMP is pinned', settings.host === 'hugosmp.net')
  check('the port is pinned', settings.port === 25565)
  check('the version is auto', settings.version === 'auto')

  const again = access.login(first.code)
  check('signing in twice is safe', !!again && again.id === first.id)
  check('no duplicate grant is added', store.accessView(first.id).whitelist.grants.length === 1)

  check('an unknown key is refused', access.login('FFFF-FFFF-FFFF-FFFF') === null)
  check('an empty key is refused', access.login('') === null)
  check('a customer key is not a dev key', access.login(store.createKey().code) === null)

  const keysBefore = Object.keys(store.data.keys).length
  const reloaded = new DevAccess({
    store,
    file: path.join(root, 'dev.json'),
    count: 3,
    codeFactory,
  })
  check('the keys survive a restart', reloaded.keys.map((k) => k.code).join() === access.keys.map((k) => k.code).join())
  check('a restart does not mint extra keys', Object.keys(store.data.keys).length === keysBefore)
}

console.log('\n--- star ledger ---')
{
  const store = newStore()
  const user = 'dev-1'
  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  store.addAccount(user, 'key-b', { username: 'hugo_b' })

  const stars = new StarTracker({
    store,
    ids: [user],
    file: path.join(root, 'stars.json'),
    now: () => Date.UTC(2026, 10, 23, 12, 0, 0),
  })

  // The server's payout line is the ledger. The "1 shard" suffix is only
  // visible with the texture pack, so the line itself is the unit. Hugo
  // answers in the client's language (`Du hast`, `Je hebt`), so all three are
  // the same payout.
  check('a payout line is one shard', parseStarMessage('[HugoSMP] You received') === 1)
  check('the texture-pack form is one shard', parseStarMessage('[HugoSMP] You received 1 shard') === 1)
  check('the German payout is one shard', parseStarMessage('[HugoSMP] Du hast') === 1)
  check('the German pack form is one shard', parseStarMessage('[HugoSMP] Du hast 1 Shard') === 1)
  check(
    'the German full sentence is one shard',
    parseStarMessage('[HugoSMP] Du hast 1 Shard erhalten') === 1
  )
  check('an English star suffix is one star', parseStarMessage('[HugoSMP] You received 1 star') === 1)
  check('an English plural shard suffix is one star', parseStarMessage('[HugoSMP] You received 3 shards') === 1)
  check('a German star suffix is one star', parseStarMessage('[HugoSMP] Du hast 1 Stern') === 1)
  check(
    'a German plural star suffix is one star',
    parseStarMessage('[HugoSMP] Du hast 2 Sterne erhalten') === 1
  )
  check('an English article still pays', parseStarMessage('[HugoSMP] You received a Star!') === 1)
  check(
    'a parenthetical suffix does not hide the payout',
    parseStarMessage('[HugoSMP] You received 1 Shard (AFK)') === 1
  )
  check('the Dutch payout is one shard', parseStarMessage('[HugoSMP] Je hebt 1 ster ontvangen') === 1)
  check(
    'the Dutch pack form is one shard',
    parseStarMessage('[HugoSMP] Je hebt 1 Shard gekregen') === 1
  )
  check('another Dutch message is not a payout', parseStarMessage('[HugoSMP] Je hebt iets gekocht') === 0)
  check('a Dutch session lock pays nothing', parseStarMessage('[HugoSMP] Je bent al op HugoSMP!') === 0)
  check(
    'a different HugoSMP system line pays nothing',
    parseStarMessage('[HugoSMP] You received a message from the staff team') === 0
  )
  check('another German message is not a payout', parseStarMessage('[HugoSMP] Du hast etwas gekauft') === 0)
  check('another server pays nothing', parseStarMessage('[Other] You received 50') === 0)
  check('a player cannot fake the payout', parseStarMessage('<Steve> [HugoSMP] You received 50') === 0)
  check('ordinary chat pays nothing', parseStarMessage('gg wp') === 0)

  stars.credit(user, 'key-a', 1)
  const view = stars.view(user)
  check('the shard lands on today', view.starsToday === 1)
  check('the shard is attributed to the account', view.byAccount['key-a'] === 1)
  check('another account starts at zero', !view.byAccount['key-b'])
  check('lifetime counts the same shard', view.starsTotal === 1)

  stars.credit(user, 'key-a', 1)
  stars.credit(user, 'key-b', 1)
  check('a second payout adds up', stars.view(user).starsToday === 3)
  check('each account keeps its own total', stars.view(user).byAccount['key-b'] === 1)

  stars.save()
  check('the ledger is saved', fs.existsSync(path.join(root, 'stars.json')))

  const reloaded = new StarTracker({
    store,
    ids: [user],
    file: path.join(root, 'stars.json'),
    now: () => Date.UTC(2026, 10, 23, 18, 0, 0),
  })
  check('a restart remembers the total', reloaded.view(user).starsTotal === 3)
  check('a restart remembers today', reloaded.view(user).starsToday === 3)
  check('a restart remembers each account', reloaded.view(user).byAccount['key-a'] === 2)
  check('a restart remembers the session', reloaded.view(user).sessionStars === 3)
  check('a restart remembers the session per account', reloaded.view(user).sessionByAccount['key-b'] === 1)

  const history = stars.history(user, 7)
  check('the chart gets seven days', history.length === 7)
  check('the newest day is today', history[6].day === dayKey(Date.UTC(2026, 10, 23, 12, 0, 0)))
  check('today carries the shards', history[6].stars === 3)
  check('earlier days are zero-filled', history.slice(0, 6).every((day) => day.stars === 0))

  check('a zero payout is ignored', stars.credit(user, 'key-a', 0) === 0)
  check('a negative payout is ignored', stars.credit(user, 'key-a', -5) === 0)
  check('the totals did not move', stars.view(user).starsToday === 3)
}

console.log('\n--- dev accounts send /afk after every join ---')
{
  const store = newStore()
  const access = new DevAccess({
    store,
    file: path.join(root, 'dev-wire.json'),
    count: 1,
    codeFactory,
  })
  const stars = new StarTracker({
    store,
    ids: [access.keys[0].id],
    file: path.join(root, 'stars-wire.json'),
  })
  store.addAccount('dev-1', 'key-a', { username: 'KrispyCup' })

  const clock = Date.UTC(2026, 10, 23, 12, 0, 0)
  const bus = new EventEmitter()
  const sent = []
  let position = null
  bus.accountSession = () => ({
    online: true,
    position: () => position,
    sendChat: (text) => sent.push(text),
  })

  // Deterministic timer: one entry per armed /afk, so the test can fire only
  // the timers that were not replaced by a reconnect.
  let timers = []
  let cancelled = 0
  const fireTimers = () => {
    const active = timers.filter((timer) => timer.active)
    timers = []
    active.forEach((timer) => {
      timer.active = false
      timer.fn()
    })
  }
  const wired = attachDevSlots({
    slots: bus,
    store,
    devAccess: access,
    devStars: stars,
    now: () => clock,
    afkDelayMs: 7_000,
    setTimeout: (fn) => {
      const timer = { fn, active: true }
      timers.push(timer)
      return timer
    },
    clearTimeout: (timer) => {
      if (timer) {
        timer.active = false
        cancelled += 1
      }
    },
  })

  bus.emit('online', { userId: 'dev-1', authKey: 'key-a' })
  bus.emit('online', { userId: 'user-123', authKey: 'key-b' })
  check('joining does not send /afk immediately', sent.length === 0, JSON.stringify(sent))

  // The first timer was for the resumed session; the online event replaced it,
  // so firing now must produce exactly one command (not two).
  fireTimers()
  check('one /afk is sent after the 7s delay', sent.length === 1 && sent[0] === '/afk')
  check(
    'the diagnostic note records the delayed command',
    stars.view('dev-1').recent.some((line) => /\/afk \(7s after join\)/.test(line.text))
  )

  bus.emit('chat', { userId: 'dev-1', authKey: 'key-a', text: '[HugoSMP] You received' })
  check('a payout credits that account', stars.view('dev-1').byAccount['key-a'] === 1)

  // Leaving AFK and reconnecting must run the command again.
  bus.emit('online', { userId: 'dev-1', authKey: 'key-a' })
  fireTimers()
  check('a rejoin sends /afk again', sent.length === 2 && sent[1] === '/afk')

  // A reconnect can land on a saved position that looks like an AFK arena,
  // but the kick already cleared the server-side AFK flag. The command must
  // still be sent, otherwise the account stands in a normal world and earns 0.
  position = { x: 4089, y: 67, z: -3 }
  bus.emit('online', { userId: 'dev-1', authKey: 'key-a' })
  fireTimers()
  check('a reconnect that looks AFK still sends /afk', sent.length === 3 && sent[2] === '/afk')
  position = null

  bus.emit('chat', {
    userId: 'dev-1',
    authKey: 'key-a',
    text: '[HugoSMP] You received 1 shard',
  })
  check('the next payout adds to the same account', stars.view('dev-1').byAccount['key-a'] === 2)
  check('the account total follows', stars.view('dev-1').starsTotal === 2)

  bus.emit('chat', { userId: 'user-123', authKey: 'key-b', text: '[HugoSMP] You received 50' })
  check('a customer account never earns in the dev ledger', stars.view('user-123').starsTotal === 0)
  bus.emit('chat', { userId: 'dev-1', authKey: 'key-a', text: 'hello everyone' })
  check('ordinary chat does not pay', stars.view('dev-1').starsToday === 2)

  wired.detach()
  check('detaching cancels pending AFK timers', cancelled > 0)
  bus.emit('online', { userId: 'dev-1', authKey: 'key-a' })
  fireTimers()
  check('detaching removes the join listener', sent.length === 3)
}

console.log('\n--- an account resumed before the dashboard was wired gets /afk too ---')
{
  const store = newStore()
  const access = new DevAccess({
    store,
    file: path.join(root, 'dev-resume.json'),
    count: 1,
    codeFactory,
  })
  const user = access.keys[0].id
  store.addAccount(user, 'key-resumed', { username: 'ENanjaran8002' })
  const stars = new StarTracker({
    store,
    ids: [user],
    file: path.join(root, 'stars-resume.json'),
  })

  const clock = Date.UTC(2026, 10, 23, 12, 0, 0)
  const sent = []
  const bus = new EventEmitter()
  bus.accountSession = (id, key) =>
    key === 'key-resumed' ? { online: true, sendChat: (text) => sent.push(text) } : null
  let armed = null
  const wired = attachDevSlots({
    slots: bus,
    store,
    devAccess: access,
    devStars: stars,
    now: () => clock,
    afkDelayMs: 7_000,
    setTimeout: (fn) => {
      armed = fn
      return { unref() {} }
    },
    clearTimeout: () => {},
  })

  // The bot resumed this account before the website was created; the join
  // event was already missed, so attach must arm the command itself.
  check('a resumed account is not commanded immediately', sent.length === 0)
  check('a resumed account has a pending /afk', typeof armed === 'function')
  armed()
  check('a resumed account gets /afk after the delay', sent.length === 1 && sent[0] === '/afk')
  check(
    'the delayed command is visible in the diagnostics',
    stars.view(user).recent.some((line) => /7s after join/.test(line.text))
  )
  wired.detach()
}

console.log('\n--- a session lasts until Stop all ---')
{
  const user = 'dev-1'
  const stars = new StarTracker({
    store: newStore(),
    ids: [user],
    file: path.join(root, 'stars-session.json'),
    now: () => Date.UTC(2026, 10, 23, 12, 0, 0),
  })
  const running = { a: true, b: true }
  const cleared = []
  const slots = {
    accountSession: (id, key) => (running[key] ? { online: true } : null),
    stopAll: () => ({ ok: true, stopped: ['a', 'b'] }),
  }
  const store = {
    accounts: () => [{ authKey: 'a' }, { authKey: 'b' }],
    setAccountAutostart: (id, key, value) => cleared.push([key, value]),
  }

  stars.credit(user, 'a', 2)
  stars.credit(user, 'b', 1)
  check('the session counts every account', stars.view(user).sessionStars === 3)
  check('the session counts each account', stars.view(user).sessionByAccount['a'] === 2)

  const before = beginSessionIfIdle({ store, slots, stars, userId: user, authKey: 'a' })
  check('a running farm is not a new session', before === false && stars.view(user).sessionStars === 3)

  running.a = false
  running.b = false
  const afterIdle = beginSessionIfIdle({ store, slots, stars, userId: user, authKey: 'a' })
  check(
    'accounts going offline do not start a new session',
    afterIdle === false && stars.view(user).sessionStars === 3
  )

  const stoppedAll = stopAllAccounts({ store, slots, stars, userId: user })
  check('Stop all stops every account', stoppedAll.ok === true && stoppedAll.stopped.length === 2)
  check('Stop all ends the session', stars.view(user).sessionStars === 0)
  check('the session start is cleared', stars.view(user).sessionStartedAt === null)
  check(
    'Stop all clears automatic resume',
    cleared.length === 2 && cleared.every((entry) => entry[1] === false)
  )
  stars.credit(user, 'a', 1)
  check('a late payout does not reopen the session', stars.view(user).sessionStars === 0)
  check('lifetime keeps the shards', stars.view(user).starsTotal === 4)

  const restarted = beginSessionIfIdle({ store, slots, stars, userId: user, authKey: 'a' })
  check(
    'the next start begins a fresh session',
    restarted === true && stars.view(user).sessionStars === 0 && !!stars.view(user).sessionStartedAt
  )
}

console.log('\n--- Start all provisions and starts every account ---')
{
  const store = newStore()
  const user = 'dev-1'
  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  store.addAccount(user, 'key-b', { username: 'hugo_b' })
  const egress = fakeEgress(2)
  const proxies = new DevProxies({ store, egress })
  const stars = new StarTracker({
    store,
    ids: [user],
    file: path.join(root, 'stars-bulk.json'),
    now: () => Date.UTC(2026, 10, 23, 12, 0, 0),
  })
  stars.credit(user, 'key-a', 2)
  const calls = []
  const slots = {
    accountSession: () => null,
    startAccount: (id, key) => {
      calls.push(key)
      store.setAccountAutostart(id, key, true)
      return { ok: true }
    },
    maxSlots: 10,
    onlineCount: () => 0,
  }

  const result = await startAllAccounts({ store, slots, proxies, stars, userId: user })
  check(
    'Start all starts each linked account',
    result.ok === true && result.started.length === 2 && calls.length === 2
  )
  check(
    'Start all keeps the active session',
    stars.view(user).sessionStars === 2 && !!stars.view(user).sessionStartedAt
  )
  check(
    'Start all sets automatic resume',
    store.account(user, 'key-a').autostart === true &&
      store.account(user, 'key-b').autostart === true
  )
  check(
    'Start all provisions an exit for each account',
    store.account(user, 'key-a').proxy.enabled === true &&
      store.account(user, 'key-b').proxy.enabled === true
  )
  check(
    'no two accounts share an exit',
    store.account(user, 'key-a').proxy.egress !== store.account(user, 'key-b').proxy.egress
  )

  const stopped = stopAllAccounts({
    store,
    slots: { stopAll: () => ({ ok: true, stopped: ['key-a', 'key-b'] }) },
    stars,
    userId: user,
  })
  check('Stop all reports both accounts', stopped.ok === true && stopped.stopped.length === 2)
  check(
    'Stop all clears automatic resume for both',
    store.account(user, 'key-a').autostart === false &&
      store.account(user, 'key-b').autostart === false
  )
  check('Stop all ends the session', stars.view(user).sessionStars === 0)
}

console.log('\n--- the AFK keepalive does not spin the head ---')
{
  const store = newStore()
  const access = new DevAccess({
    store,
    file: path.join(root, 'dev-nudge.json'),
    count: 1,
  })
  const user = access.keys[0].id
  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  const bus = new EventEmitter()
  const entity = { yaw: 0 }
  const looks = []
  let swings = 0
  bus.accountSession = () => ({
    online: true,
    position: () => ({ x: 4000, y: 67, z: 0 }),
    bot: {
      entity,
      look: (yaw) => {
        looks.push(yaw)
        entity.yaw = yaw
        return Promise.resolve()
      },
      swingArm: () => {
        swings += 1
      },
    },
  })
  let nudge = null
  let cleared = 0
  const wired = attachDevSlots({
    slots: bus,
    store,
    devAccess: access,
    devStars: { observe() {} },
    keepAliveMs: 1000,
    setInterval: (fn) => {
      nudge = fn
      return { unref() {} }
    },
    clearInterval: () => {
      cleared += 1
    },
  })

  check('the keepalive timer is armed', typeof nudge === 'function')
  nudge()
  check('arriving does not snap the head', looks.length === 0 && swings === 1)
  for (let i = 0; i < 6; i++) nudge()
  check('the head stays near the arrival direction', looks.every((yaw) => Math.abs(yaw) <= 0.181))
  check('the head does move a little, both ways', looks.includes(0.18) && looks.includes(-0.18))
  check('the keepalive still swings the arm', swings === 7)

  entity.yaw = 1.5
  looks.length = 0
  nudge()
  check('a teleport does not snap the head', looks.length === 0)
  nudge()
  check(
    'the next look is relative to the new direction',
    looks.length === 1 && Math.abs(looks[0] - 1.68) < 1e-9
  )

  wired.detach()
  check('detaching stops the keepalive', cleared > 0)
}

console.log('\n--- the diagnostics keep what the bot hears ---')
{
  const stars = new StarTracker({
    store: newStore(),
    ids: ['dev-1'],
    file: path.join(root, 'stars-recent.json'),
    now: () => Date.UTC(2026, 10, 23, 12, 0, 0),
  })
  stars.observe('dev-1', 'a', '[HugoSMP] Du hast')
  stars.observe('dev-1', 'a', 'Bitte warte etwas, bevor du dich erneut verbindest.')
  const view = stars.view('dev-1')
  check('the payout line is remembered', view.lastLine && view.lastLine.text === '[HugoSMP] Du hast')
  check('every chat line is kept for support', view.recent.length === 2)
  check('the newest line is last', view.recent[1].text.startsWith('Bitte warte'))
  check('the line names its account', view.recent[0].authKey === 'a')
}

console.log('\n--- one exit per account ---')
{
  const store = newStore()
  const egress = fakeEgress(2)
  const proxies = new DevProxies({ store, egress })
  const user = 'dev-1'

  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  store.addAccount(user, 'key-b', { username: 'hugo_b' })
  store.addAccount(user, 'key-c', { username: 'hugo_c' })

  const first = await proxies.ensure(user, 'key-a')
  check('the first account gets an exit', first.ok === true && first.index === 0)
  check('the exit is saved on the account', store.account(user, 'key-a').proxy.enabled === true)
  check('the exit IP is recorded', !!store.account(user, 'key-a').proxy.exitIp)

  const second = await proxies.ensure(user, 'key-b')
  check('the second account gets a different exit', second.ok === true && second.index === 1)
  check('the two exits differ', first.index !== second.index)

  const again = await proxies.ensure(user, 'key-a')
  check('an existing exit is reused', again.ok === true && again.index === 0 && again.reused === true)

  const third = await proxies.ensure(user, 'key-c')
  check('a full pool grows by one', third.ok === true && third.index === 2 && third.generated === true)
  check('the pool really grew', egress.count === 3)

  const all = await proxies.ensureAll(user)
  check('every account ends up with an exit', all.every((entry) => entry.ok))
  const indices = all.map((entry) => entry.index)
  check('no two accounts share an exit', new Set(indices).size === indices.length)

  const other = 'dev-2'
  store.addAccount(other, 'key-x', { username: 'other_x' })
  const taken = await proxies.ensure(other, 'key-x')
  check('another user cannot take a claimed exit', taken.ok === true && !indices.includes(taken.index))

  // A stale saved setting can leave two accounts on one exit. The router must
  // reassign the second one instead of letting Hugo kick it with "someone is
  // already AFK on your IP".
  store.setAccountProxy(user, 'key-b', {
    enabled: true,
    egress: first.index,
    exitIp: '10.9.0.1',
  })
  const fixed = await proxies.ensure(user, 'key-b')
  check(
    'a duplicate saved exit is reassigned',
    fixed.ok === true && fixed.index !== first.index,
    JSON.stringify(fixed)
  )
  check(
    'the duplicate account now has its own exit',
    store.account(user, 'key-b').proxy.egress !== store.account(user, 'key-a').proxy.egress
  )
}

console.log('\n--- authenticated provider pool ---')
{
  const store = newStore()
  const external = {
    count: 4,
    entry: (index) => ({ index, host: 'proxy.test', port: 5000 + index, egress: index }),
    probe: async (index) => ({ ok: true, ip: '10.20.0.' + (index + 1), at: Date.now() }),
    start: async (index) => ({ ok: true, index }),
    recover: async (index) => ({ ok: true, ip: '10.20.0.' + (index + 1) }),
    proxyFor: (setting) => ({ host: 'proxy.test', port: 5000 + Number(setting.egress) }),
    addExit: () => null,
  }
  const proxies = new DevProxies({ store, egress: external, external: true })
  const user = 'dev-1'
  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  store.addAccount(user, 'key-b', { username: 'hugo_b' })

  const first = await proxies.ensure(user, 'key-a')
  const second = await proxies.ensure(user, 'key-b')
  const saved = store.account(user, 'key-a').proxy
  check('the provider exit is assigned', first.ok === true && first.index === 0)
  check('the provider flag is saved', saved.external === true && saved.provider === 'webshare')
  const again = await proxies.ensure(user, 'key-a')
  check('an existing provider exit is reused', again.ok === true && again.index === first.index && again.reused === true)
  check('each account gets its own provider exit', second.ok === true && second.index !== first.index)
  store.addAccount('dev-2', 'key-x', { username: 'hugo_x' })
  const other = await proxies.ensure('dev-2', 'key-x')
  check(
    'another dev key cannot take the same provider exit',
    other.ok === true && other.index !== first.index && other.index !== second.index,
    JSON.stringify({ other, first, second })
  )
  check('the provider pool does not claim a WARP slot', store.proxyOwner(0) === null)

  const manager = new SlotManager({
    store,
    config: testConfig,
    externalEgress: external,
    requiresProxy: () => true,
  })
  store.setAccountProxy(user, 'key-a', { enabled: true, egress: 0, external: false })
  check(
    'a dev account cannot fall back to a local exit when the provider pool is configured',
    manager.proxyFor(user, 'key-a') === null
  )
  store.setAccountProxy(user, 'key-a', { enabled: true, egress: 0, external: true })
  const route = manager.proxyFor(user, 'key-a')
  check('the external route still resolves', route && route.host === 'proxy.test')
}

console.log('\n--- a dead saved exit is replaced ---')
{
  const store = newStore()
  const egress = fakeEgress(2)
  egress.probe = async (index) =>
    Number(index) === 0
      ? { ok: false, error: 'dead tunnel' }
      : { ok: true, ip: '10.9.0.2', at: Date.now() }
  egress.recover = async () => ({ ok: false, error: 'still dead' })
  const proxies = new DevProxies({ store, egress })
  const user = 'dev-1'
  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  store.setAccountProxy(user, 'key-a', { enabled: true, egress: 0, exitIp: '10.9.0.1' })
  const result = await proxies.ensure(user, 'key-a')
  check(
    'a dead saved exit is replaced',
    result.ok === true && result.index !== 0,
    JSON.stringify(result)
  )
  check(
    'the account is saved on the working exit',
    store.account(user, 'key-a').proxy.egress !== 0
  )
}

console.log('\n--- page data ---')
{
  const store = newStore()
  const user = 'dev-1'
  store.addAccount(user, 'key-a', { username: 'hugo_a' })
  const child = store.addBedrockAccount(user, 'key-a')
  store.setAccountProxy(user, 'key-a', { enabled: true, egress: 0, exitIp: '10.9.0.1' })

  const egress = fakeEgress(3)
  const slots = {
    accountSession(id, key) {
      return key === 'key-a' ? { online: true, state: () => 'online', onlineSince: Date.now() - 60_000 } : null
    },
    maxSlots: 20,
    onlineCount: () => 1,
  }
  const stars = new StarTracker({
    store,
    slots,
    ids: [user],
    file: path.join(root, 'stars-page.json'),
  })
  stars.credit(user, 'key-a', 1)

  const cashout = { mainUsername: () => 'hugo_a', isRunning: () => false }
  const state = buildState({ store, slots, egress, stars, userId: user, name: 'Dev 1', cashout })
  check('the page reports both accounts', state.accounts.length === 2)
  check('the saved main is marked on its account', state.accounts.find((a) => a.authKey === 'key-a').isMain === true)
  check('the page exposes the saved cashout main', state.cashout.mainUsername === 'hugo_a' && state.cashout.running === false)
  const java = state.accounts.find((a) => a.authKey === 'key-a')
  check('the Java account is online', java.online === true)
  check('the Java account shows its exit', java.proxy.enabled === true && java.proxy.label === 'Proxy 1')
  check('the Java account points at its Bedrock child', !!child.ok && java.bedrockChildKey === child.account.authKey)
  const bedrock = state.accounts.find((a) => a.parentAuthKey === 'key-a')
  check('the Bedrock child shares the sign-in', !!bedrock && bedrock.edition === 'bedrock')
  check('the earning total counts the proxied account', state.totals.earning === 1)
  check('money today uses the star rate', Math.abs(state.totals.usdToday - 0.000708) < 1e-9)
  check('the run rate is per earning account', Math.abs(state.totals.usdPerDay - 1.01952) < 1e-9)
  check('donut today uses the donut rate', state.totals.donutToday === 35_400)
  check('donut run rate is per earning account', state.totals.donutPerDay === 50_976_000)
  check('the page carries the chart', state.history.length === 7)
  check('the page states the server', state.server.host === 'hugosmp.net')

  const resetAt = Date.now()
  stars.startSession(user, resetAt)
  const resetState = buildState({ store, slots, egress, stars, userId: user, name: 'Dev 1' })
  const resetJava = resetState.accounts.find((a) => a.authKey === 'key-a')
  check('the uptime timer restarts with the star session', resetJava.since === resetAt, `since=${resetJava.since} resetAt=${resetAt}`)
}

console.log('\n--- an earning account keeps its live route ---')
{
 const store = newStore()
 const user = 'dev-1'
 store.addAccount(user, 'key-a', { username: 'hugo_a' })
 store.setAccountProxy(user, 'key-a', { enabled: false, egress: null, exitIp: null })

 const liveProxy = { host: '136.0.194.205', port: 6942 }
 const slots = {
 accountSession() {
 return {
 online: true,
 state: () => 'online',
 onlineSince: Date.now() - 60_000,
 proxy: liveProxy,
 }
 },
 maxSlots: 20,
 onlineCount: () => 1,
 }
 const stars = new StarTracker({
 store,
 slots,
 ids: [user],
 file: path.join(root, 'stars-live-route.json'),
 })
 stars.credit(user, 'key-a', 1)
 const state = buildState({ store, slots, egress: fakeEgress(3), stars, userId: user, name: 'Dev 1' })
 const row = state.accounts.find((a) => a.authKey === 'key-a')
 check('a live session proxy counts as routed', row.proxy.enabled === true && row.proxy.live === true)
 check('the live route has a readable label', row.proxy.label === 'Proxy')
 check('the live route shows its endpoint', row.proxy.ip === '136.0.194.205')
 check('both the run rate and the earning total use the live route', state.totals.earning === 1 && state.totals.proxied === 1 && Math.abs(state.totals.usdPerDay - 1.01952) < 1e-9)
}

console.log('\n--- a dev account never connects without its own exit ---')
{
  const store = {
    accessView: () => ({ blacklist: { active: false }, whitelist: { active: true, accounts: 50 } }),
    account: () => ({ authKey: 'key-a', proxy: { enabled: false } }),
    accountSettings: () => ({ host: 'hugosmp.net', port: 25565, edition: 'java' }),
    setAccountAutostart: () => {},
  }
  const slots = new SlotManager({
    store,
    config: { MAX_SLOTS: 10 },
    requiresProxy: (id) => id === 'dev-1',
  })
  const denied = slots.startAccount('dev-1', 'key-a')
  check('an unrouted dev account is refused', denied.ok === false && denied.needsProxy === true)
  check('the refusal explains itself', /proxy/i.test(denied.reason))
}

console.log('\n--- a restart routes the dev accounts again ---')
{
  const started = []
  const ensured = []
  const store = {
    accounts: (id) =>
      id === 'dev-2'
        ? [
            { authKey: 'key-a', autostart: true },
            { authKey: 'key-b', autostart: false },
            { authKey: 'key-c', autostart: true },
          ]
        : [],
  }
  const slots = {
    accountSession: (id, key) => (key === 'key-c' ? { online: true } : null),
    startAccount: (id, key) => {
      started.push(key)
      return { ok: true }
    },
  }
  const proxies = {
    ensureAll: async (id) => {
      ensured.push(id)
      return [{ ok: true, index: 0 }]
    },
  }
  const done = await routeDevAccounts({ store, slots, proxies, ids: ['dev-1', 'dev-2'] })
  check('every dev identity is routed on boot', ensured.join(',') === 'dev-1,dev-2')
  check('only accounts that were running come back', started.join(',') === 'key-a')
  check('the result reports what happened', done.length === 2 && done[1].started[0] === 'key-a')
}

console.log(`\n${pass} passed, ${fail} failed`)
try {
  fs.rmSync(root, { recursive: true, force: true })
} catch (_) {
  /* the OS will clean it up */
}
process.exit(fail ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
