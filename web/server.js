'use strict'

/**
 * The website: license-key login plus the dashboard.
 *
 * It runs inside the bot process (`npm start` starts both), so the dashboard
 * talks to the very same SlotManager the Discord panel uses. Nothing is
 * duplicated and nothing is cached: one source of truth is `data/users.json`.
 */

const http = require('http')
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const { SessionStore, hashToken } = require('./sessions')
const { WebAccounts } = require('./accounts')
const { AccountConsole } = require('./console')
const { ActivityLog, normalizeRange } = require('./activity')
const { linkAccount, unlinkAccount, linkState } = require('../accounts')
const macros = require('../macros')
const plans = require('../plans')
const customMacros = require('../custom-macros')
const alertsModule = require('../alerts')
const { DevAccess, StarTracker, DevProxies } = require('../dev')
const devView = require('./dev')
const { CashoutManager, CashoutStore } = require('./cashout')

const PUBLIC_DIR = path.join(__dirname, 'public')
const COOKIE = 'helix_session'
const DEVICE_COOKIE = 'helix_device'
/**
 * The dev dashboard keeps its own cookie.
 *
 * Dev sign-in used to write the customer cookie, which meant opening the dev
 * dashboard replaced the normal session (and the remembered device) with a
 * `dev-N` identity: the customer looked signed in but their accounts vanished.
 * A separate cookie lets both dashboards be open at once and keeps the two
 * identities completely independent.
 */
const DEV_COOKIE = 'helix_dev_session'
const OAUTH_STATE_COOKIE = 'helix_oauth_state'
const PENDING_LOGIN_COOKIE = 'helix_pending_login'
const BODY_LIMIT = 64 * 1024

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
}

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const DISCORD_API = 'https://discord.com/api/v10'

/**
 * Discord OAuth2 started and finished by the AFK site.
 *
 * Discord requires a pre-registered redirect uri and does not allow it to be
 * edited with the bot token. The stable registered target is the landing page
 * (`DISCORD_OAUTH_REDIRECT_URI`, https://helixclient.vercel.app), whose only job
 * is to send visitors on to the current Cloudflare tunnel. Discord returns the
 * one-time `code` there, the landing page forwards it, and this server exchanges
 * it for the verified identity. The login UI itself is always the AFK site.
 */
function createDiscordOAuthClient(config) {
  const enabled = !!(config.DISCORD_APP_ID && config.DISCORD_CLIENT_SECRET)

  return {
    enabled,

    /** the registered callback Discord will accept */
    redirectUri(origin) {
      const fixed = String(config.DISCORD_OAUTH_REDIRECT_URI || '').trim()
      return fixed || `${origin}/auth/callback`
    },

    authorizeUrl({ redirectUri, state }) {
      const params = new URLSearchParams({
        client_id: String(config.DISCORD_APP_ID),
        response_type: 'code',
        scope: 'identify',
        redirect_uri: redirectUri,
        state,
        prompt: 'consent',
      })
      return `https://discord.com/oauth2/authorize?${params.toString()}`
    },

    /** exchange the one-time code for the verified Discord identity */
    async exchangeCode({ code, redirectUri }) {
      if (!enabled) return null
      try {
        const basic = Buffer.from(
          `${config.DISCORD_APP_ID}:${config.DISCORD_CLIENT_SECRET}`,
          'utf8'
        ).toString('base64')
        const response = await fetch(`${DISCORD_API}/oauth2/token`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
          }).toString(),
        })
        if (!response.ok) return null
        const payload = await response.json()
        if (!payload || !payload.access_token) return null
        const me = await fetch(`${DISCORD_API}/users/@me`, {
          headers: { Authorization: `Bearer ${payload.access_token}` },
        })
        if (!me.ok) return null
        const user = await me.json()
        const id = String(user && user.id ? user.id : '')
        if (!/^\d{17,20}$/.test(id)) return null
        return {
          discordId: id,
          name: String(user.global_name || user.username || '').slice(0, 64) || null,
        }
      } catch (error) {
        console.error(`discord code exchange failed: ${error.message}`)
        return null
      }
    },
  }
}

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------
function securityHeaders(res, secure = false) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self'; " +
      "script-src 'self' 'sha256-/x7W7R75k8Roq0WaVRQX9blP4OufE5xbAdzklGxsgpw='; " +
      "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'"
  )
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
}

function json(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  })
  res.end(text)
}

function parseCookies(header) {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const name = part.slice(0, index).trim()
    if (!name) continue
    try {
      out[name] = decodeURIComponent(part.slice(index + 1).trim())
    } catch (_) {
      // a malformed cookie is just an anonymous visitor
    }
  }
  return out
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new ApiError(413, 'That request is too large.'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function readJson(req) {
  const type = String(req.headers['content-type'] || '')
  if (!/^application\/json\b/i.test(type)) {
    throw new ApiError(415, 'Send JSON.')
  }
  const text = await readBody(req)
  if (!text.trim()) return {}
  try {
    const value = JSON.parse(text)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object')
    return value
  } catch (_) {
    throw new ApiError(400, 'Could not read that request.')
  }
}

function clientIp(req, config) {
  if (config && config.WEB_TRUST_PROXY) {
    // cloudflared puts the real visitor address in cf-connecting-ip; when it is
    // absent (another reverse proxy) fall back to the first X-Forwarded-For hop.
    const cloudflare = String(req.headers['cf-connecting-ip'] || '').trim()
    if (cloudflare) return stripAddress(cloudflare)
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
    if (forwarded) return stripAddress(forwarded)
    const real = String(req.headers['x-real-ip'] || '').trim()
    if (real) return stripAddress(real)
  }
  return stripAddress(String(req.socket.remoteAddress || 'unknown'))
}

/** Strip the decorations proxies add, so ::ffff:1.2.3.4 and "1.2.3.4" agree. */
function stripAddress(value) {
  let ip = String(value || '').trim()
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'))
  if (ip.toLowerCase().startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7)
  const zone = ip.indexOf('%')
  if (zone !== -1) ip = ip.slice(0, zone)
  return ip || 'unknown'
}

function seconds(ms) {
  return Math.max(0, Math.floor(ms / 1000))
}

function hashValue(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 32)
}

/**
 * The browser id is created in `assets/device.js` (a random value kept in the
 * browser's local storage) and sent with every API call. It is what identifies
 * this browser; the IP address is never used for that. Anything that is not a
 * hex id is treated as "not sent".
 */
function fingerprintOf(req) {
  const raw = String(req.headers['x-helix-device'] || '').trim().toLowerCase()
  return /^[a-f0-9]{8,64}$/.test(raw) ? raw : null
}

/** Show enough of an address to recognise it, never the whole thing. */
function maskIp(ip) {
  const text = String(ip || '')
  if (text.includes(':')) {
    const parts = text.split(':').filter(Boolean)
    return `${parts.slice(0, 2).join(':')}:…`
  }
  const parts = text.split('.')
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.x.x`
  return text ? 'unknown' : ''
}

// ---------------------------------------------------------------------------
// the server
// ---------------------------------------------------------------------------
/**
 * @param {{store: object, slots: object, config: object, client?: object,
 *          sessions?: SessionStore, publicDir?: string, now?: function,
 *          accounts?: {linkAccount: function, unlinkAccount: function, linkState: function}}} options
 */
function createWebServer(options) {
  const {
    store,
    slots,
    config,
    client = null,
    publicDir = PUBLIC_DIR,
    now = Date.now,
    accounts = { linkAccount, unlinkAccount, linkState },
    oauth = null,
    webAccounts = null,
    alerting = alertsModule,
    egress = null,
    macroRunner = null,
  } = options

  const discordOAuth = oauth || createDiscordOAuthClient(config, now)
  const webAccountsDb =
    webAccounts || new WebAccounts({ file: config.WEB_ACCOUNTS_FILE, now })

  const sessions =
    options.sessions ||
    new SessionStore({
      file: config.WEB_SESSIONS_FILE,
      ttlMs: config.WEB_SESSION_MS,
      deviceTtlMs: config.WEB_DEVICE_MS,
      now,
    })

  const secureCookies =
    config.WEB_SECURE_COOKIES === true || /^https:/i.test(String(config.WEB_BASE_URL || ''))
  /**
   * Last few hundred log/chat lines per account, mirrored from the slot
   * manager. In memory only: the dashboard console is a view, not a log file.
   */
  const accountConsole = options.consoleLog || new AccountConsole({ now })
  accountConsole.attach(slots)
  /**
   * The dashboard's Activity timeline: session starts, reconnects, kicks and
   * the dashboard's own actions, mirrored from the same slots. In memory only.
   */
  const activity = options.activityLog || new ActivityLog({ now })
  activity.attach(slots, activityDescribe)
  /**
   * Static files are served from memory after the first read.
   *
   * Every refresh used to hit `fs.stat` + `fs.readFile`, which run on libuv's
   * four-thread pool. When the bots reconnect, their DNS lookups fill that pool
   * and a page can wait 10-15s for an HTML file that is already in page cache.
   * The public tree is only a few MB, so keep it here and refresh entries in the
   * background. A deploy is visible within a few seconds without a restart.
   */
  const STATIC_CACHE_MAX_BYTES = 4 * 1024 * 1024
  const STATIC_REVALIDATE_MS = 5000
  const staticFiles = new Map()
  const loginAttempts = new Map()
  const linkJobs = new Map()
  const activeLinks = new Map()
  /**
   * Dev dashboard: three permanent keys, the Hugo SMP star ledger and the
   * one-exit-per-account router. `data/dev.json` holds the keys, so deleting
   * it simply issues three new ones.
   */
  // The dev ledger lives next to users.json, so a test store in a temp folder
  // never writes into the real data directory.
  const dataDir =
    store && store.file ? path.dirname(store.file) : path.join(__dirname, '..', 'data')
  const devAccess =
    options.devAccess ||
    new DevAccess({
      store,
      file: config.DEV_FILE || path.join(dataDir, 'dev.json'),
      count: Number(config.DEV_KEYS) || 3,
      now,
    })
  const devStars =
    options.devStars ||
    new StarTracker({
      store,
      slots,
      ids: devAccess.keys.map((entry) => entry.id),
      file: config.DEV_STARS_FILE || path.join(dataDir, 'dev-stars.json'),
      now,
    })
  // Dev accounts have their own authenticated provider pool when configured.
  // Customer accounts keep using the local WARP pool.
  const externalEgress = options.externalEgress || null
  const devEgress = externalEgress || egress
  const devProxies =
    options.devProxies ||
    new DevProxies({ store, egress: devEgress, external: !!externalEgress })
  /**
   * Auto cashout owns the dev sessions while it runs: it suppresses the AFK
   * timer, drives the shop GUI, sends `/tpa`, and returns each account to AFK
   * after the user kills it. The main username is saved next to the other dev
   * data so it survives a restart.
   */
  const cashout =
    options.cashout ||
    new CashoutManager({
      slots,
      store,
      settings: new CashoutStore({
        file: config.DEV_CASHOUT_FILE || path.join(dataDir, 'cashout.json'),
        now,
      }),
      // Starting an account from cashout must also open a shard session, or
      // its stars after `/afk` would count toward daily/lifetime but not the
      // session card. Do not call `beginSessionIfIdle` here: it refuses while
      // the account is already online (the normal cashout case). Only create a
      // session when there is none, so an active counter is never reset.
      onAccountStart: (userId) => {
        const current = devStars.sessionOf(userId)
        if (!current || !current.startedAt) devStars.startSession(userId)
      },
      // A completed full-farm cashout is a new earning cycle: the skellies
      // bought in this run have gone to the main account, so reset the farm's
      // session card instead of carrying the old total into the next cashout.
      // A single-account run must leave the other accounts' totals alone.
      onRunComplete: (userId, result) => {
        if (!result || !result.completed || result.full === false) return
        devStars.startSession(userId)
      },
      now,
    })

  /**
   * Dev accounts type `/afk` on every join and earn stars from the server's own
   * payout line. `attachDevSlots` owns both rules; it is a separate module so
   * they can be tested without a live slot manager.
   */
  devView.attachDevSlots({ slots, store, devAccess, devStars, cashout })

  // Every dev account belongs on its own exit. This runs once at start-up so a
  // reboot cannot leave an account unrouted (and therefore unable to earn), and
  // it restarts the ones that were running before the restart.
  if (options.autoRouteDev !== false) {
    Promise.resolve()
      .then(() =>
        devView.routeDevAccounts({
          store,
          slots,
          proxies: devProxies,
          ids: devAccess.keys.map((entry) => entry.id),
        })
      )
      .catch((err) => console.error('[dev] could not route the dev accounts:', err.message))
  }

  /** per-user cooldown for the "send test" webhook button */
  const alertTests = new Map()
  /** short-lived Discord sign-in state, keyed by the random state value */
  const oauthStates = new Map()
  /** verified Discord identities waiting for the license-key step */
  const pendingLogins = new Map()

  function requestIsSecure(req) {
    if (secureCookies) return true
    if (config.WEB_TRUST_PROXY && /^https$/i.test(String(req.headers['x-forwarded-proto'] || ''))) {
      return true
    }
    return false
  }

  function ipOf(req) {
    return clientIp(req, config)
  }

  // -- auth ---------------------------------------------------------------
  function cookieHeader(token) {
    const parts = [
      `${COOKIE}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${seconds(config.WEB_SESSION_MS || 30 * 24 * 3600_000)}`,
    ]
    if (secureCookies) parts.push('Secure')
    return parts.join('; ')
  }

  function clearCookie() {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookies ? '; Secure' : ''}`
  }

  function deviceCookieHeader(token) {
    const parts = [
      `${DEVICE_COOKIE}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${seconds(config.WEB_DEVICE_MS || 365 * 24 * 3600_000)}`,
    ]
    if (secureCookies) parts.push('Secure')
    return parts.join('; ')
  }

  function clearDeviceCookie() {
    return `${DEVICE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookies ? '; Secure' : ''}`
  }

  /** Same attributes as the customer cookie, but a name of its own. */
  function devCookieHeader(token) {
    const parts = [
      `${DEV_COOKIE}=${encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${seconds(config.WEB_SESSION_MS || 30 * 24 * 3600_000)}`,
    ]
    if (secureCookies) parts.push('Secure')
    return parts.join('; ')
  }

  function clearDevCookie() {
    return `${DEV_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookies ? '; Secure' : ''}`
  }

  // -- Discord login handoff ----------------------------------------------
  function oauthStateTtl() {
    return Math.max(60_000, Number(config.DISCORD_OAUTH_STATE_MS) || 10 * 60 * 1000)
  }

  function oauthCookie(name, value, ttlMs) {
    const parts = [
      `${name}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${seconds(ttlMs)}`,
    ]
    if (secureCookies) parts.push('Secure')
    return parts.join('; ')
  }

  function clearOauthCookie(name) {
    return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookies ? '; Secure' : ''}`
  }

  function pruneOauthMaps(at = now()) {
    const ttl = oauthStateTtl()
    for (const [key, entry] of oauthStates) {
      if (!entry || at - entry.createdAt > ttl) oauthStates.delete(key)
    }
    for (const [key, entry] of pendingLogins) {
      if (!entry || at - entry.createdAt > ttl) pendingLogins.delete(key)
    }
  }

  function handoffSecret() {
    return String(config.DISCORD_OAUTH_HANDOFF_SECRET || config.DISCORD_CLIENT_SECRET || '')
  }

  function handoffSignature(discordId, state) {
    const secret = handoffSecret()
    if (!secret) return ''
    return crypto.createHmac('sha256', secret).update(`${discordId}:${state || ''}`).digest('hex')
  }

  function signatureMatches(expected, received) {
    if (!expected || !received) return false
    const a = Buffer.from(String(expected), 'utf8')
    const b = Buffer.from(String(received), 'utf8')
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  /** the public origin the browser used, so the gateway can come back here */
  function requestOrigin(req) {
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim()
    const proto = forwardedProto || (requestIsSecure(req) ? 'https' : 'http')
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim()
    const host = forwardedHost || req.headers.host || 'localhost'
    return `${proto}://${host}`
  }

  function pendingLogin(req) {
    pruneOauthMaps()
    const token = cookieToken(req, PENDING_LOGIN_COOKIE)
    if (!token) return null
    const entry = pendingLogins.get(token)
    return entry ? { ...entry, token } : null
  }

  /** The newest live key the Discord account claimed, if any. */
  function keyForUser(discordId) {
    const match = store
      .keys()
      .filter((key) => !key.revoked && String(key.claimedBy) === String(discordId))
      .sort((a, b) => (Number(b.claimedAt) || 0) - (Number(a.claimedAt) || 0))[0]
    return match ? match.code : null
  }

  /**
   * Create the session + remembered-device cookies used after a sign-in.
   * Shared by key login and Discord login so both trust the same browser.
   */
  function signInCookies(req, discordId, keyCode, extra = {}) {
    const identity = deviceIdentity(req)
    const { token } = sessions.create(String(discordId), {
      ...(keyCode ? { keyCode } : {}),
      ipHash: identity.ipHash,
      ...(identity.fingerprint ? { fingerprint: identity.fingerprint } : {}),
      ...extra,
    })
    const cookies = [cookieHeader(token)]
    if (identity.fingerprint) {
      const deviceToken =
        cookieToken(req, DEVICE_COOKIE) || crypto.randomBytes(32).toString('base64url')
      sessions.rememberDevice(deviceToken, {
        discordId: String(discordId),
        ...(keyCode ? { keyCode } : {}),
        ipHash: identity.ipHash,
        fingerprint: identity.fingerprint,
      })
      cookies.push(deviceCookieHeader(deviceToken))
    }
    return { cookies, token }
  }

  /**
   * Dev sign-in: a session of its own, with no customer cookie and no
   * remembered device. The dev key must be typed again if its cookie is lost,
   * and a dev sign-in can never disturb the customer dashboard.
   */
  function signInDevCookies(req, identity) {
    const device = deviceIdentity(req)
    const { token } = sessions.create(String(identity.id), {
      keyCode: identity.code,
      dev: true,
      ipHash: device.ipHash,
      ...(device.fingerprint ? { fingerprint: device.fingerprint } : {}),
    })
    return { token, cookies: [devCookieHeader(token)] }
  }

  async function startDiscordLogin(req, res) {
    pruneOauthMaps()
    const state = crypto.randomBytes(32).toString('base64url')
    const redirectUri = discordOAuth.redirectUri(requestOrigin(req))
    oauthStates.set(state, { createdAt: now(), redirectUri })
    const target = discordOAuth.authorizeUrl({ redirectUri, state })
    res.setHeader('Set-Cookie', oauthCookie(OAUTH_STATE_COOKIE, state, oauthStateTtl()))
    res.writeHead(302, { Location: target })
    res.end()
  }

  /** shared ending for both the code exchange and the legacy handoff */
  function completeDiscordLogin(req, res, discordId, name) {
    // Already redeemed a key (or was whitelisted): Discord is the credential,
    // so sign straight in. This is why a returning customer never types the
    // key again after the first redemption. Whitelist + not blacklisted is the
    // same condition the Discord panel uses, so both stay in sync.
    const access = store.accessView(discordId)
    if (access.whitelist.active && !access.blacklist.active) {
      const { cookies } = signInCookies(req, discordId, keyForUser(discordId))
      cookies.push(clearOauthCookie(OAUTH_STATE_COOKIE))
      res.setHeader('Set-Cookie', cookies)
      res.writeHead(302, { Location: '/dashboard' })
      res.end()
      return
    }

    const token = crypto.randomBytes(32).toString('base64url')
    pendingLogins.set(token, { discordId, name: name || null, createdAt: now() })
    res.setHeader('Set-Cookie', [
      oauthCookie(PENDING_LOGIN_COOKIE, token, oauthStateTtl()),
      clearOauthCookie(OAUTH_STATE_COOKIE),
    ])
    res.writeHead(302, { Location: '/login?discord=ok' })
    res.end()
  }

  function discordLoginFailed(res) {
    res.setHeader('Set-Cookie', clearOauthCookie(OAUTH_STATE_COOKIE))
    res.writeHead(302, { Location: '/login?discord=error' })
    res.end()
  }

  async function finishDiscordLogin(req, res, url) {
    pruneOauthMaps()
    const state = String(url.searchParams.get('state') || '')
    const cookieState = cookieToken(req, OAUTH_STATE_COOKIE)
    const entry = state ? oauthStates.get(state) : null
    const stateOk = !!(state && entry && (!cookieState || cookieState === state))

    // Normal path: Discord redirects here with ?code=...&state=...
    const code = String(url.searchParams.get('code') || '')
    if (code) {
      if (!stateOk) return discordLoginFailed(res)
      oauthStates.delete(state)
      const identity = await discordOAuth.exchangeCode({ code, redirectUri: entry.redirectUri })
      if (!identity) return discordLoginFailed(res)
      return completeDiscordLogin(req, res, identity.discordId, identity.name)
    }

    // Legacy handoff: an external page returned ?discord_id=... (+ state/sig).
    const rawId =
      url.searchParams.get('discord_id') ||
      url.searchParams.get('discordId') ||
      url.searchParams.get('user_id') ||
      url.searchParams.get('id') ||
      ''
    const discordId = String(rawId).trim()
    const name = String(
      url.searchParams.get('discord_name') ||
      url.searchParams.get('discordName') ||
      url.searchParams.get('username') ||
      ''
    ).trim()
    const sig = String(url.searchParams.get('sig') || url.searchParams.get('signature') || '')

    const sigOk = !!discordId && signatureMatches(handoffSignature(discordId, state), sig)

    if (!discordId || !/^\d{17,20}$/.test(discordId) || (!stateOk && !sigOk)) {
      return discordLoginFailed(res)
    }

    if (stateOk) oauthStates.delete(state)
    return completeDiscordLogin(req, res, discordId, name.slice(0, 64) || null)
  }

  function cookieToken(req, name) {
    return parseCookies(req.headers.cookie)[name] || null
  }

  function currentSession(req) {
    const token = cookieToken(req, COOKIE)
    if (!token) return null
    const entry = sessions.get(token)
    return entry ? { ...entry, token } : null
  }

  function deviceIdentity(req) {
    return {
      fingerprint: fingerprintOf(req),
      ipHash: hashValue(ipOf(req)),
    }
  }

  function currentDevice(req) {
    const identity = deviceIdentity(req)
    const token = cookieToken(req, DEVICE_COOKIE)
    if (token) {
      const entry = sessions.device(token)
      // The cookie names a saved device, but it still has to be this browser:
      // a copied or stale cookie from another phone must not sign that phone in.
      if (entry && sessions.deviceFit(entry, identity).ok) {
        return { ...entry, token, key: hashToken(token) }
      }
    }

    // No cookie (or a cookie that does not describe this browser): the phone
    // may still have kept its id in local storage. Only that exact id matches.
    if (!identity.fingerprint) return null
    const match = sessions.findDevice(identity.fingerprint)
    return match ? { ...match } : null
  }

  /**
   * The identity the dashboard should use for a session.
   *
   * A web account starts on a synthetic `web-...` id. Redeeming a key no longer
   * binds it to Discord, but legacy accounts bound by an older build still
   * resolve to that Discord id, so their sessions and remembered devices keep
   * working.
   */
  function resolveIdentity(id) {
    const account = webAccountsDb.forIdentity(id)
    return account ? webAccountsDb.identityOf(account) : String(id)
  }

  /**
   * A blacklist ends the session on the spot. A revoked or expired key does
   * not: the browser stays signed in so the dashboard can lock itself and ask
   * for a new license key. Every access check below still reports `ok: false`,
   * so nothing that needs a plan can run while the dashboard is locked.
   */
  function validateSession(session) {
    // A legacy web account may already be bound to a Discord id from an older
    // build. Always follow the current binding so the dashboard and the
    // blacklist use the right identity.
    const discordId = resolveIdentity(session.discordId)
    const access = store.accessView(discordId)
    if (access.blacklist.active) {
      sessions.destroy(session.token)
      throw new ApiError(403, 'That account is blocked from Helix AFK.')
    }
    return { ...session, discordId }
  }

  /**
   * Sign a browser back in from a remembered device.
   *
   * The device is accepted only when this browser presents the exact random id
   * saved for it. The IP is not part of the decision at all: a phone switching
   * between Wi-Fi and mobile data or using a VPN keeps working, while two
   * identical phones on the same Wi-Fi stay two different devices.
   */
  function restoreSession(req, res) {
    const device = currentDevice(req)
    if (!device) return null
    // A remembered device that points at a dev identity must never sign the
    // customer dashboard in. This also heals cookies poisoned by older builds.
    if (devAccess.identityById(device.discordId)) return null
    const identity = deviceIdentity(req)

    // Keep the saved device current (last seen, current address).
    sessions.refreshDevice(device.key || device, identity)

    const { token, entry } = sessions.create(device.discordId, {
      ...(device.keyCode ? { keyCode: device.keyCode } : {}),
      ipHash: identity.ipHash,
      ...(identity.fingerprint ? { fingerprint: identity.fingerprint } : {}),
      remembered: true,
    })
    const cookies = [cookieHeader(token)]

    // Found without a device cookie (cookie cleanup): mint a fresh one so the
    // next visit on this origin is a direct cookie match.
    if (!device.token) {
      const deviceToken = crypto.randomBytes(32).toString('base64url')
      sessions.rememberDevice(deviceToken, {
        discordId: device.discordId,
        keyCode: device.keyCode,
        ipHash: identity.ipHash,
        fingerprint: identity.fingerprint || '',
      })
      cookies.push(deviceCookieHeader(deviceToken))
    }

    res.setHeader('Set-Cookie', cookies)
    return validateSession({ ...entry, token })
  }

  /**
   * The session that belongs to this browser, if any.
   *
   * A session created by one browser must not keep working in another one, even
   * with a copied cookie. Older builds trusted a shared device fingerprint for
   * this, which is how two identical phones could end up in one account; any
   * session whose browser id changed is ended here, so the customer signs in
   * again once and gets a session tied to their own browser.
   */
  function currentBrowserSession(req) {
    const session = currentSession(req)
    if (!session) return null
    // A dev sign-in has its own cookie. Older builds wrote a `dev-N` session
    // into this one, which is what made a customer look signed in with no
    // accounts; ignore it rather than destroying it, the dev tab still uses it.
    if (session.dev === true || devAccess.identityById(session.discordId)) return null
    if (session.fingerprint && String(session.fingerprint) !== String(fingerprintOf(req) || '')) {
      sessions.destroy(session.token)
      return null
    }
    return session
  }

  /** the first thing every /api route does. */
  function requireSession(req, res = null) {
    let session = currentBrowserSession(req)
    if (!session && res) session = restoreSession(req, res)
    if (!session) throw new ApiError(401, 'Please sign in.')
    return validateSession(session)
  }

  /**
   * The dev session, read from its own cookie only.
   *
   * `res` is accepted so the call sites stay unchanged; a dev sign-in is never
   * restored from the customer's remembered device on purpose.
   * @returns {{session: object, identity: {id: string, name: string, code: string}}}
   */
  function devSession(req) {
    const token = cookieToken(req, DEV_COOKIE)
    const entry = token ? sessions.get(token) : null
    if (!entry) throw new ApiError(401, 'Please sign in.')
    if (entry.fingerprint && String(entry.fingerprint) !== String(fingerprintOf(req) || '')) {
      sessions.destroy(token)
      throw new ApiError(401, 'Please sign in.')
    }
    const identity = devAccess.identityById(entry.discordId)
    const byKey = entry.keyCode ? devAccess.identityOf(entry.keyCode) : null
    if (!identity || !byKey || byKey.id !== identity.id) {
      throw new ApiError(403, 'That key does not have dev access.')
    }
    if (store.accessView(identity.id).blacklist.active) {
      throw new ApiError(403, 'That account is blocked from Helix AFK.')
    }
    return { session: { ...entry, token }, identity }
  }

  function forgetCurrentDevice(req, discordId = null) {
    let removed = false
    const token = cookieToken(req, DEVICE_COOKIE)
    if (token && sessions.forgetDevice(token)) removed = true
    // no cookie (cookie cleanup), or a second entry for the same browser:
    // forget every entry with this exact id, so a forgotten device stays gone.
    const identity = deviceIdentity(req)
    if (identity.fingerprint) {
      if (sessions.forgetDeviceByFingerprint(identity.fingerprint, discordId)) {
        removed = true
      }
    }
    return removed
  }

  function deviceView(req) {
    const device = currentDevice(req)
    if (!device) return { remembered: false }
    return {
      remembered: true,
      fingerprint: device.fingerprint
        ? `${device.fingerprint.slice(0, 6)}…${device.fingerprint.slice(-4)}`
        : null,
      ip: maskIp(ipOf(req)),
      createdAt: device.createdAt,
      lastSeen: device.lastSeen,
    }
  }

  function checkOrigin(req) {
    const origin = req.headers.origin
    if (!origin) return // curl, tests, same-origin form-less calls
    let allowed
    try {
      allowed = new URL(config.WEB_BASE_URL || `http://${req.headers.host}`).origin
    } catch (_) {
      allowed = `http://${req.headers.host}`
    }
    let got
    try {
      got = new URL(origin).origin
    } catch (_) {
      throw new ApiError(403, 'Bad origin.')
    }
    // browsers always send the Host they are talking to, so accept either the
    // configured public origin or the origin of this very request
    const requestOrigin = `http://${req.headers.host}`
    const requestSecureOrigin = `https://${req.headers.host}`
    if (got !== allowed && got !== requestOrigin && got !== requestSecureOrigin) {
      throw new ApiError(403, 'Bad origin.')
    }
  }

  function rateLimited(ip) {
    const windowMs = Number(config.WEB_LOGIN_WINDOW_MS) || 15 * 60 * 1000
    const max = Number(config.WEB_LOGIN_MAX_ATTEMPTS) || 10
    const entry = loginAttempts.get(ip)
    const stamp = now()
    if (!entry || entry.resetAt <= stamp) {
      // opportunistically drop stale entries so a long-running site never
      // accumulates one map entry per address that ever tried to sign in.
      for (const [key, value] of loginAttempts) {
        if (value.resetAt <= stamp) loginAttempts.delete(key)
      }
      loginAttempts.set(ip, { count: 0, resetAt: stamp + windowMs })
      return false
    }
    return entry.count >= max
  }

  function noteAttempt(ip, ok) {
    const windowMs = Number(config.WEB_LOGIN_WINDOW_MS) || 15 * 60 * 1000
    const entry = loginAttempts.get(ip) || { count: 0, resetAt: now() + windowMs }
    if (ok) loginAttempts.delete(ip)
    else {
      entry.count++
      loginAttempts.set(ip, entry)
    }
  }

  /**
   * A key signs in its Discord account. Keys no longer have to be linked up
   * front: an unbound key is claimed by the Discord identity that the login
   * gateway verified, so the first sign-in also starts its slot time. Legacy
   * keys that were already linked (or already used) keep working exactly as
   * before, which is why existing customers never have to sign in again.
   */
  function loginWithKey(rawKey, ip, identity = null) {
    if (rateLimited(ip)) {
      throw new ApiError(429, 'Too many attempts. Try again in a few minutes.')
    }

    const key = store.key(rawKey)
    const fail = (status, message) => {
      noteAttempt(ip, false)
      throw new ApiError(status, message)
    }

    if (!key) return fail(401, 'That license key is not valid.')
    if (key.revoked) return fail(401, 'That license key was revoked.')

    const verified =
      identity && identity.discordId && /^\d{17,20}$/.test(String(identity.discordId))
        ? String(identity.discordId)
        : null
    // ownerId was set by an older /key create, claimedBy by an earlier sign-in.
    const owner = store.keyOwner(key.code)

    let discordId
    if (verified) {
      if (owner && String(owner) !== verified) {
        return fail(401, 'That license key is already used by another account.')
      }
      discordId = verified
    } else {
      // Key-only sign-in still works for keys that are already linked, so a
      // known browser or an existing customer is never forced through Discord.
      if (!owner) {
        return fail(409, 'Sign in with Discord first, then enter your license key.')
      }
      discordId = String(owner)
    }

    if (key.claimedBy && String(key.claimedBy) !== discordId) {
      return fail(401, 'That license key is already used by another account.')
    }

    const access = store.accessView(discordId)
    if (access.blacklist.active) return fail(403, 'That account is blocked from Helix AFK.')

    if (!key.claimedBy) {
      const claimed = store.claimKey(key.code, discordId, { now: now() })
      if (!claimed.ok) return fail(400, claimed.reason || 'That key could not be activated.')
    }

    noteAttempt(ip, true)
    return { key, discordId }
  }

  /**
   * Redeem a license key for the signed-in web account.
   *
   * - The key is claimed by the account's current identity (normally its
   *   synthetic `web-...` id). Redeeming never links it to Discord.
   * - A key that is already used by somebody else is refused.
   * - A legacy key that carries an ownerId from an older build is treated like
   *   any other key: whoever enters the code first claims it.
   */
  function redeemKey(session, rawCode) {
    const code = String(rawCode === null || rawCode === undefined ? '' : rawCode).trim()
    if (!code) throw new ApiError(400, 'Enter your license key.')

    const key = store.key(code)
    if (!key) throw new ApiError(401, 'That license key is not valid.')
    if (key.revoked) throw new ApiError(401, 'That license key was revoked.')

    // A username/password account always keeps its own identity. Redeeming a
    // key never links it to a Discord account, even when the key was created
    // by an older build that pre-linked one.
    const identity = resolveIdentity(session.discordId)

    if (key.claimedBy) {
      if (String(key.claimedBy) === identity) {
        throw new ApiError(409, 'You already redeemed that key.')
      }
      throw new ApiError(409, 'That license key is already used by another account.')
    }

    const access = store.accessView(identity)
    if (access.blacklist.active) {
      throw new ApiError(403, 'That account is blocked from Helix AFK.')
    }

    const claimed = store.claimKey(key.code, identity, { now: now() })
    if (!claimed.ok) {
      throw new ApiError(400, claimed.reason || 'That key could not be activated.')
    }

    return { key, identity }
  }

  // -- dashboard data -----------------------------------------------------
  function accountView(discordId, account) {
    const session = slots.accountSession(discordId, account.authKey)
    const stats = account.stats || {}
    const onlineSince = session ? Number(session.onlineSince) || 0 : 0
    const live = onlineSince ? now() - onlineSince : 0
    const state = session ? session.state() : account.autostart ? 'queued' : 'offline'
    const accountSettings =
      typeof store.accountSettings === 'function'
        ? store.accountSettings(discordId, account.authKey)
        : store.settings(discordId)
    const proxySetting = account.proxy || {}
    const proxyIndex =
      proxySetting.egress === null || proxySetting.egress === undefined
        ? null
        : Number(proxySetting.egress)
    // A plan change (or a revoked/expired key) can leave an older route behind.
    // Treat it as direct instead of showing a proxy the customer may not use.
    // Bedrock uses UDP, which the TCP exits cannot carry, so it is direct too.
    const proxyEnabled =
      accountSettings.edition !== 'bedrock' &&
      !!proxySetting.enabled &&
      proxyIndex !== null &&
      proxyAllowedFor(discordId, proxyIndex)
    const proxyEntry =
      egress && typeof egress.entry === 'function' && proxyEnabled
        ? egress.entry(proxyIndex)
        : null
    const edition = accountSettings.edition === 'bedrock' ? 'bedrock' : 'java'
    const children =
      !account.parentAuthKey && typeof store.bedrockChildren === 'function'
        ? store.bedrockChildren(discordId, account.authKey)
        : []
    return {
      authKey: account.authKey,
      username: account.username || null,
      label: account.label || null,
      settings: accountSettings,
      edition,
      // Bedrock sub-accounts point at the Java account they were created from.
      parentAuthKey: account.parentAuthKey || null,
      bedrockChildKey: children.length ? children[0].authKey : null,
      customServer: !!account.server,
      state,
      reason: session ? session.lastReason || null : null,
      online: !!(session && session.online),
      desired: !!(session && (session.desired || session.standby)),
      autostart: !!account.autostart,
      onlineSince,
      onlineMs: (Number(stats.totalOnlineMs) || 0) + Math.max(0, live),
      balance: stats.lastBalance === undefined ? null : stats.lastBalance,
      balanceAt: stats.lastBalanceAt || null,
      macros: { ...macros.blankMacros(), ...(account.macros || {}) },
      // routing: direct or one of the local proxy exits allowed by the plan
      proxy: {
        enabled: proxyEnabled,
        egress: proxyEnabled ? proxyIndex : null,
        port: proxyEntry ? proxyEntry.port : null,
        exitIp: proxyEnabled ? proxySetting.exitIp || null : null,
        checkedAt: proxyEnabled ? proxySetting.checkedAt || null : null,
        available: !!(egress && typeof egress.available === 'function' && egress.available()),
        running: !!(
          egress &&
          proxyEntry &&
          typeof egress.isRunning === 'function' &&
          egress.isRunning(proxyIndex)
        ),
      },
      stats: {
        sessionsStarted: Number(stats.sessionsStarted) || 0,
        reconnects: Number(stats.reconnects) || 0,
        totalOnlineMs: Number(stats.totalOnlineMs) || 0,
        lastKick: stats.lastKick || null,
        lastKickAt: stats.lastKickAt || null,
      },
      linkedAt: account.linkedAt || null,
    }
  }

  /** Resolve the Discord profile for the header, without failing the dashboard. */
  async function discordProfile(discordId, fallbackName = null) {
    const id = String(discordId)
    const fallback = {
      id,
      username: fallbackName ? String(fallbackName) : null,
      displayName: fallbackName ? String(fallbackName) : null,
    }
    if (!client || !client.users) return fallback
    const cached = client.users.cache?.get?.(id) || null
    if (cached) {
      return {
        id,
        username: cached.username || fallback.username,
        displayName: cached.globalName || cached.username || fallback.displayName,
      }
    }
    if (typeof client.users.fetch === 'function' && client.isReady?.() !== false) {
      try {
        const user = await client.users.fetch(id)
        if (user) {
          return {
            id,
            username: user.username || fallback.username,
            displayName: user.globalName || user.username || fallback.displayName,
          }
        }
      } catch (_) {
        /* Discord may be reconnecting; the id is enough to sign in. */
      }
    }
    return fallback
  }

  /** The full local proxy pool: one entry per egress. */
  function proxyView() {
    if (!egress || typeof egress.status !== 'function') return []
    return egress.status().map((entry) => ({
      index: entry.index,
      label: `Proxy ${entry.index + 1}`,
      port: entry.port,
      exitIp: entry.exitIp || null,
      running: !!entry.running,
      checkedAt: entry.checkedAt || null,
    }))
  }

  /** How many exits this identity may use (owner = unlimited, else plan). */
  function proxyLimitFor(discordId) {
    if (typeof slots.proxyLimit === 'function') return slots.proxyLimit(discordId)
    return slots.isOwner(discordId) ? Infinity : 0
  }

  /** exits already reserved by this identity, lowest index first. */
  function proxyClaimsFor(discordId) {
    return typeof store.proxyClaimsFor === 'function' ? store.proxyClaimsFor(discordId) : []
  }

  /** the identity that reserved one exit, or null when the exit is free. */
  function proxyOwnerOf(index) {
    return typeof store.proxyOwner === 'function' ? store.proxyOwner(index) : null
  }

  /**
   * True when this identity may route through one exit. An exit reserved by
   * another customer is never usable, even when it sits inside this plan's
   * numeric range: two customers must never share one public IP.
   *
   * Owners no longer get the free pool automatically. They can only use an
   * exit they generated themselves, which is what keeps the "generate a proxy"
   * button meaningful and stops the owner from occupying a customer's exit.
   */
  function proxyAllowedFor(discordId, index) {
    const value = Number(index)
    if (!Number.isInteger(value) || value < 0) return false
    const id = String(discordId)
    const owner = proxyOwnerOf(value)
    if (owner && owner !== id) return false
    if (slots.isOwner(id)) return owner === id
    if (typeof slots.proxyAllowed === 'function') return slots.proxyAllowed(id, value)
    return false
  }

  /** exits this identity owns plus the still-free ones, capped by its plan. */
  function proxyPool(discordId) {
    const all = proxyView()
    const id = String(discordId)
    const owned = new Set(proxyClaimsFor(id))
    // Owner: only the exits generated/claimed for them, never the free pool.
    // Standard customers: owned exits plus still-free ones inside the plan.
    if (slots.isOwner(id)) {
      return all.filter((entry) => owned.has(entry.index)).sort((a, b) => a.index - b.index)
    }
    const usable = all.filter((entry) => {
      const owner = proxyOwnerOf(entry.index)
      return !owner || owner === id
    })
    const limit = proxyLimitFor(id)
    if (limit === Infinity) return usable
    const count = Math.max(0, Math.floor(Number(limit) || 0))
    if (!count) return []
    if (usable.length <= count) return usable
    // Always keep the exits this customer already owns in their list.
    const mine = usable.filter((entry) => owned.has(entry.index))
    const rest = usable.filter((entry) => !owned.has(entry.index))
    return [...mine, ...rest].slice(0, count).sort((a, b) => a.index - b.index)
  }

  /** Reserve an exit for this identity; false when somebody else owns it. */
  function claimProxy(discordId, index) {
    if (typeof store.claimProxy !== 'function') return true
    return !!store.claimProxy(index, discordId).ok
  }

  /** Drop a reservation once no account of this identity uses that exit. */
  function releaseUnusedProxy(discordId, index) {
    const value = Number(index)
    if (!Number.isInteger(value) || value < 0) return false
    if (typeof store.releaseProxy !== 'function') return false
    // Owner exits are generated on purpose and must stay ready even while no
    // account is routed through them (or after an account is unlinked).
    if (slots.isOwner(discordId)) return false
    const used = store.accounts(discordId).some((account) => {
      const setting = account.proxy || {}
      return setting.enabled && Number(setting.egress) === value
    })
    if (used) return false
    return store.releaseProxy(value, discordId)
  }

  /**
   * Keep the reservations in step with the accounts this identity really
   * routes. Runs on every dashboard load so an exit never ends up with two
   * owners and every routed account keeps a distinct public address.
   */
  function reconcileProxyClaims(discordId) {
    const id = String(discordId)
    const limit = proxyLimitFor(id)
    if (limit === 0) {
      if (typeof store.releaseProxies === 'function') store.releaseProxies(id)
      return
    }
    const used = new Set()
    const cap = limit === Infinity ? Infinity : Math.max(0, Math.floor(Number(limit) || 0))
    for (const account of store.accounts(id)) {
      const setting = account.proxy || {}
      if (
        setting.enabled !== true ||
        setting.egress === null ||
        setting.egress === undefined
      ) {
        continue
      }
      // Provider-pool (dev) routes have their own index space and never use
      // the local claim table. Checking them against it switched dev accounts
      // to direct whenever a customer held the local exit with the same number.
      if (setting.external === true) continue
      const index = Number(setting.egress)
      if (!Number.isInteger(index)) continue
      const owner = proxyOwnerOf(index)
      const allowed = (!owner || owner === id) && proxyAllowedFor(id, index)
      // A downgraded plan may leave more routed accounts behind than exits.
      // Keep the first ones it still pays for and send the rest direct.
      if (!allowed || (!used.has(index) && used.size >= cap)) {
        // Older data could route two customers through one exit, or keep a
        // proxy a downgraded plan no longer pays for. Direct is always safe.
        store.setAccountProxy(id, account.authKey, {
          enabled: false,
          egress: null,
          exitIp: null,
          checkedAt: null,
        })
        continue
      }
      if (claimProxy(id, index)) used.add(index)
    }
    // Drop reservations this identity no longer uses and any leftover from a
    // previous build that point outside the current pool.
    const ownerAccount = slots.isOwner(id)
    const size = proxyView().length
    for (const index of proxyClaimsFor(id)) {
      if (index >= size) {
        if (typeof store.releaseProxy === 'function') store.releaseProxy(index, id)
        continue
      }
      if (used.has(index)) continue
      // An owner-generated exit is a standing resource, not tied to one
      // account. Keep it across reloads and restarts.
      if (ownerAccount) continue
      releaseUnusedProxy(id, index)
    }
  }

  /** Least-used egress inside this identity's allowance. */
  function pickAllowedEgress(discordId, usage = {}) {
    const pool = proxyPool(discordId)
    let best = pool.length ? pool[0].index : null
    let bestCount = Infinity
    for (const entry of pool) {
      const count = Number(usage[entry.index]) || 0
      if (count < bestCount) {
        best = entry.index
        bestCount = count
      }
    }
    return best
  }

  /** Display name and current route for the activity timeline. */
  function activityDescribe(userId, authKey) {
    let account = null
    try {
      account = store.account(userId, authKey)
    } catch (_) {
      account = null
    }
    const name =
      (account && (account.label || account.username)) ||
      String(authKey || '').slice(0, 8) ||
      'Account'
    const setting = (account && account.proxy) || {}
    const index = Number(setting.egress)
    const routed =
      setting.enabled && Number.isInteger(index) && proxyAllowedFor(userId, index)
    const route = routed ? `Proxy ${index + 1}` : 'Direct'
    return { name, route }
  }

  /** Append one dashboard event, never letting a feed failure break a route. */
  function logActivity(userId, event) {
    try {
      return activity.push(userId, event)
    } catch (_) {
      return null
    }
  }

  /** Plan shape for the browser. `null` for macros/proxies means unlimited. */
  function planView(definition) {
    if (!definition) return null
    return {
      id: definition.id,
      label: definition.label,
      accounts: definition.accounts,
      macros: definition.macros === Infinity ? null : definition.macros,
      proxies: definition.proxies === Infinity ? null : definition.proxies,
      fullDashboard: definition.fullDashboard === true,
      legacy: definition.legacy === true,
    }
  }

  /** Custom macros this identity may save: Infinity for owners and legacy. */
  function macroLimitFor(id) {
    if (slots.isOwner(id)) return Infinity
    const plan = store.accessView(id).plan
    return plan ? plan.macros : 0
  }

  async function meView(discordId, session) {
    const access = slots.access(discordId)
    const owner = slots.isOwner(discordId)
    const view = store.accessView(discordId)
    const macroLimit = owner ? Infinity : view.plan ? view.plan.macros : 0
    // Keep this identity's proxy reservations truthful before showing the pool.
    if (access.ok) reconcileProxyClaims(discordId)
    else if (typeof store.releaseProxies === 'function') store.releaseProxies(discordId)
    // A locked web account must not create a users.json entry just by looking
    // at its empty dashboard; preview() never writes.
    const preview = access.ok ? null : store.preview(discordId)
    const accountsList = access.ok ? store.accounts(discordId) : []
    const summary = slots.summary(now())
    // Revoked and expired keys never show up in the dashboard or the license
    // modal, even when an old grant is still present in users.json.
    const visibleGrants = view.whitelist.grants.filter(
      (grant) => grant.active && (!grant.code || !(store.key(grant.code) || {}).revoked)
    )
    const activeKeyGrants = visibleGrants.filter((grant) => grant.code)
    let keyEntry = null
    if (access.ok && activeKeyGrants.length) {
      const sessionKey = session && session.keyCode ? store.key(session.keyCode) : null
      // If the session's key was the one that expired or was revoked, show the
      // key that is still paying for the account instead of the dead one.
      keyEntry =
        sessionKey &&
        !sessionKey.revoked &&
        activeKeyGrants.some((grant) => grant.code === sessionKey.code)
          ? sessionKey
          : store.key(activeKeyGrants[activeKeyGrants.length - 1].code)
    }
    const webAccount = webAccountsDb.forIdentity(discordId)
    const discordUser = webAccount
      ? {
          id: String(discordId),
          username: webAccount.username,
          displayName: webAccount.username,
        }
      : await discordProfile(discordId, keyEntry && keyEntry.ownerName)

    return {
      user: {
        discordId: String(discordId),
        username: discordUser.username || null,
        displayName: discordUser.displayName || discordUser.username || null,
        webUsername: webAccount ? webAccount.username : null,
        linked: !!(webAccount && webAccount.linkedId),
        owner,
      },
      access: {
        ok: !!access.ok,
        reason: access.reason,
        allowed: Number(access.allowed) || 0,
        plan: planView(view.plan),
        whitelist: view.whitelist.entry
          ? {
              expiresAt: view.whitelist.expiresAt ?? null,
              accounts: view.whitelist.accounts,
              note: view.whitelist.entry.note || null,
              active: view.whitelist.active,
              grants: visibleGrants.map((grant) => ({
                code: grant.code,
                masked: grant.code
                  ? `${grant.code.slice(0, 4)}-****-${grant.code.slice(-4)}`
                  : null,
                accounts: grant.accounts,
                plan: grant.plan || null,
                planLabel: grant.plan ? plans.label(grant.plan) : 'Full access',
                addedAt: grant.addedAt,
                expiresAt: grant.expiresAt ?? null,
                note: grant.note || null,
                active: grant.active,
              })),
            }
          : null,
        blacklist: view.blacklist.active
          ? { expiresAt: view.blacklist.entry?.expiresAt ?? null, reason: view.blacklist.entry?.reason || null }
          : null,
      },
      key: keyEntry
        ? {
            code: keyEntry.code,
            masked: `${keyEntry.code.slice(0, 4)}-****-${keyEntry.code.slice(-4)}`,
            durationMs: keyEntry.durationMs,
            accounts: keyEntry.accounts,
            plan: keyEntry.plan || null,
            planLabel: keyEntry.plan ? plans.label(keyEntry.plan) : 'Full access',
            note: keyEntry.note || null,
            createdAt: keyEntry.createdAt,
            claimedAt: keyEntry.claimedAt,
            revoked: !!keyEntry.revoked,
          }
        : null,
      settings: access.ok ? store.settings(discordId) : preview.settings,
      accounts: access.ok ? accountsList.map((account) => accountView(discordId, account)) : [],
      // Owner = the whole pool. Standard = none. Advanced/Pro/Business and a
      // stacked key set see the exits their plan pays for. A locked dashboard
      // sees none of them.
      proxies: access.ok ? proxyPool(discordId) : [],
      limits: {
        maxSlots: slots.maxSlots,
        maxAccounts: slots.maxAccounts,
        slotsOnline: summary.online,
        slotsRunning: summary.running,
        accountsLinked: accountsList.length,
        // null = unlimited (owners, Business, legacy full-access grants)
        macroLimit: macroLimit === Infinity ? null : macroLimit,
        plan: view.plan ? view.plan.id : null,
      },
      macros: macros.ALL_TOGGLES.map((macro) => ({
        key: macro.key,
        label: macro.label,
        summary: macro.summary || macro.description || null,
        kind: macro.kind || null,
      })),
      site: {
        name: config.WEB_SITE_NAME || 'Helix AFK',
        injectorUrl: config.WEB_INJECTOR_URL || '',
        injectorLabel: config.WEB_INJECTOR_LABEL || 'Latest release',
        discordUrl: config.WEB_DISCORD_URL || '',
        baseUrl: config.WEB_BASE_URL || '',
        chatMaxLength: Math.max(1, Number(config.CHAT_RELAY_MAX_LENGTH) || 240),
      },
    }
  }

  /** Every dashboard refresh returns this, so the device chip is always real. */
  async function mePayload(req, discordId, session) {
    return {
      ok: true,
      ...(await meView(discordId, session)),
      device: deviceView(req),
    }
  }

  function ownAccount(discordId, authKey) {
    const account = store.account(discordId, authKey)
    if (!account) throw new ApiError(404, 'That account is not linked to you.')
    return account
  }

  /** make sure the account exists and belongs to the logged-in user. */
  function accountRoute(discordId, rawKey, action) {
    const authKey = decodeURIComponent(rawKey || '')
    const account = ownAccount(discordId, authKey)
    return action(account)
  }

  /** restart a live session so a changed setting takes effect immediately. */
  function restartLiveAccount(discordId, authKey) {
    const live = slots.accountSession(discordId, authKey)
    if (!live || (!live.desired && !live.standby)) return false
    live.stop()
    slots.startAccount(discordId, authKey)
    return true
  }

  // -- settings -----------------------------------------------------------
  function saveSettings(discordId, patch) {
    const before = store.settings(discordId)
    let settings
    try {
      settings = store.updateSettings(discordId, patch)
    } catch (err) {
      throw new ApiError(400, err.message)
    }

    const reconnect =
      String(before.host) !== String(settings.host) ||
      String(before.port) !== String(settings.port) ||
      String(before.version) !== String(settings.version) ||
      String(before.edition) !== String(settings.edition) ||
      !!before.bedrockOffline !== !!settings.bedrockOffline

    if (reconnect) {
      for (const session of slots
        .sessionsFor(discordId)
        .filter((entry) => entry.desired || entry.standby)) {
        const key = session.accountKey
        session.stop()
        slots.startAccount(discordId, key)
      }
    }
    return settings
  }

  // -- account linking ----------------------------------------------------
  function startLink(discordId, hooks = {}) {
    const owner = String(discordId)

    // A pending job from a modal the user closed keeps its old device code for
    // up to 20 minutes. Reusing it is how "connect another account" ended up
    // approving the previous account again, so drop it and issue a fresh code.
    const runningId = activeLinks.get(owner)
    if (runningId) {
      const running = linkJobs.get(runningId)
      if (running && running.state === 'pending') {
        running.cancelled = true
        running.state = 'error'
        running.error = 'The sign-in was replaced by a new attempt.'
        linkJobs.delete(runningId)
      }
      activeLinks.delete(owner)
    }

    const state = accounts.linkState(store, slots, discordId)
    if (!state.access.ok) throw new ApiError(403, state.access.reason)
    if (state.full) {
      const rootCount = Array.isArray(state.roots) ? state.roots.length : state.linked.length
      throw new ApiError(400, `You already have ${rootCount} of ${state.allowed} accounts linked.`)
    }

    const id = crypto.randomUUID()
    const job = {
      id,
      state: 'pending',
      cancelled: false,
      code: null,
      result: null,
      error: null,
      createdAt: now(),
      userId: owner,
    }
    linkJobs.set(id, job)
    activeLinks.set(owner, id)

    const finish = () => {
      if (activeLinks.get(owner) === id) activeLinks.delete(owner)
    }

    accounts
      .linkAccount({
        store,
        slots,
        userId: owner,
        // A re-auth refreshes one existing account even when the account limit
        // is full, and refuses a sign-in into a different Microsoft account.
        ...(hooks.reAuthKey ? { reAuthKey: hooks.reAuthKey } : {}),
        ...(hooks.expectedUsername ? { expectedUsername: hooks.expectedUsername } : {}),
        isCancelled: () => job.cancelled,
        onCode: (response) => {
          const uri = response.verification_uri || 'https://www.microsoft.com/link'
          const complete =
            response.verification_uri_complete ||
            `${uri}${String(uri).includes('?') ? '&' : '?'}otc=${encodeURIComponent(response.user_code || '')}`
          job.code = {
            userCode: response.user_code,
            verificationUri: uri,
            // One click on the dashboard opens Microsoft with the code already
            // filled in, so nothing has to be copied by hand.
            verificationUriComplete: complete,
            expiresIn: response.expires_in || null,
          }
        },
      })
      .then(async (result) => {
        if (job.cancelled) {
          job.state = 'error'
          job.error = 'The sign-in was cancelled.'
          finish()
          return
        }
        if (result && result.ok) {
          job.result = {
            username: result.account?.username || result.profile?.username || null,
            added: result.added !== false,
          }
          if (job.result.username) job.result.label = result.account?.label || null
          if (typeof hooks.onLinked === 'function' && result.account) {
            // The dev dashboard routes the new account through its own exit and
            // starts it before reporting success, so a fresh account is already
            // earning stars when the dialog closes.
            job.state = 'preparing'
            try {
              job.result.setup = await hooks.onLinked(result.account)
            } catch (err) {
              job.result.setup = { ok: false, reason: err.message }
            }
          }
          job.state = 'done'
          const name = result.account?.label || job.result.username
          if (name) {
            logActivity(owner, {
              kind: 'account',
              title: result.added === false ? 'Account already linked' : 'Account linked',
              detail:
                result.added === false
                  ? `${name} signed in again - it was already on your dashboard`
                  : `${name} added to your dashboard`,
              account: name,
            })
          }
        } else {
          job.state = 'error'
          job.error = (result && result.reason) || 'Could not link that account.'
        }
        finish()
      })
      .catch((err) => {
        if (job.cancelled) {
          job.state = 'error'
          job.error = 'The sign-in was cancelled.'
          finish()
          return
        }
        job.state = 'error'
        job.error = err.message || 'Could not link that account.'
        finish()
      })

    // a device code is only valid for ~15 minutes; drop the job after that
    const timer = setTimeout(() => {
      if (job.state === 'pending') {
        job.state = 'error'
        job.error = 'The sign-in code expired. Try again.'
      }
      linkJobs.delete(id)
      finish()
    }, 20 * 60 * 1000)
    if (typeof timer.unref === 'function') timer.unref()

    return job
  }

  function linkStatus(discordId, id) {
    const job = linkJobs.get(String(id))
    if (!job || job.userId !== String(discordId)) throw new ApiError(404, 'That sign-in is gone.')
    return {
      id: job.id,
      state: job.state,
      code: job.code,
      error: job.error,
      account: job.result,
    }
  }

  /**
   * Give up on a sign-in the user closed. The microsoft request itself cannot
   * be aborted, so the job is marked cancelled and linkAccount refuses to add
   * anything when it finally returns.
   */
  function cancelLink(discordId, id) {
    const key = String(id)
    const job = linkJobs.get(key)
    if (!job || job.userId !== String(discordId)) throw new ApiError(404, 'That sign-in is gone.')
    job.cancelled = true
    job.state = 'error'
    job.error = 'The sign-in was cancelled.'
    linkJobs.delete(key)
    if (activeLinks.get(String(discordId)) === key) activeLinks.delete(String(discordId))
    return { id: key, cancelled: true }
  }

  // -- routing ------------------------------------------------------------
  async function handleApi(req, res, url) {
    checkOrigin(req)
    const route = `${req.method} ${url.pathname}`

    if (route === 'GET /api/health') {
      const memory = process.memoryUsage()
      return json(res, 200, {
        ok: true,
        time: new Date(now()).toISOString(),
        // A monitor can spot a restart loop (uptime keeps resetting) or a
        // slow leak (rss keeps climbing) without reading the tunnel logs.
        uptime: Math.round(process.uptime()),
        rss: Math.round(Number(memory.rss || 0) / 1024 / 1024),
      })
    }

    if (route === 'GET /api/auth/pending') {
      const pending = pendingLogin(req)
      return json(res, 200, {
        ok: !!pending,
        oauthConfigured: discordOAuth.enabled,
        discord: pending ? await discordProfile(pending.discordId, pending.name) : null,
      })
    }

    if (route === 'POST /api/login') {
      const body = await readJson(req)
      // Legacy key sign-in, kept for existing bookmarks and old clients.
      if (body.key !== undefined) {
        const key = String(body.key || '').trim()
        if (!key) throw new ApiError(400, 'Enter your license key.')
        const pending = pendingLogin(req)
        const result = loginWithKey(key, ipOf(req), pending)
        const identity = deviceIdentity(req)
        const { cookies } = signInCookies(req, result.discordId, result.key.code)
        if (pending) {
          pendingLogins.delete(pending.token)
          cookies.push(clearOauthCookie(PENDING_LOGIN_COOKIE))
        }
        res.setHeader('Set-Cookie', cookies)
        return json(res, 200, {
          ok: true,
          redirect: '/dashboard',
          remembered: !!identity.fingerprint,
          user: await discordProfile(result.discordId, result.key.ownerName),
        })
      }

      const ip = ipOf(req)
      if (rateLimited(ip)) {
        throw new ApiError(429, 'Too many attempts. Try again in a few minutes.')
      }
      const username = String(body.username || '').trim()
      const password = String(body.password || '')
      if (!username || !password) {
        throw new ApiError(400, 'Enter your username and password.')
      }
      const account = webAccountsDb.verify(username, password)
      if (!account) {
        noteAttempt(ip, false)
        throw new ApiError(401, 'Invalid username or password.')
      }
      noteAttempt(ip, true)
      const identity = webAccountsDb.identityOf(account)
      const { cookies } = signInCookies(req, identity, null)
      res.setHeader('Set-Cookie', cookies)
      return json(res, 200, {
        ok: true,
        redirect: '/dashboard',
        user: { username: account.username, displayName: account.username },
      })
    }

    // Dev dashboard sign-in. Only the three keys in `data/dev.json` work here,
    // and a dev key never lands on the customer dashboard.
    if (route === 'POST /api/dev/login') {
      const body = await readJson(req)
      const ip = ipOf(req)
      if (rateLimited(ip)) {
        throw new ApiError(429, 'Too many attempts. Try again in a few minutes.')
      }
      const typed = String(body.key || '').trim()
      if (!typed) throw new ApiError(400, 'Enter your dev key.')
      const identity = devAccess.login(typed)
      if (!identity) {
        noteAttempt(ip, false)
        throw new ApiError(401, 'That key does not have dev access.')
      }
      noteAttempt(ip, true)
      const { cookies } = signInDevCookies(req, identity)
      res.setHeader('Set-Cookie', cookies)
      // Make sure the star timer covers this identity even on a fresh boot.
      if (!devStars.ids.includes(identity.id)) devStars.ids.push(identity.id)
      return json(res, 200, {
        ok: true,
        redirect: '/dev',
        user: { name: identity.name, dev: true },
      })
    }

    if (route === 'POST /api/register') {
      const body = await readJson(req)
      const ip = ipOf(req)
      if (rateLimited(ip)) {
        throw new ApiError(429, 'Too many attempts. Try again in a few minutes.')
      }
      const created = webAccountsDb.register(body.username, body.password)
      if (!created.ok) {
        noteAttempt(ip, false)
        throw new ApiError(created.conflict ? 409 : 400, created.error)
      }
      noteAttempt(ip, true)
      const identity = webAccountsDb.identityOf(created.account)
      const { cookies } = signInCookies(req, identity, null)
      res.setHeader('Set-Cookie', cookies)
      return json(res, 200, {
        ok: true,
        redirect: '/dashboard',
        user: { username: created.account.username, displayName: created.account.username },
      })
    }

    if (route === 'POST /api/logout') {
      const session = currentSession(req)
      if (session) sessions.destroy(session.token)
      // Logging out must also forget the trusted browser, otherwise the
      // dashboard would silently sign the customer straight back in.
      forgetCurrentDevice(req, session && resolveIdentity(session.discordId))
      res.setHeader('Set-Cookie', [clearCookie(), clearDeviceCookie()])
      return json(res, 200, { ok: true })
    }

    // Dev sign-out only touches the dev cookie, so the customer dashboard that
    // may be open in another tab stays signed in.
    if (route === 'POST /api/dev/logout') {
      const token = cookieToken(req, DEV_COOKIE)
      if (token) sessions.destroy(token)
      res.setHeader('Set-Cookie', [clearDevCookie()])
      return json(res, 200, { ok: true })
    }

    // Called by assets/login.js on load: a remembered browser whose hashed IP
    // and fingerprint still match gets a fresh session without the key.
    if (route === 'POST /api/device/restore') {
      const restored = restoreSession(req, res)
      if (!restored) {
        // A probe, not a failure: the login page calls this on every visit.
        // Answer 200 so a first-time visitor does not get a red 401 in the
        // browser console; `ok: false` means "show the key form".
        return json(res, 200, { ok: false, remembered: false })
      }
      return json(res, 200, {
        ok: true,
        redirect: '/dashboard',
        remembered: true,
        user: await discordProfile(restored.discordId),
      })
    }

    // The dev dashboard signs in with its own cookie and reuses the account
    // routes, so it announces itself with a header. Without the header only the
    // customer cookie counts, which keeps both dashboards usable side by side in
    // the same browser.
    const wantsDev =
      url.pathname.startsWith('/api/dev/') || String(req.headers['x-helix-dev'] || '') === '1'
    let session
    let discordId
    if (wantsDev) {
      const dev = devSession(req)
      session = dev.session
      discordId = dev.identity.id
    } else {
      session = requireSession(req, res)
      discordId = session.discordId
    }

    if (route === 'GET /api/me') {
      return json(res, 200, await mePayload(req, discordId, session))
    }

    if (route === 'POST /api/redeem') {
      const body = await readJson(req)
      const result = redeemKey(session, body.key)
      logActivity(result.identity, {
        kind: 'system',
        title: 'License key redeemed',
        detail: 'Your license key is now active.',
      })
      // Redeeming does not change the account identity, but issuing a fresh
      // session keeps the dashboard cookie in step with the redeemed key.
      sessions.destroy(session.token)
      const { cookies, token } = signInCookies(req, result.identity, result.key.code)
      res.setHeader('Set-Cookie', cookies)
      const next = { ...sessions.get(token), token }
      return json(res, 200, await mePayload(req, result.identity, next))
    }

    if (route === 'POST /api/device/forget') {
      forgetCurrentDevice(req, discordId)
      res.setHeader('Set-Cookie', clearDeviceCookie())
      return json(res, 200, await mePayload(req, discordId, session))
    }

    // -- auto cashout -------------------------------------------------------
    // The cashout page is separate from the farm table. It saves the main
    // username once, starts one single-flight job for all saved accounts, and
    // polls this state until every bot is waiting or back in AFK.
    if (route === 'GET /api/dev/cashout') {
      const { identity } = devSession(req, res)
      return json(res, 200, { ok: true, ...cashout.snapshot(identity.id) })
    }

    if (route === 'POST /api/dev/cashout/main') {
      const { identity } = devSession(req, res)
      const body = await readJson(req)
      try {
        const mainUsername = cashout.saveMainUsername(identity.id, body.mainUsername)
        if (body.tpaLimit !== undefined) cashout.saveTpaLimit(identity.id, body.tpaLimit)
        return json(res, 200, { ok: true, mainUsername, ...cashout.snapshot(identity.id) })
      } catch (err) {
        throw new ApiError(400, err.message)
      }
    }

    if (route === 'POST /api/dev/cashout/start') {
      const { identity } = devSession(req, res)
      const body = await readJson(req)
      const authKey = body && body.authKey ? String(body.authKey) : null
      if (body.tpaLimit !== undefined) {
        try {
          cashout.saveTpaLimit(identity.id, body.tpaLimit)
        } catch (err) {
          throw new ApiError(400, err.message)
        }
      }
      const result = cashout.start(identity.id, body.mainUsername, authKey ? { authKeys: [authKey] } : {})
      if (!result.ok) throw new ApiError(400, result.error || 'Could not start cashout.')
      return json(res, 200, { ok: true, ...result.state })
    }

    if (route === 'POST /api/dev/cashout/stop') {
      const { identity } = devSession(req, res)
      return json(res, 200, { ok: true, ...cashout.stop(identity.id) })
    }
    // -- dev dashboard ------------------------------------------------------
    // Three private keys, Hugo SMP economics, and one exit per account. The
    // page reuses the normal account routes for start/stop/bedrock/link, so
    // only the star ledger and the routing helper live here.
    if (route === 'GET /api/dev/state') {
      const { identity } = devSession(req, res)
      return json(
        res,
        200,
        devView.buildState({
          store,
          slots,
          egress: devEgress,
          stars: devStars,
          userId: identity.id,
          name: identity.name,
          now,
        })
      )
    }

    if (route === 'POST /api/dev/ensure') {
      const { identity } = devSession(req, res)
      // Route every linked account through its own exit, then report the new
      // state. Accounts that already have a working exit are untouched.
      await devProxies.ensureAll(identity.id)
      return json(
        res,
        200,
        devView.buildState({
          store,
          slots,
          egress: devEgress,
          stars: devStars,
          userId: identity.id,
          name: identity.name,
          now,
        })
      )
    }

    if (route === 'POST /api/dev/start-all') {
      const { identity } = devSession(req, res)
      const bulk = await devView.startAllAccounts({
        store,
        slots,
        proxies: devProxies,
        stars: devStars,
        userId: identity.id,
      })
      return json(res, 200, {
        ...devView.buildState({
          store,
          slots,
          egress: devEgress,
          stars: devStars,
          userId: identity.id,
          name: identity.name,
          now,
        }),
        bulk,
      })
    }

    if (route === 'POST /api/dev/stop-all') {
      const { identity } = devSession(req, res)
      const bulk = devView.stopAllAccounts({
        store,
        slots,
        stars: devStars,
        userId: identity.id,
      })
      return json(res, 200, {
        ...devView.buildState({
          store,
          slots,
          egress: devEgress,
          stars: devStars,
          userId: identity.id,
          name: identity.name,
          now,
        }),
        bulk,
      })
    }

    const devAccountMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/(prepare|start|stop)$/)
    if (req.method === 'POST' && devAccountMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devAccountMatch[1])
      const action = devAccountMatch[2]
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')

      if (action === 'stop') {
        slots.stopAccount(identity.id, account.authKey)
      } else if (action === 'start') {
        const access = slots.access(identity.id)
        if (!access.ok) throw new ApiError(403, access.reason)
        // Routing is not optional: every dev account runs on its own exit, so
        // the same public IP cannot be logged in twice.
        const routed = await devProxies.ensure(identity.id, account.authKey)
        if (!routed.ok) {
          throw new ApiError(502, routed.reason || 'Could not give that account its own proxy.')
        }
        // The first start after Stop all begins a new shard session at zero;
        // a reconnect or an individual start keeps the active session.
        devView.beginSessionIfIdle({ store, slots, stars: devStars, userId: identity.id, authKey: account.authKey })
        const prepared = await devView.prepareAccount({
          store,
          slots,
          proxies: devProxies,
          stars: devStars,
          userId: identity.id,
          authKey: account.authKey,
        })
        if (!prepared.proxy.ok) {
          throw new ApiError(502, prepared.proxy.reason || 'Could not give that account its own proxy.')
        }
        const result = slots.startAccount(identity.id, account.authKey)
        if (!result.ok) throw new ApiError(400, result.reason || 'Could not start that account.')
      } else {
        const prepared = await devView.prepareAccount({
          store,
          slots,
          proxies: devProxies,
          stars: devStars,
          userId: identity.id,
          authKey: account.authKey,
        })
        if (!prepared.proxy.ok) {
          throw new ApiError(502, prepared.proxy.reason || 'Could not give that account its own proxy.')
        }
      }

      return json(
        res,
        200,
        devView.buildState({
          store,
          slots,
          egress: devEgress,
          stars: devStars,
          userId: identity.id,
          name: identity.name,
          now,
        })
      )
    }

    const devProbeMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/shop-probe$/)
    if (req.method === 'POST' && devProbeMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devProbeMatch[1])
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')
      const buy = url.searchParams.get('buy') === '1'
      const spawn = url.searchParams.get('spawn') === '1'
      const hold = url.searchParams.get('hold') === '1'
      return json(res, 200, await cashout.probeShop(identity.id, account.authKey, { buy, spawn, hold }))
    }

    // Dev-only command relay for account verification and cashout diagnostics.
    // The dev page sends a code from the server's website here (for example
    // /verify 123456). It is scoped to the signed-in dev identity and refuses
    // newlines or long input.
    const devChatMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/chat$/)
    if (req.method === 'POST' && devChatMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devChatMatch[1])
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')
      const body = await readJson(req)
      const text = String(body.text || '').trim()
      if (!text || text.length > 256 || /[\r\n]/.test(text)) {
        throw new ApiError(400, 'Enter one chat command, up to 256 characters.')
      }
      const session = slots.accountSession(identity.id, authKey)
      if (!session || !session.online) throw new ApiError(409, 'That account is not online.')
      session.sendChat(text)
      return json(res, 200, { ok: true, sent: text })
    }

    // Dev-only click inspector: click one slot in the current GUI while
    // probing Hugo's confirmation menu, without starting a cashout run.
    const devClickMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/click$/)
    if (req.method === 'POST' && devClickMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devClickMatch[1])
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')
      const session = slots.accountSession(identity.id, authKey)
      const bot = session && session.bot
      if (!bot) throw new ApiError(409, 'The account is not online.')
      const body = await readJson(req)
      const slot = Number(body.slot)
      const button = Number(body.button || 0)
      if (!Number.isInteger(slot) || slot < 0) throw new ApiError(400, 'A slot is required.')
      await bot.clickWindow(slot, button === 1 ? 1 : 0, 0)
      await new Promise((resolve) => setTimeout(resolve, 500))
      const win = bot.currentWindow
      return json(res, 200, { ok: true, slot, button, open: Boolean(win), window: win ? { title: typeof win.title === 'string' ? win.title : String(win.title || ''), type: win.type, slots: win.slots ? win.slots.length : 0 } : null })
    }

    // Dev-only account inspector: scoreboard/tablist/bossbar/inventory. Useful
    // for reading Hugo's Stars balance without clicking anything in the shop.
    const devInfoMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/info$/)
    if (req.method === 'GET' && devInfoMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devInfoMatch[1])
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')
      const session = slots.accountSession(identity.id, authKey)
      const bot = session && session.bot
      if (!bot) return json(res, 200, { ok: true, online: false })
      const side = bot.scoreboard && bot.scoreboard.sidebar
      const items = side && Array.isArray(side.items)
        ? side.items.map((item) => ({ name: item && item.name, value: item && item.value }))
        : []
      let inventory = []
      try {
        inventory = bot.inventory.items().map((item) => ({ name: item.name, count: item.count, slot: item.slot }))
      } catch (_) { /* inventory may not be ready */ }
      return json(res, 200, {
        ok: true,
        online: true,
        position: bot.entity && bot.entity.position ? { x: bot.entity.position.x, y: bot.entity.position.y, z: bot.entity.position.z } : null,
        health: bot.health,
        food: bot.food,
        experience: bot.experience && bot.experience.level,
        sidebar: { title: side && side.title, items },
        tablist: { header: bot.tablist && bot.tablist.header, footer: bot.tablist && bot.tablist.footer },
        bossbars: bot.bossbars ? Object.keys(bot.bossbars) : [],
        inventory,
      })
    }

    // Dev-only window inspector: report the GUI the account is currently
    // looking at, so a manual /shop test can be verified without closing it.
    const devWindowMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/window$/)
    if (req.method === 'GET' && devWindowMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devWindowMatch[1])
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')
      const session = slots.accountSession(identity.id, authKey)
      const win = session && session.bot && session.bot.currentWindow
      if (!win) return json(res, 200, { ok: true, window: null })
      return json(res, 200, {
        ok: true,
        window: {
          title: typeof win.title === 'string' ? win.title : String(win.title || ''),
          type: win.type,
          slots: win.slots ? win.slots.length : 0,
          items: (win.slots || [])
            .map((item, slot) => (item ? { slot, name: item.name, count: item.count, displayName: item.displayName || null, customName: item.customName || null, lore: item.lore || null, nbt: item.nbt || null, components: item.components || null } : null))
            .filter(Boolean)
            .slice(0, 60),
        },
      })
    }

    // Dev-only tab completion, to discover the live server's command names and
    // aliases without guessing. It only reads suggestions; it sends no chat.
    const devCompleteMatch = url.pathname.match(/^\/api\/dev\/accounts\/([^/]+)\/complete$/)
    if (req.method === 'POST' && devCompleteMatch) {
      const { identity } = devSession(req, res)
      const authKey = decodeURIComponent(devCompleteMatch[1])
      const account = store.account(identity.id, authKey)
      if (!account) throw new ApiError(404, 'That account is not linked.')
      const body = await readJson(req)
      const text = String(body.text || '')
      if (!text || text.length > 64 || /[\r\n]/.test(text)) {
        throw new ApiError(400, 'Enter one command prefix, up to 64 characters.')
      }
      const session = slots.accountSession(identity.id, authKey)
      if (!session || !session.online || !session.bot) {
        throw new ApiError(409, 'That account is not online.')
      }
      const matches = await session.bot.tabComplete(text, true)
      return json(res, 200, {
        ok: true,
        matches: (matches || []).map((entry) => ({
          match: entry && entry.match !== undefined ? entry.match : String(entry),
          tooltip: entry && entry.tooltip ? entry.tooltip : null,
        })),
      })
    }

    // A web account starts blank: every dashboard feature below is locked
    // until it has redeemed a license key.
    const access = slots.access(discordId)
    if (!access.ok) {
      throw new ApiError(403, access.reason || 'Redeem a license key to use the dashboard.')
    }

    // -- activity feed ------------------------------------------------------
    if (route === 'GET /api/activity') {
      const range = normalizeRange(url.searchParams.get('range'))
      const accounts = store
        .accounts(discordId)
        .map((account) => accountView(discordId, account))
      const view = activity.summary(discordId, { accounts, range, now: now() })
      return json(res, 200, {
        ok: true,
        range: view.range,
        since: view.since,
        until: view.until,
        events: view.events,
        counts: view.counts,
        summary: {
          sessions: view.sessions,
          reconnects: view.reconnects,
          kicks: view.kicks,
          accounts: view.counts.account,
          proxies: view.counts.proxy,
          system: view.counts.system,
          uptime: view.uptime,
          total: view.total,
        },
      })
    }

    // -- custom macro studio ------------------------------------------------
    function macroAccounts() {
      return store.accounts(discordId).map((account) => {
        const live = slots.accountSession(discordId, account.authKey)
        const settings =
          typeof store.accountSettings === 'function'
            ? store.accountSettings(discordId, account.authKey)
            : store.settings(discordId)
        return {
          authKey: account.authKey,
          username: account.username || null,
          label: account.label || null,
          edition: settings.edition === 'bedrock' ? 'bedrock' : 'java',
          online: !!(live && live.online),
          state: live ? live.state() : account.autostart ? 'queued' : 'offline',
        }
      })
    }

    function macroPayload() {
      const plan = store.accessView(discordId).plan
      const macroLimit = macroLimitFor(discordId)
      return {
        ok: true,
        macros: store.customMacros(discordId),
        accounts: macroAccounts(),
        catalog: {
          triggers: customMacros.TRIGGERS,
          actions: customMacros.ACTIONS,
        },
        limits: {
          // 'unlimited' keeps the JSON honest (Infinity would become null)
          macros: macroLimit === Infinity ? 'unlimited' : macroLimit,
          plan: plan ? plan.id : null,
          planLabel: plan ? plan.label : null,
          fullDashboard: plan ? plan.fullDashboard === true : false,
          legacy: plan ? plan.legacy === true : false,
          storageCap: customMacros.MAX_MACROS,
          steps: customMacros.MAX_STEPS,
          accounts: customMacros.MAX_ACCOUNTS_PER_MACRO,
          name: customMacros.MAX_NAME,
          chat: customMacros.MAX_CHAT,
          match: customMacros.MAX_MATCH,
          minTimer: customMacros.MIN_TIMER_SEC,
          maxTimer: customMacros.MAX_TIMER_SEC,
          minWait: customMacros.MIN_WAIT_SEC,
          maxWait: customMacros.MAX_WAIT_SEC,
          maxRun: customMacros.MAX_RUN_SEC,
        },
      }
    }

    if (route === 'GET /api/macros') {
      return json(res, 200, macroPayload())
    }

    if (route === 'POST /api/macros') {
      const body = await readJson(req)
      const payload = { ...body }
      delete payload.id // creation always gets a fresh macro id
      const limit = macroLimitFor(discordId)
      if (limit <= 0) {
        throw new ApiError(403, 'Your license does not include custom macros.')
      }
      const count = store.customMacros(discordId).length
      if (count >= limit) {
        throw new ApiError(
          403,
          `Your plan includes ${limit} custom macro${limit === 1 ? '' : 's'}. ` +
            'Delete one or upgrade to Business for unlimited macros.'
        )
      }
      const saved = store.saveCustomMacro(discordId, payload, { limit })
      if (!saved) {
        throw new ApiError(400, 'That macro could not be saved. Check the name and try again.')
      }
      return json(res, 200, { ...macroPayload(), macro: saved })
    }

    const macroMatch = url.pathname.match(/^\/api\/macros\/([A-Za-z0-9_-]+)$/)
    if (macroMatch && req.method === 'PUT') {
      const body = await readJson(req)
      const saved = store.saveCustomMacro(discordId, { ...body, id: macroMatch[1] })
      if (!saved) throw new ApiError(404, 'That macro no longer exists.')
      return json(res, 200, { ...macroPayload(), macro: saved })
    }

    if (macroMatch && req.method === 'DELETE') {
      const removed = store.deleteCustomMacro(discordId, macroMatch[1])
      if (!removed) throw new ApiError(404, 'That macro no longer exists.')
      return json(res, 200, macroPayload())
    }

    const macroRunMatch = url.pathname.match(/^\/api\/macros\/([A-Za-z0-9_-]+)\/run$/)
    if (macroRunMatch && req.method === 'POST') {
      const macro = store.customMacro(discordId, macroRunMatch[1])
      if (!macro) throw new ApiError(404, 'That macro no longer exists.')
      if (!macroRunner || typeof macroRunner.runNow !== 'function') {
        throw new ApiError(503, 'The macro runner is not available on this bot.')
      }
      let body = {}
      try {
        body = await readJson(req)
      } catch (_) {
        body = {}
      }
      const keys = Array.isArray(body.accounts) ? body.accounts.map(String) : undefined
      const run = await macroRunner.runNow(macro.id, { userId: discordId, authKeys: keys })
      return json(res, 200, { ok: true, run })
    }

    if (route === 'POST /api/start-all') {
      if (devAccess.identityById(discordId)) {
        const routed = await devProxies.ensureAll(discordId)
        const failed = routed.find((entry) => !entry.ok)
        if (failed) {
          throw new ApiError(502, failed.reason || 'Could not give every account its own proxy.')
        }
        devView.beginSessionIfIdle({ store, slots, stars: devStars, userId: discordId })
      }
      const result = slots.startAll(discordId)
      if (!result.ok) throw new ApiError(400, result.reason || 'Could not start.')
      logActivity(discordId, {
        kind: 'system',
        title: 'Every account started',
        detail: `${result.started.length} account${result.started.length === 1 ? '' : 's'} requested from the dashboard.`,
      })
      return json(res, 200, await mePayload(req, discordId, session))
    }

    if (route === 'POST /api/stop-all') {
      slots.stopAll(discordId)
      if (devAccess.identityById(discordId)) devStars.endSession(discordId)
      logActivity(discordId, {
        kind: 'system',
        title: 'Every account stopped',
        detail: 'All sessions were stopped from the dashboard.',
      })
      return json(res, 200, await mePayload(req, discordId, session))
    }

    if (route === 'POST /api/settings') {
      const body = await readJson(req)
      const patch = {}
      if (body.host !== undefined) patch.host = String(body.host).trim()
      if (body.port !== undefined) patch.port = Number(body.port)
      if (body.version !== undefined) patch.version = String(body.version).trim()
      if (body.balanceCommand !== undefined) patch.balanceCommand = String(body.balanceCommand).trim()
      if (!Object.keys(patch).length) throw new ApiError(400, 'Nothing to save.')
      const settings = saveSettings(discordId, patch)
      return json(res, 200, { ...(await mePayload(req, discordId, session)), settings })
    }

    if (route === 'POST /api/alerts') {
      const body = await readJson(req)
      const patch = {}
      if (body.webhookUrl !== undefined) patch.webhookUrl = String(body.webhookUrl).trim()
      if (body.alerts !== undefined) {
        if (!body.alerts || typeof body.alerts !== 'object') {
          throw new ApiError(400, 'Alert settings must be an object.')
        }
        patch.alerts = body.alerts
      }
      if (!Object.keys(patch).length) throw new ApiError(400, 'Nothing to save.')
      const settings = saveSettings(discordId, patch)
      logActivity(discordId, {
        kind: 'account',
        title: 'Discord alerts updated',
        detail: settings.webhookUrl
          ? 'Webhook saved for this account.'
          : 'Discord alerts are off until a webhook is added.',
      })
      return json(res, 200, { ...(await mePayload(req, discordId, session)), settings })
    }

    if (route === 'POST /api/alerts/test') {
      const body = await readJson(req)
      const stored = store.settings(discordId)
      const raw = body.webhookUrl !== undefined ? String(body.webhookUrl).trim() : stored.webhookUrl
      let webhookUrl
      try {
        webhookUrl = alerting.normalizeWebhookUrl(raw)
      } catch (err) {
        throw new ApiError(400, err.message)
      }
      if (!webhookUrl) throw new ApiError(400, 'Add a Discord webhook URL first.')

      const at = now()
      const last = alertTests.get(discordId) || 0
      if (at - last < 10_000) {
        throw new ApiError(429, 'Wait a few seconds before sending another test.')
      }
      alertTests.set(discordId, at)

      const result = await alerting.sendTest(webhookUrl, {
        timeoutMs: config.ALERT_WEBHOOK_TIMEOUT,
        now: at,
      })
      if (!result || !result.ok) {
        throw new ApiError(
          502,
          result && result.error
            ? `Discord did not accept it: ${result.error}`
            : 'Discord did not accept that webhook.'
        )
      }
      return json(res, 200, { ok: true })
    }

    if (route === 'POST /api/account/link') {
      // A dev sign-in links straight onto Hugo SMP with its own exit and is
      // started before the dialog says "done". Customers keep the plain link.
      const devIdentity = devAccess.identityById(discordId)
      // A row with an expired Microsoft sign-in re-authenticates the account
      // it already has. `authKey` names that row, `expected` guards against
      // signing into a different Microsoft account by mistake.
      let linkBody = {}
      try {
        linkBody = await readJson(req)
      } catch (_) {
        linkBody = {}
      }
      const reAuthKey = linkBody && linkBody.authKey ? String(linkBody.authKey) : null
      const expectedUsername =
        linkBody && linkBody.expected ? String(linkBody.expected) : null
      const job = startLink(discordId, {
        ...(reAuthKey ? { reAuthKey, expectedUsername } : {}),
        ...(devIdentity
          ? {
              onLinked: (account) =>
                devView.prepareAccount({
                  store,
                  slots,
                  proxies: devProxies,
                  stars: devStars,
                  userId: discordId,
                  authKey: account.authKey,
                }),
            }
          : {}),
      })
      return json(res, 202, { ok: true, id: job.id, state: job.state, code: job.code })
    }

    const linkMatch = url.pathname.match(/^\/api\/account\/link\/([A-Za-z0-9-]+)$/)
    if (req.method === 'GET' && linkMatch) {
      return json(res, 200, { ok: true, ...linkStatus(discordId, linkMatch[1]) })
    }
    if (req.method === 'DELETE' && linkMatch) {
      return json(res, 200, { ok: true, ...cancelLink(discordId, linkMatch[1]) })
    }

    // Owner only: register and start a brand-new private exit on demand. The
    // exit is appended above the current pool, so it never takes a customer's
    // free slot, and the claim keeps it reserved across restarts.
    if (route === 'POST /api/proxy/generate') {
      if (!slots.isOwner(discordId)) {
        throw new ApiError(403, 'Only the owner can generate a new proxy.')
      }
      const access = slots.access(discordId)
      if (!access.ok) throw new ApiError(403, access.reason)
      if (!egress || typeof egress.addExit !== 'function' || typeof egress.start !== 'function') {
        throw new ApiError(503, 'The proxy pool is not available on this bot.')
      }
      const added = egress.addExit()
      if (!added) {
        throw new ApiError(409, 'The proxy pool is full. Remove an old proxy before generating another.')
      }
      let probe
      try {
        await egress.start(added.index)
        probe = await egress.probe(added.index)
        if (!probe.ok) throw new Error(probe.error || 'the proxy did not answer')
        if (!claimProxy(discordId, added.index)) {
          throw new ApiError(409, 'That proxy is already assigned to another account.')
        }
      } catch (err) {
        // A failed generation must not leave a dead port (or a half-written
        // wgcf registration) in the pool.
        if (typeof egress.removeExit === 'function') {
          try {
            egress.removeExit(added.index)
          } catch (_) { /* best effort */ }
        }
        if (err instanceof ApiError) throw err
        throw new ApiError(502, `The new proxy could not start: ${err.message}`)
      }
      logActivity(discordId, {
        kind: 'proxy',
        title: 'Proxy generated',
        detail: `Proxy ${added.index + 1} is ready${probe.ip ? ` with ${probe.ip}` : ''}`,
        route: `Proxy ${added.index + 1}`,
      })
      return json(res, 200, {
        ...(await mePayload(req, discordId, session)),
        proxyGenerate: { ok: true, index: added.index, ip: probe.ip || null },
      })
    }

    // Refresh one proxy's exit IP. The plan decides how many exits are usable.
    const proxyTestMatch = url.pathname.match(/^\/api\/proxy\/(\d+)\/test$/)
    if (req.method === 'POST' && proxyTestMatch) {
      const index = Number(proxyTestMatch[1])
      if (!proxyAllowedFor(discordId, index)) {
        throw new ApiError(403, 'Your plan does not include that proxy.')
      }
      if (!egress || typeof egress.probe !== 'function') {
        throw new ApiError(503, 'The proxy pool is not available on this bot.')
      }
      if (!egress.entry(index)) throw new ApiError(404, 'Unknown proxy.')
      try {
        await egress.start(index)
      } catch (err) {
        throw new ApiError(502, `The proxy did not start: ${err.message}`)
      }
      const probe = await egress.probe(index)
      if (!probe.ok) {
        throw new ApiError(502, `The proxy is not answering: ${probe.error}`)
      }
      logActivity(discordId, {
        kind: 'proxy',
        title: 'Exit check passed',
        detail: `Proxy ${index + 1} answered with ${probe.ip}`,
        route: `Proxy ${index + 1}`,
      })
      return json(res, 200, {
        ...(await mePayload(req, discordId, session)),
        proxyTest: { ok: true, index, ip: probe.ip },
      })
    }

    const accountMatch = url.pathname.match(
      /^\/api\/account\/([^/]+)(?:\/(start|stop|balance|macro|chat|console|proxy|bedrock)(?:\/(test))?)?$/
    )
    if (accountMatch) {
      const authKey = accountMatch[1]
      const action = accountMatch[2] || null
      const sub = accountMatch[3] || null

      if (req.method === 'POST' && action === 'start') {
        return accountRoute(discordId, authKey, async (account) => {
          const access = slots.access(discordId)
          if (!access.ok) throw new ApiError(403, access.reason)
          // A dev account is never allowed a direct connection, so route it
          // first even when the request comes through the shared route.
          if (devAccess.identityById(discordId)) {
            const routed = await devProxies.ensure(discordId, account.authKey)
            if (!routed.ok) {
              throw new ApiError(502, routed.reason || 'Could not give that account its own proxy.')
            }
            devView.beginSessionIfIdle({ store, slots, stars: devStars, userId: discordId, authKey: account.authKey })
          }
          const result = slots.startAccount(discordId, account.authKey)
          if (!result.ok) throw new ApiError(400, result.reason || 'Could not start that account.')
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }

      // Create the Bedrock Edition sub-account of one Java account. It shares
      // the parent's Microsoft sign-in and does not consume another allowance.
      if (req.method === 'POST' && action === 'bedrock') {
        return accountRoute(discordId, authKey, async (account) => {
          const access = slots.access(discordId)
          if (!access.ok) throw new ApiError(403, access.reason)
          if (account.parentAuthKey) {
            throw new ApiError(400, 'That account is already a Bedrock sub-account.')
          }
          const current =
            typeof store.accountSettings === 'function'
              ? store.accountSettings(discordId, account.authKey)
              : store.settings(discordId)
          if (current.edition === 'bedrock') {
            throw new ApiError(400, 'That account already uses Bedrock Edition.')
          }
          const state = accounts.linkState(store, slots, discordId)
          if (state.botFull) {
            const cap = Number(store.config && store.config.MAX_ACCOUNTS) || 100
            throw new ApiError(400, `The bot already holds ${cap} linked accounts.`)
          }
          if (typeof store.addBedrockAccount !== 'function') {
            throw new ApiError(503, 'Bedrock sub-accounts are not available on this bot.')
          }
          const result = store.addBedrockAccount(discordId, account.authKey)
          if (!result.ok) {
            throw new ApiError(400, result.reason || 'Could not create the Bedrock account.')
          }
          const info = activityDescribe(discordId, account.authKey)
          logActivity(discordId, {
            kind: 'account',
            title: result.added ? 'Bedrock account added' : 'Bedrock account ready',
            detail: `${info.name} now also runs on Bedrock Edition`,
            account: info.name,
            route: 'Bedrock \u00b7 UDP direct',
          })
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }

      if (req.method === 'POST' && action === 'stop') {
        return accountRoute(discordId, authKey, async (account) => {
          slots.stopAccount(discordId, account.authKey)
          const info = activityDescribe(discordId, account.authKey)
          logActivity(discordId, {
            kind: 'session',
            title: 'Account stopped',
            detail: `${info.name} was stopped from the dashboard`,
            account: info.name,
            route: info.route,
          })
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }

      if (req.method === 'POST' && action === 'balance') {
        return accountRoute(discordId, authKey, async (account) => {
          const live = slots.accountSession(discordId, account.authKey)
          if (!live || !live.online) throw new ApiError(400, 'That account is not online right now.')
          let value
          try {
            value = await live.requestBalance()
          } catch (err) {
            throw new ApiError(504, err.message || 'The server did not answer in time.')
          }
          return json(res, 200, { ...(await mePayload(req, discordId, session)), balance: value })
        })
      }

      if (req.method === 'POST' && action === 'chat') {
        const body = await readJson(req)
        return accountRoute(discordId, authKey, async (account) => {
          const toggles = store.accountMacros(discordId, account.authKey)
          if (!toggles || !toggles.chatRelay) {
            throw new ApiError(400, 'Turn on Type in Chat for that account first.')
          }
          const live = slots.accountSession(discordId, account.authKey)
          if (!live || !live.online) throw new ApiError(400, 'That account is not online right now.')
          const limit = Math.max(1, Number(config.CHAT_RELAY_MAX_LENGTH) || 240)
          const text = String(body.message ?? '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, limit)
          if (!text) throw new ApiError(400, 'Type a message first.')
          try {
            if (typeof live.sendChat === 'function') live.sendChat(text, limit)
            else live.bot.chat(text)
          } catch (err) {
            throw new ApiError(400, err.message || 'That message could not be sent.')
          }
          // Echo it in the console immediately; the bot does not replay its own
          // chat, and the user wants to see what was sent.
          accountConsole.push(discordId, account.authKey, 'out', text)
          return json(res, 200, { ...(await mePayload(req, discordId, session)), text })
        })
      }

      if (req.method === 'GET' && action === 'console') {
        return accountRoute(discordId, authKey, async (account) => {
          const after = Math.max(0, Number(url.searchParams.get('after')) || 0)
          const view = accountConsole.read(discordId, account.authKey, after)
          return json(res, 200, { ok: true, after, lines: view.lines, cursor: view.cursor })
        })
      }

      if (req.method === 'POST' && action === 'macro') {
        const body = await readJson(req)
        const macro = macros.ALL_TOGGLES.find((entry) => entry.key === body.key)
        if (!macro) throw new ApiError(400, 'Unknown macro.')
        return accountRoute(discordId, authKey, async (account) => {
          const enabled = !!body.enabled
          if (enabled) {
            const access = slots.access(discordId)
            if (!access.ok) throw new ApiError(403, access.reason)
          }
          const saved = store.setAccountMacro(discordId, account.authKey, macro.key, enabled)
          if (saved === null) throw new ApiError(400, 'That macro could not be saved.')
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }

      // Re-check the exit IP of the proxy this account is routed through.
      if (req.method === 'POST' && action === 'proxy' && sub === 'test') {
        return accountRoute(discordId, authKey, async (account) => {
          if (!egress || typeof egress.probe !== 'function') {
            throw new ApiError(503, 'The proxy pool is not available on this bot.')
          }
          const setting = account.proxy || {}
          const index = Number(setting.egress)
          if (!setting.enabled || !Number.isInteger(index)) {
            throw new ApiError(400, 'This account is on a direct connection.')
          }
          if (!proxyAllowedFor(discordId, index)) {
            throw new ApiError(403, 'Your plan does not include that proxy.')
          }
          try {
            await egress.start(index)
          } catch (err) {
            throw new ApiError(502, `The proxy did not start: ${err.message}`)
          }
          const probe = await egress.probe(index)
          if (!probe.ok) {
            throw new ApiError(502, `The proxy is not answering: ${probe.error}`)
          }
          const info = activityDescribe(discordId, account.authKey)
          logActivity(discordId, {
            kind: 'proxy',
            title: 'Exit check passed',
            detail: `${info.name} answered with ${probe.ip}`,
            account: info.name,
            route: info.route,
          })
          store.setAccountProxy(discordId, account.authKey, {
            exitIp: probe.ip,
            checkedAt: now(),
          })
          return json(res, 200, {
            ...(await mePayload(req, discordId, session)),
            proxyTest: { ok: true, ip: probe.ip },
          })
        })
      }

      // Route this account through a direct connection or one of the local
      // proxy exits. Customers stay on direct until they can buy a proxy.
      if (req.method === 'POST' && action === 'proxy' && !sub) {
        const body = await readJson(req)
        return accountRoute(discordId, authKey, async (account) => {
          const previous = Number(account.proxy && account.proxy.egress)
          if (body.enabled === false || body.egress === null) {
            store.setAccountProxy(discordId, account.authKey, {
              enabled: false,
              egress: null,
              exitIp: null,
              checkedAt: null,
            })
            if (Number.isInteger(previous)) releaseUnusedProxy(discordId, previous)
            const directName = account.label || account.username || 'Account'
            logActivity(discordId, {
              kind: 'proxy',
              title: 'Proxy route changed',
              detail: `${directName} now uses the normal connection.`,
              account: directName,
              route: 'Direct',
            })
            restartLiveAccount(discordId, account.authKey)
            return json(res, 200, await mePayload(req, discordId, session))
          }

          if (!egress || typeof egress.start !== 'function') {
            throw new ApiError(503, 'The proxy pool is not available on this bot.')
          }
          if (typeof egress.available === 'function' && !egress.available()) {
            throw new ApiError(503, 'The proxy pool is not set up on this bot yet.')
          }

          let index
          if (body.egress !== undefined) {
            index = Number(body.egress)
            if (!Number.isInteger(index)) throw new ApiError(400, 'Pick a proxy from the list.')
            if (!egress.entry(index)) throw new ApiError(404, 'Unknown proxy.')
            if (!proxyAllowedFor(discordId, index)) {
              throw new ApiError(403, 'Your plan does not include that proxy.')
            }
          } else {
            // Spread proxied accounts over the exits when no proxy is picked.
            const usage = {}
            for (const other of store.accounts(discordId)) {
              if (other.authKey === account.authKey) continue
              const setting = other.proxy || {}
              if (!setting.enabled) continue
              const used = Number(setting.egress)
              if (Number.isInteger(used)) usage[used] = (usage[used] || 0) + 1
            }
            const pool = proxyPool(discordId)
            if (!pool.length) {
              throw new ApiError(403, 'Your plan does not include a proxy.')
            }
            const allowed = new Set(pool.map((entry) => entry.index))
            index = Number(account.proxy && account.proxy.egress)
            if (!Number.isInteger(index) || !allowed.has(index)) {
              index = pickAllowedEgress(discordId, usage)
            }
            if (index === null) {
              throw new ApiError(403, 'Your plan does not include a proxy.')
            }
          }

          try {
            await egress.start(index)
          } catch (err) {
            throw new ApiError(502, `The proxy did not start: ${err.message}`)
          }
          const probe = await egress.probe(index)
          if (!probe.ok) {
            throw new ApiError(502, `The proxy is not answering: ${probe.error}`)
          }

          // Reserve the exit for this customer before saving it. The claim is
          // atomic, so two browsers cannot end up on one public IP.
          if (!claimProxy(discordId, index)) {
            throw new ApiError(409, 'That proxy is already assigned to another account.')
          }
          store.setAccountProxy(discordId, account.authKey, {
            enabled: true,
            egress: index,
            exitIp: probe.ip,
            checkedAt: now(),
          })
          if (Number.isInteger(previous) && previous !== index) {
            releaseUnusedProxy(discordId, previous)
          }
          const routedName = account.label || account.username || 'Account'
          logActivity(discordId, {
            kind: 'proxy',
            title: 'Proxy route changed',
            detail: `${routedName} now connects through Proxy ${index + 1} · ${probe.ip}`,
            account: routedName,
            route: `Proxy ${index + 1}`,
          })
          restartLiveAccount(discordId, account.authKey)
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }

      if (req.method === 'PATCH' && !action) {
        const body = await readJson(req)
        return accountRoute(discordId, authKey, async (account) => {
          const hasServer = body.server !== undefined || ['host', 'port', 'version', 'balanceCommand', 'edition', 'bedrockOffline'].some(
            (field) => body[field] !== undefined
          )
          if (body.label === undefined && !hasServer) throw new ApiError(400, 'Nothing to save.')

          if (body.label !== undefined) {
            const updated = store.setAccountLabel(
              discordId,
              account.authKey,
              String(body.label).slice(0, 40)
            )
            if (!updated) throw new ApiError(404, 'That account is not linked to you.')
          }

          if (hasServer) {
            try {
              if (body.server === null) {
                if (typeof store.clearAccountSettings !== 'function') {
                  throw new Error('Per-account settings are not available.')
                }
                store.clearAccountSettings(discordId, account.authKey)
              } else {
                if (typeof store.setAccountSettings !== 'function') {
                  throw new Error('Per-account settings are not available.')
                }
                const patch = body.server && typeof body.server === 'object' ? body.server : body
                store.setAccountSettings(discordId, account.authKey, patch)
              }
            } catch (err) {
              throw new ApiError(400, err.message || 'Those settings are not valid.')
            }

            // A running slot must pick the new server up right away.
            const live = slots.accountSession(discordId, account.authKey)
            if (live && (live.desired || live.standby)) {
              live.stop()
              slots.startAccount(discordId, account.authKey)
            }
          }

          const info = activityDescribe(discordId, account.authKey)
          const next = store.accountSettings
            ? store.accountSettings(discordId, account.authKey)
            : store.settings(discordId)
          logActivity(discordId, {
            kind: 'account',
            title: 'Account settings updated',
            detail: `${info.name} · ${next.host}:${next.port}`,
            account: info.name,
            route: info.route,
          })
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }

      if (req.method === 'DELETE' && !action) {
        return accountRoute(discordId, authKey, async (account) => {
          const info = activityDescribe(discordId, account.authKey)
          const previous = Number(account.proxy && account.proxy.egress)
          const result = accounts.unlinkAccount({ store, slots, userId: discordId, ref: account.authKey })
          if (!result.ok) throw new ApiError(400, result.reason || 'Could not unlink that account.')
          if (Number.isInteger(previous)) releaseUnusedProxy(discordId, previous)
          logActivity(discordId, {
            kind: 'account',
            title: 'Account unlinked',
            detail: `${info.name} was removed from your dashboard`,
            account: info.name,
          })
          return json(res, 200, await mePayload(req, discordId, session))
        })
      }
    }

    throw new ApiError(404, 'Not found.')
  }

  // -- static -------------------------------------------------------------
  /**
   * Cache policy per file type.
   *
   * Astro writes hashed names under `/_astro/`, so those can be cached forever.
   * Everything else keeps a short or revalidated lifetime: the site is deployed
   * by copying files over the running app, so a stale page must never outlive a
   * deploy. Revalidation is cheap because `serveFile` sends `ETag` and
   * `Last-Modified`, and a repeat visit gets a bodyless 304 instead of the file.
   */
  function staticCacheControl(ext, filePath) {
    if (ext !== '.html' && /[\\/]_astro[\\/]/.test(filePath)) {
      return 'public, max-age=31536000, immutable'
    }
    if (ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json' || ext === '.webmanifest') {
      return 'no-cache'
    }
    return 'public, max-age=604800'
  }

  /** build the immutable metadata + body for one cached file. */
  function staticEntry(filePath, stat, data) {
    const ext = path.extname(filePath).toLowerCase()
    const mtime = Math.floor(stat.mtimeMs)
    return {
      data,
      size: data.length,
      mtime,
      etag: `W/"${stat.size.toString(16)}-${mtime.toString(16)}"`,
      lastModified: new Date(mtime).toUTCString(),
      type: MIME[ext] || 'application/octet-stream',
      cache: staticCacheControl(ext, filePath),
      revalidateAt: now() + STATIC_REVALIDATE_MS,
      loading: false,
    }
  }

  /** answer from memory; only the tiny header object is allocated. */
  function sendStaticFile(res, entry, status, head, req) {
    const validators = {
      ETag: entry.etag,
      'Last-Modified': entry.lastModified,
      'Cache-Control': entry.cache,
    }
    if (req && status === 200) {
      const ifNoneMatch = req.headers['if-none-match']
      const ifModifiedSince = req.headers['if-modified-since']
      const fresh = ifNoneMatch
        ? ifNoneMatch.split(',').some((tag) => tag.trim() === entry.etag)
        : ifModifiedSince && Date.parse(ifModifiedSince) >= entry.mtime - 999
      if (fresh) {
        res.writeHead(304, validators)
        res.end()
        return
      }
    }
    res.writeHead(status, {
      ...validators,
      'Content-Type': entry.type,
      'Content-Length': entry.size,
    })
    res.end(head ? undefined : entry.data)
  }

  /** a deploy replaces files across the tree; pick that up without a restart. */
  function revalidateStatic(filePath, entry) {
    if (entry.loading) return
    entry.loading = true
    fs.stat(filePath, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        staticFiles.delete(filePath)
        entry.loading = false
        return
      }
      const mtime = Math.floor(stat.mtimeMs)
      if (mtime === entry.mtime && stat.size === entry.size) {
        entry.revalidateAt = now() + STATIC_REVALIDATE_MS
        entry.loading = false
        return
      }
      fs.readFile(filePath, (readErr, data) => {
        if (!readErr && data.length <= STATIC_CACHE_MAX_BYTES) {
          Object.assign(entry, staticEntry(filePath, stat, data))
        } else {
          staticFiles.delete(filePath)
        }
        entry.loading = false
      })
    })
  }

  function serveFile(res, filePath, status = 200, head = false, req = null) {
    const cached = status === 200 ? staticFiles.get(filePath) : null
    if (cached) {
      if (now() >= cached.revalidateAt) revalidateStatic(filePath, cached)
      return sendStaticFile(res, cached, status, head, req)
    }
    fs.stat(filePath, (statErr, stat) => {
      if (statErr || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(head ? undefined : 'Not found')
        return
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end(head ? undefined : 'Not found')
          return
        }
        const entry = staticEntry(filePath, stat, data)
        if (status === 200 && data.length <= STATIC_CACHE_MAX_BYTES) staticFiles.set(filePath, entry)
        sendStaticFile(res, entry, status, head, req)
      })
    })
  }

  /** read the small public tree once so the first visitor does not touch disk. */
  function preloadStatic() {
    const walk = (dir) => {
      let entries
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch (_) {
        return
      }
      for (const entry of entries) {
        const filePath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(filePath)
          continue
        }
        if (!entry.isFile()) continue
        try {
          const stat = fs.statSync(filePath)
          if (!stat.isFile() || stat.size > STATIC_CACHE_MAX_BYTES) continue
          const data = fs.readFileSync(filePath)
          staticFiles.set(filePath, staticEntry(filePath, stat, data))
        } catch (_) {
          /* one unreadable asset must not stop the site from starting */
        }
      }
    }
    walk(publicDir)
  }

  function safeStatic(pathname) {
    let decoded
    try {
      decoded = decodeURIComponent(pathname)
    } catch (_) {
      return null
    }
    if (decoded.includes('\0')) return null
    const clean = path.posix.normalize(decoded)
    if (clean.includes('..')) return null
    const full = path.join(publicDir, clean)
    const root = path.resolve(publicDir)
    const resolved = path.resolve(full)
    if (resolved !== root && !resolved.startsWith(root + path.sep)) return null
    return resolved
  }

  /**
   * Resolve a public URL to a file. Marketing pages are clean URLs
   * (`/features`, `/docs/macros`), so a directory maps to its `index.html`
   * and `/name` also falls back to `name.html`. Everything still runs through
   * `safeStatic`, so the file can never leave the public folder.
   *
   * @param {string} pathname
   * @returns {string|null}
   */
  function resolveStatic(pathname) {
    const base = safeStatic(pathname)
    if (!base) return null
    const isFile = (file) => {
      try {
        return fs.statSync(file).isFile()
      } catch (_) {
        return false
      }
    }
    if (isFile(base)) return base
    const indexFile = path.join(base, 'index.html')
    if (isFile(indexFile)) return indexFile
    const htmlFile = `${base}.html`
    if (isFile(htmlFile)) return htmlFile
    return null
  }

  const handleRequest = async (req, res) => {
    const startedAt = process.hrtime.bigint()
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - startedAt) / 1e6
      if (ms >= 1000) {
        console.error(`[web-slow] ${req.method} ${String(req.url || '').split('?')[0]} ${res.statusCode} ${ms.toFixed(0)}ms`)
      }
    })
    const head = req.method === 'HEAD'
    securityHeaders(res, requestIsSecure(req))
    let url
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
    } catch (_) {
      res.writeHead(400)
      res.end('Bad request')
      return
    }

    try {
      if (url.pathname.length > 1) {
        // A copied link often ends in a slash. Treat `/dashboard/macros/` like
        // `/dashboard/macros` instead of letting it fall through to a 404.
        url.pathname = url.pathname.replace(/\/+$/, '')
      }

      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url)
        return
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD' })
        res.end('Method not allowed')
        return
      }

      // Discord returns the one-time code through the stable landing page,
      // which forwards the visitor to the current tunnel. The code can arrive
      // at the root, /login or /auth/callback, so accept it wherever it lands.
      if (
        url.searchParams.get('code') &&
        url.searchParams.get('state') &&
        (url.pathname === '/' || url.pathname === '/login' || url.pathname === '/auth/callback')
      ) {
        return finishDiscordLogin(req, res, url)
      }
      if (
        url.searchParams.get('error') &&
        (url.pathname === '/' || url.pathname === '/login' || url.pathname === '/auth/callback')
      ) {
        res.writeHead(302, { Location: '/login?discord=error' })
        res.end()
        return
      }

      // dev.helixafk.com is the same process on a different hostname: the root
      // is the dev dashboard, not the marketing site. `/dev` also works on the
      // main domain so the page is reachable through the existing tunnel.
      const hostName = String(req.headers.host || '')
        .split(':')[0]
        .toLowerCase()
      if ((hostName === 'dev.helixafk.com' || hostName.startsWith('dev.')) && url.pathname === '/') {
        res.writeHead(302, { Location: '/dev' })
        res.end()
        return
      }

      if (url.pathname === '/' || url.pathname === '/index.html') {
        return serveFile(res, path.join(publicDir, 'index.html'), 200, head, req)
      }

      if (url.pathname === '/login') {
        if (currentSession(req)) {
          res.writeHead(302, { Location: '/dashboard' })
          res.end()
          return
        }
        // A remembered browser signs straight back in, even when the tunnel
        // hostname changed and its session cookie is gone. Doing this on the
        // server means it works before any page script runs.
        let restored = null
        try {
          restored = restoreSession(req, res)
        } catch (_) {
          restored = null
        }
        if (restored) {
          res.writeHead(302, { Location: '/dashboard' })
          res.end()
          return
        }
        return serveFile(res, path.join(publicDir, 'login.html'), 200, head, req)
      }

      // Discord-first sign-in handled entirely by this site. The stable
      // registered callback is the landing page, which forwards to the tunnel.
      if (url.pathname === '/auth/discord') {
        if (!discordOAuth.enabled) {
          res.writeHead(302, { Location: '/login' })
          res.end()
          return
        }
        return startDiscordLogin(req, res)
      }

      if (url.pathname === '/auth/callback') {
        return finishDiscordLogin(req, res, url)
      }

      if (
        url.pathname === '/dashboard' ||
        url.pathname === '/accounts' ||
        url.pathname === '/proxies' ||
        url.pathname === '/activity' ||
        url.pathname === '/dashboard/macros'
      ) {
        let signedIn = currentSession(req)
        if (!signedIn) {
          // The dashboard is the usual bookmark. A remembered browser must not
          // bounce through the login form just because the tunnel changed.
          try {
            signedIn = restoreSession(req, res)
          } catch (_) {
            signedIn = null
          }
        }
        if (!signedIn) {
          res.writeHead(302, { Location: '/login' })
          res.end()
          return
        }
        return serveFile(res, path.join(publicDir, 'dashboard.html'), 200, head, req)
      }

      // A separate dev page; its own gate signs in through `/api/dev/login`
      // and the APIs above still require the dev cookie.
      if (url.pathname === '/dev/cashout') {
        return serveFile(res, path.join(publicDir, 'cashout.html'), 200, head, req)
      }

      if (url.pathname === '/macros') {
        let signedIn = currentSession(req)
        if (!signedIn) {
          try {
            signedIn = restoreSession(req, res)
          } catch (_) {
            signedIn = null
          }
        }
        if (!signedIn) {
          res.writeHead(302, { Location: '/login' })
          res.end()
          return
        }
        // The studio is only a dashboard embed now. A bare /macros bookmark
        // lands on the Macros tab instead of the retired full-page editor.
        if (url.searchParams.get('embed') !== '1') {
          res.writeHead(302, { Location: '/dashboard/macros' })
          res.end()
          return
        }
        return serveFile(res, path.join(publicDir, 'macros.html'), 200, head, req)
      }

      if (url.pathname === '/favicon.ico') {
        return serveFile(res, path.join(publicDir, 'favicon.ico'), 200, head, req)
      }

      if (url.pathname === '/app-config.js') {
        const body =
          'window.HELIX = ' +
          JSON.stringify({
            name: config.WEB_SITE_NAME || 'Helix AFK',
            injectorUrl: config.WEB_INJECTOR_URL || '',
            injectorLabel: config.WEB_INJECTOR_LABEL || 'Latest release',
            discordUrl: config.WEB_DISCORD_URL || '',
            chatMaxLength: Math.max(1, Number(config.CHAT_RELAY_MAX_LENGTH) || 240),
            signedIn: !!currentSession(req),
          }) +
          ';'
        res.writeHead(200, {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(head ? undefined : body)
        return
      }

      const file = resolveStatic(url.pathname)
      if (file) {
        return serveFile(res, file, 200, head, req)
      }

      return serveFile(res, path.join(publicDir, '404.html'), 404, head, req)
    } catch (err) {
      if (err instanceof ApiError) {
        return json(res, err.status, { ok: false, error: err.message })
      }
      console.error('web request failed:', err.message)
      if (!res.headersSent) return json(res, 500, { ok: false, error: 'Something broke.' })
      try {
        res.end()
      } catch (_) {
        /* already gone */
      }
    }
  }

  const server = http.createServer((req, res) => {
    // cloudflared keeps a pool of origin connections and will happily send a
    // request on one that Node is already closing. Node's 5s keep-alive default
    // made that race common: the browser reused a socket, the origin reset it,
    // and Cloudflare answered with a 5-10s delay or a 502/503. Stay alive longer
    // than the tunnel so the tunnel is always the side that closes idle sockets.
    // The route dispatcher is async and some route helpers return promises.
    // A rejected promise there used to become an unhandled rejection, which
    // Node turns into a process exit. Keep the failure inside this request.
    handleRequest(req, res).catch((err) => {
      console.error('web request failed:', err.message)
      try {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
        }
        res.end('Something broke.')
      } catch (_) {
        /* the socket is already gone */
      }
    })
  })

  server.keepAliveTimeout = 120000
  server.headersTimeout = 125000

  server.on('clientError', (err, socket) => {
    // A browser that drops mid-request must not escape as an uncaught error.
    if (socket && !socket.destroyed && socket.writable) {
      try {
        socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      } catch (_) {
        /* already gone */
      }
    }
  })

  let listening = null
  const pruneTimer = setInterval(() => {
    try {
      sessions.prune()
    } catch (err) {
      console.error('could not prune web sessions:', err.message)
    }
  }, 60 * 60 * 1000)
  if (typeof pruneTimer.unref === 'function') pruneTimer.unref()

  return {
    server,
    sessions,
    activity,
    dev: { access: devAccess, stars: devStars, proxies: devProxies },
    /**
     * @param {{port?: number, host?: string}} [opts]
     * @returns {Promise<{port: number, host: string, url: string}>}
     */
    listen(opts = {}) {
      // A refresh should never wait behind the bot's DNS/fs work on the libuv
      // thread pool. The public tree is small enough to hold in memory.
      preloadStatic()
      const port = Number(opts.port ?? config.WEB_PORT ?? 3000)
      const host = opts.host ?? config.WEB_HOST ?? '127.0.0.1'
      // One star per minute per earning account. Safe to call twice: start()
      // returns the existing timer.
      try {
        devStars.start()
      } catch (err) {
        console.error('could not start the dev star tracker:', err.message)
      }
      return new Promise((resolve, reject) => {
        const onError = (err) => reject(err)
        server.once('error', onError)
        server.listen(port, host, () => {
          server.removeListener('error', onError)
          const actual = server.address()
          const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host
          listening = {
            port: actual.port,
            host,
            url: `http://${shownHost}:${actual.port}`,
          }
          resolve(listening)
        })
      })
    },
    close() {
      clearInterval(pruneTimer)
      try {
        devStars.stop()
      } catch (_) {
        /* already stopped */
      }
      return new Promise((resolve) => {
        if (!server.listening) return resolve()
        server.close(() => resolve())
      })
    },
    get url() {
      return listening ? listening.url : null
    },
  }
}

/** start the site from index.js; never take the bot down when the port is busy. */
async function startWebServer(options) {
  const site = createWebServer(options)
  try {
    const info = await site.listen()
    if (options.config.WEB_LOG !== false) {
      console.log(`website ready on ${info.url}`)
    }
    return { ...info, site }
  } catch (err) {
    console.error(`website could not start (${err.code || err.message}) - the bot keeps running`)
    return null
  }
}

module.exports = { createWebServer, startWebServer, SessionStore, ApiError }
