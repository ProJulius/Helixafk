'use strict'

/**
 * Local Cloudflare WARP egresses for the per-account proxy.
 *
 * Each egress is a free WARP device registered by `wgcf` and exposed by
 * `wireproxy` as its own SOCKS5 listener on one of 127.0.0.1:1080-1085. The bot
 * starts those processes on boot and every account can be routed through one
 * of them without touching the machine's normal network. When a profile is
 * missing (for example after the pool grew from three to six exits) the
 * manager registers it with `wgcf` on the next start.
 *
 * This module also contains the tiny SOCKS5 client used by both the Minecraft
 * connection and the exit-IP probe, so no extra dependency is required.
 */

const fs = require('fs')
const path = require('path')
const net = require('net')
const tls = require('tls')
const https = require('https')
const dns = require('dns')
const { spawn } = require('child_process')

const DEFAULT_PORTS = [1080, 1081, 1082, 1083, 1084, 1085]
const MAX_RESPONSE_BYTES = 64 * 1024
// proxyClaims in users.json only accepts indexes below 32; keep generated
// egresses inside the same range so a restart can never orphan a claim.
const MAX_EXITS = 32

const SOCKS_REPLY = {
  1: 'general failure',
  2: 'connection not allowed',
  3: 'network unreachable',
  4: 'host unreachable',
  5: 'connection refused',
  6: 'ttl expired',
  7: 'command not supported',
  8: 'address type not supported',
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** run a small helper process and settle with its output. */
function runProcess(spawnFn, command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let child
    try {
      child = spawnFn(command, args, {
        cwd: options.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (err) {
      reject(err)
      return
    }
    let output = ''
    const timeout = Math.max(1000, Number(options.timeout) || 90_000)
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch (_) {
        /* already gone */
      }
      reject(new Error(`${path.basename(command)} timed out`))
    }, timeout)
    if (typeof timer.unref === 'function') timer.unref()
    if (child.stdout) child.stdout.on('data', (chunk) => { output += chunk })
    if (child.stderr) child.stderr.on('data', (chunk) => { output += chunk })
    child.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve(output)
      else reject(new Error(output.trim() || `${path.basename(command)} exited ${code}`))
    })
  })
}

function configuredPorts(config = {}) {
  if (Array.isArray(config.EGRESS_PORTS) && config.EGRESS_PORTS.length) {
    return config.EGRESS_PORTS
      .map((port) => Number(port))
      .filter((port) => Number.isInteger(port) && port > 0 && port <= 65535)
  }
  const count = Math.max(1, Number(config.EGRESS_COUNT) || DEFAULT_PORTS.length)
  const base = Number(config.EGRESS_BASE_PORT) || DEFAULT_PORTS[0]
  return Array.from({ length: count }, (_, index) => base + index)
}

/** is anything listening on this local TCP port? */
function portOpen(port, timeout = 1200) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    let settled = false
    const finish = (open) => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(timeout)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })
}

/**
 * Resolve a SOCKS target locally when a family is requested. Some WARP
 * profiles resolve domains over IPv6 (`ResolveStrategy = ipv6`), while the
 * game socket and the Mojang join then leave from different address families
 * and a `prevent-proxy-connections` server rejects the login. Asking for IPv4
 * here makes both connections use the same WARP egress family.
 *
 * Falls back to the original hostname when no record of that family exists, so
 * an IPv6-only server still works.
 */
function resolveSocksHost(host, family) {
  const value = Number(family)
  if (!value || (value !== 4 && value !== 6) || net.isIP(host)) return Promise.resolve(host)
  return dns.promises
    .lookup(host, { family: value })
    .then((result) => (result && result.address ? result.address : host))
    .catch(() => host)
}

/**
 * Open a TCP connection to `host:port` through a SOCKS5 proxy.
 *
 * Resolves with the already-connected socket. The target host is sent as a
 * domain name whenever it is not an IP, so DNS resolution happens at the
 * proxy (no leak, and the WARP resolver is used). Pass `family: 4` to resolve
 * locally first and force the WARP exit onto IPv4.
 *
 * @param {{proxyHost?: string, proxyPort: number, username?: string, password?: string,
 *   host: string, port: number, timeout?: number, family?: number}} options
 * @returns {Promise<net.Socket>}
 */
function socks5Connect(options = {}) {
  const proxyHost = options.proxyHost || '127.0.0.1'
  const proxyPort = Number(options.proxyPort)
  const username = options.username === null || options.username === undefined ? '' : String(options.username)
  const password = options.password === null || options.password === undefined ? '' : String(options.password)
  const useAuth = username.length > 0 || password.length > 0
  const host = String(options.host || '')
  const port = Number(options.port) || 25565
  const timeout = Math.max(1000, Number(options.timeout) || 20_000)

  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) {
    return Promise.reject(new Error('proxy port is required'))
  }
  if (!host) return Promise.reject(new Error('target host is required'))

  return resolveSocksHost(host, options.family).then((connectHost) => new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxyHost, port: proxyPort })
    let stage = 'greeting'
    let buffer = Buffer.alloc(0)
    let settled = false

    const cleanup = () => {
      socket.removeListener('connect', onConnect)
      socket.removeListener('data', onData)
      socket.removeListener('error', fail)
      socket.removeListener('timeout', onTimeout)
      socket.removeListener('close', onClose)
      socket.setTimeout(0)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      socket.destroy()
      reject(err instanceof Error ? err : new Error(String(err)))
    }
    const succeed = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(socket)
    }

    const sendConnect = () => {
      let address
      let atyp
      if (net.isIPv4(connectHost)) {
        atyp = 0x01
        address = Buffer.from(connectHost.split('.').map(Number))
      } else if (net.isIPv6(connectHost)) {
        atyp = 0x04
        address = ipv6Buffer(connectHost)
        if (!address) return fail(new Error('invalid IPv6 address'))
      } else {
        const name = Buffer.from(connectHost)
        if (name.length > 255) return fail(new Error('host name is too long'))
        atyp = 0x03
        address = Buffer.concat([Buffer.from([name.length]), name])
      }

      const request = Buffer.alloc(4 + address.length + 2)
      request[0] = 0x05 // version
      request[1] = 0x01 // CONNECT
      request[2] = 0x00 // reserved
      request[3] = atyp
      address.copy(request, 4)
      request.writeUInt16BE(port, 4 + address.length)
      socket.write(request)
      stage = 'reply'
    }

    const onConnect = () => {
      // Offer no-auth and username/password when credentials exist. A provider
      // that only accepts authenticated SOCKS5 chooses the second method.
      socket.write(Buffer.from(useAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]))
    }

    const onTimeout = () => fail(new Error('the proxy did not answer in time'))
    const onClose = () => fail(new Error('the proxy closed the connection'))

    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk])

      if (stage === 'greeting') {
        if (buffer.length < 2) return
        if (buffer[0] !== 0x05) return fail(new Error('not a SOCKS5 proxy'))
        const method = buffer[1]
        buffer = buffer.subarray(2)

        if (method === 0x00) {
          sendConnect()
        } else if (method === 0x02) {
          if (!useAuth) return fail(new Error('the proxy requires authentication'))
          const user = Buffer.from(username)
          const pass = Buffer.from(password)
          if (user.length > 255 || pass.length > 255) {
            return fail(new Error('the proxy username or password is too long'))
          }
          socket.write(
            Buffer.concat([
              Buffer.from([0x01, user.length]),
              user,
              Buffer.from([pass.length]),
              pass,
            ])
          )
          stage = 'auth'
        } else {
          return fail(new Error('the proxy has no supported authentication method'))
        }
      } else if (stage === 'auth') {
        if (buffer.length < 2) return
        if (buffer[1] !== 0x00) return fail(new Error('the proxy authentication failed'))
        buffer = buffer.subarray(2)
        sendConnect()
      }

      if (stage === 'reply') {
        if (buffer.length < 4) return
        if (buffer[0] !== 0x05) return fail(new Error('invalid SOCKS5 reply'))
        const reply = buffer[1]
        if (reply !== 0x00) {
          return fail(new Error(`the proxy refused the connection (${SOCKS_REPLY[reply] || reply})`))
        }
        const atyp = buffer[3]
        let total
        if (atyp === 0x01) total = 4 + 4 + 2
        else if (atyp === 0x04) total = 4 + 16 + 2
        else if (atyp === 0x03) total = 4 + 1 + buffer[4] + 2
        else return fail(new Error('invalid SOCKS5 address type'))
        if (buffer.length < total) return

        const leftover = buffer.subarray(total)
        if (leftover.length) socket.unshift(leftover)
        succeed()
      }
    }

    socket.setTimeout(timeout)
    socket.on('connect', onConnect)
    socket.on('data', onData)
    socket.on('error', fail)
    socket.on('timeout', onTimeout)
    socket.on('close', onClose)
  }))
}

function ipv6Buffer(address) {
  try {
    const [head, tail] = address.split('::')
    const left = head ? head.split(':').filter(Boolean) : []
    const right = tail !== undefined && tail ? tail.split(':').filter(Boolean) : []
    const missing = 8 - left.length - right.length
    if (missing < 0) return null
    const groups = [...left, ...Array(missing).fill('0'), ...right]
    if (groups.length !== 8) return null
    const out = Buffer.alloc(16)
    groups.forEach((group, index) => out.writeUInt16BE(parseInt(group, 16) || 0, index * 2))
    return out
  } catch (_) {
    return null
  }
}

function decodeChunked(buffer) {
  const parts = []
  let offset = 0
  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf('\r\n', offset)
    if (lineEnd === -1) break
    const size = parseInt(buffer.toString('ascii', offset, lineEnd).split(';')[0], 16)
    if (!Number.isFinite(size) || size <= 0) break
    const start = lineEnd + 2
    parts.push(buffer.subarray(start, start + size))
    offset = start + size + 2
  }
  return Buffer.concat(parts)
}

function parseHttpResponse(buffer) {
  const headEnd = buffer.indexOf('\r\n\r\n')
  if (headEnd === -1) throw new Error('the proxy sent an invalid HTTP response')
  const head = buffer.toString('latin1', 0, headEnd)
  const lines = head.split('\r\n')
  const status = Number((lines[0].split(' ')[1] || 0))
  const headers = {}
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':')
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
  }

  let body = buffer.subarray(headEnd + 4)
  if (/chunked/i.test(headers['transfer-encoding'] || '')) body = decodeChunked(body)
  else if (headers['content-length']) body = body.subarray(0, Number(headers['content-length']))
  return { status, headers, body: body.toString('utf8') }
}

/** GET a URL through a SOCKS5 proxy (TLS when the URL is https). */
async function socks5Get(proxy, targetUrl, options = {}) {
  const url = new URL(targetUrl)
  const secure = url.protocol === 'https:'
  const port = Number(url.port) || (secure ? 443 : 80)
  const timeout = Math.max(1000, Number(options.timeout) || 20_000)
  const socket = await socks5Connect({
    proxyHost: proxy.host,
    proxyPort: proxy.port,
    host: url.hostname,
    port,
    timeout,
  })

  return new Promise((resolve, reject) => {
    const stream = secure ? tls.connect({ socket, servername: url.hostname }) : socket
    let settled = false

    const cleanup = () => {
      stream.removeListener('data', onData)
      stream.removeListener('end', onEnd)
      stream.removeListener('error', fail)
      if (typeof stream.setTimeout === 'function') stream.setTimeout(0)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      cleanup()
      try {
        stream.destroy()
      } catch (_) { /* already gone */ }
      reject(err instanceof Error ? err : new Error(String(err)))
    }
    const onEnd = () => {
      if (settled) return
      settled = true
      cleanup()
      try {
        resolve(parseHttpResponse(Buffer.concat(chunks)))
      } catch (err) {
        reject(err)
      }
    }

    const chunks = []
    let size = 0
    const onData = (chunk) => {
      size += chunk.length
      if (size > MAX_RESPONSE_BYTES) return fail(new Error('the proxy response is too large'))
      chunks.push(chunk)
    }

    const send = () => {
      const request =
        `GET ${url.pathname || '/'}${url.search || ''} HTTP/1.1\r\n` +
        `Host: ${url.host}\r\n` +
        'User-Agent: Helix-AFK\r\n' +
        'Accept: */*\r\n' +
        'Connection: close\r\n\r\n'
      stream.write(request)
    }

    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('error', fail)
    if (typeof stream.setTimeout === 'function') {
      stream.setTimeout(timeout, () => fail(new Error('the proxy request timed out')))
    }

    if (secure) stream.once('secureConnect', send)
    else send()
  })
}

/**
 * Owns the local wireproxy processes and maps an account's saved proxy setting
 * to a live SOCKS5 endpoint.
 */
class EgressManager {
  constructor(options = {}) {
    this.config = options.config || {}
    this.dir = options.dir || this.config.EGRESS_DIR || path.join(__dirname, 'egress')
    this.binPath = path.join(this.dir, 'bin', 'wireproxy')
    this.wgcfPath = path.join(this.dir, 'bin', 'wgcf')
    this.ports = options.ports || configuredPorts(this.config)
    // The live install may still pin three ports in config.js. A higher
    // poolSize widens the same base port range so two customers can each have
    // their own private exits without touching the existing listeners.
    const poolSize = Number(options.poolSize) || 0
    if (!options.ports && poolSize > this.ports.length) {
      // Keep every configured listener first, then add the next ports in the
      // same range. Profiles map to the list position, so existing exits keep
      // their warpN profile and port.
      this.growTo(poolSize)
    }
    // One slot can be a direct loopback exit instead of WARP. It gives an
    // account the home IPv4, which is the only way to get a second/third
    // distinct exit when every WARP device shares one public address.
    const directIndex = Number(options.directIndex ?? this.config.DIRECT_EGRESS_INDEX)
    this.directIndex = Number.isInteger(directIndex) && directIndex >= 0 ? directIndex : null
    this.autoProvision = options.autoProvision === true
    this.startTimeout = Math.max(1000, Number(options.startTimeout || this.config.EGRESS_START_TIMEOUT) || 90_000)
    this.probeUrl = options.probeUrl || this.config.EGRESS_PROBE_URL || 'https://cloudflare.com/cdn-cgi/trace'
    this.spawn = options.spawn || spawn
    this.fs = options.fs || fs
    this.portCheck = options.portCheck || portOpen

    /** @type {Map<number, import('child_process').ChildProcess>} */
    this.children = new Map()
    this.running = new Set()
    this.exitIps = new Map()
    this.monitor = null
    /** @type {Map<number, Promise<boolean>>} */
    this.provisioning = new Map()
    /** one reap at a time, so a slow probe cannot stack monitor ticks */
    this.reaping = false
    /** monitor ticks since start, used to probe the tunnel only now and then */
    this.ticks = 0
    this.probeEvery = Math.max(1, Number(options.probeEvery) || 3)
    /** @type {Map<number, {attempts: number, nextAt: number}>} repair backoff */
    this.recoveries = new Map()

    // An owner-generated exit lives in its own warpN profile. Rebuild the
    // ports array from those profiles on boot, otherwise a restart would hide
    // (and then orphan) every exit the owner generated before it.
    if (!options.ports) this.discoverProfiles()
  }

  /** extend the port list up to `count`, never past the claimable range. */
  growTo(count) {
    const limit = Math.min(MAX_EXITS, Math.max(0, Math.floor(Number(count) || 0)))
    const base = Number(this.ports[0]) || DEFAULT_PORTS[0]
    while (this.ports.length < limit) {
      this.ports.push(base + this.ports.length)
    }
    return this.ports.length
  }

  /** every profile directory that exists marks one usable exit. */
  discoverProfiles() {
    let highest = this.ports.length
    const dir = path.join(this.dir, 'profiles')
    let names = []
    try {
      names = this.fs.readdirSync(dir)
    } catch (_) {
      return highest
    }
    for (const name of names) {
      const match = /^warp(\d+)$/.exec(String(name))
      if (!match) continue
      const index = Number(match[1]) - 1
      if (!Number.isInteger(index) || index < 0 || index >= MAX_EXITS) continue
      // A file named warpN is not a profile; only directories count.
      try {
        const stat = this.fs.statSync(path.join(dir, String(name)))
        if (stat && typeof stat.isDirectory === 'function' && !stat.isDirectory()) continue
      } catch (_) {
        continue
      }
      if (index + 1 > highest) highest = index + 1
    }
    return this.growTo(highest)
  }

  /**
   * Append one fresh exit for an owner request. The caller still has to start
   * and probe it; `removeExit` rolls the port list back when that fails.
   */
  addExit() {
    if (this.ports.length >= MAX_EXITS) return null
    const index = this.ports.length
    const base = Number(this.ports[0]) || DEFAULT_PORTS[0]
    this.ports.push(base + index)
    return this.entry(index)
  }

  /** stop one listener and forget everything cached for it. */
  stop(index) {
    const value = Number(index)
    const child = this.children.get(value)
    if (child) {
      try {
        child.kill()
      } catch (_) { /* already gone */ }
    }
    this.children.delete(value)
    this.running.delete(value)
    this.exitIps.delete(value)
  }

  /** roll back the most recently added exit (failed generation). */
  removeExit(index) {
    const value = Number(index)
    if (!Number.isInteger(value) || value !== this.ports.length - 1) return false
    const entry = this.entry(value)
    this.stop(value)
    this.ports.pop()
    if (entry) {
      try {
        this.fs.rmSync(entry.profile, { recursive: true, force: true })
      } catch (_) { /* the profile is only a registration */ }
    }
    return true
  }

  get count() {
    return this.ports.length
  }

  entry(index) {
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0 || i >= this.ports.length) return null
    const profile = path.join(this.dir, 'profiles', `warp${i + 1}`)
    return {
      index: i,
      port: this.ports[i],
      profile,
      configPath: path.join(profile, 'wireproxy.conf'),
      logPath: path.join(profile, 'wireproxy.log'),
      pidPath: path.join(this.dir, 'run', `warp${i + 1}.pid`),
    }
  }

  portFor(index) {
    const entry = this.entry(index)
    return entry ? entry.port : null
  }

  /** true when every binary and profile the manager needs is present. */
  available() {
    if (!this.fs.existsSync(this.binPath)) return false
    // With auto-provisioning, a missing profile is created on the next start;
    // the binary is enough to offer the pool in the dashboard.
    if (this.autoProvision) return true
    for (let i = 0; i < this.ports.length; i++) {
      const entry = this.entry(i)
      if (!this.fs.existsSync(entry.configPath)) return false
    }
    return true
  }

  /**
   * Create the missing WireGuard profile for one exit with wgcf. Runs at most
   * once per exit at a time, keeps every device separate, and never touches a
   * profile that already works.
   * @returns {Promise<boolean>}
   */
  ensureProfile(index) {
    const entry = this.entry(index)
    if (!entry) return Promise.resolve(false)
    if (this.fs.existsSync(entry.configPath)) return Promise.resolve(true)
    if (!this.autoProvision) return Promise.resolve(false)
    if (!this.fs.existsSync(this.wgcfPath)) return Promise.resolve(false)
    if (this.provisioning.has(entry.index)) return this.provisioning.get(entry.index)

    const job = this.provision(entry)
      .catch((err) => {
        console.warn(`[egress] profile warp${entry.index + 1} could not be created: ${err.message}`)
        return false
      })
      .finally(() => this.provisioning.delete(entry.index))
    this.provisioning.set(entry.index, job)
    return job
  }

  /** register one new device and write the wireproxy listener config. */
  async provision(entry) {
    this.fs.mkdirSync(entry.profile, { recursive: true })
    const accountPath = path.join(entry.profile, 'wgcf-account.toml')
    const profilePath = path.join(entry.profile, 'wgcf-profile.conf')
    const options = { cwd: entry.profile, timeout: this.startTimeout }

    if (!this.fs.existsSync(accountPath)) {
      await runProcess(
        this.spawn,
        this.wgcfPath,
        ['--config', accountPath, 'register', '--accept-tos', '--name', `helix-egress-${entry.index + 1}`],
        options
      )
    }
    if (!this.fs.existsSync(profilePath)) {
      await runProcess(
        this.spawn,
        this.wgcfPath,
        ['--config', accountPath, 'generate', '-p', profilePath],
        options
      )
    }
    this.fs.writeFileSync(
      entry.configPath,
      `WGConfig = ${profilePath}\n\n[Socks5]\nBindAddress = 127.0.0.1:${entry.port}\n\n[Resolve]\nResolveStrategy = ipv6\n`
    )
    console.log(`[egress] proxy exit ${entry.index + 1} prepared on 127.0.0.1:${entry.port}`)
    return true
  }

  isRunning(index) {
    return this.running.has(Number(index))
  }

  /** turn a saved account setting into a SOCKS5 endpoint. */
  proxyFor(value) {
    if (!value || value.enabled !== true) return null
    const entry = this.entry(value.egress)
    if (!entry) return null
    return { host: '127.0.0.1', port: entry.port, egress: entry.index }
  }

  /** least-used egress, so two proxied accounts do not share one exit by accident. */
  pickEgress(usage = {}) {
    let best = 0
    let bestCount = Infinity
    for (let i = 0; i < this.ports.length; i++) {
      const count = Number(usage[i]) || 0
      if (count < bestCount) {
        best = i
        bestCount = count
      }
    }
    return best
  }

  async waitForPort(port, timeout = this.startTimeout) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await this.portCheck(port)) return true
      await delay(1000)
    }
    return false
  }

  /** wait until a listener has actually let go of its port. */
  async waitForClosed(port, timeout = 15_000) {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (!(await this.portCheck(port))) return true
      await delay(250)
    }
    return !(await this.portCheck(port))
  }

  /**
   * Kill a listener this process never spawned. `start()` adopts a port that is
   * already open, which happens after a bot crash: the old wireproxy outlives
   * the bot, so `stop()` has no child handle to kill. Its config path is
   * unique per exit, which makes `pkill -f` safe here.
   */
  async killStrayListener(entry) {
    try {
      await runProcess(this.spawn, 'pkill', ['-f', entry.configPath], { timeout: 5000 })
      return true
    } catch (_) {
      return false
    }
  }

  /**
   * Restart one exit whose SOCKS port is open but whose tunnel is dead.
   *
   * wireproxy keeps listening after the WireGuard handshake to Cloudflare dies:
   * the port accepts connections, then every request hangs until its timeout.
   * `portCheck` alone cannot see that, which is why an account can sit on
   * "Reconnecting" forever while its egress looks healthy.
   *
   * @returns {Promise<{ok: boolean, ip?: string, error?: string, restarted?: boolean}>}
   */
  async recover(index) {
    const entry = this.entry(index)
    if (!entry) return { ok: false, error: 'unknown proxy egress' }

    this.stop(index)
    // an adopted listener is not in `children`, so stop() could not kill it
    if (await this.portCheck(entry.port)) await this.killStrayListener(entry)
    if (!(await this.waitForClosed(entry.port))) {
      return { ok: false, error: 'the dead proxy listener did not exit' }
    }

    try {
      await this.start(index)
    } catch (err) {
      return { ok: false, error: err.message }
    }

    const after = await this.probe(index)
    if (after.ok) return { ok: true, ip: after.ip, restarted: true }
    return { ok: false, error: after.error || 'the exit is still unreachable', restarted: true }
  }

  /** start one wireproxy process (or adopt one already listening). */
  async start(index) {
    const entry = this.entry(index)
    if (!entry) throw new Error('unknown proxy egress')

    if (await this.portCheck(entry.port)) {
      this.running.add(entry.index)
      return entry
    }
    const direct = this.directIndex === entry.index
    if (direct) {
      // The direct exit is a tiny local SOCKS server, not wireproxy. It
      // leaves through the machine's normal route so its public IPv4 is
      // different from every WARP device.
    } else {
      if (!this.fs.existsSync(this.binPath)) throw new Error('the proxy service is not installed')
      await this.ensureProfile(entry.index)
      if (!this.fs.existsSync(entry.configPath)) throw new Error('the proxy is not configured')
    }

    this.fs.mkdirSync(path.dirname(entry.logPath), { recursive: true })
    const log = this.fs.openSync(entry.logPath, 'a')
    let child
    try {
      child = direct
        ? this.spawn(process.execPath, [path.join(__dirname, 'direct-socks.js'), String(entry.port)], {
          cwd: __dirname,
          stdio: ['ignore', log, log],
        })
        : this.spawn(this.binPath, ['-c', entry.configPath], {
          cwd: this.dir,
          stdio: ['ignore', log, log],
        })
    } finally {
      this.fs.closeSync(log)
    }

    this.children.set(entry.index, child)
    const forget = () => {
      this.children.delete(entry.index)
      this.running.delete(entry.index)
    }
    child.once('exit', forget)
    child.once('error', forget)

    if (!(await this.waitForPort(entry.port))) {
      try {
        child.kill()
      } catch (_) { /* already gone */ }
      throw new Error('the proxy did not start in time')
    }
    this.running.add(entry.index)
    return entry
  }

  /** start every configured egress; one failure must not block the others. */
  async startAll() {
    const results = new Array(this.ports.length)
    const startOne = async (index) => {
      try {
        const entry = await this.start(index)
        results[index] = { index, ok: true, port: entry.port }
      } catch (err) {
        results[index] = { index, ok: false, error: err.message }
      }
    }

    // Start everything whose profile already exists first. A slow (or failed)
    // wgcf registration for a newly added exit must never delay the exits that
    // worked before the upgrade.
    const missing = []
    const ready = []
    for (let index = 0; index < this.ports.length; index++) {
      const entry = this.entry(index)
      if (this.autoProvision && entry && !this.fs.existsSync(entry.configPath)) missing.push(index)
      else ready.push(index)
    }
    await Promise.all(ready.map(startOne))

    // Register new devices one at a time so Cloudflare does not see a burst
    // of sign-ups, then start each one as soon as it is ready.
    for (const index of missing) {
      await this.ensureProfile(index)
      await startOne(index)
    }
    return results
  }

  /** ask Cloudflare which IP this egress really uses. */
  async probe(index) {
    const entry = this.entry(index)
    if (!entry) return { ok: false, error: 'unknown proxy egress' }
    try {
      const response = await socks5Get(
        { host: '127.0.0.1', port: entry.port },
        this.probeUrl,
        { timeout: Math.max(1000, Number(this.config.EGRESS_PROBE_TIMEOUT) || 20_000) }
      )
      if (response.status !== 200) throw new Error(`the exit IP service answered ${response.status}`)
      const ip = matchField(response.body, 'ip') || matchJsonField(response.body, 'ip')
      const warp = matchField(response.body, 'warp') || matchJsonField(response.body, 'warp')
      if (!ip) throw new Error('the exit IP service did not return an address')
      const result = { ok: true, ip, warp: warp || null, at: Date.now() }
      this.exitIps.set(entry.index, result)
      return result
    } catch (err) {
      return { ok: false, error: err.message }
    }
  }

  /** ask Cloudflare which IP every egress really uses. */
  async probeAll() {
    return Promise.all(
      this.ports.map(async (_port, index) => {
        const result = await this.probe(index)
        return { index, ...result }
      })
    )
  }

  status() {
    return this.ports.map((port, index) => {
      const cached = this.exitIps.get(index) || null
      return {
        index,
        port,
        running: this.running.has(index),
        exitIp: cached ? cached.ip : null,
        warp: cached ? cached.warp : null,
        checkedAt: cached ? cached.at : null,
      }
    })
  }

  /**
   * Restart an egress whose process died while the bot is running.
   *
   * A listening port is not proof the exit works. Every few ticks the tunnel
   * is probed through the SOCKS listener too; a listener that cannot reach the
   * internet is restarted, because that is the state that leaves proxied
   * accounts reconnecting forever.
   */
  async reap(options = {}) {
    if (this.reaping) return
    this.reaping = true
    try {
      this.ticks += 1
      // probe on the first tick (fast self-heal right after a restart), then
      // every `probeEvery` ticks so ten exits cannot be probed every minute
      const probe = options.probe === true || this.ticks === 1 || this.ticks % this.probeEvery === 0

      // Iterate every configured egress, not just the ones still marked running:
      // the child's exit handler forgets it, so a crashed process would otherwise
      // never be restarted.
      for (let index = 0; index < this.ports.length; index++) {
        const entry = this.entry(index)
        if (!entry) continue
        if (!(await this.portCheck(entry.port))) {
          this.running.delete(index)
          try {
            await this.start(index)
          } catch (_) { /* the monitor tries again next tick */ }
          continue
        }
        this.running.add(index)
        if (!probe) continue

        // a failed repair backs off, otherwise a permanently blocked exit
        // would be restarted on every tick
        const state = this.recoveries.get(index)
        if (state && state.nextAt > Date.now()) continue

        const health = await this.probe(index)
        if (health.ok) {
          this.recoveries.delete(index)
          continue
        }

        const repaired = await this.recover(index)
        if (repaired.ok) {
          this.recoveries.delete(index)
          console.log(
            `[egress] proxy exit ${index + 1} had a dead tunnel - restarted it (${repaired.ip || 'ok'})`
          )
          continue
        }

        const attempts = (state ? state.attempts : 0) + 1
        const wait = Math.min(30 * 60_000, 3 * 60_000 * Math.pow(2, Math.min(attempts - 1, 4)))
        this.recoveries.set(index, { attempts, nextAt: Date.now() + wait })
        console.warn(
          `[egress] proxy exit ${index + 1} is unreachable (${repaired.error}); next repair in ${Math.round(
            wait / 60_000
          )}m`
        )
      }
    } finally {
      this.reaping = false
    }
  }

  startMonitor() {
    const interval = Number(this.config.EGRESS_MONITOR_MS) || 60_000
    if (this.monitor || interval <= 0) return
    this.monitor = setInterval(() => {
      this.reap().catch(() => {})
    }, interval)
    if (typeof this.monitor.unref === 'function') this.monitor.unref()
  }

  stopMonitor() {
    if (this.monitor) {
      clearInterval(this.monitor)
      this.monitor = null
    }
  }

  stopAll() {
    for (const child of this.children.values()) {
      try {
        child.kill()
      } catch (_) { /* already gone */ }
    }
    this.children.clear()
    this.running.clear()
  }

  dispose() {
    this.stopMonitor()
    this.stopAll()
  }
}

function matchField(body, name) {
  const match = new RegExp(`(?:^|\\n)${name}=([^\\n\\r]+)`).exec(String(body || ''))
  return match ? match[1].trim() : null
}

/** some probe URLs answer JSON (`api.ipify.org?format=json`) instead of trace. */
function matchJsonField(body, name) {
  try {
    const parsed = JSON.parse(String(body || ''))
    const value = parsed && parsed[name]
    return typeof value === 'string' && value.trim() ? value.trim() : null
  } catch (_) {
    return null
  }
}

/**
 * An `https.Agent` that opens its HTTPS connections through the same local
 * SOCKS5 egress the Minecraft socket uses.
 *
 * The Mojang session join (`session/minecraft/join`) is an HTTPS call made by
 * minecraft-protocol, not by the game socket. Without this agent it leaves
 * directly, so a proxied account reaches the server from the WARP exit while
 * the session was registered from the host's own IP. Proxies that enable
 * `prevent-proxy-connections` compare those two addresses and reject the login
 * with "You are not logged into your Minecraft account".
 *
 * Passing this through minecraft-protocol's `agent` option makes the join use
 * the proxy too, so both connections share one public IP.
 */
class SocksHttpsAgent extends https.Agent {
  constructor(options = {}) {
    // the join is one short request; a pooled socket would outlive the login
    super({ keepAlive: false })
    this.proxyHost = options.proxyHost || '127.0.0.1'
    this.proxyPort = Number(options.proxyPort)
    this.username = options.username === null || options.username === undefined ? '' : String(options.username)
    this.password = options.password === null || options.password === undefined ? '' : String(options.password)
    this.socksTimeout = Math.max(1000, Number(options.timeout) || 20_000)
    // Force the join through the same address family as the game socket. The
    // target is resolved locally so the SOCKS server receives an IPv4 literal
    // instead of resolving it over IPv6.
    this.family = Number(options.family) || 0
  }

  createConnection(options, callback) {
    const host = options.host || options.hostname
    const port = Number(options.port) || 443
    socks5Connect({
      proxyHost: this.proxyHost,
      proxyPort: this.proxyPort,
      username: this.username,
      password: this.password,
      host,
      port,
      timeout: this.socksTimeout,
      family: this.family,
    })
      .then((socket) => {
        const secure = tls.connect({
          socket,
          servername: options.servername || host,
          rejectUnauthorized: options.rejectUnauthorized !== false,
        })
        const done = (err) => {
          secure.removeListener('secureConnect', ok)
          secure.removeListener('error', done)
          if (err) {
            try {
              secure.destroy()
            } catch (_) { /* already gone */ }
            callback(err)
          } else {
            callback(null, secure)
          }
        }
        const ok = () => done(null)
        secure.once('secureConnect', ok)
        secure.once('error', done)
      })
      .catch((err) => callback(err))
    // the socket is reported through the callback
    return undefined
  }
}

/** build a SOCKS5-routed agent for one WARP egress. */
function socksHttpsAgent(options = {}) {
  return new SocksHttpsAgent(options)
}

/**
 * An `https.Agent` pinned to the local address the game socket used.
 *
 * A direct session registers its Mojang join from whatever address the host's
 * resolver picked - often IPv6 - while the Minecraft socket connected over
 * IPv4 (or the other way round). A `prevent-proxy-connections` server compares
 * the IP inside the session join with the IP the game socket arrived from and
 * kicks with "You are not logged into your Minecraft account" when they
 * differ. Binding the join to the same local address and family makes both
 * connections leave through one public address.
 */
class LocalHttpsAgent extends https.Agent {
  constructor(options = {}) {
    super({ keepAlive: false })
    this.localAddress = options.localAddress || null
    this.family = Number(options.family) || 0
  }

  /** remember the address of the socket this session just opened. */
  bindTo(localAddress, family) {
    this.localAddress = localAddress || null
    this.family = Number(family) || 0
    return this
  }

  createConnection(options) {
    const secure = { ...options }
    if (this.localAddress) secure.localAddress = this.localAddress
    if (this.family) secure.family = this.family
    return tls.connect(secure)
  }
}

/** build a direct-connection agent bound to one local interface. */
function localHttpsAgent(options = {}) {
  return new LocalHttpsAgent(options)
}

/**
 * A pool of authenticated upstream SOCKS5 proxies (for example Webshare).
 *
 * Unlike EgressManager this starts no local WireProxy process. Each entry is a
 * real host:port that already speaks SOCKS5 with a username and password.
 * Entries are read from a local, git-ignored file so credentials never live in
 * source or the public account state.
 */
class ExternalProxyPool {
  constructor(options = {}) {
    this.file = options.file || null
    this.label = options.label || 'proxy'
    this.entries = []
    this.exitIps = new Map()
    this.reload()
  }

  reload() {
    const entries = []
    const seen = new Set()
    let lines = []
    try {
      if (this.file) lines = fs.readFileSync(this.file, 'utf8').split(/\r?\n/)
    } catch (_) {
      lines = []
    }
    for (const raw of lines) {
      const line = String(raw || '').trim()
      if (!line || line.startsWith('#')) continue
      const match = line.match(/^([^:]+):(\d+):([^:]+):(.+)$/)
      if (!match) continue
      const host = match[1].trim()
      const port = Number(match[2])
      const username = match[3]
      const password = match[4]
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535) continue
      if (!username || !password) continue
      // A provider can list the same exit twice; one account per public IP.
      if (seen.has(host)) continue
      seen.add(host)
      entries.push({
        index: entries.length,
        host,
        port,
        username,
        password,
        egress: entries.length,
        external: true,
        label: `${this.label} ${entries.length + 1}`,
      })
    }
    this.entries = entries
    return entries.length
  }

  get count() {
    return this.entries.length
  }

  available() {
    return this.entries.length > 0
  }

  entry(index) {
    const i = Number(index)
    if (!Number.isInteger(i) || i < 0 || i >= this.entries.length) return null
    return this.entries[i]
  }

  isRunning(index) {
    return !!this.entry(index)
  }

  proxyFor(setting = {}) {
    if (!setting || setting.enabled !== true) return null
    const entry = this.entry(setting.egress)
    if (!entry) return null
    return {
      host: entry.host,
      port: entry.port,
      username: entry.username,
      password: entry.password,
      egress: entry.index,
      external: true,
      label: entry.label,
    }
  }

  async start(index) {
    const entry = this.entry(index)
    if (!entry) return { ok: false, error: 'unknown proxy' }
    return { ok: true, index: entry.index, port: entry.port }
  }

  async probe(index) {
    const entry = this.entry(index)
    if (!entry) return { ok: false, error: 'unknown proxy' }
    let socket = null
    try {
      socket = await socks5Connect({
        proxyHost: entry.host,
        proxyPort: entry.port,
        username: entry.username,
        password: entry.password,
        host: '1.1.1.1',
        port: 80,
        timeout: 12_000,
      })
      socket.end()
      const result = { ok: true, ip: entry.host, port: entry.port, at: Date.now() }
      this.exitIps.set(entry.index, result)
      return result
    } catch (err) {
      const result = { ok: false, error: err.message || 'the proxy did not answer', at: Date.now() }
      this.exitIps.set(entry.index, result)
      return result
    } finally {
      if (socket) {
        try { socket.destroy() } catch (_) { /* already closed */ }
      }
    }
  }

  async recover(index) {
    const result = await this.probe(index)
    return result.ok ? { ok: true, ip: result.ip } : { ok: false, error: result.error }
  }

  addExit() {
    return null
  }

  removeExit() {
    return false
  }

  dispose() {
    this.entries = []
    this.exitIps.clear()
  }
}

module.exports = {
  EgressManager,
  ExternalProxyPool,
  socks5Connect,
  socks5Get,
  socksHttpsAgent,
  localHttpsAgent,
  portOpen,
  configuredPorts,
  MAX_EXITS,
}
