'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { Authflow, Titles } = require('prismarine-auth')
const { exec } = require('child_process')
const config = require('./config')

const PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile'

/** what microsoft returns when the farm bursts /authentication/login_with_xbox. */
const RATE_LIMIT_ERROR = /\b429\b|too many requests/i

const authScheduler = createAuthScheduler(
 Number.isFinite(Number(config.AUTH_CONCURRENCY)) && Number(config.AUTH_CONCURRENCY) > 0
 ? Math.floor(Number(config.AUTH_CONCURRENCY))
 : 2
)

function isRateLimitError(err) {
 return RATE_LIMIT_ERROR.test(String((err && err.message) || err || ''))
}

/** microsoft's answer when the stored refresh token is already dead. */
const EXPIRED_SIGN_IN = /invalid_grant|AADSTS70008|AADSTS50173|grant is expired|token is expired/i

function isExpiredSignIn(err) {
 return EXPIRED_SIGN_IN.test(String((err && err.message) || err || ''))
}

function sleep(ms) {
 return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Run at most `limit` auth requests at once. Cached-token sign-ins are short,
 * but 50 of them hitting microsoft in the same tick is exactly what caused
 * the 429 storm. The queue here is only for the token request, never for the
 * cashout workers: accounts still start together and only this one HTTP call
 * waits for a free slot.
 */
function createAuthScheduler(limit) {
 const max = Math.max(1, Number(limit) || 1)
 let active = 0
 const waiters = []

 async function acquire() {
 if (active < max) {
 active += 1
 return
 }
 await new Promise((resolve) => waiters.push(resolve))
 }

 function release() {
 const next = waiters.shift()
 // Hand the slot straight to the next waiter instead of dropping `active`
 // to zero first, otherwise a raced acquire can exceed the limit.
 if (next) next()
 else active -= 1
 }

 async function run(fn) {
 await acquire()
 try {
 return await fn()
 } finally {
 release()
 }
 }

 return {
 run,
 stats: () => ({ active, waiting: waiters.length, limit: max }),
 }
}

/**
 * Retry only microsoft 429s. The sleep happens while the scheduler slot is
 * already released, so a throttled account never blocks the others.
 */
async function runWithRateLimitRetry(fn, options = {}) {
 const run = typeof options.run === 'function' ? options.run : (task) => task()
 const retries = Number.isFinite(Number(options.retries))
 ? Math.max(0, Math.floor(Number(options.retries)))
 : 6
 const baseMs = Number.isFinite(Number(options.baseMs)) ? Math.max(250, Number(options.baseMs)) : 2000
 const maxMs = Number.isFinite(Number(options.maxMs)) ? Math.max(baseMs, Number(options.maxMs)) : 30000
 const sleepFn = typeof options.sleep === 'function' ? options.sleep : sleep

 for (let attempt = 0; ; attempt += 1) {
 try {
 return await run(fn)
 } catch (err) {
 if (!isRateLimitError(err) || attempt >= retries) {
 if (isRateLimitError(err)) {
 const wrapped = new Error(
 'Microsoft is rate-limiting sign-ins (429 Too Many Requests). Try this account again in a minute.'
 )
 wrapped.code = 'MICROSOFT_RATE_LIMITED'
 wrapped.cause = err
 throw wrapped
 }
 // A dead refresh token is not a throttle: Microsoft answers 400
 // invalid_grant and the account has to be linked again. Say that
 // instead of parking it behind "try again in a minute".
 if (isExpiredSignIn(err)) {
 const wrapped = new Error(
 'the saved Microsoft sign-in has expired - link this account again to keep it running'
 )
 wrapped.code = 'MICROSOFT_SIGN_IN_EXPIRED'
 wrapped.cause = err
 throw wrapped
 }
 if (err && err.code === 'NO_MINECRAFT_PROFILE') {
 const wrapped = new Error(
 'this Microsoft account has no Minecraft: Java Edition profile - ' +
 'this account probably does not own Minecraft: Java Edition'
 )
 wrapped.code = 'NO_MINECRAFT_PROFILE'
 wrapped.cause = err
 throw wrapped
 }
 if (err && (err.code === 'PROFILE_RATE_LIMITED' || err.code === 'PROFILE_UNAVAILABLE')) {
 const wrapped = new Error(
 'Minecraft profile lookups are being rate limited by Mojang - ' +
 'this account will retry on its own; no action is needed'
 )
 wrapped.code = 'MOJANG_RATE_LIMITED'
 wrapped.cause = err
 throw wrapped
 }
 throw err
 }
 const delay = Math.min(maxMs, baseMs * Math.pow(2, attempt))
 await sleepFn(delay + Math.floor(Math.random() * Math.min(1000, delay)))
 }
 }
}

/**
 * Microsoft sign-in for a minecraft account.
 *
 * Flow notes (both were real failures before):
 *  - `live` returns 403 Forbidden on the xbox title-token step for the
 *    MinecraftJava client id. `sisu` is the flow documented for it.
 *  - deviceType must be 'Win32'; 'Windows' gives a 400 Bad Request.
 *
 * every discord user gets their own cache key, so prismarine-auth keeps one
 * token file per account instead of all slots fighting over `.auth_cache/mc_bot`.
 */

/** cache key prismarine-auth uses for one account. */
function cacheKey(user) {
  const raw = String(user || config.AUTH_USER).trim() || config.AUTH_USER
  // keep it filename safe - prismarine-auth turns the key into a file name
  return raw.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 80)
}

/**
 * prismarine-auth 3.x does not name cache files after the key itself. It hashes
 * the key with sha1 and stores one file per token type:
 *
 *   <cacheDir>/<sha1(key).slice(0, 6)>_<name>-cache.json
 *
 * so `<key>.json` never existed and clearCache() silently deleted nothing.
 */
const CACHE_NAMES = ['msal', 'live', 'sisu', 'xbl', 'bed', 'mca', 'mcs', 'pfb']

function cacheHash(user) {
  const key = cacheKey(user)
  return crypto.createHash('sha1').update(key, 'binary').digest('hex').slice(0, 6)
}

function cacheFiles(user) {
  const dir = config.AUTH_CACHE_DIR
  const key = cacheKey(user)
  const hash = cacheHash(user)
  const files = [
    // modern prismarine-auth layout
    ...CACHE_NAMES.map((name) => path.join(dir, `${hash}_${name}-cache.json`)),
    // older builds / hand-made files
    path.join(dir, `${key}.json`),
    path.join(dir, key),
  ]
  return { dir, key, hash, files }
}

/** true when this cache key already holds a microsoft sign-in. */
function hasCache(user) {
  const { files } = cacheFiles(user)
  return files.some((file) => {
    try {
      return fs.statSync(file).size > 0
    } catch (_) {
      return false
    }
  })
}

function createAuthFlow({ user, forceRefresh = false, onCode } = {}) {
  return new Authflow(
    cacheKey(user),
    config.AUTH_CACHE_DIR,
    {
      flow: 'sisu',
      authTitle: Titles.MinecraftJava,
      deviceType: 'Win32',
      forceRefresh,
    },
    onCode
  )
}

/** try to open a url in the host's default browser. */
function openBrowser(url) {
  const cmds =
    process.platform === 'win32'
      ? [`cmd /c start "" "${url}"`, `start "" "${url}"`]
      : process.platform === 'darwin'
        ? [`open "${url}"`]
        : [`xdg-open "${url}"`];

  const next = (i) => {
    if (i >= cmds.length) return;
    exec(cmds[i], () => next(i + 1));
  };
  next(0);
}

/**
 * One raw `/minecraft/profile` call.
 *
 * prismarine-auth's own `fetchProfile` throws only `"<status> <text> <body>"`,
 * which cannot tell a throttled address (429) from an account with no
 * minecraft entitlement (404). Both bodies say `NOT_FOUND`, so the status
 * code is read here and kept on the error.
 */
async function fetchProfileOnce(token, options = {}) {
  const doFetch = typeof options.fetch === 'function' ? options.fetch : fetch
  const url = options.url || PROFILE_URL
  const res = await doFetch(url, { headers: { Authorization: `Bearer ${token}` } })
  const status = Number(res && res.status) || 0
  if (res && res.ok) {
    const body = typeof res.json === 'function' ? await res.json() : null
    if (body && body.name && body.id) return body
    const err = new Error('the minecraft profile endpoint answered without a profile')
    err.status = status
    throw err
  }
  let detail = ''
  try {
    detail = typeof res.text === 'function' ? String(await res.text()).slice(0, 200) : ''
  } catch (_) { /* the body is only context */ }
  const err = new Error(`minecraft profile request failed: ${status} ${detail}`.trim())
  err.status = status
  throw err
}

/**
 * `/minecraft/profile` with a few spaced attempts instead of one shot.
 *
 * The endpoint throttles per address, so the whole farm shares one
 * allowance: a 429 is retried more often than a timeout or a 5xx. An
 * account that answers 404 really has no Minecraft profile, so it fails at
 * once and is never counted as a rate limit.
 */
async function fetchProfileWithRetry(token, options = {}) {
  const retries = Number.isFinite(Number(options.retries))
    ? Math.max(0, Math.floor(Number(options.retries)))
    : Number.isFinite(Number(config.AUTH_PROFILE_RETRIES))
      ? Math.max(0, Math.floor(Number(config.AUTH_PROFILE_RETRIES)))
      : 4
  const baseMs = Number.isFinite(Number(options.baseMs)) ? Math.max(200, Number(options.baseMs)) : 1500
  const sleepFn = typeof options.sleep === 'function' ? options.sleep : sleep
  const fetchOnce = typeof options.fetchOnce === 'function' ? options.fetchOnce : (tokenValue) => fetchProfileOnce(tokenValue, options)
  let last = null
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchOnce(token)
    } catch (err) {
      last = err
      const status = Number(err && err.status) || 0
      // 404 is the real "this account does not own java edition" answer.
      if (status === 404) {
        const reject = new Error('the minecraft profile endpoint says this account has no minecraft profile')
        reject.status = 404
        reject.code = 'NO_MINECRAFT_PROFILE'
        throw reject
      }
      if (attempt >= retries) break
      const delay = Math.min(20000, baseMs * Math.pow(2, attempt))
      await sleepFn(delay + Math.floor(Math.random() * Math.min(1000, delay)))
    }
  }
  const status = Number(last && last.status) || 0
  const err = new Error(
    status
      ? `the minecraft profile request kept failing (${status}) - mojang did not answer with a profile`
      : 'the minecraft profile request failed - mojang did not answer with a profile'
  )
  err.status = status
  err.code = status === 429 ? 'PROFILE_RATE_LIMITED' : 'PROFILE_UNAVAILABLE'
  err.cause = last
  throw err
}

/** the part of the minecraft profile mineflayer and prismarine-auth need. */
function providerOf(profile) {
  const skins = profile && Array.isArray(profile.skins) ? profile.skins : []
  const skin = skins.find((entry) => entry && entry.state === 'ACTIVE') || skins[0]
  const avatar = skin && skin.url ? String(skin.url) : null
  return { name: profile.name, id: profile.id, skins, avatar }
}

/**
 * Authenticate and return the minecraft profile.
 *
 * @param {object}  [opts]
 * @param {string}  [opts.user]         cache key - one per discord user
 * @param {boolean} [opts.forceRefresh] discard cached tokens and sign in again
 * @param {function}[opts.onCode]       called with {user_code, verification_uri}
 * @param {boolean} [opts.openBrowser]  open the sign-in page on the host
 * @returns {Promise<{username: string, uuid: string, accessToken: string}>}
 */
async function authenticate(opts = {}) {
  const {
    user,
    forceRefresh = false,
    onCode,
    openBrowser: shouldOpen = config.AUTO_OPEN_BROWSER,
  } = opts

  const flow = createAuthFlow({
    user,
    forceRefresh,
    onCode: (response) => {
      if (onCode) {
        try {
          onCode(response)
        } catch (_) { /* a broken callback must not kill the login */ }
      }
      if (shouldOpen) {
        try {
          openBrowser(`http://microsoft.com/link?otc=${response.user_code}`)
        } catch (_) { /* headless hosts */ }
      }
    },
  })

  // Interactive device-code links bypass the gate: a human may take minutes to
  // approve and must not hold up cached-token sign-ins for the farm.
  const runAuth = onCode
    ? (task) => task()
    : (task) => authScheduler.run(task)
  const result = await runWithRateLimitRetry(
    // fetchProfile stays off here: prismarine-auth swallows a failed profile
    // fetch (`catch(e => debug(...))`), which surfaced as "no profile came
    // back" for accounts that do own minecraft. It is fetched below, where the
    // failure is reported as a retryable error instead of a permanent one.
    () => flow.getMinecraftJavaToken({ fetchProfile: false }),
    {
      run: runAuth,
      retries: config.AUTH_RATE_LIMIT_RETRIES,
      baseMs: config.AUTH_RATE_LIMIT_BASE_MS,
      maxMs: config.AUTH_RATE_LIMIT_MAX_MS,
    }
  )

  if (!result || !result.token) {
    const err = new Error('microsoft sign-in finished without a minecraft access token')
    err.code = 'NO_ACCESS_TOKEN'
    throw err
  }

  // The profile lookup runs through the same classifier so a Mojang 429 ends
  // up as a retryable rate limit instead of a dead sign-in.
  const profile = await runWithRateLimitRetry(
    () => fetchProfileWithRetry(result.token),
    { run: runAuth, retries: 2, baseMs: 2000, maxMs: 20000 }
  )

  return {
    username: profile.name,
    uuid: profile.id,
    accessToken: result.token,
    provider: providerOf(profile),
  }
}

/** forget one account's cached tokens (used by /logout and unlinking). */
function clearCache(user) {
  const { files } = cacheFiles(user)
  let removed = 0
  for (const target of files) {
    try {
      const stat = fs.statSync(target)
      if (stat.isDirectory()) fs.rmSync(target, { recursive: true, force: true })
      else fs.unlinkSync(target)
      removed++
    } catch (_) { /* not there */ }
  }
  return removed
}

module.exports = {
  authenticate,
  createAuthFlow,
  openBrowser,
  clearCache,
  cacheKey,
  cacheHash,
  hasCache,
 __test: {
 createAuthScheduler,
 isRateLimitError,
 isExpiredSignIn,
 fetchProfileOnce,
 runWithRateLimitRetry,
 fetchProfileWithRetry,
 providerOf,
 },
}
