'use strict'

/** the free cloudflare quick tunnel: url parsing, dedupe and supervision. */

const { PassThrough, EventEmitter } = require('stream')
const { QuickTunnel, extractUrl } = require('./tunnel')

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

const tick = () => new Promise((resolve) => setImmediate(resolve))

class FakeChild extends EventEmitter {
  constructor() {
    super()
    this.stdout = new PassThrough()
    this.stderr = new PassThrough()
    this.pid = 4242
    this.killed = false
    this.killSignal = null
  }

  kill(signal) {
    this.killed = true
    this.killSignal = signal
  }
}

console.log('--- url parsing ---')
check(
  'the banner line is parsed',
  extractUrl('2026-11-06T18:05:17Z INF |  https://periods-straight-short-versions.trycloudflare.com  |'),
  'https://periods-straight-short-versions.trycloudflare.com'
)
check(
  'a plain url is parsed',
  extractUrl('https://abc-def.trycloudflare.com'),
  'https://abc-def.trycloudflare.com'
)
check('look-alikes are ignored', extractUrl('https://abc.trycloudflare.com.evil.test'), null)
check('other hosts are ignored', extractUrl('https://example.com'), null)
check('empty input is ignored', extractUrl(''), null)
check('null input is ignored', extractUrl(null), null)

async function run() {
  console.log('\n--- tunnel lifecycle ---')
  let child = null
  const started = []
  const urls = []
  const logs = []
  const tunnel = new QuickTunnel({
    command: 'cloudflared',
    target: 'http://127.0.0.1:3000',
    spawn: (command, args) => {
      started.push({ command, args })
      child = new FakeChild()
      return child
    },
    onUrl: (url) => {
      urls.push(url)
    },
    log: (line) => logs.push(line),
    retryDelay: 5,
    maxRetryDelay: 20,
    killTree: false,
  })

  tunnel.start()
  check('cloudflared is spawned', started.length, 1)
  check(
    'the tunnel targets the local site',
    started[0].args.join(' '),
    'tunnel --url http://127.0.0.1:3000 --no-autoupdate'
  )

  child.stderr.write('INF |  https://first-name.trycloudflare.com  |\n')
  await tick()
  check('the first url is reported', urls[0], 'https://first-name.trycloudflare.com')
  check('the url is stored', tunnel.url, 'https://first-name.trycloudflare.com')

  child.stderr.write('INF |  https://first-name.trycloudflare.com  |\n')
  await tick()
  check('the same url is not reported twice', urls.length, 1)

  child.stderr.write('INF |  https://second-name.trycloudflare.com  |\n')
  await tick()
  check('a new url is reported', urls[1], 'https://second-name.trycloudflare.com')

  child.stderr.write('INF Registered tunnel connection connIndex=0\n')
  await tick()
  check('noise does not add a url', urls.length, 2)

  tunnel.stop()
  check('stop kills the child', child.killed, true)
  check('stop marks the tunnel stopped', tunnel.stopped, true)

  // the same manager cannot be restarted after stop
  tunnel.start()
  check('a stopped tunnel stays stopped', started.length, 1)

  console.log('\n--- a dead tunnel restarts itself ---')
  let deadChild = null
  let restarted = 0
  const watchdog = new QuickTunnel({
    command: 'cloudflared',
    spawn: () => {
      deadChild = new FakeChild()
      restarted += 1
      return deadChild
    },
    onUrl: () => {},
    log: () => {},
    retryDelay: 5,
    maxRetryDelay: 20,
    killTree: false,
  })
  watchdog.start()
  check('the watchdog child is running', restarted, 1)
  deadChild.emit('exit', 0, null)
  await tick()
  check('a dead tunnel is scheduled to restart', !!watchdog.timer, true)
  check('the dead url is cleared', watchdog.url, null)
  await new Promise((resolve) => setTimeout(resolve, 30))
  check('the restart actually spawns a new child', restarted, 2)
  watchdog.stop()

  console.log('\n--- a spawn failure never throws ---')
  const broken = new QuickTunnel({
    command: 'definitely-not-installed',
    spawn: () => {
      throw new Error('spawn failed')
    },
    onUrl: () => {},
    log: () => {},
    retryDelay: 5,
    maxRetryDelay: 20,
    killTree: false,
  })
  let threw = false
  try {
    broken.start()
  } catch (_) {
    threw = true
  }
  check('start does not throw', threw, false)
  check('a restart is scheduled instead', !!broken.timer, true)
  clearTimeout(broken.timer)
  broken.stop()

  console.log('\n--- a process error event never throws ---')
  let errorChild = null
  const missing = new QuickTunnel({
    command: 'cloudflared',
    spawn: () => {
      errorChild = new FakeChild()
      return errorChild
    },
    onUrl: () => {},
    log: () => {},
    retryDelay: 5,
    maxRetryDelay: 20,
    killTree: false,
  })
  missing.start()
  let errorThrew = false
  try {
    const error = new Error('not found')
    error.code = 'ENOENT'
    errorChild.emit('error', error)
  } catch (_) {
    errorThrew = true
  }
  check('the error event is absorbed', errorThrew, false)
  check('the missing binary is remembered', missing.missing, true)
  check('a restart is scheduled', !!missing.timer, true)
  clearTimeout(missing.timer)
  missing.stop()

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
