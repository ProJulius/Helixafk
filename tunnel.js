'use strict'

/**
 * Free Cloudflare quick tunnel for the dashboard.
 *
 * `cloudflared tunnel --url http://127.0.0.1:3000` prints a random
 * `https://something.trycloudflare.com` address on every start. This manager
 * keeps that process alive forever: it parses the address from the log, tells
 * the caller about every new one, and restarts cloudflared with backoff when it
 * exits or cannot be resolved. It never throws into the bot.
 */

const { spawn: defaultSpawn } = require('child_process')
const fs = require('fs')
const path = require('path')

const URL_PATTERN = /https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com(?![a-z0-9.-])/gi

/**
 * npm installs cloudflared as a .cmd shim on windows, and spawning that needs a
 * shell whose pid makes the tunnel hard to kill. Prefer the real .exe when it
 * is there; Linux/macOS already have a normal binary in PATH.
 */
function resolveBinary(command) {
  if (process.platform !== 'win32' || command !== 'cloudflared') return command
  const appData = process.env.APPDATA || ''
  const candidates = [
    path.join(appData, 'npm', 'node_modules', 'cloudflared', 'bin', 'cloudflared.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe'),
  ]
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate
    } catch (_) {
      /* keep looking */
    }
  }
  return command
}

/** pull the first quick-tunnel url out of one cloudflared log line. */
function extractUrl(line) {
  const text = String(line || '')
  const matches = text.match(URL_PATTERN)
  if (!matches || !matches.length) return null
  return matches[0].toLowerCase()
}

/** split a stream into lines without buffering a whole log forever. */
function readLines(stream, onLine) {
  if (!stream) return
  let buffer = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    buffer += chunk
    let index = buffer.indexOf('\n')
    while (index >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '')
      buffer = buffer.slice(index + 1)
      if (line.trim()) onLine(line)
      index = buffer.indexOf('\n')
    }
    // a broken process could emit a huge line; do not grow without bound
    if (buffer.length > 16_384) buffer = buffer.slice(-16_384)
  })
  stream.on('error', () => {
    /* the child died; its exit/error handlers own the restart */
  })
}

class QuickTunnel {
  constructor(options = {}) {
    this.command = options.command || 'cloudflared'
    this.binary = resolveBinary(this.command)
    this.target = options.target || 'http://127.0.0.1:3000'
    this.onUrl = options.onUrl || (() => {})
    this.log = options.log || ((line) => console.log(line))
    this.retryDelay = Number(options.retryDelay) || 5_000
    this.maxRetryDelay = Number(options.maxRetryDelay) || 60_000
    this.spawn = options.spawn || defaultSpawn
    this.killTree = options.killTree !== undefined ? options.killTree : process.platform === 'win32'
    this.child = null
    this.timer = null
    this.attempts = 0
    this.url = null
    this.stopped = false
    this.missing = false
  }

  start() {
    if (this.stopped || this.child) return this

    this.attempts += 1
    const args = ['tunnel', '--url', this.target, '--no-autoupdate']
    this.log(`[tunnel] starting ${this.command} ${args.join(' ')} (attempt ${this.attempts})`)

    let child
    try {
      child = this.spawn(this.binary, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        // only the .cmd/.bat shim needs a shell; a real binary does not
        shell: /\.(cmd|bat)$/i.test(this.binary),
      })
    } catch (error) {
      this._scheduleRestart(`could not run ${this.command}: ${error.message}`)
      return this
    }

    this.child = child
    readLines(child.stdout, (line) => this._handleLine(line))
    readLines(child.stderr, (line) => this._handleLine(line))

    child.on('error', (error) => {
      if (this.child === child) this.child = null
      if (this.stopped) return
      if (error && (error.code === 'ENOENT' || error.code === 'EACCES')) {
        this.missing = true
        this.log(
          `[tunnel] ${this.command} is not installed or not executable - install it with 'npm i -g cloudflared' (or the platform package)`
        )
      } else {
        this.log(`[tunnel] process error: ${(error && error.message) || error}`)
      }
      this._scheduleRestart('process error')
    })

    child.on('exit', (code, signal) => {
      if (this.child === child) this.child = null
      if (this.stopped) return
      const wasUrl = this.url
      this.url = null
      this._scheduleRestart(
        `cloudflared exited (${signal || code || 'unknown'})${wasUrl ? ', the old url is dead' : ''}`
      )
    })

    return this
  }

  _handleLine(line) {
    // only keep the useful lines; cloudflared chats a lot on stderr
    if (/trycloudflare\.com|ERR|error|failed|Registered tunnel connection/i.test(line)) {
      this.log(`[tunnel] ${line.trim()}`)
    }

    const url = extractUrl(line)
    if (!url || url === this.url) return
    this.url = url
    this.attempts = 0
    this.missing = false
    this.log(`[tunnel] public url: ${url}`)
    try {
      const result = this.onUrl(url)
      if (result && typeof result.catch === 'function') {
        result.catch((error) => this.log(`[tunnel] could not announce the url: ${error.message}`))
      }
    } catch (error) {
      this.log(`[tunnel] could not announce the url: ${error.message}`)
    }
  }

  _scheduleRestart(reason) {
    if (this.stopped || this.timer) return
    const base = this.missing ? this.maxRetryDelay : this.retryDelay
    const delay = Math.min(this.maxRetryDelay, base * Math.max(1, this.missing ? 1 : this.attempts))
    this.log(`[tunnel] restarting in ${Math.round(delay / 1000)}s (${reason})`)
    this.timer = setTimeout(() => {
      this.timer = null
      this.start()
    }, delay)
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.child) {
      const child = this.child
      this.child = null
      try {
        if (this.killTree && child.pid) {
          // the shell wrapper is the direct child on windows
          defaultSpawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
        } else {
          child.kill('SIGTERM')
        }
      } catch (_) {
        /* already gone */
      }
    }
    return this
  }
}

module.exports = { QuickTunnel, extractUrl }
