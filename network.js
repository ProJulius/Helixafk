'use strict'

/**
 * discord connectivity hardening.
 *
 * the failure this exists for:
 *
 *   Discord login failed: Connect Timeout Error
 *   (attempted address: discord.com:443, timeout: 10000ms)
 *
 * undici's default tcp connect timeout is 10 s, and its default happy-eyeballs
 * behaviour can pick an unreachable ipv6 route and give up. this module:
 *
 *   1. asks node for ipv4 addresses first,
 *   2. builds one undici dispatcher with a 30 s connect timeout, keep-alive and
 *      address racing, and installs it as the global dispatcher (so global
 *      fetch, @discordjs/rest and anything else share it),
 *   3. falls back to dns-over-https when the system resolver fails,
 *   4. retries the login with exponential backoff instead of process.exit(1),
 *   5. keeps the client alive when the gateway drops.
 */

const dns = require('dns')
const config = require('./config')

/** undici is required lazily so a broken/old install still lets tests run. */
function undici() {
  // eslint-disable-next-line global-require
  return require('undici')
}

let dispatcher = null
let dnsOrderApplied = false
let globalInstalled = false

// ---------------------------------------------------------------------------
// dns helpers
// ---------------------------------------------------------------------------
function applyDnsOrder(cfg = config) {
  if (dnsOrderApplied) return
  dnsOrderApplied = true
  if (!cfg.DISCORD_IPV4_FIRST) return
  try {
    dns.setDefaultResultOrder('ipv4first')
  } catch (_) {
    /* node < 17 */
  }
}

/** resolve one host over cloudflare's json api. returns [] on any failure. */
async function resolveOverHttps(hostname, cfg = config) {
  if (!cfg.DISCORD_DOH_FALLBACK) return []
  const url = `${cfg.DISCORD_DOH_URL}?name=${encodeURIComponent(hostname)}&type=A`
  try {
    const res = await fetch(url, { headers: { accept: 'application/dns-json' } })
    if (!res.ok) return []
    const body = await res.json()
    return (body.Answer || [])
      .filter((answer) => answer.type === 1 && typeof answer.data === 'string')
      .map((answer) => answer.data)
  } catch (_) {
    return []
  }
}

/**
 * a dns.lookup replacement for undici: system resolver first, dns-over-https
 * only when it returns nothing (which is exactly the broken-dns case).
 */
function createLookup(cfg = config) {
  return function lookup(hostname, options, callback) {
    const opts = typeof options === 'function' ? {} : options || {}
    const done = typeof options === 'function' ? options : callback

    dns.lookup(hostname, opts, (err, address, family) => {
      if (!err && address) return done(null, address, family)

      resolveOverHttps(hostname, cfg)
        .then((addresses) => {
          if (!addresses.length) return done(err || new Error(`could not resolve ${hostname}`))
          if (opts.all) {
            const all = addresses.map((ip) => ({ address: ip, family: 4 }))
            return done(null, all)
          }
          return done(null, addresses[0], 4)
        })
        .catch(() => done(err || new Error(`could not resolve ${hostname}`)))
    })
  }
}

// ---------------------------------------------------------------------------
// dispatcher
// ---------------------------------------------------------------------------
function createDispatcher(cfg = config) {
  const { Agent, ProxyAgent } = undici()

  const connect = {
    timeout: cfg.DISCORD_CONNECT_TIMEOUT,
    autoSelectFamily: !!cfg.DISCORD_AUTOSELECT_FAMILY,
    autoSelectFamilyAttemptTimeout: cfg.DISCORD_FAMILY_ATTEMPT_TIMEOUT,
    lookup: createLookup(cfg),
  }

  if (cfg.DISCORD_PROXY) {
    return new ProxyAgent({
      uri: cfg.DISCORD_PROXY,
      connect,
      requestTls: { timeout: cfg.DISCORD_REQUEST_TIMEOUT },
    })
  }

  return new Agent({
    connect,
    headersTimeout: cfg.DISCORD_REQUEST_TIMEOUT,
    bodyTimeout: cfg.DISCORD_REQUEST_TIMEOUT,
    keepAliveTimeout: 30_000,
    keepAliveMaxTimeout: 120_000,
  })
}

function getDispatcher(cfg = config) {
  if (!dispatcher) dispatcher = createDispatcher(cfg)
  return dispatcher
}

/**
 * install the dns order + global dispatcher. safe to call more than once, and
 * safe to call in tests (it only touches process-wide state, never the network).
 */
function install(cfg = config) {
  applyDnsOrder(cfg)
  if (globalInstalled) return getDispatcher(cfg)
  try {
    undici().setGlobalDispatcher(getDispatcher(cfg))
    globalInstalled = true
  } catch (_) {
    /* undici not available - retries still work */
  }
  return getDispatcher(cfg)
}

/** options for `new REST(...)` / `new Client({ rest })`. */
function restOptions(cfg = config) {
  return {
    api: cfg.DISCORD_API_BASE,
    timeout: cfg.DISCORD_REQUEST_TIMEOUT,
    retries: 3,
    agent: getDispatcher(cfg),
  }
}

// ---------------------------------------------------------------------------
// login with retry
// ---------------------------------------------------------------------------
const FATAL = /invalid token|tokenmissing|tokeninvalid|unauthorized|401/i
/** the gateway refuses to connect when a privileged intent is off in the portal. */
const DISALLOWED_INTENTS = /disallowed intent|used disallowed intents/i

/** a bad token will never fix itself, so it must not be retried forever. */
function isRetryable(err) {
  if (!err) return true
  const code = err.code || err.name || ''
  if (/TokenInvalid|TokenMissing/i.test(String(code))) return false
  const message = `${err.message || ''} ${err.rawError?.message || ''}`
  if (DISALLOWED_INTENTS.test(message)) return false
  return !FATAL.test(message)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * client.login() with backoff.
 *
 * @param {{login: function}} client
 * @param {{config?: object, log?: function, sleep?: function}} [options]
 * @returns {Promise<boolean>} true when logged in
 */
async function loginWithRetry(client, options = {}) {
  const cfg = options.config || config
  const log = options.log || ((message) => console.log(message))
  const wait = options.sleep || sleep
  const attempts = Math.max(1, Number(cfg.DISCORD_LOGIN_RETRIES) || 1)

  install(cfg)

  let delay = Math.max(100, Number(cfg.DISCORD_RETRY_BASE_DELAY) || 2000)
  let lastError = null

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await client.login(cfg.DISCORD_TOKEN)
      return true
    } catch (err) {
      lastError = err
      if (!isRetryable(err)) {
        if (DISALLOWED_INTENTS.test(`${err.message || ''} ${err.rawError?.message || ''}`)) {
          log(
            'discord refused the login: the message content intent is off. turn it on in the ' +
              'discord developer portal - your app > bot > privileged gateway intents > message content - then start again.'
          )
        } else {
          log(`discord rejected the token: ${err.message}`)
        }
        throw err
      }
      if (attempt === attempts) break
      log(
        `discord login failed (${err.message}) - retrying in ${Math.round(delay / 1000)}s ` +
          `[attempt ${attempt}/${attempts}]`
      )
      await wait(delay)
      delay = Math.min(Math.round(delay * 2), Number(cfg.DISCORD_RETRY_MAX_DELAY) || 60_000)
      // a fresh dispatcher drops any sockets stuck on the dead route
      resetDispatcher()
    }
  }

  throw lastError
}

function resetDispatcher() {
  const old = dispatcher
  dispatcher = null
  const next = getDispatcher()
  try {
    undici().setGlobalDispatcher(next)
  } catch (_) {
    /* undici not available */
  }
  try {
    old?.close?.()
  } catch (_) { /* already closed */ }
  return next
}

module.exports = {
  install,
  restOptions,
  getDispatcher,
  createDispatcher,
  createLookup,
  resolveOverHttps,
  applyDnsOrder,
  loginWithRetry,
  isRetryable,
  resetDispatcher,
}
