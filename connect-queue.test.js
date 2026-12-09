'use strict'

/**
 * The login queue exists because Hugo SMP (and similar servers) kick every
 * account but the first when several logins from one address arrive at the
 * same moment, with "you are already online" / "you are logging in too fast".
 *
 * These checks cover the queue itself, the session wiring that releases a
 * login slot on spawn / kick / stop, and the kick wording the reconnect policy
 * now recognises.
 */

const { EventEmitter } = require('events')
const { ConnectQueue, connectKey } = require('./connect-queue')
const { MinecraftSession, SESSION_LOCK, RATE_LIMIT } = require('./mc')

let pass = 0
let fail = 0
const check = (name, got, expected) => {
  const ok = got === expected
  if (ok) pass++
  else fail++
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`}`
  )
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

class FakeBot extends EventEmitter {
  constructor() {
    super()
    this.username = 'TestPlayer'
    this._client = new EventEmitter()
    this.entity = null
    this._end = null
  }

  quit() {}
  end() {}
}

function makeSession(connectQueue) {
  const account = { username: 'TestPlayer', authKey: 'user-1-1', stats: {} }
  const store = {
    account: () => account,
    accountSettings: () => ({ host: 'example.org', port: 25565, version: 'auto' }),
    settings: () => ({ host: 'example.org', port: 25565, version: 'auto' }),
    updateAccountStats: () => {},
    setAccountAutostart: () => {},
    addStat: () => {},
    recordKick: () => {},
    recordBalance: () => {},
    addAccount: () => {},
  }
  return new MinecraftSession({
    userId: '1',
    authKey: 'user-1-1',
    store,
    config: {
      CONNECT_TIMEOUT: 5_000,
      MC_HOST: 'example.org',
      MC_PORT: 25565,
      MC_VIEW_DISTANCE: 2,
      MC_LOAD_WORLD: false,
      RECONNECT_DELAY: 20,
      RECONNECT_MAX_DELAY: 100,
      RECONNECT_SESSION_LOCK_DELAY: 20,
      RECONNECT_RATE_LIMIT_DELAY: 40,
      RECONNECT_RATE_LIMIT_JITTER_MS: 0,
    },
    connectQueue,
    createBot: () => new FakeBot(),
    authModule: {
      authenticate: async () => ({ username: 'TestPlayer', uuid: 'uuid', accessToken: 'token' }),
    },
  })
}

async function run() {
  console.log('--- the destination key ---')
  {
    const direct = connectKey('Hugo SMP.net', 25565, null)
    check('host is lower-cased', direct, 'hugo smp.net:25565:direct')
    check('same route matches', connectKey('hugo smp.net', 25565, null), direct)
    check('another port is another route', connectKey('hugo smp.net', 25566, null) !== direct, true)
    check(
      'a WARP egress is its own route',
      connectKey('hugo smp.net', 25565, { port: 1080 }) !== direct,
      true
    )
    check(
      'two egress ports do not share a route',
      connectKey('hugo smp.net', 25565, { port: 1080 }) !==
        connectKey('hugo smp.net', 25565, { port: 1081 }),
      true
    )
  }

  console.log('\n--- one permit per route, FIFO, with a gap ---')
  {
    const queue = new ConnectQueue({ gapMs: 25, jitterMs: 0, unref: false })
    const key = 'example.org:25565:direct'

    const first = await queue.acquire(key)
    check('the first login is immediate', !!first, true)
    check('a second caller is told to wait', queue.waiting(key), 0)

    const order = []
    const secondPromise = queue.acquire(key).then((permit) => {
      order.push('second')
      return permit
    })
    const thirdPromise = queue.acquire(key).then((permit) => {
      order.push('third')
      return permit
    })
    check('both waiters are queued', queue.waiting(key), 2)

    const started = Date.now()
    first.release()
    const second = await secondPromise
    const waited = Date.now() - started
    check('the second waits for the gap', waited >= 20, true)
    check('the queue is FIFO', order.join(','), 'second')

    const secondStarted = Date.now()
    second.release()
    const third = await thirdPromise
    check('the third waits behind the second', Date.now() - secondStarted >= 20, true)
    check('the queue drained in order', order.join(','), 'second,third')
    check('nobody is left waiting', queue.waiting(key), 0)
    third.release()
  }

  console.log('\n--- different routes run together ---')
  {
    const queue = new ConnectQueue({ gapMs: 10_000, jitterMs: 0, unref: false })
    const a = await queue.acquire('one.example:25565:direct')
    const b = await queue.acquire('two.example:25565:direct')
    const c = await queue.acquire('one.example:25565:proxy-1080')
    check('a different server is immediate', !!b, true)
    check('a different egress route is immediate', !!c, true)
    a.release()
    b.release()
    c.release()
  }

  console.log('\n--- a global gap spaces different routes too ---')
  {
    // Every account on its own proxy exit looks idle per route, which is how a
    // restart released the whole fleet at once and stalled the event loop.
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, globalGapMs: 40, unref: false })
    const started = Date.now()
    const a = await queue.acquire('one.example:25565:proxy-1080')
    const b = await queue.acquire('two.example:25565:proxy-1081')
    const c = await queue.acquire('three.example:25565:proxy-1082')
    check('a different route waits for the global gap', Date.now() - started >= 70, true)
    check('all three were admitted', !!a && !!b && !!c, true)
    a.release()
    b.release()
    c.release()
  }

  console.log('\n--- the global gap can follow the loop pressure ---')
  {
    let gap = 0
    const queue = new ConnectQueue({
      gapMs: 0,
      jitterMs: 0,
      globalGapMs: () => gap,
      unref: false,
    })
    const first = await queue.acquire('one.example:25565:direct')
    check('a zero gap is not a wait', !!first, true)
    first.release()

    // The loop stalls, so the gauge widens the gap for every login after this.
    gap = 60
    const second = await queue.acquire('two.example:25565:direct')
    check('the raised gap still admits the next login', !!second, true)
    second.release()

    const started = Date.now()
    const third = await queue.acquire('three.example:25565:direct')
    check('a raised gap applies to the login after it', Date.now() - started >= 50, true)
    third.release()
  }

  console.log('\n--- releasing twice is harmless ---')
  {
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, unref: false })
    const permit = await queue.acquire('example.org:25565:direct')
    permit.release()
    permit.release()
    const next = await queue.acquire('example.org:25565:direct')
    check('the route still works', !!next, true)
    next.release()
  }

  console.log('\n--- a session holds its slot until it spawns ---')
  {
    const queue = new ConnectQueue({ gapMs: 30, jitterMs: 0, unref: false })
    const bots = []
    const first = makeSession(queue)
    const second = makeSession(queue)
    first.createBot = () => {
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    }
    second.createBot = () => {
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    }

    first.start()
    second.start()
    check('only the first account opened a socket', bots.length, 1)
    check('the second is still queued', second.state(), 'queued')

    bots[0].entity = { position: { x: 0, y: 0, z: 0 } }
    bots[0].emit('spawn')
    await sleep(100)
    check('the second connects after the first spawned', bots.length, 2)

    // stop the queued/session state cleanly
    first.stop()
    second.stop()
  }

  console.log('\n--- a priority login skips the stagger ---')
  {
    // Dev accounts have their own exit, so the global gap (which protects
    // several accounts on one address) is pure delay for them.
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, globalGapMs: 60, unref: false })
    const first = await queue.acquire('one.example:25565:proxy-1080')
    first.release()

    const started = Date.now()
    const dev = await queue.acquire('dev.example:25565:proxy-1090', { priority: true })
    check('a dev login does not wait for the global gap', Date.now() - started < 40, true)
    check('and it is admitted', !!dev, true)
    dev.release()
  }

  console.log('\n--- a priority waiter is served before the normal queue ---')
  {
    const queue = new ConnectQueue({ gapMs: 50, jitterMs: 0, unref: false })
    const key = 'route.example:25565:proxy-1'
    const held = await queue.acquire(key)
    const order = []
    const normal = queue.acquire(key).then((permit) => {
      order.push('normal')
      return permit
    })
    const dev = queue.acquire(key, { priority: true }).then((permit) => {
      order.push('dev')
      return permit
    })
    check('both are queued', queue.waiting(key), 2)

    held.release()
    const devPermit = await dev
    check('the dev account goes first', order.join(','), 'dev')
    devPermit.release()
    const normalPermit = await normal
    check('the normal account still runs', order.join(','), 'dev,normal')
    normalPermit.release()
  }

  console.log('\n--- priority still waits for the route itself ---')
  {
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, unref: false })
    const key = 'route2.example:25565:proxy-2'
    const held = await queue.acquire(key)
    const dev = queue.acquire(key, { priority: true })
    check('a priority login never double-books a route', queue.waiting(key), 1)
    held.release()
    const permit = await dev
    check('it is admitted once the route is free', !!permit, true)
    permit.release()
  }

  console.log('\n--- a stuck route cannot hold a waiter forever ---')
  {
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, unref: false })
    const key = 'stuck.example:25565:direct'
    const held = await queue.acquire(key)
    const started = Date.now()
    const waited = await queue.acquire(key, { timeoutMs: 40 })
    check('the wait gives up with null', waited, null)
    check('it waited for the deadline', Date.now() - started >= 30, true)
    check('the timed-out waiter is gone', queue.waiting(key), 0)
    held.release()
    const next = await queue.acquire(key)
    check('the route still works afterwards', !!next, true)
    next.release()
  }

  console.log('\n--- stopping a queued account cancels its wait ---')
  {
    const queue = new ConnectQueue({ gapMs: 40, jitterMs: 0, unref: false })
    const bots = []
    const first = makeSession(queue)
    const second = makeSession(queue)
    first.createBot = () => {
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    }
    second.createBot = () => {
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    }

    first.start()
    second.start()
    second.stop()
    check('the stopped account never connects', bots.length, 1)

    bots[0].entity = { position: { x: 0, y: 0, z: 0 } }
    bots[0].emit('spawn')
    await sleep(90)
    check('and it does not come back when the slot frees up', bots.length, 1)
    first.stop()
  }

  console.log('\n--- a kick frees the slot for the next account ---')
  {
    const queue = new ConnectQueue({ gapMs: 20, jitterMs: 0, unref: false })
    const bots = []
    const first = makeSession(queue)
    const second = makeSession(queue)
    first.createBot = () => {
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    }
    second.createBot = () => {
      const bot = new FakeBot()
      bots.push(bot)
      return bot
    }

    first.start()
    second.start()
    check('one socket at a time', bots.length, 1)

    first.bot.emit('kicked', 'You are already online')
    await sleep(80)
    check('the freed slot is handed on', bots.length, 2)
    first.stop()
    second.stop()
  }

  console.log('\n--- kick wording ---')
  {
    const locked = [
      'You are already online',
      'You are logging in too fast, try again later.',
      'Du bist bereits auf HugoSMP!',
      'Du bist bereits auf dem Server!',
      'Je bent al op HugoSMP!',
      'You are already connected to this proxy!',
    ]
    for (const reason of locked) {
      check(`recognised: ${reason}`, SESSION_LOCK.test(reason) || RATE_LIMIT.test(reason), true)
    }
    check(
      'the German reconnect throttle is a rate limit',
      RATE_LIMIT.test('Bitte warte etwas, bevor du dich erneut verbindest.'),
      true
    )
    check(
      'a German session lock is a lock, not a throttle',
      SESSION_LOCK.test('Du bist bereits auf dem Server!') &&
        !RATE_LIMIT.test('Du bist bereits auf dem Server!'),
      true
    )
    check('a plain idle kick is not a session lock', SESSION_LOCK.test('You were idle for too long'), false)
    check(
      'a plain idle kick is not a rate limit',
      RATE_LIMIT.test('You were idle for too long'),
      false
    )
    check('english rate limit is a rate limit', RATE_LIMIT.test('You are logging in too fast, try again later.'), true)
  }

  console.log('\n--- a rate limit backs off instead of counting a failure ---')
  {
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, unref: false })
    const session = makeSession(queue)
    const logs = []
    session.on('log', (line) => logs.push(line))
    session.start()
    session.failures = 0
    session.bot.emit('kicked', 'You are logging in too fast, try again later.')
    check('the failure counter stays at zero', session.failures, 0)
    check('a retry is scheduled', session.reconnectTimer !== null, true)
    check(
      'it explains the throttle',
      logs.some((line) => /throttling logins/.test(line)),
      true
    )
    check('no port hint', logs.some((line) => /check the port/.test(line)), false)
    session.stop()
  }

  console.log('\n--- the German throttle backs off too ---')
  {
    const queue = new ConnectQueue({ gapMs: 0, jitterMs: 0, unref: false })
    const session = makeSession(queue)
    const logs = []
    session.on('log', (line) => logs.push(line))
    session.start()
    session.failures = 0
    session.bot.emit('kicked', 'Bitte warte etwas, bevor du dich erneut verbindest.')
    check('the German throttle keeps the failure counter at zero', session.failures, 0)
    check('a retry is scheduled', session.reconnectTimer !== null, true)
    check(
      'it explains the throttle',
      logs.some((line) => /throttling logins/.test(line)),
      true
    )
    session.stop()
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
