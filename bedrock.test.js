'use strict'

/**
 * Bedrock support: the session must expose the same surface the slot manager
 * already drives, talk to bedrock-protocol, and never leak a late socket
 * error into the process.
 *
 * `bedrock-protocol` itself is injected, so this suite runs without the
 * dependency (and without network access).
 */

const { EventEmitter } = require('events')
const config = require('./config')
const { BedrockSession, DEFAULT_BEDROCK_PORT } = require('./bedrock')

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

class FakeClient extends EventEmitter {
  constructor() {
    super()
    this.username = 'BedrockUser'
    this.sent = []
    this.closed = null
  }

  queue(name, packet) {
    this.sent.push({ name, packet })
  }

  disconnect(reason) {
    this.closed = reason
  }
}

function makeStore(overrides = {}) {
  const settings = {
    host: 'bedrock.example.net',
    port: DEFAULT_BEDROCK_PORT,
    version: 'auto',
    balanceCommand: '/bal',
    edition: 'bedrock',
    bedrockOffline: false,
    ...overrides,
  }
  const account = { username: 'BedrockUser', authKey: 'key-1', stats: {} }
  const calls = { stats: [], kicks: [], balances: [], autostart: [] }
  return {
    calls,
    account: () => account,
    accountSettings: () => settings,
    settings: () => settings,
    updateAccountStats: (...args) => {
      calls.stats.push(args)
      Object.assign(account.stats, args[2] || {})
    },
    addStat: () => {},
    recordKick: (...args) => calls.kicks.push(args),
    recordBalance: (...args) => calls.balances.push(args),
    setAccountAutostart: (...args) => calls.autostart.push(args),
  }
}

function makeSession(options = {}) {
  const store = options.store || makeStore(options.settings)
  let created = null
  const session = new BedrockSession({
    userId: 'user-1',
    authKey: 'key-1',
    store,
    ...(options.auth ? { auth: options.auth } : {}),
    config: { ...config, CONNECT_TIMEOUT: 1000, ...(options.config || {}) },
    createClient: (opts) => {
      created = { opts, client: new FakeClient() }
      return created.client
    },
  })
  return { session, store, created: () => created }
}

async function run() {
  console.log('\n--- bedrock client options ---')
  {
    const { session, created } = makeSession()
    check('edition is bedrock', session.edition, 'bedrock')
    check('starts offline', session.state(), 'offline')
    check('default port is 19132', DEFAULT_BEDROCK_PORT, 19132)

    session.start()
    const attempt = created()
    check('createClient was called', !!attempt, true)
    check('host comes from settings', attempt?.opts.host, 'bedrock.example.net')
    check('port comes from settings', attempt?.opts.port, 19132)
    check('username is the linked account', attempt?.opts.username, 'BedrockUser')
    check('online auth is the default', attempt?.opts.offline, false)
    check('tokens use the bot cache', attempt?.opts.profilesFolder, config.AUTH_CACHE_DIR)
    check('pure JS raknet avoids a native build', attempt?.opts.raknetBackend, 'jsp-raknet')
    check('auto version is left for discovery', attempt?.opts.version, undefined)
    session.dispose()
  }

  console.log('\n--- spawn, chat and balance ---')
  {
    const { session, store, created } = makeSession()
    const online = []
    const chats = []
    session.on('online', (name) => online.push(name))
    session.on('chat', (text) => chats.push(text))

    session.start()
    const client = created().client
    client.emit('spawn')

    check('spawn marks the session online', session.online, true)
    check('it reports the username', session.username, 'BedrockUser')
    check('the online event fires once', online.length, 1)
    check('a session start is recorded', store.account().stats.sessionsStarted, 1)

    client.emit('text', { type: 'chat', message: 'hello world' })
    await tick()
    check('chat is forwarded to macros', chats[0], 'hello world')

    client.emit('text', { type: 'system', message: 'Your balance is $12,345' })
    await tick()
    check('a balance reply is recorded', store.calls.balances.length > 0, true)

    const sent = session.sendChat('  hi\nthere  ', 40)
    check('sendChat trims whitespace', sent, 'hi there')
    check('a bedrock text packet is queued', client.sent[0]?.name, 'text')
    check('the chat packet carries the text', client.sent[0]?.packet.message, 'hi there')

    let queued = null
    client.queue = (name, packet) => {
      queued = { name, packet }
    }
    const pending = session.requestBalance(500)
    await tick()
    check('the balance command is sent over bedrock', queued?.packet.message, '/bal')
    client.emit('text', { type: 'system', message: 'Balance: 777 coins' })
    check('the balance request resolves', await pending, 'Balance: 777 coins')

    session.dispose()
  }

  console.log('\n--- kick and reconnect ---')
  {
    const { session, store, created } = makeSession()
    const kicks = []
    session.on('kick', (reason) => kicks.push(reason))
    session.start()
    const client = created().client
    client.emit('spawn')

    client.emit('kick', { message: 'Kicked for being idle' })
    await tick()
    check('the kick reason is readable', kicks[0], 'Kicked for being idle')
    check('the kick is stored', store.calls.kicks.length, 1)
    check('a reconnect is armed', !!session.reconnectTimer, true)
    check('state is reconnecting', session.state(), 'reconnecting')

    // The old client can still emit after teardown. That must not throw.
    let threw = false
    try {
      client.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
      client.emit('close')
    } catch (_) {
      threw = true
    }
    check('late client errors are absorbed', threw, false)
    session.dispose()
  }

  console.log('\n--- device code and offline mode ---')
  {
    const { session, created, store } = makeSession({ settings: { bedrockOffline: true } })
    const logs = []
    session.on('log', (line) => logs.push(line))
    session.start()
    const attempt = created()
    check('offline mode is passed through', attempt?.opts.offline, true)
    check('steve-style offline name still uses the account', attempt?.opts.username, 'BedrockUser')

    attempt.opts.onMsaCode({
      user_code: 'ABCD-EFGH',
      verification_uri: 'https://microsoft.com/link',
    })
    check('the device code is printed for the owner', /ABCD-EFGH/.test(logs.join('\n')), true)

    // An auth error that needs the user must stop retrying.
    attempt.client.emit('spawn')
    attempt.client.emit('error', new Error('invalid_grant: expired_token'))
    await tick()
    check('an expired sign-in pauses the slot', session.state(), 'needs auth')
    check('it does not keep reconnecting', session.reconnectTimer, null)
    session.dispose()
    void store
  }

  console.log('\n--- a missing bedrock-protocol stops the slot instead of looping ---')
  {
    const store = makeStore()
    const session = new BedrockSession({
      userId: 'user-1',
      authKey: 'key-1',
      store,
      config: { ...config, CONNECT_TIMEOUT: 1000 },
      createClient: () => {
        const err = new Error("Cannot find module 'bedrock-protocol'")
        err.code = 'MODULE_NOT_FOUND'
        throw err
      },
    })
    session.start()
    await tick()
    check('the slot is paused, not reconnecting', session.reconnectTimer, null)
    check('it is an error state, not a connection state', session.state(), 'needs server')
    check('the owner is told to install the package', /npm install/.test(session.lastReason || ''), true)
    check('the loop never counts a retry', session.failures, 0)
    check('the intent to run is kept', session.wantsOnline(), true)
    session.dispose()
  }

  console.log('\n--- a Bedrock child reuses the Java sign-in ---')
  {
    const store = makeStore()
    const parentKey = 'msa-parent-key'
    store.account = () => ({
      username: 'JavaUser',
      authKey: 'bedrock-child-key',
      parentAuthKey: parentKey,
      stats: {},
    })
    const authCalls = []
    const auth = {
      cacheKey: (key) => {
        authCalls.push(key)
        return 'hashed-cache-user'
      },
    }
    const { session, created } = makeSession({ store, auth })
    session.start()
    const attempt = created()
    check('the child signs in with the parent cache key', attempt?.opts.username, 'hashed-cache-user')
    check('it asks auth for the parent key', authCalls[0], parentKey)
    check('it uses the sisu flow', attempt?.opts.flow, 'sisu')
    check('it uses the Nintendo auth title', attempt?.opts.authTitle, '00000000441cc96b')
    check('it identifies as a Nintendo device', attempt?.opts.deviceType, 'Nintendo')
    check('the child is still online-mode', attempt?.opts.offline, false)
    session.dispose()
  }

  console.log('\n--- an offline Bedrock child keeps its gamertag ---')
  {
    const store = makeStore({ bedrockOffline: true })
    store.account = () => ({
      username: 'JavaUser',
      authKey: 'bedrock-child-key',
      parentAuthKey: 'msa-parent-key',
      stats: {},
    })
    const auth = { cacheKey: () => 'hashed-cache-user' }
    const { session, created } = makeSession({ store, auth })
    session.start()
    const attempt = created()
    check('an offline child shows the gamertag', attempt?.opts.username, 'JavaUser')
    check('an offline child does not sign in', attempt?.opts.offline, true)
    session.dispose()
  }

  console.log('\n--- an edition switch picks the Bedrock class ---')
  {
    const { SlotManager } = require('./slots')
    const store = makeStore()
    store.accounts = () => [store.account]
    store.list = () => []
    store.setAccountAutostart = () => {}
    store.claimProxy = () => ({ ok: true })
    const slots = new SlotManager({
      store,
      config: { ...config, MAX_SLOTS: 5, MAX_ACCOUNTS: 5, ACCESS_SWEEP_INTERVAL: 0 },
      egress: null,
    })
    const session = slots.ensure('user-1', 'key-1')
    check('the factory returns a Bedrock session', session.edition, 'bedrock')
    session.dispose()
    slots.disposeAll()
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
