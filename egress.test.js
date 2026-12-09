'use strict'

/**
 * Offline tests for the local WARP egress stack.
 *
 * A tiny SOCKS5 server stands in for wireproxy, so the handshake, the exit-IP
 * probe and the manager lifecycle are exercised without a real WARP device.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const net = require('net')
const { EventEmitter } = require('events')
const {
  EgressManager,
  socks5Connect,
  socks5Get,
  portOpen,
  configuredPorts,
} = require('./egress')
const { SlotManager } = require('./slots')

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

/**
 * A minimal SOCKS5 server. It can reject CONNECT (`reply`) and, after a
 * successful connect, answer one HTTP request with `body`.
 */
function startFakeProxy(options = {}) {
  const reply = options.reply || 0
  const body = options.body || ''
  const chunked = !!options.chunked
  const requests = []

  const server = net.createServer((socket) => {
    let stage = 'greeting'
    let buffer = Buffer.alloc(0)

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk])

      if (stage === 'greeting') {
        if (buffer.length < 3) return
        buffer = buffer.subarray(3)
        stage = 'request'
        socket.write(Buffer.from([5, 0]))
      }

      if (stage === 'request') {
        if (buffer.length < 4) return
        const atyp = buffer[3]
        let total
        if (atyp === 1) total = 10
        else if (atyp === 4) total = 22
        else if (atyp === 3) total = 4 + 1 + buffer[4] + 2
        else return socket.destroy()
        if (buffer.length < total) return

        let host = null
        if (atyp === 1) host = Array.from(buffer.subarray(4, 8)).join('.')
        else if (atyp === 4) host = 'ipv6'
        else host = buffer.toString('utf8', 5, 5 + buffer[4])
        const port = buffer.readUInt16BE(total - 2)
        requests.push({ atyp, host, port })
        buffer = buffer.subarray(total)

        if (reply !== 0) {
          socket.end(Buffer.from([5, reply, 0, 1, 0, 0, 0, 0, 0, 0]))
          return
        }
        stage = 'http'
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0x1f, 0x90]))
      }

      if (stage === 'http') {
        if (!buffer.includes('\r\n\r\n')) return
        buffer = Buffer.alloc(0)
        if (chunked) {
          const size = Buffer.byteLength(body).toString(16)
          socket.end(
            'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n' +
              `${size}\r\n${body}\r\n0\r\n\r\n`
          )
        } else {
          socket.end(
            `HTTP/1.1 200 OK\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`
          )
        }
        stage = 'done'
      }
    })
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, requests }))
  })
}

async function run() {
  console.log('--- configured ports ---')
  {
    check(
      'six egresses by default',
      configuredPorts({}).join(','),
      '1080,1081,1082,1083,1084,1085'
    )
    check(
      'a custom base port is honoured',
      configuredPorts({ EGRESS_COUNT: 2, EGRESS_BASE_PORT: 2080 }).join(','),
      '2080,2081'
    )
    check(
      'an explicit port list wins',
      configuredPorts({ EGRESS_PORTS: [9000, 9001], EGRESS_COUNT: 3 }).join(','),
      '9000,9001'
    )
  }

  console.log('\n--- portOpen ---')
  {
    const server = net.createServer()
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    check('a listening port is open', await portOpen(port, 1000), true)
    await new Promise((resolve) => server.close(resolve))
    check('a closed port is not open', await portOpen(port, 500), false)
  }

  console.log('\n--- SOCKS5 CONNECT ---')
  {
    const proxy = await startFakeProxy()
    const socket = await socks5Connect({
      proxyPort: proxy.port,
      host: 'donutsmp.net',
      port: 25565,
      timeout: 5000,
    })
    check('the handshake resolves with a socket', socket instanceof net.Socket, true)
    check('the target is sent as a domain name', proxy.requests[0]?.atyp, 3)
    check('the domain is unchanged', proxy.requests[0]?.host, 'donutsmp.net')
    check('the target port is unchanged', proxy.requests[0]?.port, 25565)
    socket.destroy()
    proxy.server.close()
  }

  console.log('\n--- SOCKS5 IPv4 preference ---')
  {
    const proxy = await startFakeProxy()
    const socket = await socks5Connect({
      proxyPort: proxy.port,
      host: 'localhost',
      port: 25565,
      timeout: 5000,
      family: 4,
    })
    check('an IPv4 family is resolved before CONNECT', proxy.requests[0]?.atyp, 1)
    check('the resolved IPv4 address is sent', proxy.requests[0]?.host, '127.0.0.1')
    socket.destroy()
    proxy.server.close()
  }

  console.log('\n--- SOCKS5 rejection ---')
  {
    const proxy = await startFakeProxy({ reply: 5 })
    let message = null
    try {
      await socks5Connect({
        proxyPort: proxy.port,
        host: 'donutsmp.net',
        port: 25565,
        timeout: 5000,
      })
    } catch (err) {
      message = err.message
    }
    check('the refusal is an error', /connection refused/i.test(message || ''), true)
    proxy.server.close()
  }

  console.log('\n--- exit-IP probe over SOCKS5 ---')
  {
    const proxy = await startFakeProxy({ body: 'ip=203.0.113.9\nwarp=on\nloc=NL\n' })
    const response = await socks5Get(
      { host: '127.0.0.1', port: proxy.port },
      'http://exit.test/trace',
      { timeout: 5000 }
    )
    check('the probe reads the body', response.status, 200)
    check('the body is intact', response.body.includes('ip=203.0.113.9'), true)
    proxy.server.close()
  }

  console.log('\n--- a chunked probe response ---')
  {
    const proxy = await startFakeProxy({ body: 'ip=2001:db8::5\nwarp=on\n', chunked: true })
    const response = await socks5Get(
      { host: '127.0.0.1', port: proxy.port },
      'http://exit.test/trace',
      { timeout: 5000 }
    )
    check('chunked bodies are decoded', response.body.includes('ip=2001:db8::5'), true)
    proxy.server.close()
  }

  console.log('\n--- manager ---')
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-egress-'))
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'bin', 'wireproxy'), '')
    for (let i = 1; i <= 3; i++) {
      fs.mkdirSync(path.join(dir, 'profiles', `warp${i}`), { recursive: true })
      fs.writeFileSync(path.join(dir, 'profiles', `warp${i}`, 'wireproxy.conf'), '')
    }

    const manager = new EgressManager({ config: { EGRESS_PORTS: [1080, 1081, 1082] }, dir })
    check('the manager finds its binaries and profiles', manager.available(), true)
    check('an enabled account maps to its port', manager.proxyFor({ enabled: true, egress: 1 })?.port, 1081)
    check('a disabled account is direct', manager.proxyFor({ enabled: false, egress: 1 }), null)
    check('an unknown egress is direct', manager.proxyFor({ enabled: true, egress: 9 }), null)
    check('the least-used egress is picked', manager.pickEgress({ 0: 2, 1: 0, 2: 1 }), 1)
    check('the first egress wins a tie', manager.pickEgress({}), 0)
    check('status lists every egress', manager.status().length, 3)
    check('nothing is running before start', manager.isRunning(0), false)

    const widened = new EgressManager({
      config: { EGRESS_PORTS: [1080, 1081, 1082] },
      dir,
      poolSize: 6,
    })
    check(
      'a larger pool keeps the existing ports and adds the rest',
      widened.ports.join(','),
      '1080,1081,1082,1083,1084,1085'
    )
    check('the added exits know their profile', widened.entry(5)?.profile.endsWith('warp6'), true)
    check('a missing profile is not advertised without auto-provisioning', widened.available(), false)
    const provisioned = new EgressManager({ config: {}, dir, poolSize: 6, autoProvision: true })
    check('auto-provisioning keeps the pool available', provisioned.available(), true)

    const added = widened.addExit()
    check('generating appends one exit above the pool', added?.index, 6)
    check('the generated exit gets the next port', added?.port, 1086)
    check('the generated exit maps to its own profile', added?.profile.endsWith('warp7'), true)
    check('the generated exit is visible in status', widened.status().length, 7)
    check('a failed generation can be rolled back', widened.removeExit(6), true)
    check('the pool is back to six after a rollback', widened.ports.length, 6)

    // Existing exits must come up even when a new profile still needs wgcf.
    const order = []
    const staged = new EgressManager({
      config: { EGRESS_PORTS: [1080, 1081] },
      dir,
      ports: [1080, 1081],
      autoProvision: true,
    })
    staged.fs = { existsSync: (file) => /warp1[\\/]wireproxy\.conf$/.test(String(file)) }
    staged.start = async (index) => {
      order.push(`start${index}`)
      return { index, port: 1080 + index }
    }
    staged.ensureProfile = async (index) => {
      order.push(`provision${index}`)
      return true
    }
    const stagedResults = await staged.startAll()
    check(
      'existing exits start before a new one is registered',
      order.join(','),
      'start0,provision1,start1'
    )
    check('the staged start reports every exit', stagedResults.every((result) => result.ok), true)

    // An owner-generated profile must survive a restart: discovery rebuilds
    // the port list from the warpN directories on disk.
    const extraDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-egress-gen-'))
    for (let i = 1; i <= 7; i++) {
      fs.mkdirSync(path.join(extraDir, 'profiles', `warp${i}`), { recursive: true })
      fs.writeFileSync(path.join(extraDir, 'profiles', `warp${i}`, 'wireproxy.conf'), '')
    }
    const rediscovered = new EgressManager({
      config: { EGRESS_BASE_PORT: 1080, EGRESS_COUNT: 3 },
      dir: extraDir,
      autoProvision: true,
    })
    check('generated profiles are rediscovered on boot', rediscovered.ports.length, 7)
    check('the rediscovered port keeps its index', rediscovered.entry(6)?.port, 1086)
    fs.rmSync(extraDir, { recursive: true, force: true })

    let spawned = null
    let killed = false
    const child = new EventEmitter()
    child.kill = () => {
      killed = true
    }
    const started = new EgressManager({
      config: { EGRESS_PORTS: [1080] },
      dir,
      ports: [1080],
      spawn: (bin, args) => {
        spawned = { bin, args }
        return child
      },
      portCheck: async () => false,
    })
    started.waitForPort = async () => true
    await started.start(0)
    check('wireproxy is spawned', spawned?.args[0], '-c')
    check('the egress config is passed', /wireproxy\.conf$/.test(spawned?.args[1] || ''), true)
    check('the egress is marked running', started.isRunning(0), true)
    started.stopAll()
    check('stopping kills the process', killed, true)
    check('stopping clears the running set', started.isRunning(0), false)

    let spawns = 0
    const reaper = new EgressManager({
      config: { EGRESS_PORTS: [1099] },
      dir,
      ports: [1099],
      spawn: () => {
        spawns++
        const child = new EventEmitter()
        child.kill = () => {}
        return child
      },
      portCheck: async () => false,
    })
    reaper.waitForPort = async () => true
    await reaper.start(0)
    check('the egress is spawned once', spawns, 1)
    reaper.children.get(0).emit('exit')
    check('a crashed egress is forgotten', reaper.isRunning(0), false)
    await reaper.reap()
    check('the monitor spawns a crashed egress again', spawns, 2)
    check('the restarted egress is running', reaper.isRunning(0), true)
    reaper.stopAll()

    fs.rmSync(dir, { recursive: true, force: true })
  }

  console.log('\n--- a listening exit with a dead tunnel is restarted ---')
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-egress-dead-'))
    fs.mkdirSync(path.join(dir, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'bin', 'wireproxy'), '')
    fs.mkdirSync(path.join(dir, 'profiles', 'warp1'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'profiles', 'warp1', 'wireproxy.conf'), '')

    // wireproxy is alive (the port answers) but its WireGuard tunnel is dead:
    // every probe through it hangs. That is the state the port check misses.
    let open = true
    let tunnel = false
    let spawns = 0
    const manager = new EgressManager({
      config: { EGRESS_PORTS: [1097] },
      dir,
      ports: [1097],
      spawn: (command) => {
        const child = new EventEmitter()
        child.stdout = new EventEmitter()
        child.stderr = new EventEmitter()
        child.kill = () => {
          open = false
          child.emit('exit', 0)
        }
        if (String(command).endsWith('wireproxy')) {
          spawns += 1
          open = true
          tunnel = true
          setImmediate(() => {})
        } else {
          // pkill for a listener this process did not spawn
          open = false
          setImmediate(() => child.emit('exit', 0))
        }
        return child
      },
      portCheck: async () => open,
    })
    manager.waitForPort = async () => true
    manager.waitForClosed = async () => true
    manager.probe = async () => {
      const result = tunnel
        ? { ok: true, ip: '203.0.113.7', warp: 'on', at: Date.now() }
        : { ok: false, error: 'the probe timed out' }
      if (result.ok) manager.exitIps.set(0, result)
      return result
    }
    manager.running.add(0)

    await manager.reap({ probe: true })
    check('the dead exit is restarted', spawns, 1)
    check('the restarted exit is running', manager.isRunning(0), true)
    check('the new exit IP is cached', manager.status()[0].exitIp, '203.0.113.7')

    await manager.reap({ probe: true })
    check('a healthy exit is not restarted again', spawns, 1)

    // a permanently blocked exit must not be restarted on every tick
    tunnel = false
    let repairs = 0
    const failing = new EgressManager({
      config: { EGRESS_PORTS: [1096] },
      dir,
      ports: [1096],
      portCheck: async () => true,
    })
    failing.probe = async () => ({ ok: false, error: 'still dead' })
    failing.recover = async () => {
      repairs += 1
      return { ok: false, error: 'still dead' }
    }
    await failing.reap({ probe: true })
    await failing.reap({ probe: true })
    check('a dead exit is repaired once', repairs, 1)
    check('the next repair is delayed', failing.recoveries.get(0)?.attempts, 1)

    manager.stopAll()
    fs.rmSync(dir, { recursive: true, force: true })
  }

  console.log('\n--- manager probe ---')
  {
    const proxy = await startFakeProxy({ body: 'ip=203.0.113.9\nwarp=on\n' })
    const manager = new EgressManager({
      config: { EGRESS_PORTS: [proxy.port], EGRESS_PROBE_TIMEOUT: 5000 },
      dir: os.tmpdir(),
      probeUrl: 'http://exit.test/trace',
    })
    const result = await manager.probe(0)
    check('the probe succeeds', result.ok, true)
    check('the probe returns the exit IP', result.ip, '203.0.113.9')
    check('the probe reports WARP', result.warp, 'on')
    check('the status caches the exit IP', manager.status()[0].exitIp, '203.0.113.9')
    proxy.server.close()

    const jsonProxy = await startFakeProxy({ body: '{"ip":"198.51.100.7"}' })
    const jsonManager = new EgressManager({
      config: { EGRESS_PORTS: [jsonProxy.port], EGRESS_PROBE_TIMEOUT: 5000 },
      dir: os.tmpdir(),
      probeUrl: 'http://exit.test/json',
    })
    const jsonResult = await jsonManager.probe(0)
    check('a JSON exit-IP probe is understood', jsonResult.ip, '198.51.100.7')
    jsonProxy.server.close()
  }

  console.log('\n--- slots pass the per-account route through ---')
  {
    const account = {
      authKey: 'user-1',
      username: 'Proxied',
      proxy: { enabled: true, egress: 2, exitIp: null, checkedAt: null },
      stats: {},
    }
    const claims = []
    const store = {
      account: () => account,
      accounts: () => [account],
      settings: () => ({ host: 'example.org', port: 25565, version: 'auto' }),
      accountSettings: () => ({ host: 'example.org', port: 25565, version: 'auto' }),
      setAccountAutostart: () => true,
      updateAccountStats: () => {},
      accessView: () => ({ blacklist: {}, whitelist: {}, plan: { proxies: Infinity } }),
      claimProxy: (index, id) => {
        claims.push([index, id])
        return { ok: true, index }
      },
      proxyOwner: () => null,
      proxyClaimsFor: () => [],
    }
    const manager = new EgressManager({
      config: { EGRESS_PORTS: [1080, 1081, 1082] },
      dir: os.tmpdir(),
    })
    const session = new EventEmitter()
    session.dispose = () => {}
    let spec = null
    const slots = new SlotManager({
      store,
      config: {
        MAX_SLOTS: 25,
        MAX_ACCOUNTS: 100,
        MC_HOST: 'example.org',
        MC_PORT: 25565,
        MC_VERSION: 'auto',
      },
      egress: manager,
      sessionFactory: (value) => {
        spec = value
        return session
      },
    })

    slots.ensure('1', 'user-1')
    check('the session receives the SOCKS5 route', spec?.proxy?.port, 1082)
    check('the route is the account egress', spec?.proxy?.egress, 2)
    check('the slot helper resolves the same route', slots.proxyFor('1', 'user-1')?.port, 1082)

    account.proxy = { enabled: false, egress: 2, exitIp: null, checkedAt: null }
    claims.length = 0
    slots.ensure('1', 'user-1')
    check('turning it off refreshes the existing session', session.proxy, null)
    check('the slot helper is direct now', slots.proxyFor('1', 'user-1'), null)
    check('a direct account never reserves an exit', claims.length, 0)

    account.proxy = { enabled: true, egress: null, exitIp: null, checkedAt: null }
    check('an enabled account without an exit is direct', slots.proxyFor('1', 'user-1'), null)
    check('a missing exit never reserves one', claims.length, 0)
    slots.disposeAll()
  }

  console.log('\n--- a proxied account is moved off a dead exit ---')
  {
    const makeStore = (egressIndex) => {
      const owners = { [String(egressIndex)]: '9' }
      const account = {
        authKey: 'user-9',
        username: 'Stuck',
        proxy: { enabled: true, egress: egressIndex, exitIp: null, checkedAt: null },
        stats: {},
      }
      return {
        owners,
        account,
        store: {
          account: () => account,
          accounts: () => [account],
          settings: () => ({ host: 'example.org', port: 25565, version: 'auto' }),
          accountSettings: () => ({ host: 'example.org', port: 25565, version: 'auto' }),
          setAccountAutostart: () => true,
          updateAccountStats: () => {},
          accessView: () => ({ blacklist: {}, whitelist: {}, plan: { proxies: Infinity } }),
          claimProxy: (index, id) => {
            const owner = owners[String(index)]
            if (owner && owner !== String(id)) return { ok: false, reason: 'taken' }
            owners[String(index)] = String(id)
            return { ok: true, index }
          },
          releaseProxy: (index, id) => {
            if (owners[String(index)] !== String(id)) return false
            delete owners[String(index)]
            return true
          },
          proxyOwner: (index) => owners[String(index)] || null,
          proxyClaimsFor: (id) =>
            Object.entries(owners)
              .filter(([, owner]) => owner === String(id))
              .map(([index]) => Number(index)),
          setAccountProxy: (id, key, patch) => {
            account.proxy = { ...account.proxy, ...patch }
            return account.proxy
          },
        },
      }
    }

    const makeSlots = (store, manager) => {
      const session = new EventEmitter()
      session.dispose = () => {}
      session.proxy = null
      session.log = () => {}
      const slots = new SlotManager({
        store,
        config: {
          MAX_SLOTS: 25,
          MAX_ACCOUNTS: 100,
          MC_HOST: 'example.org',
          MC_PORT: 25565,
          MC_VERSION: 'auto',
        },
        egress: manager,
        sessionFactory: () => session,
      })
      return { slots, session }
    }

    // the exit cannot be repaired, so the account moves to one that answers
    {
      const { store, owners, account } = makeStore(1)
      const manager = new EgressManager({
        config: { EGRESS_PORTS: [1080, 1081, 1082] },
        dir: os.tmpdir(),
      })
      manager.recover = async () => ({ ok: false, error: 'still dead' })
      manager.probe = async (index) => ({ ok: index === 2, ip: index === 2 ? '203.0.113.2' : null })
      const { slots, session } = makeSlots(store, manager)
      slots.ensure('9', 'user-9')

      const result = await slots.recoverProxy('9', 'user-9')
      check('a dead exit is replaced', result.action, 'moved')
      check('the account uses the new exit', result.egress, 2)
      check('the new exit is saved', account.proxy.egress, 2)
      check('the new exit is claimed', owners['2'], '9')
      check('the dead exit is released', owners['1'], undefined)
      check('the live session follows the move', session.proxy?.port, 1082)
      check('the failure streak restarts', session.proxyTroubleReported, false)
      slots.disposeAll()
    }

    // a restart fixes it, so the account keeps its own exit
    {
      const { store, account } = makeStore(1)
      const manager = new EgressManager({
        config: { EGRESS_PORTS: [1080, 1081, 1082] },
        dir: os.tmpdir(),
      })
      let probes = 0
      manager.recover = async () => ({ ok: true, ip: '203.0.113.5', restarted: true })
      manager.probe = async () => {
        probes += 1
        return { ok: true, ip: '203.0.113.5' }
      }
      const { slots } = makeSlots(store, manager)
      slots.ensure('9', 'user-9')

      const result = await slots.recoverProxy('9', 'user-9')
      check('a restarted exit is kept', result.action, 'restarted')
      check('the account keeps its exit', account.proxy.egress, 1)
      check('no other exit is probed', probes, 0)
      slots.disposeAll()
    }

    // a second report right after a restart goes straight to another exit
    {
      const { store, account } = makeStore(1)
      const manager = new EgressManager({
        config: { EGRESS_PORTS: [1080, 1081, 1082] },
        dir: os.tmpdir(),
      })
      let repairs = 0
      manager.recover = async () => {
        repairs += 1
        return { ok: true, ip: '203.0.113.5' }
      }
      manager.probe = async (index) => ({ ok: index === 0 })
      const { slots } = makeSlots(store, manager)
      slots.ensure('9', 'user-9')
      slots.proxyRepairs.set(1, { count: 1, at: Date.now() })

      const result = await slots.recoverProxy('9', 'user-9')
      check('a just-restarted exit is not restarted twice', repairs, 0)
      check('the account moves instead', account.proxy.egress, 0)
      check('the move is reported', result.action, 'moved')
      slots.disposeAll()
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
