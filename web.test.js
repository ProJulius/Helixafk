'use strict'

/**
 * Offline integration tests for the website.
 *
 * The real Store and the real HTTP server run against a temporary data folder.
 * Minecraft slots are faked so the tests never open a socket, but every route
 * the dashboard calls is exercised through a real fetch and a real session
 * cookie.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const config = { ...require('./config') }
const { Store } = require('./store')
const { SessionStore } = require('./web/sessions')
const { AccountConsole } = require('./web/console')
const { ActivityLog, normalizeRange } = require('./web/activity')
const { createWebServer } = require('./web/server')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const OWNER = '100000000000000001'
const CUSTOMER = '100000000000000002'
const OTHER = '100000000000000003'
const DAY = 24 * 60 * 60 * 1000

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-web-'))
const testConfig = {
  ...config,
  USERS_FILE: path.join(root, 'users.json'),
  WEB_SESSIONS_FILE: path.join(root, 'sessions.json'),
  WEB_ACCOUNTS_FILE: path.join(root, 'web-accounts.json'),
  DATA_DIR: root,
  WEB_BASE_URL: 'http://127.0.0.1',
  WEB_SESSION_MS: 30 * 24 * 60 * 60 * 1000,
  WEB_LOGIN_MAX_ATTEMPTS: 50,
  WEB_LOGIN_WINDOW_MS: 60_000,
  DISCORD_OAUTH_REDIRECT_URI: 'https://landing.test',
  DISCORD_OAUTH_START: '',
  DISCORD_CLIENT_SECRET: 'test-handoff-secret',
  DISCORD_OAUTH_HANDOFF_SECRET: '',
  DISCORD_OAUTH_STATE_MS: 10 * 60 * 1000,
  MC_HOST: 'hugosmp.net',
  MC_PORT: 25565,
  MC_VERSION: '1.21.11',
  BALANCE_COMMAND: '/bal',
  OWNER_ID: OWNER,
  EXTRA_OWNER_IDS: [],
  MAX_ACCOUNTS_PER_USER: 50,
  DEFAULT_ACCOUNTS_PER_USER: 1,
  DEFAULT_WHITELIST_MS: 7 * DAY,
  MAX_ACCESS_MS: 365 * DAY,
}

const store = new Store({ file: testConfig.USERS_FILE, config: testConfig })

function key(code) {
  return store.createKey({
    code,
    by: OWNER,
    durationMs: 7 * DAY,
    accounts: 2,
    note: 'website test',
  })
}

function fakeSlots(storeRef) {
  const sessions = new Map()
  const sent = []

  function makeSession(userId, authKey, account) {
    const session = {
      userId: String(userId),
      accountKey: authKey,
      account,
      online: true,
      desired: true,
      standby: false,
      onlineSince: Date.now() - 2 * 60 * 60 * 1000,
      lastReason: null,
      state() {
        if (this.online) return 'online'
        return this.desired ? 'queued' : 'offline'
      },
      stop() {
        this.desired = false
        this.online = false
        this.onlineSince = 0
      },
      async requestBalance() {
        return 'Your balance is 1,234,567 coins'
      },
      sendChat(text) {
        sent.push(text)
        this.lastChat = text
        return text
      },
    }
    sessions.set(`${userId}:${authKey}`, session)
    return session
  }

  const slots = {
    maxSlots: 25,
    maxAccounts: 100,
    sent,
    isOwner(userId) {
      return String(userId) === OWNER
    },
    proxyLimit(userId) {
      if (this.isOwner(userId)) return Infinity
      const plan = storeRef.accessView(String(userId)).plan
      return plan ? plan.proxies : 0
    },
    proxyAllowed(userId, index) {
      const value = Number(index)
      if (!Number.isInteger(value) || value < 0) return false
      const limit = this.proxyLimit(userId)
      return limit === Infinity || value < limit
    },
    access(userId) {
      const id = String(userId)
      const view = storeRef.accessView(id)
      if (view.blacklist.active) return { ok: false, reason: 'you are blacklisted', allowed: 0 }
      if (id === OWNER) return { ok: true, reason: 'owner', allowed: 10 }
      if (view.whitelist.active) {
        return { ok: true, reason: 'whitelisted', allowed: view.whitelist.entry.accounts || 1 }
      }
      return { ok: false, reason: 'you are not whitelisted', allowed: 0 }
    },
    summary() {
      const all = [...sessions.values()]
      return {
        online: all.filter((session) => session.online).length,
        running: all.filter((session) => session.desired).length,
        maxSlots: this.maxSlots,
        maxAccounts: this.maxAccounts,
        users: storeRef.counts().users,
        accounts: storeRef.totalAccounts(),
      }
    },
    accountSession(userId, ref) {
      return sessions.get(`${userId}:${ref}`) || null
    },
    sessionsFor(userId) {
      return [...sessions.values()].filter((session) => session.userId === String(userId))
    },
    startAccount(userId, ref) {
      const account = storeRef.account(userId, ref)
      if (!account) return { ok: false, reason: 'that account is not linked' }
      const id = `${userId}:${account.authKey}`
      if (!sessions.has(id)) {
        const previous = sessions.get(id)
        if (previous && previous.online) return { ok: true, session: previous }
        makeSession(userId, account.authKey, account)
      } else {
        const session = sessions.get(id)
        session.desired = true
      }
      return { ok: true, session: sessions.get(id) }
    },
    startAll(userId) {
      const accounts = storeRef.accounts(userId)
      if (!accounts.length) return { ok: false, reason: 'no account linked', started: [], skipped: [] }
      const started = []
      for (const account of accounts) {
        this.startAccount(userId, account.authKey)
        started.push(account.username || account.authKey)
      }
      return { ok: true, started, skipped: [] }
    },
    stopAccount(userId, ref) {
      const session = sessions.get(`${userId}:${ref}`)
      if (!session) return { ok: false, reason: 'not running' }
      session.stop()
      return { ok: true, session }
    },
    stopAll(userId) {
      const list = this.sessionsFor(userId)
      for (const session of list) session.stop()
      return { ok: list.length > 0, stopped: list.map((session) => session.accountKey) }
    },
    accountSessionState(userId, ref) {
      return sessions.get(`${userId}:${ref}`) || null
    },
  }

  return slots
}

function fakeAccounts(storeRef, slotsRef) {
  // Lets a test keep a sign-in pending, the way a real device-code flow does.
  const control = { hold: 0, waiters: [] }
  return {
    control,
    linkState() {
      const accounts = storeRef.accounts(CUSTOMER)
      const access = slotsRef.access(CUSTOMER)
      return {
        access,
        linked: accounts,
        allowed: access.allowed,
        remaining: Math.max(0, access.allowed - accounts.length),
        full: !access.ok || accounts.length >= access.allowed,
        botFull: false,
      }
    },
    async linkAccount(options) {
      if (options.onCode) {
        options.onCode({
          user_code: 'ABCD-EFGH',
          verification_uri: 'https://microsoft.com/link',
          expires_in: 900,
        })
      }
      if (control.hold > 0) {
        control.hold--
        await new Promise((resolve) => control.waiters.push(resolve))
      }
      if (typeof options.isCancelled === 'function' && options.isCancelled()) {
        return { ok: false, reason: 'the sign-in was cancelled', cancelled: true }
      }
      const { account, added } = storeRef.addAccount(options.userId, storeRef.nextAuthKey(options.userId), {
        username: 'WebPlayer',
        uuid: 'web-player-uuid',
      })
      return { ok: true, account, added, profile: { username: 'WebPlayer' } }
    },
    unlinkAccount(options) {
      const account = storeRef.account(options.userId, options.ref)
      if (!account) return { ok: false, reason: 'not linked' }
      slotsRef.stopAccount(options.userId, account.authKey)
      storeRef.removeAccount(options.userId, account.authKey)
      return { ok: true, account }
    },
  }
}

function fakeClient() {
  return {
    isReady: () => true,
    users: {
      cache: new Map(),
      fetch: async (id) => ({ id, username: 'customer', globalName: 'Customer' }),
    },
  }
}

/** offline stand-in for the direct Discord OAuth2 calls */
function fakeOAuth() {
  const calls = { exchanged: [] }
  return {
    enabled: true,
    calls,
    redirectUri() {
      return 'https://landing.test'
    },
    authorizeUrl({ redirectUri, state }) {
      const target = new URL('https://discord.test/oauth2/authorize')
      target.searchParams.set('client_id', 'test-client')
      target.searchParams.set('response_type', 'code')
      target.searchParams.set('scope', 'identify')
      target.searchParams.set('redirect_uri', redirectUri)
      target.searchParams.set('state', state)
      return target.toString()
    },
    async exchangeCode({ code, redirectUri }) {
      calls.exchanged.push({ code, redirectUri })
      if (code !== 'good-code') return null
      return { discordId: OTHER, name: 'other' }
    },
  }
}

/** offline stand-in for the webhook sender */
function fakeAlerting() {
  const calls = []
  return {
    calls,
    normalizeWebhookUrl(value) {
      const text = String(value === null || value === undefined ? '' : value).trim()
      if (!text) return ''
      if (!/^https:\/\/(canary\.|ptb\.)?(discord|discordapp)\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/.test(text)) {
        throw new Error('that does not look like a Discord webhook URL')
      }
      return text
    },
    async sendTest(url, options) {
      calls.push({ url, options })
      return { ok: true, status: 204 }
    },
  }
}

function fakeEgress() {
  let exits = 6
  const state = { started: [], probes: [], running: new Set(), exitIp: '203.0.113.77' }
  const manager = {
    state,
    available() {
      return true
    },
    entry(index) {
      const i = Number(index)
      if (!Number.isInteger(i) || i < 0 || i >= exits) return null
      return { index: i, port: 1080 + i }
    },
    addExit() {
      if (exits >= 32) return null
      const index = exits
      exits += 1
      return manager.entry(index)
    },
    removeExit(index) {
      if (Number(index) !== exits - 1) return false
      exits -= 1
      state.running.delete(Number(index))
      return true
    },
    isRunning(index) {
      return state.running.has(Number(index))
    },
    pickEgress(usage = {}) {
      let best = 0
      let bestCount = Infinity
      for (let i = 0; i < exits; i++) {
        const count = Number(usage[i]) || 0
        if (count < bestCount) {
          best = i
          bestCount = count
        }
      }
      return best
    },
    async start(index) {
      state.started.push(Number(index))
      state.running.add(Number(index))
      return manager.entry(index)
    },
    async probe(index) {
      state.probes.push(Number(index))
      return { ok: true, ip: state.exitIp }
    },
    status() {
      return Array.from({ length: exits }, (_value, index) => ({
        index,
        port: 1080 + index,
        exitIp: state.exitIp,
        running: state.running.has(index),
        checkedAt: Date.now(),
      }))
    },
    async probeAll() {
      return Promise.all(
        Array.from({ length: exits }, async (_value, index) => ({
          index,
          ...(await manager.probe(index)),
        }))
      )
    },
  }
  return manager
}

function fakeMacroRunner() {
  const calls = []
  return {
    calls,
    async runNow(id, options = {}) {
      calls.push({ id, options })
      const keys = Array.isArray(options.authKeys) ? options.authKeys : []
      return {
        ok: true,
        reason: null,
        results: keys.map((authKey) => ({ authKey, account: 'WebPlayer', ok: true, steps: 1 })),
      }
    },
  }
}

async function request(base, pathname, options = {}) {  const headers = { ...(options.headers || {}) }
  if (options.cookie) headers.Cookie = options.cookie
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${base}${pathname}`, {
    method: options.method || 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'manual',
  })
  const text = await response.text()
  let data = null
  try {
    data = JSON.parse(text)
  } catch (_) {
    data = null
  }
  return { response, data, text }
}

function setCookieList(response) {
  if (typeof response.headers.getSetCookie === 'function') return response.headers.getSetCookie()
  // Node 18 joins multiple Set-Cookie headers with a comma. Our cookies only
  // use Max-Age (no Expires), so a comma followed by `name=` is a safe split.
  const raw = response.headers.get('set-cookie') || ''
  return raw ? raw.split(/,\s*(?=[A-Za-z0-9_]+=)/) : []
}

function cookieFrom(response) {
  const raw = setCookieList(response)[0] || ''
  return raw.split(';')[0]
}

/** every Set-Cookie of one response, joined into a request Cookie header. */
function cookieJar(response) {
  return setCookieList(response)
    .map((raw) => String(raw).split(';')[0])
    .filter(Boolean)
    .join('; ')
}

async function main() {
  console.log('--- sessions ---')
  {
    const file = path.join(root, 'session-unit.json')
    const sessions = new SessionStore({ file, now: () => 1000, ttlMs: 60_000 })
    const { token } = sessions.create(CUSTOMER, { keyCode: 'AAAA-AAAA-AAAA' })
    check('session token is random', typeof token === 'string' && token.length > 30)
    check('session reads back', sessions.get(token)?.discordId === CUSTOMER)
    check('session keeps the key code', sessions.get(token)?.keyCode === 'AAAA-AAAA-AAAA')
    const disk = fs.readFileSync(file, 'utf8')
    check('raw token is never written to disk', !disk.includes(token))
    check('session file is versioned', JSON.parse(disk).version === 1)
    sessions.destroy(token)
    check('destroy removes the session', sessions.get(token) === null)

    const deviceToken = 'device-token-that-must-never-be-written'
    sessions.rememberDevice(deviceToken, {
      discordId: CUSTOMER,
      ipHash: 'a'.repeat(32),
      fingerprint: 'abcdef1234567890',
      keyCode: 'AAAA-AAAA-AAAA',
    })
    check('a device is remembered', sessions.device(deviceToken)?.fingerprint === 'abcdef1234567890')
    check('a device keeps its hashed ip', sessions.device(deviceToken)?.ipHash === 'a'.repeat(32))
    check('raw device token is never written to disk', !fs.readFileSync(file, 'utf8').includes(deviceToken))
    const found = sessions.findDevice('abcdef1234567890')
    check('a device is found without its cookie', found?.discordId === CUSTOMER)
    check('the found device keeps its key code', found?.keyCode === 'AAAA-AAAA-AAAA')
    check('the found device reports its storage key', typeof found?.key === 'string' && found.key.length === 64)
    // a website restart builds a brand new SessionStore from the same file
    const afterRestart = new SessionStore({ file, now: () => 1000, ttlMs: 60_000 })
    const rememberedAfterRestart = afterRestart.findDevice('abcdef1234567890')
    check('a saved device survives a website restart', rememberedAfterRestart?.discordId === CUSTOMER)
    check('a restarted store keeps the hashed ip', rememberedAfterRestart?.ipHash === 'a'.repeat(32))
    check('a restarted store keeps the browser id', rememberedAfterRestart?.fingerprint === 'abcdef1234567890')
    check('the restarted store answers with its cookie too', afterRestart.device(deviceToken)?.discordId === CUSTOMER)
    check(
      'a restart does not trust another browser',
      afterRestart.findDevice('ffffffffffffffff') === null
    )
    check(
      'the same browser is still found after a network change',
      sessions.findDevice('abcdef1234567890')?.discordId === CUSTOMER
    )
    check(
      'a different browser id cannot find the device',
      sessions.findDevice('ffffffffffffffff') === null
    )

    // Two identical phones on the same Wi-Fi share browser, platform, language,
    // timezone and IP. They must still be two separate devices.
    sessions.rememberDevice('twin-a', {
      discordId: '111111111111111111',
      ipHash: 'e'.repeat(32),
      fingerprint: 'a'.repeat(32),
    })
    sessions.rememberDevice('twin-b', {
      discordId: '222222222222222222',
      ipHash: 'e'.repeat(32),
      fingerprint: 'b'.repeat(32),
    })
    check(
      'two phones on one Wi-Fi are found separately',
      sessions.findDevice('a'.repeat(32))?.discordId === '111111111111111111' &&
        sessions.findDevice('b'.repeat(32))?.discordId === '222222222222222222'
    )
    check(
      'a shared ip never matches the other phone',
      sessions.findDevice('c'.repeat(32)) === null
    )
    const twinKey = sessions.findDevice('a'.repeat(32))?.key
    const refreshed = sessions.refreshDevice(twinKey, {
      ipHash: 'd'.repeat(32),
      fingerprint: 'a'.repeat(32),
    })
    check(
      'restoring refreshes the saved address',
      refreshed?.ipHash === 'd'.repeat(32) && refreshed?.fingerprint === 'a'.repeat(32)
    )
    sessions.forgetDeviceByFingerprint('a'.repeat(32))
    check(
      'forgetting one browser leaves the other phone alone',
      sessions.device('twin-a') === null && sessions.device('twin-b') !== null
    )
    sessions.forgetDevice('twin-b')

    // A cloned profile could carry the same id to two devices; the most
    // recently used one wins instead of picking an old account.
    sessions.rememberDevice('clone-old', {
      discordId: '333333333333333333',
      ipHash: 'f'.repeat(32),
      fingerprint: 'c'.repeat(32),
    })
    sessions.rememberDevice('clone-new', {
      discordId: '444444444444444444',
      ipHash: 'f'.repeat(32),
      fingerprint: 'c'.repeat(32),
    })
    sessions.device('clone-old').lastSeen = 100
    sessions.device('clone-new').lastSeen = 200
    check(
      'a cloned browser id uses the most recently used device',
      sessions.findDevice('c'.repeat(32))?.discordId === '444444444444444444'
    )
    sessions.forgetDevice('clone-old')
    sessions.forgetDevice('clone-new')
    sessions.forgetDevice(deviceToken)
    check('forgetting a device removes it', sessions.device(deviceToken) === null)

    const secondToken = 'second-device-token'
    sessions.rememberDevice(secondToken, {
      discordId: CUSTOMER,
      ipHash: 'a'.repeat(32),
      fingerprint: '1234567890abcdef',
    })
    check(
      'the second device is found by its browser id',
      sessions.findDevice('1234567890abcdef')?.discordId === CUSTOMER
    )
    sessions.forgetDeviceByFingerprint('1234567890abcdef')
    check('forgetting by browser id removes the device', sessions.device(secondToken) === null)
  }

  console.log('\n--- key binding ---')
  {
    const fresh = key('AAAA-AAAA-AAAA')
    check('a new key is not tied to a Discord account', fresh.ownerId === null)
    check('a new key has no Discord username', fresh.ownerName === null)
    check('an unclaimed key has no owner', store.keyOwner(fresh.code) === null)
    const claimer = CUSTOMER
    check('any account can claim an unlinked key', store.claimKey(fresh.code, claimer).ok === true)
    check('claiming records the redeemer', store.key(fresh.code).claimedBy === claimer)
    check('claiming activates access', store.accessView(claimer).whitelist.active === true)
  }

  const slots = fakeSlots(store)
  const accounts = fakeAccounts(store, slots)
  const oauth = fakeOAuth()
  const alerting = fakeAlerting()
  const egress = fakeEgress()
  const macroRunner = fakeMacroRunner()
  const consoleSlots = new EventEmitter()
  const consoleLog = new AccountConsole().attach(consoleSlots)
  const sessionStore = new SessionStore({
    file: testConfig.WEB_SESSIONS_FILE,
    ttlMs: testConfig.WEB_SESSION_MS,
  })
  const site = createWebServer({
    store,
    slots,
    config: testConfig,
    client: fakeClient(),
    accounts,
    oauth,
    alerting,
    egress,
    macroRunner,
    consoleLog,
    sessions: sessionStore,
  })
  const info = await site.listen({ port: 0, host: '127.0.0.1' })
  const base = `http://127.0.0.1:${info.port}`

  console.log('\n--- static pages ---')
  {
    const home = await request(base, '/')
    check('homepage is served', home.response.status === 200 && /Your accounts stay/.test(home.text))
    check(
      'the CSP allows the inline boot script by hash',
      /script-src 'self' 'sha256-/.test(home.response.headers.get('content-security-policy') || '')
    )
    check('homepage is not cached', home.response.headers.get('cache-control') === 'no-cache')
    const login = await request(base, '/login')
    check('login page is served', login.response.status === 200 && /Welcome back/.test(login.text))
    check(
      'the login page loads the cache-busted per-browser id script',
      /src="\/assets\/device\.js\?v=20261116-device"/.test(login.text)
    )
    check('login page asks for a username', /data-username-input/.test(login.text))
    check('login page can create an account', /data-mode-toggle/.test(login.text))
    {
      // The marketing stylesheet is a hashed build artefact: a stale hash
      // silently strips the page of every base style. Ask the server instead of
      // trusting the markup.
      const wanted = [...login.text.matchAll(/="(\/(?:_astro|assets|scripts)\/[^"?]+)/g)]
        .map((match) => match[1])
        .filter((asset) => /\.(?:css|js)$/.test(asset))
      const broken = []
      for (const asset of new Set(wanted)) {
        const file = await request(base, asset)
        if (file.response.status !== 200) broken.push(asset)
      }
      check(
        'every stylesheet and script the login page asks for is served',
        wanted.some((asset) => asset.startsWith('/_astro/')) && broken.length === 0,
        broken.join(', ')
      )
    }
    const dash = await request(base, '/dashboard')
    check('dashboard redirects without a session', dash.response.status === 302 && dash.response.headers.get('location') === '/login')
    const css = await request(base, '/assets/helix.css')
    check('styles are served', css.response.status === 200 && /--pink/.test(css.text))
    {
      // The second request is answered from the in-memory copy, but must keep
      // the same validators so a browser can still turn it into a bodyless 304.
      const again = await request(base, '/assets/helix.css', {
        headers: { 'if-none-match': css.response.headers.get('etag') },
      })
      check(
        'a cached asset revalidates with a bodyless 304',
        again.response.status === 304 && again.text === '',
        `status ${again.response.status}, ${again.text.length} bytes`
      )
    }
    check(
      'the three brand fonts are declared',
      ['DM Sans', 'DM Serif Display', 'Cascadia Code'].every((name) => css.text.includes(`"${name}"`))
    )
    check('headings use the display serif', /h1,[\s\S]*?font-family:\s*var\(--serif\)/.test(css.text))
    check(
      'small labels use Cascadia Code',
      /\.kicker,[\s\S]*?font-family:\s*var\(--mono\)/.test(css.text)
    )
    const fontFile = await request(base, '/assets/fonts/dm-serif-display.woff2')
    check('the font files are served', fontFile.response.status === 200 && fontFile.response.headers.get('content-type') === 'font/woff2')
    check(
      'pages link the brand icons and the manifest',
      /rel="icon" href="\/brand\/helix-32\.png"/.test(home.text) &&
        /rel="apple-touch-icon" href="\/brand\/helix-180\.png"/.test(home.text) &&
        /rel="manifest" href="\/site\.webmanifest"/.test(home.text)
    )
    const ico = await request(base, '/favicon.ico')
    check('favicon.ico is served as an icon', ico.response.status === 200 && ico.response.headers.get('content-type') === 'image/x-icon')
    const png32 = await request(base, '/favicon-32x32.png')
    check('the 32px favicon is served', png32.response.status === 200 && png32.response.headers.get('content-type') === 'image/png')
    const touch = await request(base, '/apple-touch-icon.png')
    check('the apple touch icon is served', touch.response.status === 200 && touch.response.headers.get('content-type') === 'image/png')
    const manifest = await request(base, '/site.webmanifest')
    check(
      'the web manifest names the site',
      manifest.response.status === 200 &&
        /application\/manifest\+json/.test(manifest.response.headers.get('content-type') || '') &&
        manifest.data?.name === 'Helix AFK'
    )
    check(
      'the manifest points at both android icons',
      (manifest.data?.icons || []).some((icon) => icon.sizes === '192x192') &&
        (manifest.data?.icons || []).some((icon) => icon.sizes === '512x512')
    )
    check(
      'the header uses the official logo image',
      /src="\/brand\/helix-logo\.png"/.test(home.text) && !/class="brand-mark"/.test(home.text)
    )
    const logo = await request(base, '/brand/helix-logo.png')
    check('the header logo is served', logo.response.status === 200 && logo.response.headers.get('content-type') === 'image/png')
    {
      // A new tab must not wait on the origin: the worker answers from the last
      // good copy when the bot process stalls, but never touches session pages.
      const sw = await request(base, '/sw.js')
      check(
        'the service worker is served as script and never cached',
        sw.response.status === 200 &&
          /javascript/.test(sw.response.headers.get('content-type') || '') &&
          sw.response.headers.get('cache-control') === 'no-cache'
      )
      check(
        'the service worker skips session pages',
        ['/api', '/dashboard', '/login', '/dev'].every((path) => sw.text.includes(`'${path}'`))
      )
      check('the homepage registers the service worker', /serviceWorker\.register\("\/sw\.js"\)/.test((await request(base, '/scripts/site.js')).text))
      // The previews are WebP: 1.4 MB of PNGs became 330 KB, which is the bulk
      // of what a cold new tab used to download.
      check('the homepage uses WebP previews', /site-previews\/dashboard-light\.webp/.test(home.text))
      check('no PNG previews are left in the markup', !/site-previews\/[a-z-]+\.png/.test(home.text))
      const hero = await request(base, '/img/site-previews/dashboard-light.webp')
      check(
        'the hero preview is served as WebP',
        hero.response.status === 200 && hero.response.headers.get('content-type') === 'image/webp'
      )
    }
    const missing = await request(base, '/nope')
    check('missing pages use the 404 page', missing.response.status === 404 && /page took a break/i.test(missing.text))

    console.log('\n--- marketing pages ---')
    for (const route of [
      '/features',
      '/pricing',
      '/faq',
      '/docs',
      '/docs/welcome',
      '/docs/macros',
      '/docs/accounts',
      '/status',
      '/terms',
      '/privacy',
    ]) {
      const page = await request(base, route)
      check(
        `${route} is served`,
        page.response.status === 200 && /text\/html/.test(page.response.headers.get('content-type') || '')
      )
    }
    const featurePage = await request(base, '/features')
    check('clean URLs are not cached', featurePage.response.headers.get('cache-control') === 'no-cache')
    const siteCss = await request(base, '/_astro/Footer.B4ZyRtfS.css')
    check(
      'the new site stylesheet is served',
      siteCss.response.status === 200 && /text\/css/.test(siteCss.response.headers.get('content-type') || '')
    )
    check(
      'the stylesheet ships a dark theme',
      /html\[data-theme=dark\]/.test(siteCss.text) &&
        /--cream:#fff9f6/.test(siteCss.text) &&
        /--cream:#22141a/.test(siteCss.text) &&
        /--body-text:#6f5560/.test(siteCss.text) &&
        /--body-text:#d3b8c2/.test(siteCss.text)
    )
    check(
      'the light palette keeps the audited contrast tokens',
      ['--muted:#725863', '--accent:#b03059', '--status-ok:#1f7a52', '--blush:#f3d2de', '--muted:#a98b97'].every(
        (token) => siteCss.text.includes(token)
      )
    )
    const themeScript = await request(base, '/scripts/theme.js')
    check(
      'the theme bootstrap is served',
      themeScript.response.status === 200 &&
        /javascript/.test(themeScript.response.headers.get('content-type') || '') &&
        /helix-theme/.test(themeScript.text)
    )
    check(
      'the theme bootstrap runs in the head before first paint',
      /<script src="\/scripts\/theme\.js"><\/script>/.test(home.text) &&
        home.text.indexOf('/scripts/theme.js') < home.text.indexOf('</head>')
    )
    check(
      'pages expose a theme toggle',
      /data-theme-toggle aria-pressed="false" aria-label="Switch to dark mode"/.test(home.text)
    )
    check(
      'the mobile menu offers the dashboard',
      /<a href="\/dashboard"[^>]*>Dashboard<\/a><\/li>/.test(home.text)
    )
    check(
      'pages keep the absolute production canonical',
      /<link rel="canonical" href="https:\/\/helixafk\.com\/">/.test(home.text)
    )
    const siteScript = await request(base, '/scripts/site.js')
    check(
      'the new site script is served',
      siteScript.response.status === 200 && /javascript/.test(siteScript.response.headers.get('content-type') || '')
    )
    const brandFont = await request(base, '/_astro/dm-serif-display-latin-400-normal.C5_t9oOD.woff2')
    check(
      'the new display font is served',
      brandFont.response.status === 200 && brandFont.response.headers.get('content-type') === 'font/woff2'
    )
    const layoutCss = await request(base, '/_astro/layout.css')
    check(
      'the layout guards are served',
      layoutCss.response.status === 200 && /text\/css/.test(layoutCss.response.headers.get('content-type') || '')
    )
    check('pages load the layout guards', /href="\/_astro\/layout\.css"/.test(home.text))
    const loginCss = await request(base, '/_astro/login.css')
    check(
      'the login stylesheet is served',
      loginCss.response.status === 200 && /text\/css/.test(loginCss.response.headers.get('content-type') || '')
    )
    check(
      'the marketing pages keep the CSP strict',
      !/unsafe-inline/.test(home.response.headers.get('content-security-policy') || '') &&
        !/<style[\s>]/.test(home.text)
    )
    const configScript = await request(base, '/app-config.js')
    check('app config is served', configScript.response.status === 200 && /window.HELIX/.test(configScript.text))
    check('app config has no session secret', !/token|cookie|DISCORD_TOKEN/i.test(configScript.text))
    const head = await request(base, '/', { method: 'HEAD' })
    check('HEAD works', head.response.status === 200 && head.text === '')
  }

  console.log('\n--- login ---')
  {
    const noAuth = await request(base, '/api/me')
    check('api needs a session', noAuth.response.status === 401)

    const bad = await request(base, '/api/login', { method: 'POST', body: { key: 'NOPE-NOPE-NOPE' } })
    check('unknown keys are refused', bad.response.status === 401)

    const unbound = store.createKey({ code: 'BBBB-BBBB-BBBB', by: OWNER, durationMs: DAY, accounts: 1 })
    const unboundLogin = await request(base, '/api/login', { method: 'POST', body: { key: unbound.code } })
    check('an unlinked key needs a Discord identity first', unboundLogin.response.status === 409)
    check('the message explains the Discord step', /sign in with discord/i.test(unboundLogin.data?.error || ''))

    // Discord first, entirely on the AFK site: /auth/discord -> Discord OAuth
    // -> stable landing page -> tunnel root with ?code&state -> key/dashboard.
    const start = await request(base, '/auth/discord')
    const startLocation = new URL(start.response.headers.get('location') || 'https://invalid.test/')
    const state = startLocation.searchParams.get('state')
    const stateJar = cookieJar(start.response)
    check(
      'discord sign-in redirects to Discord itself',
      start.response.status === 302 && startLocation.host === 'discord.test'
    )
    check(
      'discord sign-in uses the stable registered callback',
      startLocation.searchParams.get('redirect_uri') === 'https://landing.test'
    )
    check('discord sign-in asks for identify only', startLocation.searchParams.get('scope') === 'identify')
    check('discord sign-in stores a one-time state', !!state && /helix_oauth_state=/.test(stateJar))

    const wrongState = await request(
      base,
      `/auth/callback?code=good-code&state=${encodeURIComponent(state)}`,
      { cookie: 'helix_oauth_state=not-the-state' }
    )
    check('a callback with the wrong state cookie is refused', /discord=error/.test(wrongState.response.headers.get('location') || ''))
    check('a refused state never reaches the token exchange', oauth.calls.exchanged.length === 0)

    // The landing page forwards the query to the tunnel root.
    const callback = await request(
      base,
      `/?code=good-code&state=${encodeURIComponent(state)}`,
      { cookie: stateJar }
    )
    const pendingJar = cookieJar(callback.response)
    check('a verified callback returns to the login page', /discord=ok/.test(callback.response.headers.get('location') || ''))
    check('the callback sets a pending identity cookie', /helix_pending_login=/.test(pendingJar))
    check(
      'the code is exchanged with the stable callback url',
      oauth.calls.exchanged.some((entry) => entry.redirectUri === 'https://landing.test')
    )

    const pending = await request(base, '/api/auth/pending', { cookie: pendingJar })
    check('the pending identity is exposed to the login page', pending.data?.ok === true && pending.data?.discord?.id === OTHER)

    const claimedLogin = await request(base, '/api/login', { method: 'POST', cookie: pendingJar, body: { key: unbound.code } })
    check('an unlinked key signs in after Discord', claimedLogin.response.status === 200 && claimedLogin.data?.ok === true)
    check('the key is bound to the verified Discord identity', store.key(unbound.code)?.claimedBy === OTHER)
    const consumed = await request(base, '/api/auth/pending', { cookie: pendingJar })
    check('the pending identity is consumed after login', consumed.data?.ok === false)

    // Signing in with Discord again must skip the key: the Discord account
    // already owns a key from the step above.
    const startAgain = await request(base, '/auth/discord')
    const stateAgain = new URL(startAgain.response.headers.get('location') || 'https://invalid.test/').searchParams.get('state')
    const stateAgainJar = cookieJar(startAgain.response)
    const returning = await request(
      base,
      `/?code=good-code&state=${encodeURIComponent(stateAgain)}`,
      { cookie: stateAgainJar }
    )
    const returningJar = cookieJar(returning.response)
    check(
      'a returning Discord account goes straight to the dashboard',
      returning.response.status === 302 && returning.response.headers.get('location') === '/dashboard',
      `${returning.response.status} ${returning.response.headers.get('location')} | access=${JSON.stringify(store.accessView(OTHER))} | jar=${returningJar}`
    )
    check('Discord sign-in alone sets a session', /helix_session=/.test(returningJar))
    check('no key step for an account that already redeemed one', !/helix_pending_login=/.test(returningJar))
    const autoMe = await request(base, '/api/me', { cookie: returningJar })
    check('the Discord session opens the dashboard', autoMe.response.status === 200 && autoMe.data?.user?.discordId === OTHER)

    const replay = await request(
      base,
      `/auth/callback?code=good-code&state=${encodeURIComponent(stateAgain)}`,
      { cookie: stateAgainJar }
    )
    check('a state cannot be replayed', /discord=error/.test(replay.response.headers.get('location') || ''))

    const badStart = await request(base, '/auth/discord')
    const badState = new URL(badStart.response.headers.get('location') || 'https://invalid.test/').searchParams.get('state')
    const badCode = await request(
      base,
      `/?code=wrong-code&state=${encodeURIComponent(badState)}`,
      { cookie: cookieJar(badStart.response) }
    )
    check('a failed code exchange is refused', /discord=error/.test(badCode.response.headers.get('location') || ''))

    const denied = await request(base, '/?error=access_denied&state=x', { cookie: stateJar })
    check('a cancelled Discord prompt returns to the login page', /discord=error/.test(denied.response.headers.get('location') || ''))

    // A legacy key from an older build is still linked to a Discord account,
    // so key-only sign-in keeps working for existing customers.
    const loginKey = key('CCCC-CCCC-CCCC')
    loginKey.ownerId = OWNER
    loginKey.ownerName = 'owner'
    global.loginKey = loginKey.code
    const login = await request(base, '/api/login', { method: 'POST', body: { key: loginKey.code.toLowerCase() } })
    check('a bound key signs in', login.response.status === 200 && login.data?.ok === true)
    check('login redirects to the dashboard', login.data?.redirect === '/dashboard')
    check('login names the Discord user', login.data?.user?.id === OWNER)
    const cookie = cookieFrom(login.response)
    check('login sets an http-only cookie', /helix_session=/.test(cookie))
    check('session key is claimed on sign-in', store.key(loginKey.code)?.claimedBy === OWNER)

    const me = await request(base, '/api/me', { cookie })
    check('me returns the account', me.response.status === 200 && me.data?.user?.discordId === OWNER)
    check('me hides the raw key', /^[A-Z0-9]{4}-\*{4}-[A-Z0-9]{4}$/.test(me.data?.key?.masked || ''), me.data?.key?.masked)
    check('me includes access', me.data?.access?.ok === true)
    check(
      'me reports the legacy full-access plan',
      me.data?.access?.plan?.id === 'legacy' && me.data?.access?.plan?.legacy === true,
      JSON.stringify(me.data?.access?.plan)
    )
    check(
      'me reports the key plan label',
      me.data?.key?.plan === null && me.data?.key?.planLabel === 'Full access'
    )
    check('me includes macro descriptions', me.data?.macros?.some((macro) => macro.key === 'chatRelay'))

    global.cookie = cookie
  }

  console.log('\n--- username and password ---')
  {
    const weak = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'ab', password: 'longenough1' },
    })
    check('a too-short username is refused', weak.response.status === 400)

    const shortPass = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'webuser', password: 'short' },
    })
    check('a too-short password is refused', shortPass.response.status === 400)

    const created = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'WebUser', password: 'secretpass1' },
    })
    check('a web account can register', created.response.status === 200 && created.data?.ok === true)
    const jar = cookieJar(created.response)
    check('registering signs the browser in', /helix_session=/.test(jar))

    const duplicate = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'webuser', password: 'secretpass1' },
    })
    check('a taken username is a conflict', duplicate.response.status === 409)
    check(
      'a taken username does not announce that the account exists',
      !/already|exists|taken/i.test(duplicate.data?.error || ''),
      duplicate.data?.error
    )

    const wrongPass = await request(base, '/api/login', {
      method: 'POST',
      body: { username: 'webuser', password: 'nottheright1' },
    })
    check('a wrong password is refused', wrongPass.response.status === 401)
    check('a wrong password uses the generic message', wrongPass.data?.error === 'Invalid username or password.')

    const me = await request(base, '/api/me', { cookie: jar })
    check('the web session opens the dashboard', me.response.status === 200)
    check('the web account starts without access', me.data?.access?.ok === false)
    check('the web account is not linked yet', me.data?.user?.linked === false)
    check('the web account has a synthetic identity', /^web-[a-f0-9]{24}$/.test(me.data?.user?.discordId || ''))
    check('the dashboard knows the username', me.data?.user?.webUsername === 'webuser')

    const locked = await request(base, '/api/start-all', { method: 'POST', cookie: jar })
    check('features stay locked before redeeming', locked.response.status === 403)

    const badKey = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: jar,
      body: { key: 'NOPE-NOPE-NOPE' },
    })
    check('an unknown key cannot be redeemed', badKey.response.status === 401)

    const unlinked = store.createKey({
      code: 'DDDD-DDDD-DDDD',
      by: OWNER,
      durationMs: 7 * DAY,
      accounts: 2,
    })
    const redeemed = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: jar,
      body: { key: unlinked.code },
    })
    check(
      'a valid key unlocks the dashboard',
      redeemed.response.status === 200 && redeemed.data?.access?.ok === true
    )
    check('redeeming claims the key', store.key(unlinked.code)?.claimedBy === me.data?.user?.discordId)
    const redeemedJar = cookieJar(redeemed.response)
    check('redeeming refreshes the session', /helix_session=/.test(redeemedJar) && redeemedJar !== jar)

    const unlockedMe = await request(base, '/api/me', { cookie: redeemedJar })
    check('the redeemed session still has access', unlockedMe.data?.access?.ok === true)

    // A second key stacks onto the first: more accounts, its own expiry.
    const additional = store.createKey({
      by: OWNER,
      durationMs: 3 * DAY,
      accounts: 3,
    })
    const stacked = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: redeemedJar,
      body: { key: additional.code },
    })
    check(
      'a second key redeems while access is active',
      stacked.response.status === 200 && stacked.data?.access?.ok === true
    )
    check('the second key adds its accounts', stacked.data?.access?.allowed === 5)
    check(
      'the dashboard payload lists both keys',
      stacked.data?.access?.whitelist?.grants?.length === 2 &&
        stacked.data.access.whitelist.grants.every((grant) => !!grant.masked)
    )
    const stackedJar = cookieJar(stacked.response)
    const stackedMe = await request(base, '/api/me', { cookie: stackedJar })
    check('the stacked access survives a reload', stackedMe.data?.access?.allowed === 5)

    const sameKey = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: stackedJar,
      body: { key: additional.code },
    })
    check('the same key cannot add accounts twice', sameKey.response.status === 409)
    check(
      'the duplicate-key message is specific',
      sameKey.data?.error === 'You already redeemed that key.'
    )
    check('the failed duplicate does not change the total', store.allowedAccounts(me.data?.user?.discordId) === 5)

    const signOut = await request(base, '/api/logout', { method: 'POST', cookie: stackedJar })
    check('a web account can sign out', signOut.response.status === 200)

    const signedIn = await request(base, '/api/login', {
      method: 'POST',
      body: { username: 'WEBUSER', password: 'secretpass1' },
    })
    check(
      'username and password sign back in',
      signedIn.response.status === 200 && signedIn.data?.ok === true
    )
    const signedJar = cookieJar(signedIn.response)
    const signedMe = await request(base, '/api/me', { cookie: signedJar })
    check('the returning web account keeps its access', signedMe.data?.access?.ok === true)

    // Redeeming never links the web account to Discord, even when an older
    // build pre-linked the key to somebody.
    const legacyKey = key('EEEE-EEEE-EEEE')
    legacyKey.ownerId = CUSTOMER
    legacyKey.ownerName = 'customer'
    const second = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'seconduser', password: 'secretpass2' },
    })
    check('a second web account can register', second.response.status === 200)
    const secondJar = cookieJar(second.response)
    const bound = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: secondJar,
      body: { key: legacyKey.code },
    })
    check('redeeming a legacy key succeeds', bound.response.status === 200)
    check(
      'the web account keeps its own identity',
      /^web-[a-f0-9]{24}$/.test(bound.data?.user?.discordId || '')
    )
    check('the web account is still not linked', bound.data?.user?.linked === false)
    check('the redeeming account gets its access', bound.data?.access?.ok === true)
    check(
      'the key is claimed by the web account',
      store.key(legacyKey.code)?.claimedBy === bound.data?.user?.discordId
    )

    const third = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'thirduser', password: 'secretpass3' },
    })
    const thirdJar = cookieJar(third.response)
    const stolen = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: thirdJar,
      body: { key: legacyKey.code },
    })
    check('another account cannot reuse the key', stolen.response.status === 409)

    // Remembered browser for a username/password login.
    const device = 'a1b2c3d4e5f60718'
    const remembered = await request(base, '/api/login', {
      method: 'POST',
      headers: { 'X-Helix-Device': device },
      body: { username: 'webuser', password: 'secretpass1' },
    })
    const rememberedJar = cookieJar(remembered.response)
    check('a web login remembers the browser', /helix_device=/.test(rememberedJar))
    const restored = await request(base, '/api/device/restore', {
      method: 'POST',
      cookie: rememberedJar,
      headers: { 'X-Helix-Device': device },
    })
    check('a remembered web browser skips the password', restored.data?.ok === true)
  }

  console.log('\n--- the dev dashboard has its own session ---')
  {
    const device = 'feedfacefeedface'
    // A customer signs in on this browser first. No `X-Helix-Device` here, so
    // no remembered device exists: a dev-only request below cannot silently
    // fall back to the customer session.
    const customer = await request(base, '/api/login', {
      method: 'POST',
      body: { key: global.loginKey },
    })
    const customerJar = cookieJar(customer.response)
    check('the customer is signed in first', /helix_session=/.test(customerJar))

    const devKey = site.dev.access.keys[0].code
    const devLogin = await request(base, '/api/dev/login', {
      method: 'POST',
      headers: { 'X-Helix-Device': device },
      body: { key: devKey },
    })
    const devJar = cookieJar(devLogin.response)
    check('a dev sign-in sets a cookie of its own', /helix_dev_session=/.test(devJar))
    check('a dev sign-in never overwrites the customer session', !/helix_session=/.test(devJar))
    check('a dev sign-in never becomes the remembered customer device', !/helix_device=/.test(devJar))

    // Both cookies in one browser: neither dashboard may lose the other.
    const both = `${customerJar}; ${devJar}`
    const me = await request(base, '/api/me', { cookie: both, headers: { 'X-Helix-Device': device } })
    check(
      'the customer session survives a dev sign-in',
      me.response.status === 200 && me.data?.user?.discordId === OWNER
    )
    const devState = await request(base, '/api/dev/state', { cookie: both, headers: { 'X-Helix-Device': device } })
    check(
      'the dev ledger works next to the customer session',
      devState.response.status === 200 && devState.data?.ok === true
    )
    const devOnly = await request(base, '/api/dev/state', { cookie: devJar, headers: { 'X-Helix-Device': device } })
    check('the dev ledger needs only the dev cookie', devOnly.response.status === 200)

    // Auto cashout is a separate dev page. Its APIs use the same dev cookie;
    // the main username is saved once and reused as the `/tpa` target.
    const cashoutAuth = { cookie: devJar, headers: { 'X-Helix-Device': device } }

    const devPage = await request(base, '/dev')
    check(
      'the farm page links to auto cashout above the summary',
      devPage.response.status === 200 &&
        /href="\/dev\/cashout"/.test(devPage.text) &&
        devPage.text.indexOf('cashout-banner') < devPage.text.indexOf('class="summary"')
    )
    const cashoutAsset = await request(base, '/assets/cashout.js')
    check(
      'the cashout page script is served',
      cashoutAsset.response.status === 200 && /start-cashout/.test(cashoutAsset.text)
    )
    const devCss = await request(base, '/assets/dev.css')
    check('the cashout styles are served', /\bcashout-banner\b/.test(devCss.text))
    check('the verify command form is styled', /\.command-input\b/.test(devCss.text))
    const devAsset = await request(base, '/assets/dev.js')
    check(
      'each dev account offers a verify command',
      /actionButton\('Verify'/.test(devAsset.text) &&
        /function verifyAccount\(/.test(devAsset.text) &&
        /\/api\/dev\/accounts\//.test(devAsset.text) &&
        /\/chat'/.test(devAsset.text)
    )
    check(
      'the skellies/stars switch sits next to donut mode',
      /id="units-toggle"/.test(devPage.text) &&
        /id="donut-toggle"/.test(devPage.text) &&
        devPage.text.indexOf('id="units-toggle"') < devPage.text.indexOf('id="donut-toggle"') &&
        /id="skellies-label"/.test(devPage.text) &&
        /id="skellies-column"/.test(devPage.text) &&
        /aria-checked="true"/.test(devPage.text)
    )
    check(
      'the switch only changes the units, never the numbers',
      /function setSkellyMode\(on, persist\)/.test(devAsset.text) &&
        /skellyMode \? fmtSkellies\(account\.skelliesToday\) : fmtInt\(account\.starsToday\)/.test(devAsset.text) &&
        /skellyMode\s*\?\s*fmtSkellies\(totals\.skelliesToday\)\s*:\s*fmtInt\(starsToday\)/.test(devAsset.text) &&
        /skellyMode \? 'Skellies this session' : 'Stars this session'/.test(devAsset.text) &&
        /skellyMode \? 'Skellies' : 'Stars'/.test(devAsset.text) &&
        /localStorage\.getItem\('helix-dev-units'\)/.test(devAsset.text) &&
        /on\('units-toggle', 'click'/.test(devAsset.text) &&
        /<div class="mode-dock">/.test(devPage.text) &&
        /\.mode-dock \{[\s\S]*?position: fixed;[\s\S]*?display: flex;/.test(devCss.text) &&
        !/#units-toggle \{ right:/.test(devCss.text) &&
        /\.mode-toggle \{[\s\S]*?white-space: nowrap;/.test(devCss.text)
    )

    const devVerifyAnon = await request(base, '/api/dev/accounts/not-a-real-account/chat', {
      method: 'POST',
      body: { text: '/verify 123456' },
    })
    check('the verify command relay needs a dev session', devVerifyAnon.response.status === 401)

    const cashoutPage = await request(base, '/dev/cashout')
    check(
      'the cashout page is served separately',
      cashoutPage.response.status === 200 &&
        /Auto cashout/.test(cashoutPage.text) &&
        /Main account username/.test(cashoutPage.text) &&
        /assets\/cashout\.js/.test(cashoutPage.text) &&
        !/gate-key|Access key/.test(cashoutPage.text)
    )
    const cashoutEmpty = await request(base, '/api/dev/cashout', cashoutAuth)
    check(
      'cashout starts with no saved main username',
      cashoutEmpty.response.status === 200 && cashoutEmpty.data?.mainUsername === null
    )
    const cashoutBad = await request(base, '/api/dev/cashout/main', {
      ...cashoutAuth,
      method: 'POST',
      body: { mainUsername: 'not a name' },
    })
    check('cashout rejects a bad main username', cashoutBad.response.status === 400)
    const cashoutSaved = await request(base, '/api/dev/cashout/main', {
      ...cashoutAuth,
      method: 'POST',
      body: { mainUsername: 'MainGuy' },
    })
    check(
      'cashout saves the main username',
      cashoutSaved.response.status === 200 && cashoutSaved.data?.mainUsername === 'MainGuy'
    )
    const cashoutRead = await request(base, '/api/dev/cashout', cashoutAuth)
    check('cashout reads the saved main username', cashoutRead.data?.mainUsername === 'MainGuy')
    const cashoutNoAccounts = await request(base, '/api/dev/cashout/start', {
      ...cashoutAuth,
      method: 'POST',
      body: { mainUsername: 'MainGuy' },
    })
    check('cashout refuses to start with no linked account', cashoutNoAccounts.response.status === 400)
    const cashoutStop = await request(base, '/api/dev/cashout/stop', {
      ...cashoutAuth,
      method: 'POST',
      body: {},
    })
    check('cashout stop is safe when nothing is running', cashoutStop.response.status === 200 && cashoutStop.data?.running === false)

    // The dev page reuses the account routes; the header is what makes them act
    // on `dev-1` while the customer cookie is also present.
    const devMe = await request(base, '/api/me', {
      cookie: both,
      headers: { 'X-Helix-Device': device, 'X-Helix-Dev': '1' },
    })
    check(
      'a dev tab acts on the dev identity',
      devMe.response.status === 200 && devMe.data?.user?.discordId === 'dev-1'
    )

    // Dev accounts route through the provider (Webshare) pool. The customer
    // claim check on every dashboard load must leave those routes alone: it
    // used to switch them off, which put several dev accounts on one shared IP
    // where Hugo SMP pays only one of them.
    store.addAccount('dev-1', 'dev-proxy-key', { username: 'DevProxyPlayer' })
    store.setAccountProxy('dev-1', 'dev-proxy-key', {
      enabled: true,
      egress: 3,
      external: true,
      provider: 'webshare',
    })
    store.claimProxy(3, OTHER)
    const devReload = await request(base, '/api/me', {
      cookie: both,
      headers: { 'X-Helix-Device': device, 'X-Helix-Dev': '1' },
    })
    const devProxy = (store.account('dev-1', 'dev-proxy-key') || {}).proxy || {}
    check(
      'a dev dashboard load keeps the dev account on its own provider proxy',
      devReload.response.status === 200 &&
        devProxy.enabled === true &&
        devProxy.egress === 3 &&
        devProxy.external === true,
      JSON.stringify(devProxy)
    )
    store.releaseProxy(3, OTHER)

    // The dev page's Remove button reuses the account route with the dev header.
    const devRemove = await request(base, '/api/account/dev-proxy-key', {
      cookie: both,
      method: 'DELETE',
      headers: { 'X-Helix-Device': device, 'X-Helix-Dev': '1' },
    })
    check(
      'the dev page can remove a dev account',
      devRemove.response.status === 200 && !store.account('dev-1', 'dev-proxy-key'),
      `${devRemove.response.status} ${JSON.stringify(devRemove.data)}`
    )

    // The bug this replaces: a dev token used to land in `helix_session`, so
    // the customer looked signed in but every account was gone. A dev token in
    // the customer cookie must now be ignored outright.
    const devToken = String(devJar.match(/helix_dev_session=([^;]+)/) || [])[1]
    const poisoned = await request(base, '/api/me', {
      cookie: `helix_session=${devToken}`,
      headers: { 'X-Helix-Device': '0123456789abcdef' },
    })
    check('a dev token cannot sign in the customer dashboard', poisoned.response.status === 401)

    const out = await request(base, '/api/dev/logout', {
      method: 'POST',
      cookie: both,
      headers: { 'X-Helix-Device': device },
    })
    check('dev sign-out clears the dev cookie', /helix_dev_session=(;|$)/.test(cookieJar(out.response)))
    const afterLogout = await request(base, '/api/me', { cookie: both, headers: { 'X-Helix-Device': device } })
    check('dev sign-out leaves the customer signed in', afterLogout.response.status === 200)
  }

  console.log('\n--- remembered device ---')
  {
    const device = 'abcdef1234567890'
    const remembered = await request(base, '/api/login', {
      method: 'POST',
      headers: { 'X-Helix-Device': device },
      body: { key: global.loginKey },
    })
    check('login with a fingerprint remembers the device', remembered.data?.remembered === true)
    const jar = cookieJar(remembered.response)
    check('login sets both the session and device cookies', /helix_session=/.test(jar) && /helix_device=/.test(jar))
    check('login reports the remembered device', remembered.response.status === 200)

    const restored = await request(base, '/api/device/restore', {
      method: 'POST',
      cookie: jar,
      headers: { 'X-Helix-Device': device },
    })
    check('a matching device signs back in without the key', restored.response.status === 200 && restored.data?.ok === true)
    const restoredCookie = cookieFrom(restored.response)
    check('restoring issues a fresh session', /helix_session=/.test(restoredCookie))
    const deviceOnly = jar
      .split('; ')
      .filter((part) => part.startsWith('helix_device='))
      .join('; ')
    const browserCookies = `${restoredCookie}; ${deviceOnly}`

    const me = await request(base, '/api/me', {
      cookie: browserCookies,
      headers: { 'X-Helix-Device': device },
    })
    check('the restored session works', me.response.status === 200 && me.data?.user?.discordId === OWNER)
    check('me reports the remembered device', me.data?.device?.remembered === true && me.data?.device?.ip === '127.0.x.x')

    const wrongDevice = await request(base, '/api/device/restore', {
      method: 'POST',
      cookie: jar,
      headers: { 'X-Helix-Device': 'ffffffffffffffff' },
    })
    check(
      'another browser fingerprint cannot restore the session',
      wrongDevice.response.status === 200 && wrongDevice.data?.ok === false
    )

    const noFingerprint = await request(base, '/api/device/restore', { method: 'POST', cookie: jar })
    check(
      'a missing fingerprint cannot restore the session',
      noFingerprint.response.status === 200 && noFingerprint.data?.ok === false
    )

    // A new network (or a phone moving to mobile data) must not matter, and a
    // browser whose cookie was cleared can still be recognised by its own id.
    const newHost = await request(base, '/api/device/restore', {
      method: 'POST',
      headers: { 'X-Helix-Device': device, 'CF-Connecting-IP': '203.0.113.50' },
    })
    check(
      'the same browser restores from a new network without its cookie',
      newHost.response.status === 200 && newHost.data?.remembered === true
    )

    const newHostWrong = await request(base, '/api/device/restore', {
      method: 'POST',
      headers: { 'X-Helix-Device': 'eeeeeeeeeeeeeeee', 'CF-Connecting-IP': '203.0.113.50' },
    })
    check(
      'a new network still needs this browser’s own id',
      newHostWrong.response.status === 200 && newHostWrong.data?.ok === false
    )

    // Two people signed in on one Wi-Fi: each phone keeps its own id, so each
    // restore can only reach the account that signed in on that phone.
    const aliceId = 'a1'.repeat(16)
    const bobId = 'b2'.repeat(16)
    const sharedIp = '198.51.100.7'
    const alice = await request(base, '/api/register', {
      method: 'POST',
      headers: { 'X-Helix-Device': aliceId, 'CF-Connecting-IP': sharedIp },
      body: { username: 'wifi-alice', password: 'secretpass1' },
    })
    const bob = await request(base, '/api/register', {
      method: 'POST',
      headers: { 'X-Helix-Device': bobId, 'CF-Connecting-IP': sharedIp },
      body: { username: 'wifi-bob', password: 'secretpass1' },
    })
    const aliceMe = await request(base, '/api/me', {
      cookie: cookieJar(alice.response),
      headers: { 'X-Helix-Device': aliceId, 'CF-Connecting-IP': sharedIp },
    })
    const bobMe = await request(base, '/api/me', {
      cookie: cookieJar(bob.response),
      headers: { 'X-Helix-Device': bobId, 'CF-Connecting-IP': sharedIp },
    })
    const aliceRestore = await request(base, '/api/device/restore', {
      method: 'POST',
      headers: { 'X-Helix-Device': aliceId, 'CF-Connecting-IP': sharedIp },
    })
    const bobRestore = await request(base, '/api/device/restore', {
      method: 'POST',
      headers: { 'X-Helix-Device': bobId, 'CF-Connecting-IP': sharedIp },
    })
    check(
      'two accounts on one Wi-Fi are two different identities',
      aliceMe.response.status === 200 &&
        bobMe.response.status === 200 &&
        aliceMe.data?.user?.discordId !== bobMe.data?.user?.discordId
    )
    check(
      'each phone on the shared Wi-Fi restores its own account',
      aliceRestore.data?.user?.id === aliceMe.data?.user?.discordId &&
        bobRestore.data?.user?.id === bobMe.data?.user?.discordId
    )
    check(
      'one phone can never restore the other account',
      aliceRestore.data?.user?.id !== bobMe.data?.user?.discordId &&
        bobRestore.data?.user?.id !== aliceMe.data?.user?.discordId
    )

    // The exact old failure: a second phone of the same model, on the same
    // Wi-Fi, sends identical per-part hashes. Those parts must be ignored.
    const identicalParts =
      'browser=1111aaaa,platform=2222bbbb,lang=3333cccc,langs=4444dddd,timezone=5555eeee,' +
      'depth=6666ffff,cores=7777aaaa,memory=8888bbbb,touch=9999cccc,canvas=aaaabbbb'
    const sameModelIp = '192.0.2.44'
    const sameModel = await request(base, '/api/register', {
      method: 'POST',
      headers: {
        'X-Helix-Device': 'f1'.repeat(16),
        'X-Helix-Device-Parts': identicalParts,
        'CF-Connecting-IP': sameModelIp,
      },
      body: { username: 'same-model-phone', password: 'secretpass1' },
    })
    check('the same-model phone signs in', sameModel.response.status === 200)
    const sameModelTwin = await request(base, '/api/device/restore', {
      method: 'POST',
      headers: {
        'X-Helix-Device': 'f2'.repeat(16),
        'X-Helix-Device-Parts': identicalParts,
        'X-Helix-Device-Legacy': 'f3'.repeat(16),
        'CF-Connecting-IP': sameModelIp,
      },
    })
    check(
      'identical hardware parts on one Wi-Fi never restore another account',
      sameModelTwin.response.status === 200 && sameModelTwin.data?.ok === false
    )
    const cfLogin = await request(base, '/api/login', {
      method: 'POST',
      headers: { 'X-Helix-Device': 'ccccddddeeeeffff', 'CF-Connecting-IP': '203.0.113.9' },
      body: { key: global.loginKey },
    })
    const cfJar = cookieJar(cfLogin.response)
    const cfMe = await request(base, '/api/me', {
      cookie: cfJar,
      headers: { 'X-Helix-Device': 'ccccddddeeeeffff', 'CF-Connecting-IP': '203.0.113.9' },
    })
    check('the real visitor ip is used behind the tunnel', cfMe.data?.device?.ip === '203.0.x.x')

    const forgotten = await request(base, '/api/device/forget', {
      method: 'POST',
      cookie: browserCookies,
      headers: { 'X-Helix-Device': device },
    })
    check('the device can be forgotten', forgotten.response.status === 200 && forgotten.data?.device?.remembered === false)
    const afterForget = await request(base, '/api/device/restore', {
      method: 'POST',
      cookie: jar,
      headers: { 'X-Helix-Device': device },
    })
    check(
      'a forgotten device stays forgotten',
      afterForget.response.status === 200 && afterForget.data?.ok === false
    )
    const afterForgetFingerprint = await request(base, '/api/device/restore', {
      method: 'POST',
      headers: { 'X-Helix-Device': device },
    })
    check(
      'a forgotten device cannot be restored by browser id alone',
      afterForgetFingerprint.response.status === 200 && afterForgetFingerprint.data?.ok === false
    )

    // A session belongs to the browser that created it, so a copied cookie
    // cannot keep working on a different phone.
    const tiedId = 'd1'.repeat(16)
    const tiedLogin = await request(base, '/api/login', {
      method: 'POST',
      headers: { 'X-Helix-Device': tiedId },
      body: { key: global.loginKey },
    })
    const tiedJar = cookieJar(tiedLogin.response)
    const tiedOk = await request(base, '/api/me', {
      cookie: tiedJar,
      headers: { 'X-Helix-Device': tiedId },
    })
    const tiedWrong = await request(base, '/api/me', {
      cookie: tiedJar,
      headers: { 'X-Helix-Device': 'e5'.repeat(16) },
    })
    const tiedToken = decodeURIComponent((tiedJar.match(/helix_session=([^;]+)/) || [])[1] || '')
    check('a session works in the browser that created it', tiedOk.response.status === 200)
    check('the same session is refused in another browser', tiedWrong.response.status === 401)
    check(
      'a browser mismatch ends the saved session',
      !!tiedToken && sessionStore.get(tiedToken) === null
    )

    // The id must come from local storage, not from hardware or the network:
    // two identical phones would otherwise look like one device again.
    const deviceScript = await request(base, '/assets/device.js')
    check(
      'the browser id is a stored random value, not a hardware fingerprint',
      deviceScript.response.status === 200 &&
        deviceScript.text.includes('localStorage.getItem') &&
        deviceScript.text.includes('getRandomValues') &&
        !deviceScript.text.includes('hardwareConcurrency') &&
        !deviceScript.text.includes('userAgent') &&
        !deviceScript.text.includes('createElement')
    )
  }

  console.log('\n--- origin checks ---')
  {
    const badOrigin = await request(base, '/api/me', {
      cookie: global.cookie,
      headers: { Origin: 'https://evil.example' },
    })
    check('a foreign origin is refused', badOrigin.response.status === 403)
  }

  console.log('\n--- account linking ---')
  {
    const startLink = await request(base, '/api/account/link', {
      method: 'POST',
      cookie: global.cookie,
    })
    check('a link job starts', startLink.response.status === 202 && !!startLink.data?.id)
    check('the device code is returned', startLink.data?.code?.userCode === 'ABCD-EFGH')
    check(
      'the sign-in link carries the code',
      /otc=ABCD-EFGH$/.test(startLink.data?.code?.verificationUriComplete || '')
    )
    const status = await request(base, `/api/account/link/${startLink.data.id}`, { cookie: global.cookie })
    check('the link job completes', status.data?.state === 'done')
    check('the linked username is returned', status.data?.account?.username === 'WebPlayer')

    const me = await request(base, '/api/me', { cookie: global.cookie })
    const account = me.data?.accounts?.find((entry) => entry.username === 'WebPlayer')
    check('the account appears on the dashboard', !!account)
    check('the account starts offline', account?.state === 'offline')
    global.authKey = account?.authKey
  }

  console.log('\n--- a new connect attempt never reuses an old sign-in ---')
  {
    const release = async () => {
      accounts.control.waiters.splice(0).forEach((resolve) => resolve())
      await new Promise((resolve) => setTimeout(resolve, 30))
    }
    const linkedBefore = store.accounts(CUSTOMER).length

    accounts.control.hold = 1
    const first = await request(base, '/api/account/link', { method: 'POST', cookie: global.cookie })
    check('the first attempt is pending', first.response.status === 202 && first.data?.state === 'pending')

    const second = await request(base, '/api/account/link', { method: 'POST', cookie: global.cookie })
    check('clicking connect again starts a brand new job', second.data?.id !== first.data?.id)
    check('the new job carries its own code', second.data?.code?.userCode === 'ABCD-EFGH')

    const replaced = await request(base, `/api/account/link/${first.data.id}`, { cookie: global.cookie })
    check('the replaced job is gone', replaced.response.status === 404)

    await release()
    check('the replaced sign-in adds nothing', store.accounts(CUSTOMER).length === linkedBefore)

    accounts.control.hold = 1
    const cancel = await request(base, '/api/account/link', { method: 'POST', cookie: global.cookie })
    const cancelled = await request(base, `/api/account/link/${cancel.data.id}`, {
      method: 'DELETE',
      cookie: global.cookie,
    })
    check('closing the modal cancels the sign-in', cancelled.response.status === 200 && cancelled.data?.cancelled === true)
    const afterCancel = await request(base, `/api/account/link/${cancel.data.id}`, { cookie: global.cookie })
    check('a cancelled job cannot be polled', afterCancel.response.status === 404)
    await release()
    check('a cancelled sign-in adds nothing', store.accounts(CUSTOMER).length === linkedBefore)

    const unknown = await request(base, '/api/account/link/not-a-job', { method: 'DELETE', cookie: global.cookie })
    check('cancelling an unknown job is refused', unknown.response.status === 404)
  }

  console.log('\n--- account controls ---')
  {
    const started = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/start`, {
      method: 'POST',
      cookie: global.cookie,
    })
    check('an account starts', started.response.status === 200 && started.data?.accounts?.[0]?.online === true)

    const balance = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/balance`, {
      method: 'POST',
      cookie: global.cookie,
    })
    check(
      'a balance can be read',
      balance.response.status === 200 && balance.data?.balance === 'Your balance is 1,234,567 coins'
    )

    const macro = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/macro`, {
      method: 'POST',
      cookie: global.cookie,
      body: { key: 'chatRelay', enabled: true },
    })
    check('a macro toggles on', macro.response.status === 200 && macro.data?.accounts?.[0]?.macros?.chatRelay === true)

    const chat = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/chat`, {
      method: 'POST',
      cookie: global.cookie,
      body: { message: 'hello from the website\nsecond line' },
    })
    check('chat is typed into the game', chat.response.status === 200 && chat.data?.text === 'hello from the website second line')
    check('chat reached the fake session', slots.sent[0] === 'hello from the website second line')

    const tooLong = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/chat`, {
      method: 'POST',
      cookie: global.cookie,
      body: { message: 'x'.repeat(500) },
    })
    check('chat is capped', tooLong.data?.text?.length === testConfig.CHAT_RELAY_MAX_LENGTH)

    console.log('\n--- dashboard console ---')
    {
      const anonymous = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/console`)
      check('the console needs a session', anonymous.response.status === 401)

      const foreign = await request(base, '/api/account/NOPE-NOPE-NOPE/console', { cookie: global.cookie })
      check('the console refuses an account you do not own', foreign.response.status === 404)

      consoleSlots.emit('log', {
        userId: OWNER,
        authKey: global.authKey,
        message: '\u00a7aonline as \u00a7fWebPlayer',
      })
      consoleSlots.emit('chat', {
        userId: OWNER,
        authKey: global.authKey,
        text: 'Welcome to the server!\n',
      })
      // The same account key under another user must stay in its own buffer.
      consoleSlots.emit('log', { userId: OTHER, authKey: global.authKey, message: 'not yours' })

      const view = await request(
        base,
        `/api/account/${encodeURIComponent(global.authKey)}/console?after=0`,
        { cookie: global.cookie }
      )
      const lines = view.data?.lines || []
      check(
        'the console streams bot logs and chat',
        view.response.status === 200 &&
          lines.some((line) => line.kind === 'log' && line.text === 'online as WebPlayer') &&
          lines.some((line) => line.kind === 'chat' && line.text === 'Welcome to the server!')
      )
      check(
        'the console strips formatting and never leaks another user',
        !lines.some((line) => line.text.includes('not yours')) &&
          !lines.some((line) => line.text.includes('\u00a7'))
      )
      check(
        'the console returns a cursor',
        Number.isInteger(view.data?.cursor) && view.data.cursor === lines[lines.length - 1]?.id
      )

      const idle = await request(
        base,
        `/api/account/${encodeURIComponent(global.authKey)}/console?after=${view.data.cursor}`,
        { cookie: global.cookie }
      )
      check(
        'the cursor only returns new lines',
        idle.response.status === 200 &&
          idle.data?.lines?.length === 0 &&
          idle.data?.cursor === view.data.cursor
      )

      const sent = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/chat`, {
        method: 'POST',
        cookie: global.cookie,
        body: { message: 'from the console' },
      })
      const echoed = await request(
        base,
        `/api/account/${encodeURIComponent(global.authKey)}/console?after=${view.data.cursor}`,
        { cookie: global.cookie }
      )
      check(
        'your own message is echoed in the console',
        sent.response.status === 200 &&
          echoed.data?.lines?.some((line) => line.kind === 'out' && line.text === 'from the console')
      )

      // A dashboard keeps its cursor while the bot restarts. Ids must keep
      // moving forward or the next poll would never match a new line.
      const beforeRestart = new AccountConsole({ now: () => 2_000 })
      const stale = beforeRestart.push(OWNER, 'restart-key', 'log', 'before')
      const afterRestart = new AccountConsole({ now: () => 3_000 })
      afterRestart.push(OWNER, 'restart-key', 'log', 'after')
      const replay = afterRestart.read(OWNER, 'restart-key', stale.id)
      check(
        'a bot restart does not freeze an open console',
        replay.lines.length === 1 && replay.lines[0].text === 'after' && replay.cursor > stale.id
      )
    }

    console.log('\n--- dashboard page ---')
    {
      const page = await request(base, '/dashboard', { cookie: global.cookie })
      check(
        'the dashboard page is served',
        page.response.status === 200 && /data-account-list/.test(page.text)
      )
      check(
        'the dashboard loads the marketing theme',
        /href="\/_astro\/dashboard\.css(?:\?[^"]*)?"/.test(page.text) &&
          /href="\/assets\/helix\.css(?:\?[^"]*)?"/.test(page.text)
      )
      check(
        'the dashboard uses the cream palette',
        /<meta name="theme-color" content="#FFF9F6">/.test(page.text) &&
          /<meta name="color-scheme" content="light">/.test(page.text) &&
          !/#0b080a/i.test(page.text)
      )
      check(
        'the dashboard uses the brand icons and logo',
        /rel="icon" href="\/brand\/helix-32\.png"/.test(page.text) &&
          /rel="apple-touch-icon" href="\/brand\/helix-180\.png"/.test(page.text) &&
          /src="\/brand\/helix-logo\.png"/.test(page.text)
      )
      check(
        'the dashboard header links the marketing pages',
        ['/features', '/pricing', '/faq', '/docs'].every((route) => page.text.includes(`href="${route}"`))
      )
      check(
        'the dashboard keeps every script hook',
        [
          'data-account-list',
          'data-nav-toggle',
          'data-mobile-nav',
          'data-logout',
          'data-redeem-form',
          'data-redeem-extra-form',
          'data-license-keys',
          'data-license-accounts',
          'data-macros-card',
          'data-proxy-graph',
          'data-chat-form',
          'data-chat-account-pick',
          'data-console-log',
          'data-alerts-form',
        ].every((hook) => page.text.includes(hook))
      )
      check(
        'the dashboard boot script keeps its hash',
        /script-src 'self' 'sha256-\/x7W7R75k8Roq0WaVRQX9blP4OufE5xbAdzklGxsgpw='/.test(
          page.response.headers.get('content-security-policy') || ''
        ) && /document\.documentElement\.classList\.add\('js'\)/.test(page.text)
      )
      check(
        'the dashboard loads the per-browser id script',
        /src="\/assets\/device\.js\?v=20261116-device"/.test(page.text)
      )
      const dashboardCss = await request(base, '/_astro/dashboard.css')
      check(
        'the dashboard stylesheet is served',
        dashboardCss.response.status === 200 &&
          /text\/css/.test(dashboardCss.response.headers.get('content-type') || '') &&
          /\.dash-page/.test(dashboardCss.text)
      )
      check(
        'the dashboard stylesheet has no remote or inline imports',
        !/url\((['"]?)https?:/i.test(dashboardCss.text) && !/@import/i.test(dashboardCss.text)
      )
      check(
        'console lines wrap inside the drawer instead of being clipped',
        /\.console-line\s*\{[^}]*align-items:\s*flex-start/.test(dashboardCss.text) &&
          /\.console-text\s*\{[^}]*min-width:\s*0/.test(dashboardCss.text) &&
          /\.console-text\s*\{[^}]*overflow-wrap:\s*anywhere/.test(dashboardCss.text) &&
          /\.console-text\s*\{[^}]*word-break:\s*break-word/.test(dashboardCss.text) &&
          /\.console-text\s*\{[^}]*white-space:\s*pre-wrap/.test(dashboardCss.text)
      )
      const dashboardJs = await request(base, '/assets/dashboard.js')
      check(
        'account cards are containers, not nested buttons',
        /<div class="account-card/.test(dashboardJs.text) && !/<article class="account-card/.test(dashboardJs.text)
      )
    }

    console.log('\n--- dashboard views ---')
    {
      for (const route of ['/accounts', '/proxies', '/activity', '/dashboard/macros']) {
        const anonymous = await request(base, route)
        check(
          `${route} needs a session`,
          anonymous.response.status === 302 &&
            anonymous.response.headers.get('location') === '/login'
        )
      }

      const pages = {
        '/accounts': 'accounts',
        '/proxies': 'proxies',
        '/activity': 'activity',
        '/dashboard/macros': 'macros',
      }
      for (const [route, view] of Object.entries(pages)) {
        const page = await request(base, route, { cookie: global.cookie })
        check(
          `${route} serves the shared dashboard shell`,
          page.response.status === 200 &&
            page.text.includes(`data-view-panel="${view}"`) &&
            /src="\/scripts\/view\.js(?:\?v=[^"]+)?"/.test(page.text)
        )
      }

      const slash = await request(base, '/dashboard/macros/', { cookie: global.cookie })
      check(
        'a trailing slash still serves the macros view',
        slash.response.status === 200 && slash.text.includes('data-view-panel="macros"')
      )

      const overview = await request(base, '/dashboard', { cookie: global.cookie })
      check(
        'every view lives in one dashboard document',
        ['overview', 'accounts', 'proxies', 'activity', 'macros'].every((view) =>
          overview.text.includes(`data-view-panel="${view}"`)
        )
      )
      check(
        'the dashboard nav exposes the clean urls',
        ['/dashboard', '/accounts', '/proxies', '/activity'].every((route) =>
          overview.text.includes(`href="${route}"`)
        )
      )

      const viewScript = await request(base, '/scripts/view.js')
      check(
        'the view bootstrap is served',
        viewScript.response.status === 200 &&
          /text\/javascript/.test(viewScript.response.headers.get('content-type') || '') &&
          /data-view/.test(viewScript.text)
      )
    }

    console.log('\n--- activity feed ---')
    {
      const anonymous = await request(base, '/api/activity')
      check('the activity feed needs a session', anonymous.response.status === 401)

      // The fake slot manager is not an EventEmitter, so the feed here is built
      // from the dashboard actions the earlier sections already performed.
      const feed = await request(base, '/api/activity?range=24h', { cookie: global.cookie })
      const events = feed.data?.events || []
      check(
        'the activity feed returns a timeline',
        feed.response.status === 200 && Array.isArray(events) && events.length > 0
      )
      check(
        'dashboard actions appear in the timeline',
        events.some((event) => event.kind === 'account' && event.title)
      )
      check(
        'activity events carry an id and a timestamp',
        events.every((event) => Number.isInteger(event.id) && Number(event.at) > 0)
      )
      check(
        'the feed counts and summarises the range',
        feed.data?.counts?.account >= 1 &&
          feed.data?.summary?.sessions === feed.data.counts.session &&
          (feed.data.summary.uptime === null || typeof feed.data.summary.uptime === 'number')
      )
      check(
        'the feed never leaks another user',
        events.every((event) => !/not yours/i.test(event.detail || ''))
      )

      const junk = await request(base, '/api/activity?range=forever', { cookie: global.cookie })
      check(
        'an unknown range falls back to 24h',
        junk.response.status === 200 && junk.data?.range === '24h'
      )

      const week = await request(base, '/api/activity?range=7d', { cookie: global.cookie })
      check(
        'a wider range keeps the same events',
        week.response.status === 200 &&
          week.data?.range === '7d' &&
          (week.data?.events || []).length >= events.length
      )

      // Unit checks on the in-memory ring: ranges normalise, the buffer is
      // bounded, ids keep moving and the summary counts by kind.
      const log = new ActivityLog({ limit: 3, now: () => 10_000 })
      check('ranges normalise', normalizeRange('7d') === '7d' && normalizeRange('9y') === '24h')
      check('the ring honours a minimum size', log.limit === 20)
      for (let index = 0; index < 25; index++) {
        log.push(OWNER, { kind: 'kick', title: `Kick ${index}` })
      }
      check('the ring buffer stays bounded', log.list(OWNER, { limit: 100 }).length === 20)
      const ids = log.list(OWNER, { limit: 100 }).map((event) => event.id)
      check(
        'ids keep moving forward',
        ids.every((id, index) => index === 0 || id > ids[index - 1])
      )
      const snapshot = log.summary(OWNER, { range: '24h', now: 10_000 })
      check(
        'the summary counts by kind',
        snapshot.counts.kick === 20 &&
          snapshot.sessions === 0 &&
          snapshot.total === 20 &&
          snapshot.counts.session === 0 &&
          snapshot.counts.account === 0
      )
      log.push(OWNER, { kind: 'session', title: 'Session started' })
      log.clear(OWNER)
      check('clearing drops the user buffer', log.list(OWNER, { limit: 100 }).length === 0)
    }

    console.log('\n--- macro studio ---')
    {
      const dashboard = await request(base, '/dashboard', { cookie: global.cookie })
      check(
        'the dashboard links to the macro studio',
        dashboard.response.status === 200 &&
          /href="\/(?:dashboard\/)?macros"[^>]*>Macros</.test(dashboard.text)
      )

      const anonymousPage = await request(base, '/macros')
      check(
        'the macro studio needs a session',
        anonymousPage.response.status === 302 && anonymousPage.response.headers.get('location') === '/login'
      )
      const anonymousApi = await request(base, '/api/macros')
      check('the macro API needs a session', anonymousApi.response.status === 401)

      const page = await request(base, '/macros?embed=1', { cookie: global.cookie })
      const retired = await request(base, '/macros', { cookie: global.cookie })
      check(
        'the macro studio is served only as a dashboard embed',
        retired.response.status === 302 &&
          retired.response.headers.get('location') === '/dashboard/macros' &&
          page.response.status === 200 &&
          /data-macro-list/.test(page.text) &&
          /data-preset-grid/.test(page.text)
      )
      check(
        'the macro studio loads its styles and script',
        /\/assets\/macros\.css/.test(page.text) && /\/assets\/macros\.js/.test(page.text)
      )
      const macrosJs = await request(base, '/assets/macros.js')
      check(
        'the preset gallery offers the Afk area flow',
        macrosJs.response.status === 200 &&
          /name: 'Afk area'/.test(macrosJs.text) &&
          /text: '\/spawn'/.test(macrosJs.text) &&
          /text: '\/afk'/.test(macrosJs.text) &&
          /everySec: 1800/.test(macrosJs.text)
      )
      check(
        'the macro studio loads the per-browser id script',
        /src="\/assets\/device\.js\?v=20261116-device"/.test(page.text)
      )

      const list = await request(base, '/api/macros', { cookie: global.cookie })
      check(
        'the macro list starts empty',
        list.response.status === 200 && Array.isArray(list.data?.macros) && list.data.macros.length === 0
      )
      check(
        'a large trigger catalogue is sent',
        (list.data?.catalog?.triggers || []).length >= 30 &&
          (list.data?.catalog?.triggers || []).some((trigger) => trigger.type === 'join') &&
          (list.data?.catalog?.triggers || []).every((trigger) => Array.isArray(trigger.fields))
      )
      check(
        'the infinite trigger is offered',
        (list.data?.catalog?.triggers || []).some(
          (trigger) =>
            trigger.type === 'infinite' &&
            Array.isArray(trigger.fields) &&
            trigger.fields.some((field) => field.key === 'everySec')
        )
      )
      check(
        'a large action catalogue is sent',
        (list.data?.catalog?.actions || []).length >= 19 &&
          (list.data?.catalog?.actions || []).some((action) => action.type === 'chat') &&
          (list.data?.catalog?.actions || []).every((action) => Array.isArray(action.fields))
      )
      check(
        'the catalogue describes its fields for the editor',
        (list.data?.catalog?.actions || [])
          .find((action) => action.type === 'wait')
          ?.fields?.some((field) => field.key === 'seconds' && field.type === 'number')
      )
      check(
        'the macro limits are sent',
        list.data?.limits?.steps === 20 && list.data?.limits?.macros === 'unlimited'
      )
      check(
        'the macro limits describe the plan',
        list.data?.limits?.plan === 'legacy' && list.data?.limits?.planLabel === 'Full access'
      )
      check(
        'the account picker receives the linked account',
        (list.data?.accounts || []).some(
          (account) => account.authKey === global.authKey && account.online === true
        )
      )

      const created = await request(base, '/api/macros', {
        method: 'POST',
        cookie: global.cookie,
        body: {
          name: 'Welcome back',
          trigger: { type: 'join' },
          steps: [
            { type: 'chat', text: 'hello' },
            { type: 'wait', seconds: 1 },
          ],
          accounts: [global.authKey],
          enabled: true,
        },
      })
      const saved = created.data?.macro
      check(
        'a custom macro saves',
        created.response.status === 200 && saved?.name === 'Welcome back'
      )
      check('a custom macro gets an id', /^cm_[a-z0-9]+$/i.test(saved?.id || ''))
      check('the trigger is saved', saved?.trigger?.type === 'join')
      check('the steps are saved', saved?.steps?.length === 2)
      check('the assigned account is saved', saved?.accounts?.[0] === global.authKey)
      check('the macro is enabled', saved?.enabled === true)

      const nameless = await request(base, '/api/macros', {
        method: 'POST',
        cookie: global.cookie,
        body: { name: '   ', accounts: [global.authKey], steps: [{ type: 'chat', text: 'x' }] },
      })
      check('a nameless macro is refused', nameless.response.status === 400)

      const nameOnly = await request(base, '/api/macros', {
        method: 'POST',
        cookie: global.cookie,
        body: { name: 'Just a name' },
      })
      check(
        'a macro saves with only a name',
        nameOnly.response.status === 200 &&
          nameOnly.data?.macro?.name === 'Just a name' &&
          nameOnly.data?.macro?.steps?.length === 0 &&
          nameOnly.data?.macro?.accounts?.length === 0 &&
          nameOnly.data?.macro?.trigger?.type === 'manual'
      )
      await request(base, `/api/macros/${nameOnly.data?.macro?.id}`, {
        method: 'DELETE',
        cookie: global.cookie,
      })

      const updated = await request(base, `/api/macros/${saved.id}`, {
        method: 'PUT',
        cookie: global.cookie,
        body: {
          ...saved,
          name: 'Welcome v2',
          trigger: { type: 'timer', everySec: 30 },
          steps: [{ type: 'chat', text: '/home' }],
        },
      })
      check(
        'a custom macro updates',
        updated.response.status === 200 && updated.data?.macro?.name === 'Welcome v2'
      )
      check('the new trigger is saved', updated.data?.macro?.trigger?.everySec === 30)
      check('the new steps are saved', updated.data?.macro?.steps?.[0]?.text === '/home')

      const unknownUpdate = await request(base, '/api/macros/cm_missing', {
        method: 'PUT',
        cookie: global.cookie,
        body: { name: 'Ghost' },
      })
      check('an unknown macro cannot update', unknownUpdate.response.status === 404)

      const run = await request(base, `/api/macros/${saved.id}/run`, {
        method: 'POST',
        cookie: global.cookie,
        body: { accounts: [global.authKey] },
      })
      check('a saved macro runs', run.response.status === 200 && run.data?.run?.ok === true)
      check(
        'the runner receives the assigned account',
        macroRunner.calls[0]?.options?.authKeys?.[0] === global.authKey
      )

      const deleted = await request(base, `/api/macros/${saved.id}`, {
        method: 'DELETE',
        cookie: global.cookie,
      })
      check(
        'a custom macro deletes',
        deleted.response.status === 200 && deleted.data?.macros?.length === 0
      )
      const deletedAgain = await request(base, `/api/macros/${saved.id}`, {
        method: 'DELETE',
        cookie: global.cookie,
      })
      check('deleting twice is a 404', deletedAgain.response.status === 404)

      // A plan-limited customer: Standard allows one macro, Business is
      // unlimited, and accounts: can lower Business from 50 to 3.
      const planRegistration = await request(base, '/api/register', {
        method: 'POST',
        body: { username: 'planner', password: 'longenough1' },
      })
      const planJar = cookieJar(planRegistration.response)
      const standardKey = store.createKey({
        code: 'STND-ARD0-0001',
        by: OWNER,
        durationMs: DAY,
        plan: 'standard',
      })
      const standardRedeem = await request(base, '/api/redeem', {
        method: 'POST',
        cookie: planJar,
        body: { key: standardKey.code },
      })
      const standardJar = cookieJar(standardRedeem.response)
      check(
        'a standard key reports the standard plan',
        standardRedeem.data?.access?.plan?.id === 'standard',
        JSON.stringify(standardRedeem.data?.access?.plan)
      )
      check('standard allows one custom macro', standardRedeem.data?.limits?.macroLimit === 1)

      const standardMacros = await request(base, '/api/macros', { cookie: standardJar })
      check('the macro studio reports the standard limit', standardMacros.data?.limits?.macros === 1)
      const oneMacro = await request(base, '/api/macros', {
        method: 'POST',
        cookie: standardJar,
        body: { name: 'The one', steps: [{ type: 'chat', text: '/spawn' }] },
      })
      check('the first standard macro saves', oneMacro.response.status === 200)
      const secondMacro = await request(base, '/api/macros', {
        method: 'POST',
        cookie: standardJar,
        body: { name: 'One too many' },
      })
      check('the second standard macro is refused', secondMacro.response.status === 403)
      check(
        'the refusal explains the plan limit',
        /includes 1 custom macro/i.test(secondMacro.data?.error || ''),
        secondMacro.data?.error
      )

      const businessRegistration = await request(base, '/api/register', {
        method: 'POST',
        body: { username: 'planner-two', password: 'longenough1' },
      })
      const businessJarStart = cookieJar(businessRegistration.response)
      const businessKey = store.createKey({
        code: 'BUSI-NESS-0003',
        by: OWNER,
        durationMs: DAY,
        plan: 'business',
        accounts: 3,
      })
      const businessRedeem = await request(base, '/api/redeem', {
        method: 'POST',
        cookie: businessJarStart,
        body: { key: businessKey.code },
      })
      const businessJar = cookieJar(businessRedeem.response)
      check(
        'business with accounts: 3 keeps 3 slots',
        businessRedeem.data?.access?.allowed === 3,
        String(businessRedeem.data?.access?.allowed)
      )
      check(
        'business reports unlimited macros',
        businessRedeem.data?.access?.plan?.id === 'business' &&
          businessRedeem.data?.access?.plan?.macros === null
      )
      const businessMacros = await request(base, '/api/macros', { cookie: businessJar })
      check('the macro studio reports unlimited business macros', businessMacros.data?.limits?.macros === 'unlimited')
      const businessSecond = await request(base, '/api/macros', {
        method: 'POST',
        cookie: businessJar,
        body: { name: 'Plenty of room' },
      })
      check('business can add another macro', businessSecond.response.status === 200)

      store.revokeKey(standardKey.code)
      store.revokeKey(businessKey.code)
      const revokedPlanSession = await request(base, '/api/me', { cookie: businessJar })
      check(
        'revoking the last key locks the dashboard',
        revokedPlanSession.response.status === 200 &&
          revokedPlanSession.data?.access?.ok === false &&
          revokedPlanSession.data?.key === null
      )
    }

    const settings = await request(base, '/api/settings', {
      method: 'POST',
      cookie: global.cookie,
      body: { host: 'play.example.net', port: 25565, version: 'auto', balanceCommand: 'bal' },
    })
    check('server settings save', settings.response.status === 200 && settings.data?.settings?.host === 'play.example.net')
    check('the balance command gets a slash', settings.data?.settings?.balanceCommand === '/bal')

    check('alerts start without a webhook', settings.data?.settings?.webhookUrl === '')
    check(
      'alert toggles default on',
      settings.data?.settings?.alerts?.join === true &&
        settings.data?.settings?.alerts?.leave === true &&
        settings.data?.settings?.alerts?.kick === true &&
        settings.data?.settings?.alerts?.death === true
    )

    const webhook = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789'
    const savedAlerts = await request(base, '/api/alerts', {
      method: 'POST',
      cookie: global.cookie,
      body: {
        webhookUrl: webhook,
        alerts: { join: true, leave: false, kick: true, death: true },
      },
    })
    check(
      'alerts save',
      savedAlerts.response.status === 200 && savedAlerts.data?.settings?.webhookUrl === webhook
    )
    check('alert toggles save', savedAlerts.data?.settings?.alerts?.leave === false)

    const badWebhook = await request(base, '/api/alerts', {
      method: 'POST',
      cookie: global.cookie,
      body: { webhookUrl: 'https://example.com/api/webhooks/123/abc' },
    })
    check('a non-discord webhook is refused', badWebhook.response.status === 400)

    const testAlert = await request(base, '/api/alerts/test', {
      method: 'POST',
      cookie: global.cookie,
      body: { webhookUrl: webhook },
    })
    check('a test alert sends', testAlert.response.status === 200 && alerting.calls.length === 1)
    check('the test uses the saved webhook', alerting.calls[0]?.url === webhook)

    const secondTest = await request(base, '/api/alerts/test', {
      method: 'POST',
      cookie: global.cookie,
      body: { webhookUrl: webhook },
    })
    check('the test button is rate limited', secondTest.response.status === 429)

    const label = await request(base, `/api/account/${encodeURIComponent(global.authKey)}`, {
      method: 'PATCH',
      cookie: global.cookie,
      body: { label: 'Website account' },
    })
    check('the session label saves', label.response.status === 200 && label.data?.accounts?.[0]?.label === 'Website account')

    const perAccount = await request(base, `/api/account/${encodeURIComponent(global.authKey)}`, {
      method: 'PATCH',
      cookie: global.cookie,
      body: {
        server: {
          host: 'solo.example.net',
          port: 25570,
          version: '1.21.4',
          balanceCommand: 'money',
          edition: 'bedrock',
          bedrockOffline: true,
        },
      },
    })
    check(
      'an account can use its own server',
      perAccount.response.status === 200 && perAccount.data?.accounts?.[0]?.settings?.host === 'solo.example.net'
    )
    check(
      'the account port is saved too',
      perAccount.data?.accounts?.[0]?.settings?.port === 25570 &&
        perAccount.data?.accounts?.[0]?.settings?.version === '1.21.4'
    )
    check('the account is marked as customised', perAccount.data?.accounts?.[0]?.customServer === true)
    check(
      'an account can switch to bedrock',
      perAccount.data?.accounts?.[0]?.settings?.edition === 'bedrock' &&
        perAccount.data?.accounts?.[0]?.settings?.bedrockOffline === true
    )
    check(
      'per-account settings leave the shared settings alone',
      perAccount.data?.settings?.host === 'play.example.net' &&
        perAccount.data?.settings?.edition === 'java'
    )

    const resetServer = await request(base, `/api/account/${encodeURIComponent(global.authKey)}`, {
      method: 'PATCH',
      cookie: global.cookie,
      body: { server: null },
    })
    check(
      'an account can go back to the shared server',
      resetServer.response.status === 200 &&
        resetServer.data?.accounts?.[0]?.settings?.host === 'play.example.net' &&
        resetServer.data?.accounts?.[0]?.settings?.edition === 'java' &&
        resetServer.data?.accounts?.[0]?.customServer === false
    )

    const badServer = await request(base, `/api/account/${encodeURIComponent(global.authKey)}`, {
      method: 'PATCH',
      cookie: global.cookie,
      body: { server: { host: 'not a host!!' } },
    })
    check('a bad per-account server is refused', badServer.response.status === 400)

    // Per-account routing: direct or one of the owner's WARP egresses.
    const direct = await request(base, '/api/me', { cookie: global.cookie })
    const directAccount = direct.data?.accounts?.find((entry) => entry.authKey === global.authKey)
    check('a new account starts on a direct connection', directAccount?.proxy?.enabled === false)
    check('the dashboard knows the proxy pool is available', directAccount?.proxy?.available === true)
    check('a direct account has no exit IP', directAccount?.proxy?.exitIp === null)
    check('the owner is flagged as owner', direct.data?.user?.owner === true)
    check(
      'the owner no longer gets the free pool automatically',
      (direct.data?.proxies || []).length === 0,
      JSON.stringify(direct.data?.proxies)
    )
    const ownerId = direct.data?.user?.discordId

    const ownerFree = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/proxy`, {
      method: 'POST',
      cookie: global.cookie,
      body: { enabled: true, egress: 1 },
    })
    check('the owner cannot take a free customer exit', ownerFree.response.status === 403)
    check('a refused owner route reserves nothing', store.proxyOwner(1) === null)

    const generated = await request(base, '/api/proxy/generate', {
      method: 'POST',
      cookie: global.cookie,
    })
    check(
      'the owner can generate a private proxy',
      generated.response.status === 200 && generated.data?.proxyGenerate?.index === 6,
      JSON.stringify(generated.data?.proxyGenerate)
    )
    check('the generated exit belongs to the owner', store.proxyOwner(6) === String(ownerId))
    check(
      'the owner sees exactly the generated proxy',
      (generated.data?.proxies || []).length === 1 && generated.data.proxies[0].index === 6,
      JSON.stringify(generated.data?.proxies)
    )
    check(
      'the generated proxy reports an exit IP',
      generated.data?.proxies?.[0]?.exitIp === '203.0.113.77'
    )

    const proxyOn = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/proxy`, {
      method: 'POST',
      cookie: global.cookie,
      body: { enabled: true, egress: 6 },
    })
    const proxied = proxyOn.data?.accounts?.find((entry) => entry.authKey === global.authKey)
    check(
      'an account can be linked to the generated proxy',
      proxyOn.response.status === 200 && proxied?.proxy?.enabled === true
    )
    check('the chosen proxy is saved', proxied?.proxy?.egress === 6)
    check('the exit IP is shown', proxied?.proxy?.exitIp === '203.0.113.77')
    check('the chosen SOCKS5 port is shown', proxied?.proxy?.port === 1086)
    check('the egress is marked running', proxied?.proxy?.running === true)
    check('the chosen egress was started', egress.state.started.includes(6))

    const badProxy = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/proxy`, {
      method: 'POST',
      cookie: global.cookie,
      body: { enabled: true, egress: 9 },
    })
    check('an unknown proxy is refused', badProxy.response.status === 404)

    const poolTest = await request(base, '/api/proxy/6/test', {
      method: 'POST',
      cookie: global.cookie,
    })
    check(
      'the generated proxy exit IP can be re-tested',
      poolTest.response.status === 200 && poolTest.data?.proxyTest?.ip === '203.0.113.77'
    )
    const ownerFreeTest = await request(base, '/api/proxy/2/test', {
      method: 'POST',
      cookie: global.cookie,
    })
    check('the owner cannot test a free customer exit', ownerFreeTest.response.status === 403)

    const proxyTest = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/proxy/test`, {
      method: 'POST',
      cookie: global.cookie,
    })
    check(
      'the account exit IP can be checked again',
      proxyTest.response.status === 200 && proxyTest.data?.proxyTest?.ip === '203.0.113.77'
    )
    check('the check hides the proxy vendor', proxyTest.data?.proxyTest && !('warp' in proxyTest.data.proxyTest))

    // Customers stay on direct until their plan includes a proxy. A Standard
    // key has no proxy perk, so the pool stays closed.
    const customer = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'proxycustomer', password: 'secretpass4' },
    })
    check('a customer can register', customer.response.status === 200)
    const customerLogin = await request(base, '/api/login', {
      method: 'POST',
      body: { username: 'proxycustomer', password: 'secretpass4' },
    })
    const loginJar = cookieJar(customerLogin.response)
    const customerKey = store.createKey({
      code: 'STND-PROX-0001',
      by: OWNER,
      durationMs: 7 * DAY,
      plan: 'standard',
      accounts: 2,
    })
    const redeemed = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: loginJar,
      body: { key: customerKey.code },
    })
    check('a customer can redeem a key', redeemed.response.status === 200)
    // Redeeming rotates the session cookie, so keep the new jar.
    const customerJar = cookieJar(redeemed.response)
    const customerMe = await request(base, '/api/me', { cookie: customerJar })
    const customerId = customerMe.data?.user?.discordId
    check('a customer is not flagged as owner', customerMe.data?.user?.owner === false)
    check('a customer sees no proxy pool', (customerMe.data?.proxies || []).length === 0)
    store.addAccount(customerId, 'customer-auth-key', { username: 'CustomerPlayer' })
    const customerProxy = await request(base, '/api/account/customer-auth-key/proxy', {
      method: 'POST',
      cookie: customerJar,
      body: { enabled: true, egress: 0 },
    })
    check('a customer cannot enable a proxy', customerProxy.response.status === 403)
    const customerPoolTest = await request(base, '/api/proxy/0/test', {
      method: 'POST',
      cookie: customerJar,
    })
    check('a customer cannot test the proxy pool', customerPoolTest.response.status === 403)
    const customerGenerate = await request(base, '/api/proxy/generate', {
      method: 'POST',
      cookie: customerJar,
    })
    check('a customer cannot generate a proxy', customerGenerate.response.status === 403)

    // Advanced includes one proxy, Pro includes the whole pool.
    const advancedReg = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'proxyadvanced', password: 'secretpass4' },
    })
    const advancedStart = cookieJar(advancedReg.response)
    const advancedKey = store.createKey({
      code: 'ADVN-CED0-0001',
      by: OWNER,
      durationMs: 7 * DAY,
      plan: 'advanced',
    })
    const advancedRedeem = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: advancedStart,
      body: { key: advancedKey.code },
    })
    const advancedJar = cookieJar(advancedRedeem.response)
    const advancedMe = await request(base, '/api/me', { cookie: advancedJar })
    const advancedId = advancedMe.data?.user?.discordId
    check(
      'advanced sees one proxy',
      (advancedMe.data?.proxies || []).length === 1,
      JSON.stringify(advancedMe.data?.proxies)
    )
    check(
      'the advanced plan reports one proxy',
      advancedMe.data?.access?.plan?.proxies === 1,
      JSON.stringify(advancedMe.data?.access?.plan)
    )
    store.addAccount(advancedId, 'advanced-auth-key', { username: 'AdvancedPlayer' })
    const advancedOn = await request(base, '/api/account/advanced-auth-key/proxy', {
      method: 'POST',
      cookie: advancedJar,
      body: { enabled: true, egress: 0 },
    })
    check('advanced can route through its proxy', advancedOn.response.status === 200)
    check('the advanced exit is reserved for that customer', store.proxyOwner(0) === String(advancedId))
    const ownerBlocked = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/proxy`, {
      method: 'POST',
      cookie: global.cookie,
      body: { enabled: true, egress: 0 },
    })
    check('another customer cannot take a reserved exit', ownerBlocked.response.status === 403)
    const advancedOut = await request(base, '/api/account/advanced-auth-key/proxy', {
      method: 'POST',
      cookie: advancedJar,
      body: { enabled: true, egress: 1 },
    })
    check('advanced cannot use a second proxy', advancedOut.response.status === 403)
    const advancedPool = await request(base, '/api/proxy/0/test', {
      method: 'POST',
      cookie: advancedJar,
    })
    check('advanced can test its proxy', advancedPool.response.status === 200)
    const advancedPoolOut = await request(base, '/api/proxy/1/test', {
      method: 'POST',
      cookie: advancedJar,
    })
    check('advanced cannot test a proxy it does not pay for', advancedPoolOut.response.status === 403)

    const proReg = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'proxypro', password: 'secretpass4' },
    })
    const proStart = cookieJar(proReg.response)
    const proKey = store.createKey({
      code: 'PROS-0000-0001',
      by: OWNER,
      durationMs: 7 * DAY,
      plan: 'pro',
    })
    const proRedeem = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: proStart,
      body: { key: proKey.code },
    })
    const proJar = cookieJar(proRedeem.response)
    const proMe = await request(base, '/api/me', { cookie: proJar })
    const proId = proMe.data?.user?.discordId
    check('pro sees every still-free proxy', (proMe.data?.proxies || []).length === 5)
    check('pro reports unlimited proxies', proMe.data?.access?.plan?.proxies === null)
    store.addAccount(proId, 'pro-auth-key', { username: 'ProPlayer' })
    const proOn = await request(base, '/api/account/pro-auth-key/proxy', {
      method: 'POST',
      cookie: proJar,
      body: { enabled: true, egress: 2 },
    })
    check('pro can route through any proxy', proOn.response.status === 200)

    // Stacked keys: the standard key adds slots and its macro, the pro key adds
    // the proxy pool and its macros. Neither key's perks disappear.
    const stackReg = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'proxystack', password: 'secretpass4' },
    })
    const stackStart = cookieJar(stackReg.response)
    const stackStandard = store.createKey({
      code: 'STND-STAK-0001',
      by: OWNER,
      durationMs: 7 * DAY,
      plan: 'standard',
    })
    const stackPro = store.createKey({
      code: 'PROS-STAK-0001',
      by: OWNER,
      durationMs: 7 * DAY,
      plan: 'pro',
    })
    const stackFirst = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: stackStart,
      body: { key: stackStandard.code },
    })
    const stackJar = cookieJar(stackFirst.response)
    const stackSecond = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: stackJar,
      body: { key: stackPro.code },
    })
    const stackedJar = cookieJar(stackSecond.response)
    const stackedMe = await request(base, '/api/me', { cookie: stackedJar })
    check(
      'stacked keys add their account slots',
      stackedMe.data?.access?.allowed === 16,
      String(stackedMe.data?.access?.allowed)
    )
    check(
      'stacked keys add their macros',
      stackedMe.data?.limits?.macroLimit === 16,
      String(stackedMe.data?.limits?.macroLimit)
    )
    check(
      'stacked keys give the proxy perk of the second key',
      (stackedMe.data?.proxies || []).length === 4,
      JSON.stringify(stackedMe.data?.access?.plan)
    )
    const stackedId = stackedMe.data?.user?.discordId
    store.addAccount(stackedId, 'stacked-auth-key', { username: 'StackedPlayer' })
    const stackedProxy = await request(base, '/api/account/stacked-auth-key/proxy', {
      method: 'POST',
      cookie: stackedJar,
      body: { enabled: true, egress: 3 },
    })
    check('a stacked customer can use the proxy perk', stackedProxy.response.status === 200)
    const stackedShared = await request(base, '/api/account/stacked-auth-key/proxy', {
      method: 'POST',
      cookie: stackedJar,
      body: { enabled: true, egress: 0 },
    })
    check('a stacked customer cannot take an exit that is already owned', stackedShared.response.status === 403)

    store.revokeKey(stackStandard.code)
    const stackAfterRevoke = await request(base, '/api/me', { cookie: stackedJar })
    check(
      'revoking one stacked key keeps the other key active',
      stackAfterRevoke.response.status === 200 &&
        stackAfterRevoke.data?.access?.allowed === 15 &&
        (stackAfterRevoke.data?.proxies || []).length === 4,
      JSON.stringify(stackAfterRevoke.data?.access)
    )
    store.revokeKey(stackPro.code)
    const stackGone = await request(base, '/api/me', { cookie: stackedJar })
    check(
      'revoking the last stacked key locks the dashboard',
      stackGone.response.status === 200 &&
        stackGone.data?.access?.ok === false &&
        stackGone.data?.key === null &&
        (stackGone.data?.accounts || []).length === 0 &&
        (stackGone.data?.proxies || []).length === 0,
      JSON.stringify(stackGone.data?.access)
    )

    // A username/password login has no keyCode, so the access check itself
    // must end a session whose only key was revoked.
    const passwordReg = await request(base, '/api/register', {
      method: 'POST',
      body: { username: 'passwordrevoke', password: 'secretpass4' },
    })
    const passwordJarStart = cookieJar(passwordReg.response)
    const passwordKey = store.createKey({
      code: 'STND-PWD0-0001',
      by: OWNER,
      durationMs: 7 * DAY,
      plan: 'standard',
    })
    const passwordRedeem = await request(base, '/api/redeem', {
      method: 'POST',
      cookie: passwordJarStart,
      body: { key: passwordKey.code },
    })
    check('the password customer redeemed a key', passwordRedeem.response.status === 200)
    const passwordLogin = await request(base, '/api/login', {
      method: 'POST',
      body: { username: 'passwordrevoke', password: 'secretpass4' },
    })
    const passwordJar = cookieJar(passwordLogin.response)
    const passwordBefore = await request(base, '/api/me', { cookie: passwordJar })
    check('the password login works while the key is active', passwordBefore.response.status === 200)
    store.revokeKey(passwordKey.code)
    const passwordAfter = await request(base, '/api/me', { cookie: passwordJar })
    check(
      'revoking the only key locks a password login',
      passwordAfter.response.status === 200 &&
        passwordAfter.data?.access?.ok === false &&
        passwordAfter.data?.key === null
    )

    const proxyOff = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/proxy`, {
      method: 'POST',
      cookie: global.cookie,
      body: { enabled: false },
    })
    const backToDirect = proxyOff.data?.accounts?.find((entry) => entry.authKey === global.authKey)
    check(
      'an account can go back to direct',
      proxyOff.response.status === 200 && backToDirect?.proxy?.enabled === false
    )
    check('going direct clears the exit IP', backToDirect?.proxy?.exitIp === null)
    check('going direct forgets the proxy', backToDirect?.proxy?.egress === null)
    check('going direct keeps the generated exit ready', store.proxyOwner(6) === String(ownerId))

    const stopped = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/stop`, {
      method: 'POST',
      cookie: global.cookie,
    })
    check('an account stops', stopped.response.status === 200 && stopped.data?.accounts?.[0]?.online === false)

    // One Microsoft sign-in, two Minecraft accounts: the dashboard creates a
    // Bedrock Edition child next to the Java account.
    const bedrock = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/bedrock`, {
      method: 'POST',
      cookie: global.cookie,
    })
    const parentView = (bedrock.data?.accounts || []).find((entry) => entry.authKey === global.authKey)
    const childView = (bedrock.data?.accounts || []).find(
      (entry) => entry.parentAuthKey === global.authKey
    )
    check('a Bedrock sub-account can be created', bedrock.response.status === 200 && !!childView)
    check('the parent is still Java', parentView?.edition === 'java')
    check('the parent knows its Bedrock child', parentView?.bedrockChildKey === childView?.authKey)
    check('the child reports its parent', childView?.parentAuthKey === global.authKey)
    check('the child runs Bedrock Edition', childView?.edition === 'bedrock')
    check('the child defaults to the Bedrock port', childView?.settings?.port === 19132)
    check(
      'the child does not consume another plan account',
      store.accounts(OWNER).length === 2 && store.rootAccounts(OWNER).length === 1
    )

    const again = await request(base, `/api/account/${encodeURIComponent(global.authKey)}/bedrock`, {
      method: 'POST',
      cookie: global.cookie,
    })
    check('creating the same child twice is idempotent', again.response.status === 200)
    check(
      'it does not add a second child',
      (again.data?.accounts || []).filter((entry) => entry.parentAuthKey === global.authKey).length === 1
    )

    const nested = await request(base, `/api/account/${encodeURIComponent(childView?.authKey)}/bedrock`, {
      method: 'POST',
      cookie: global.cookie,
    })
    check('a Bedrock child cannot get its own child', nested.response.status === 400)

    const unknownBedrock = await request(base, '/api/account/NOPE-NOPE-NOPE/bedrock', {
      method: 'POST',
      cookie: global.cookie,
    })
    check('an unknown account cannot get a child', unknownBedrock.response.status === 404)

    const removeChild = await request(base, `/api/account/${encodeURIComponent(childView?.authKey)}`, {
      method: 'DELETE',
      cookie: global.cookie,
    })
    check(
      'the child can be removed on its own',
      removeChild.response.status === 200 &&
        (removeChild.data?.accounts || []).every((entry) => entry.authKey === global.authKey)
    )

    const removed = await request(base, `/api/account/${encodeURIComponent(global.authKey)}`, {
      method: 'DELETE',
      cookie: global.cookie,
    })
    check('an account unlinks', removed.response.status === 200 && removed.data?.accounts?.length === 0)
  }

  console.log('\n--- access and lifecycle ---')
  {
    const blacklisted = await request(base, '/api/me', { cookie: global.cookie })
    check('owner access survives', blacklisted.data?.access?.ok === true)

    store.revokeKey(global.loginKey)
    const revoked = await request(base, '/api/me', { cookie: global.cookie })
    check(
      'the owner keeps the dashboard after a key revoke',
      revoked.response.status === 200 && revoked.data?.access?.ok === true
    )
    check('the revoked owner key is no longer shown', revoked.data?.key === null)

    const logout = await request(base, '/api/logout', { method: 'POST', cookie: global.cookie })
    check('logout works', logout.response.status === 200)
    const after = await request(base, '/api/me', { cookie: global.cookie })
    check('session is gone after logout', after.response.status === 401)
  }

  await site.close()

  console.log('\n--- rate limiting ---')
  {
    const limitedConfig = {
      ...testConfig,
      WEB_LOGIN_MAX_ATTEMPTS: 2,
      WEB_LOGIN_WINDOW_MS: 60_000,
      WEB_TRUST_PROXY: true,
    }
    const limitedSite = createWebServer({
      store,
      slots,
      config: limitedConfig,
      client: fakeClient(),
      accounts,
      sessions: new SessionStore({ file: path.join(root, 'limited-sessions.json') }),
    })
    const limited = await limitedSite.listen({ port: 0, host: '127.0.0.1' })
    const limitedBase = `http://127.0.0.1:${limited.port}`
    const addressA = { 'CF-Connecting-IP': '203.0.113.10' }
    const addressB = { 'CF-Connecting-IP': '203.0.113.11' }
    const badPassword = { username: 'webuser', password: 'nottheright1' }

    const first = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: addressA,
      body: badPassword,
    })
    const second = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: addressA,
      body: badPassword,
    })
    const third = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: addressA,
      body: badPassword,
    })
    check('failed logins from one address are counted', first.response.status === 401 && second.response.status === 401)
    check('too many failures are limited', third.response.status === 429)
    check('the refusal is the generic message', first.data?.error === 'Invalid username or password.')

    // The account name is the same, but this request arrives from another
    // address, so it must not inherit the first address's lockout.
    const otherAddress = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: addressB,
      body: badPassword,
    })
    check('another address is not limited by the first address', otherAddress.response.status === 401)

    const signedIn = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: addressB,
      body: { username: 'webuser', password: 'secretpass1' },
    })
    check('another address can still sign in', signedIn.response.status === 200 && signedIn.data?.ok === true)

    // An unknown name and a real name with the wrong password must look the
    // same, so the response cannot be used to discover accounts.
    const unknownName = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.12' },
      body: { username: 'nosuchuser', password: 'nottheright1' },
    })
    const knownName = await request(limitedBase, '/api/login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.13' },
      body: { username: 'webuser', password: 'nottheright1' },
    })
    check(
      'unknown and known usernames fail identically',
      unknownName.response.status === 401 &&
        knownName.response.status === 401 &&
        unknownName.data?.error === knownName.data?.error
    )
    await limitedSite.close()
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch (_) {
    /* windows may still hold a file for a moment */
  }
  process.exit(fail ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  try {
    fs.rmSync(root, { recursive: true, force: true })
  } catch (_) {
    /* ignore */
  }
  process.exit(1)
})
