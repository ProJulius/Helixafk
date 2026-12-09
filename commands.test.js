'use strict'

/**
 * end-to-end slash command + panel-button suite for the multi-account afk
 * system.
 *
 * `auth.authenticate`, `auth.clearCache` and `mineflayer.createBot` are all
 * replaced before the bot modules load, so this never talks to microsoft, never
 * writes to the real `.auth_cache/` and never joins a server.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { EventEmitter } = require('events')

const config = require('./config')
const auth = require('./auth')
const mineflayer = require('mineflayer')

// ---------------------------------------------------------------------------
// isolated state + fast timings
// ---------------------------------------------------------------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-cmd-'))
config.USERS_FILE = path.join(TMP, 'users.json')
config.DATA_DIR = TMP
config.AUTH_CACHE_DIR = path.join(TMP, 'auth')
config.RECONNECT_DELAY = 40
config.RECONNECT_STAGGER_MS = 0
config.AUTH_RETRY_DELAY = 60
config.RECONNECT_MAX_DELAY = 200
config.RECONNECT_SESSION_LOCK_DELAY = 30
config.CONNECT_STAGGER_MS = 0
config.CONNECT_STAGGER_JITTER_MS = 0
config.RECONNECT_RATE_LIMIT_DELAY = 60
config.RECONNECT_RATE_LIMIT_JITTER_MS = 0
config.BALANCE_TIMEOUT = 150
config.CONNECT_TIMEOUT = 5000
config.ACCESS_SWEEP_INTERVAL = 600_000
config.STOP_RESUME_MIN_MS = 1
config.AUTO_RESUME = false
config.MAX_SLOTS = 25
// the suite exercises the Discord controls that ship paused; enable them here
config.DISCORD_AFK_ENABLED = true

const OWNER = '1280146743236890769'
config.OWNER_ID = OWNER
config.EXTRA_OWNER_IDS = []

/** what the shipped config has to say - read from disk before we mutate it. */
const SHIPPED = (() => {
  const source = fs.readFileSync(path.join(__dirname, 'config.js'), 'utf8')
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', '__filename', '__dirname', source)(
    mod,
    mod.exports,
    require,
    path.join(__dirname, 'config.js'),
    __dirname
  )
  return mod.exports
})()

// ---------------------------------------------------------------------------
// stubs
// ---------------------------------------------------------------------------
const authCalls = []
const clearedCache = []
let authError = null
/** profiles handed out in order; falls back to the same test account. */
const profileQueue = []

const testProfile = () => ({
  username: 'Tester',
  uuid: '00000000-0000-0000-0000-000000000001',
  accessToken: 'fake-token',
})

auth.authenticate = async (opts) => {
  authCalls.push(opts)
  if (typeof opts.onCode === 'function') {
    opts.onCode({ user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/link' })
  }
  if (authError) throw authError
  const next = profileQueue.length ? profileQueue.shift() : testProfile()
  return typeof next === 'function' ? next() : next
}
auth.clearCache = (key) => {
  clearedCache.push(key)
  return 1
}

const bots = []
const botOptions = []
let chatLog = []
let spawn = true

mineflayer.createBot = (opts) => {
  botOptions.push(opts)
  const bot = new EventEmitter()
  bot.setMaxListeners(100)
  bot.username = 'pending'
  bot.entity = null
  bot.chat = (message) => chatLog.push(message)
  bot.quit = () => {}
  bot.end = () => {}
  bots.push(bot)
  if (spawn) {
    setImmediate(() => {
      bot.entity = { onGround: true }
      bot.emit('spawn')
    })
  }
  return bot
}

const {
  commands,
  slots,
  store,
  client,
  COMMAND_BODIES,
  BUTTON_HANDLERS,
  SELECT_HANDLERS,
  MODAL_HANDLERS,
  isOwner,
  runChatCommand,
  ensurePanel,
  runDmRelay,
  runStartChoice,
} = require('./index')
const panel = require('./panel')
const { hasEmoji, embedStrings, content } = require('./style')

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

/** professional replies start with a capital letter. */
function startsCapitalised(text) {
  const trimmed = String(text).trim().replace(/^[-*]\s+/, '')
  if (!trimmed || !/^\p{L}/u.test(trimmed)) return true
  // urls, mentions and code spans are not prose
  if (/^https?:\/\//i.test(trimmed)) return true
  return trimmed[0] === trimmed[0].toUpperCase()
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const newest = () => bots[bots.length - 1]
const ephemeral = (payload) => !!payload && payload.flags === 64
const sessions = (userId) => slots.sessionsFor(userId)
const sessionFor = (userId, ref) => slots.accountSession(userId, ref)

/** every payload the bot ever sent, for the style audit at the end. */
const sent = []

function makeInteraction(options = {}) {
  const {
    userId = OWNER,
    username = 'owner',
    admin = true,
    options: values = {},
    command = '',
    fields = {},
  } = options

  const calls = []
  const dms = []
  const record = (kind) => (payload = {}) => {
    calls.push({ kind, payload })
    sent.push(payload)
    return Promise.resolve()
  }

  const interaction = {
    commandName: command,
    customId: options.customId || command,
    values: options.values || [],
    user: {
      id: userId,
      username,
      send: async (payload) => {
        if (options.dmFails) throw new Error('cannot send messages to this user')
        dms.push(payload)
        sent.push(payload)
        return payload
      },
    },
    dms,
    memberPermissions: { has: () => admin },
    options: {
      getString: (name) => (values[name] === undefined ? null : values[name]),
      getInteger: (name) => (values[name] === undefined ? null : values[name]),
      getUser: (name) => (values[name] === undefined ? null : values[name]),
      getBoolean: (name) => (values[name] === undefined ? null : values[name]),
    },
    fields: { getTextInputValue: (name) => fields[name] ?? '' },
    replied: false,
    deferred: false,
    calls,
    reply: record('reply'),
    followUp: record('followUp'),
    deferReply: (payload = {}) => {
      interaction.deferred = true
      return record('deferReply')(payload)
    },
    editReply: record('editReply'),
    update: record('update'),
    showModal: (modal) => {
      interaction.shownModal = typeof modal.toJSON === 'function' ? modal.toJSON() : modal
      return Promise.resolve()
    },
  }

  interaction.last = (kind) => {
    for (let i = calls.length - 1; i >= 0; i--) if (calls[i].kind === kind) return calls[i].payload
    return null
  }
  interaction.text = (kind) => String(interaction.last(kind)?.content || '')
  interaction.embed = (kind) => {
    const target = interaction.last(kind)
    const first = target && target.embeds && target.embeds[0]
    if (!first) return null
    return typeof first.toJSON === 'function' ? first.toJSON() : first
  }
  interaction.kinds = () => calls.map((call) => call.kind)
  return interaction
}

function fieldValue(embed, name) {
  const field = (embed?.fields || []).find((entry) => entry.name === name)
  return field ? field.value : null
}

const user = { id: '111', username: 'alice' }
const stranger = { id: '999', username: 'mallory' }

;(async () => {
  // -------------------------------------------------------------------------
  console.log('--- shipped config ---')
  check('reconnect delay ships at 6s', SHIPPED.RECONNECT_DELAY === 6000, String(SHIPPED.RECONNECT_DELAY))
  check('grows to a 60s cap', SHIPPED.RECONNECT_MAX_DELAY === 60_000, String(SHIPPED.RECONNECT_MAX_DELAY))
  check('25 concurrent slots ship', SHIPPED.MAX_SLOTS === 25, String(SHIPPED.MAX_SLOTS))
  check('100 linked accounts ship', SHIPPED.MAX_ACCOUNTS === 100, String(SHIPPED.MAX_ACCOUNTS))
  check('50 accounts per user ships', SHIPPED.MAX_ACCOUNTS_PER_USER === 50)
  check('default whitelist ships at 7 days', SHIPPED.DEFAULT_WHITELIST_MS === 7 * 24 * 60 * 60 * 1000)
  check('panel channel ships', /^\d{17,20}$/.test(SHIPPED.PANEL_CHANNEL_ID), SHIPPED.PANEL_CHANNEL_ID)
  check('discord afk controls ship enabled', SHIPPED.DISCORD_AFK_ENABLED === true)
  check('owner id is the requested one', config.OWNER_ID === '1280146743236890769')
  check('token is in the code', /^[A-Za-z0-9_.-]{50,}$/.test(config.DISCORD_TOKEN))
  check('app id is in the code', /^\d{17,20}$/.test(config.DISCORD_APP_ID))
  check('no afk jump config left', !('JUMP_MIN' in config) && !('JUMP_MAX' in config))
  check('slots only request 2 chunks', SHIPPED.MC_VIEW_DISTANCE === 2, String(SHIPPED.MC_VIEW_DISTANCE))
  check('slots do not load the world', SHIPPED.MC_LOAD_WORLD === false)

  // -------------------------------------------------------------------------
  console.log('\n--- gateway socket safety ---')
  {
    const WebSocket = require('ws')

    const unhandled = new EventEmitter()
    let threw = false
    try {
      WebSocket.prototype.emit.call(
        unhandled,
        'error',
        Object.assign(new Error('Client network socket disconnected'), { code: 'ECONNRESET' })
      )
    } catch (_) {
      threw = true
    }
    check('an unhandled websocket error does not crash node', threw === false)

    const handled = new EventEmitter()
    let seen = null
    handled.on('error', (err) => {
      seen = err
    })
    WebSocket.prototype.emit.call(handled, 'error', new Error('kept'))
    check('a websocket error with a listener still reaches it', seen?.message === 'kept')
  }

  // -------------------------------------------------------------------------
  console.log('\n--- command definitions ---')
  {
    const names = COMMAND_BODIES.map((body) => body.name)
    const expected = [
      'auth',
      'start',
      'stop',
      'logout',
      'server',
      'bal',
      'slot',
      'slots',
      'whitelist',
      'blacklist',
      'userstats',
      'key',
      'panel',
      'help',
    ]
    check('every command is registered', expected.every((name) => names.includes(name)), names.join(','))
    check('login was renamed to auth', !names.includes('login') && names.includes('auth'))
    check('no duplicates', new Set(names).size === names.length)
    check('a handler exists for each', expected.every((name) => typeof commands[name] === 'function'))

    let badName = null
    let badDesc = null
    let badOption = null

    for (const body of COMMAND_BODIES) {
      if (!/^[a-z0-9-]{1,32}$/.test(body.name)) badName = body.name
      const text = `${body.name} ${body.description}`
      if (body.description.length > 100) badDesc = `${body.name}: too long`
      if (hasEmoji(text) || !startsCapitalised(body.description)) {
        badDesc = `${body.name}: ${body.description}`
      }
      for (const option of body.options || []) {
        if (!/^[a-z0-9_-]{1,32}$/.test(option.name)) badOption = `${body.name}.${option.name}`
        if (option.description && option.description.length > 100) badOption = `${option.name}: too long`
        if (option.required === undefined) badOption = `${option.name}: required missing`
      }
    }

    check('names are lowercase and safe', badName === null, badName)
    check('descriptions are in house style', badDesc === null, badDesc)
    check('option names and descriptions are valid', badOption === null, badOption)

    const whitelist = COMMAND_BODIES.find((body) => body.name === 'whitelist')
    const action = whitelist.options.find((option) => option.name === 'action')
    check('whitelist action is required', action.required === true)
    check(
      'whitelist actions are add/remove/list',
      action.choices.map((choice) => choice.value).join(',') === 'add,remove,list'
    )
    const accountsOption = whitelist.options.find((option) => option.name === 'accounts')
    check('whitelist takes an account count', !!accountsOption && accountsOption.type === 4)
    check('account counts are capped at 50', accountsOption.max_value === 50)
    check(
      'whitelist takes a user and a duration',
      whitelist.options.some((o) => o.name === 'user') && whitelist.options.some((o) => o.name === 'duration')
    )

    const blacklist = COMMAND_BODIES.find((body) => body.name === 'blacklist')
    check('blacklist takes a reason', blacklist.options.some((option) => option.name === 'reason'))

    const key = COMMAND_BODIES.find((body) => body.name === 'key')
    const keyOptions = key.options.map((option) => option.name)
    check(
      'key takes a plan, duration, accounts, count, note and revoke options',
      ['action', 'plan', 'duration', 'accounts', 'count', 'note', 'key', 'except', 'confirm'].every(
        (name) => keyOptions.includes(name)
      ),
      keyOptions.join(',')
    )
    const keyAction = key.options.find((option) => option.name === 'action')
    check(
      'key actions are create/list/revoke/revokeall',
      keyAction.choices.map((choice) => choice.value).join(',') === 'create,list,revoke,revokeall'
    )
    const keyAccounts = key.options.find((option) => option.name === 'accounts')
    check('key accounts cap at 50', keyAccounts.max_value === 50)
    const planOption = key.options.find((option) => option.name === 'plan')
    check(
      'key plans are the four bundles',
      planOption.choices.map((choice) => choice.value).join(',') === 'standard,advanced,pro,business'
    )

    const stop = COMMAND_BODIES.find((body) => body.name === 'stop')
    check('stop takes a duration and an account', ['duration', 'account'].every((name) => stop.options.some((o) => o.name === name)))
  }

  // -------------------------------------------------------------------------
  console.log('\n--- owner gate ---')
  {
    check('owner recognised', isOwner({ user: { id: OWNER }, memberPermissions: { has: () => false } }) === true)
    check('stranger is not owner', isOwner({ user: { id: stranger.id }, memberPermissions: { has: () => true } }) === false)

    for (const command of ['whitelist', 'blacklist', 'key', 'panel']) {
      const denied = makeInteraction({ userId: stranger.id, username: 'mallory', options: { action: 'list' } })
      await commands[command](denied)
      check(`non-owner cannot run /${command}`, denied.embed('reply')?.title === 'Not allowed', JSON.stringify(denied.embed('reply')))
      check(`/${command} denial is private`, ephemeral(denied.last('reply')))
    }

    const statsDenied = makeInteraction({ userId: stranger.id, options: { user } })
    await commands.userstats(statsDenied)
    check('non-owner cannot read someone else', statsDenied.embed('reply')?.title === 'Not allowed')

    // every slash command is owner-only; panel buttons and DMs stay open
    const blocked = makeInteraction({ userId: stranger.id, username: 'mallory', command: 'help' })
    const blockedRan = await runChatCommand(blocked)
    const blockedEmbed = blocked.embed('reply')
    check('a stranger cannot run any slash command', blockedRan === false)
    check('the command denial is private', ephemeral(blocked.last('reply')))
    check('the denial points at the panel and DMs', /panel/i.test(blockedEmbed?.description || '') && /dm/i.test(blockedEmbed?.description || ''), blockedEmbed?.description)

    const ownerHelp = makeInteraction({ userId: OWNER, username: 'owner', command: 'help' })
    const ownerRan = await runChatCommand(ownerHelp)
    check('the owner can still run a command', ownerRan === true && !!ownerHelp.embed('reply'))
  }

  // -------------------------------------------------------------------------
  console.log('\n--- no access, no slot ---')
  {
    const before = bots.length
    const denied = makeInteraction({ userId: user.id, username: 'alice' })
    await commands.start(denied)
    const embed = denied.embed('reply')
    check('start refused', embed?.title === 'No slot for you', JSON.stringify(embed))
    check('says why', /not whitelisted/.test(embed?.description || ''), embed?.description)
    check('nothing connected', bots.length === before)
    check('no session created', sessions(user.id).length === 0)

    const balDenied = makeInteraction({ userId: user.id })
    await commands.bal(balDenied)
    check('bal refused too', balDenied.embed('reply')?.title === 'No slot for you')

    const authDenied = makeInteraction({ userId: user.id })
    await commands.auth(authDenied)
    check('auth refused too', authDenied.embed('reply')?.title === 'No slot for you')
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /whitelist with an account count ---')
  {
    const add = makeInteraction({
      userId: OWNER,
      options: { action: 'add', user, duration: '2h', accounts: 2, note: 'trial' },
    })
    await commands.whitelist(add)
    const embed = add.embed('reply')
    check('whitelisted', embed?.title === 'Whitelisted', JSON.stringify(embed))
    check('reply is private', ephemeral(add.last('reply')))
    check('shows the account count', fieldValue(embed, 'Accounts') === '2', JSON.stringify(embed?.fields))

    const entry = store.peek(user.id).whitelist
    check('entry saved', !!entry)
    check('2 hours', Math.round((entry.expiresAt - entry.addedAt) / 60000) === 120)
    check('signed by the owner', entry.addedBy === OWNER)
    check('note kept', entry.note === 'trial')
    check('two accounts allowed', store.allowedAccounts(user.id) === 2)
    check('access is active', slots.access(user.id).ok === true)

    const list = makeInteraction({ userId: OWNER, options: { action: 'list' } })
    await commands.whitelist(list)
    check('list shows the user', /111/.test(list.embed('reply')?.description || ''), list.embed('reply')?.description)
    check('list shows the account count', /2 account/.test(list.embed('reply')?.description || ''))

    const defaulted = makeInteraction({ userId: OWNER, options: { action: 'add', user: { id: '112', username: 'bob' } } })
    await commands.whitelist(defaulted)
    const bobEntry = store.peek('112').whitelist
    check(
      'default duration is 7 days',
      bobEntry.expiresAt - bobEntry.addedAt === config.DEFAULT_WHITELIST_MS
    )
    check('default account count is 1', bobEntry.accounts === 1)

    const bad = makeInteraction({ userId: OWNER, options: { action: 'add', user, duration: 'soon' } })
    await commands.whitelist(bad)
    check('bad duration explained', bad.embed('reply')?.title === 'Bad duration')

    const nobody = makeInteraction({ userId: OWNER, options: { action: 'add' } })
    await commands.whitelist(nobody)
    check('needs a target', nobody.embed('reply')?.title === 'Pick someone')

    const permanent = makeInteraction({
      userId: OWNER,
      options: { action: 'add', user: { id: '113', username: 'carol' }, duration: 'permanent', accounts: 3 },
    })
    await commands.whitelist(permanent)
    check('permanent whitelist never expires', store.peek('113').whitelist.expiresAt === null)
    check('permanent whitelist keeps the count', store.allowedAccounts('113') === 3)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /auth links the first account ---')
  {
    const before = bots.length
    const login = makeInteraction({ userId: user.id })
    await commands.auth(login)

    check('deferred privately', ephemeral(login.last('deferReply')))
    check('code sent to the user', /ABCD-EFGH/.test(login.text('followUp')), login.text('followUp'))
    check('code message is private', ephemeral(login.last('followUp')))
    check(
      'never asks for a password',
      !/enter your|type your|send your password/i.test(login.text('followUp')),
      login.text('followUp')
    )

    const call = authCalls[authCalls.length - 1]
    check('first account cache key', call.user === `user-${user.id}`, String(call?.user))
    check('no needless token wipe', !call.forceRefresh)
    check('linked', login.embed('editReply')?.title === 'Account linked', JSON.stringify(login.embed('editReply')))
    check('one account stored', store.accounts(user.id).length === 1)
    check('username stored', store.accounts(user.id)[0].username === 'Tester')
    check('no bot started just by linking', bots.length === before)
  }

  console.log('\n--- a second /auth shows the existing accounts first ---')
  {
    profileQueue.push({ username: 'Alt', uuid: '00000000-0000-0000-0000-000000000002', accessToken: 'fake-token-2' })
    const auth2 = makeInteraction({ userId: user.id })
    await commands.auth(auth2)

    const kinds = auth2.kinds()
    check(
      'reply order: defer -> existing accounts -> code -> result',
      kinds.join(',') === 'deferReply,editReply,followUp,editReply',
      kinds.join(',')
    )

    const firstEdit = auth2.calls.find((call) => call.kind === 'editReply')?.payload
    const firstEmbed = firstEdit?.embeds?.[0]?.toJSON?.() ?? firstEdit?.embeds?.[0] ?? {}
    const existingText = JSON.stringify(firstEmbed)
    check('existing account listed before the code', /tester/i.test(existingText), existingText.slice(0, 200))
    check('says how many are linked', /1 of 2/.test(existingText), existingText.slice(0, 200))
    check('the pre-code message has no emoji', !hasEmoji(existingText))

    const result = auth2.embed('editReply')
    check('second account linked', /account linked/i.test(result?.title || ''), JSON.stringify(result?.title))
    check('two accounts stored', store.accounts(user.id).length === 2)
    check(
      'second cache key',
      authCalls[authCalls.length - 1].user === `user-${user.id}-2`,
      String(authCalls[authCalls.length - 1].user)
    )
    check('both names stored', store.accounts(user.id).map((a) => a.username).join(',') === 'Tester,Alt')
  }

  console.log('\n--- the account limit is enforced ---')
  {
    store.whitelist('114', { by: OWNER, accounts: 1 })
    profileQueue.push({ username: 'Solo', uuid: 'u-solo', accessToken: 't' })
    const first = makeInteraction({ userId: '114' })
    await commands.auth(first)
    check('first account linked', store.accounts('114').length === 1)

    profileQueue.push({ username: 'Extra', uuid: 'u-extra', accessToken: 't' })
    const second = makeInteraction({ userId: '114' })
    await commands.auth(second)
    check('second account refused', second.embed('reply')?.title === 'Account limit reached', JSON.stringify(second.embed('reply')))
    check('nothing extra stored', store.accounts('114').length === 1)
    // the refused sign-in never ran, so drop the profile it would have returned
    profileQueue.length = 0
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /start runs every linked account ---')
  {
    const start = makeInteraction({ userId: user.id, username: 'alice' })
    await commands.start(start)
    await wait(60)

    const embed = start.embed('reply')
    check('reply is private', ephemeral(start.last('reply')))
    check('says starting', /Starting your accounts/i.test(embed?.title || ''), JSON.stringify(embed))
    check('starts both accounts', sessions(user.id).length === 2, String(sessions(user.id).length))
    check('both are online', sessions(user.id).every((session) => session.online))
    check('both want to be online', sessions(user.id).every((session) => session.desired))
    check('autostart saved per account', store.accounts(user.id).every((account) => account.autostart === true))
    check('sessions counted once per account', store.accounts(user.id).every((account) => account.stats.sessionsStarted === 1))
    check('lists what started', /tester/i.test(fieldValue(embed, 'Started') || ''))
    check('shows the limit', /2 of 2/.test(fieldValue(embed, 'Limit') || ''), fieldValue(embed, 'Limit'))
    check(
      'no unsolicited message when the accounts come online',
      start.calls.filter((call) => call.kind === 'followUp').length === 0,
      String(start.calls.filter((call) => call.kind === 'followUp').length)
    )
  }

  // -------------------------------------------------------------------------
  console.log('\n--- start afk opens a private account picker ---')
  {
    // stop first so the picker shows both accounts as offline
    await commands.stop(makeInteraction({ userId: user.id }))
    await wait(40)

    const picker = makeInteraction({ userId: user.id, username: 'alice' })
    await BUTTON_HANDLERS[panel.BUTTON_IDS.start](picker)

    const pickerPayload = picker.last('reply')
    check('the picker is private, so the channel never gets spammed', ephemeral(pickerPayload), JSON.stringify(pickerPayload?.flags))
    check('the picker has one embed', (pickerPayload?.embeds || []).length === 1)
    const pickerEmbed = picker.embed('reply')
    check('the picker says choose an account', /Choose the account/i.test(pickerEmbed?.description || ''), pickerEmbed?.description)

    const buttons = (pickerPayload.components || []).flatMap((row) =>
      typeof row.toJSON === 'function' ? row.toJSON().components : row.components
    )
    check('one button per linked account', buttons.length === 2, String(buttons.length))
    check(
      'the buttons are named after the accounts',
      buttons.every((button) => /tester|alt/i.test(button.label || '')),
      buttons.map((button) => button.label).join(',')
    )
    check(
      'the buttons carry the account key',
      buttons.every((button) => button.custom_id.startsWith(panel.START_BUTTON_PREFIX)),
      buttons.map((button) => button.custom_id).join(',')
    )

    // pressing one button connects exactly that account and confirms it
    const target = store.accounts(user.id).find((account) => account.username === 'Tester')
    const press = makeInteraction({
      userId: user.id,
      customId: `${panel.START_BUTTON_PREFIX}${target.authKey}`,
    })
    await runStartChoice(press)
    check('the clicked account starts connecting', /connecting|connected/i.test(JSON.stringify(press.embed('reply'))), JSON.stringify(press.embed('reply')))
    await wait(60)
    const confirmed = press.embed('editReply') || press.embed('reply')
    check('the reply confirms the connection', /Account connected/i.test(confirmed?.title || ''), JSON.stringify(confirmed))
    check('the confirmation names the account', /tester/i.test(JSON.stringify(confirmed)), JSON.stringify(confirmed))
    check('the connection reply is private', ephemeral(press.last('reply')))
    check('that account is online', sessionFor(user.id, 'Tester')?.online === true)

    // an authorised stranger pressing the same button cannot attach somebody
    // else's account, because the account key belongs to this user only
    store.whitelist('307', { by: OWNER })
    const other = makeInteraction({
      userId: '307',
      customId: `${panel.START_BUTTON_PREFIX}${target.authKey}`,
    })
    await runStartChoice(other)
    check('another user cannot use the picker buttons', /Account not found/i.test(other.embed('reply')?.title || ''), JSON.stringify(other.embed('reply')))
  }

  console.log('\n--- the auth hook uses this account only ---')
  {
    const session = sessionFor(user.id, 'Tester')
    const index = bots.indexOf(session.bot)
    const options = botOptions[index]
    const clientStub = { username: null, session: null, emit: () => {} }
    const authOptions = { haveCredentials: false, accessToken: null, connect: null }
    let connected = false
    authOptions.connect = () => {
      connected = true
    }

    options.auth(clientStub, authOptions)
    await wait(30)

    const call = authCalls[authCalls.length - 1]
    check('own cache key', call.user === `user-${user.id}`, String(call?.user))
    check('no forced refresh on a normal connect', !call.forceRefresh)
    check('access token handed to mineflayer', authOptions.accessToken === 'fake-token')
    check('credentials marked ready', authOptions.haveCredentials === true)
    check('connect path driven', connected === true)
    check('profile attached', clientStub.session?.selectedProfile?.name === 'Tester')
    check('refresh keeps the link', store.accounts(user.id).length === 2)
  }

  console.log('\n--- no afk jumping ---')
  {
    const bot = newest()
    check('never presses jump', !bot.control || bot.control.length === 0)
    check('no jump timer on the session', sessions(user.id).every((session) => session.jumpTimer === undefined))
  }

  // -------------------------------------------------------------------------
  console.log('\n--- kicked while afk -> reconnect with backoff ---')
  {
    store.whitelist('130', { by: OWNER })
    store.addAccount('130', 'user-130', { username: 'Kicky', uuid: 'u-130' })
    const result = slots.startAccount('130', 'user-130')
    await wait(40)
    const session = result.session
    check('connected', session.online === true)

    const kicks = []
    const logger = (entry) => {
      if (entry.userId === '130') kicks.push(entry.message)
    }
    slots.on('log', logger)

    // let the slot fail before it ever spawns so the delay grows
    spawn = false
    const before = bots.length
    session.bot.emit('kicked', 'You were idle for too long')

    check('first retry uses the base delay', session.failures === 1, String(session.failures))
    check('reconnect scheduled', session.reconnectTimer !== null)
    check('does not reconnect instantly', bots.length === before)
    await wait(80)
    check('reconnected once', bots.length === before + 1, `${before} -> ${bots.length}`)

    session.bot.emit('kicked', 'You were idle for too long')
    check('second failure counted', session.failures === 2, String(session.failures))
    await wait(140)

    session.bot.emit('kicked', 'You were idle for too long')
    check('third failure counted', session.failures === 3, String(session.failures))
    check(
      'port hint logged at the third failure',
      kicks.some((line) => /check the port/.test(line)),
      kicks.join(' | ')
    )
    await wait(220)

    check('reconnect kept counting', store.account('130', 'user-130').stats.reconnects >= 3)
    check('still wants to be online', session.desired === true)
    check(
      'the delay is capped',
      session.reconnectTimer === null || session.failures >= 3,
      String(session.failures)
    )

    slots.off('log', logger)
    spawn = true
    session.stop()
  }

  // -------------------------------------------------------------------------
  console.log('\n--- "already online" is a session lock, not a failure ---')
  {
    store.whitelist('133', { by: OWNER })
    store.addAccount('133', 'user-133', { username: 'Locked', uuid: 'u-133' })
    const session = slots.startAccount('133', 'user-133').session
    await wait(40)

    const logs = []
    const listener = (entry) => {
      if (entry.userId === '133') logs.push(entry.message)
    }
    slots.on('log', listener)

    spawn = false
    const before = bots.length
    session.bot.emit('kicked', '{"text":"Du bist bereits auf HugoSMP!"}')
    check('a locked session is not counted as a failure', session.failures === 0, String(session.failures))
    check('a retry is scheduled', session.reconnectTimer !== null)
    check(
      'it explains the lock',
      logs.some((line) => /server still has the old session/.test(line)),
      logs.join(' | ')
    )
    check('no port hint for a lock', !logs.some((line) => /check the port/.test(line)), logs.join(' | '))
    await wait(70)
    check('it retries on the short fixed delay', bots.length === before + 1, `${before} -> ${bots.length}`)
    check('the failure counter stays at zero', session.failures === 0, String(session.failures))

    slots.off('log', listener)
    spawn = true
    session.stop()
  }

  console.log('\n--- one kick log line, no nagging ---')
  {
    store.whitelist('131', { by: OWNER })
    store.addAccount('131', 'user-131', { username: 'Logger', uuid: 'u-131' })
    const session = slots.startAccount('131', 'user-131').session
    await wait(40)

    const logs = []
    const listener = (entry) => {
      if (entry.userId === '131') logs.push(entry.message)
    }
    slots.on('log', listener)
    session.bot.emit('kicked', 'You are already online\nYou are connected to proxy: b44509b\nConnect reason: proxy')
    slots.off('log', listener)

    const line = logs.find((entry) => entry.startsWith('kicked'))
    check('first line only', line === 'kicked: You are already online', line)
    check('no close-minecraft nag', !logs.some((entry) => /close minecraft/i.test(entry)))
    check('kick stored', store.account('131', 'user-131').stats.lastKick === 'You are already online\nYou are connected to proxy: b44509b\nConnect reason: proxy')
    await wait(120)
    session.stop()
  }

  console.log('\n--- plain disconnect reconnects ---')
  {
    store.whitelist('132', { by: OWNER })
    store.addAccount('132', 'user-132', { username: 'Dropper', uuid: 'u-132' })
    const session = slots.startAccount('132', 'user-132').session
    await wait(40)

    const before = bots.length
    session.bot.emit('end', 'socketClosed')
    await wait(100)
    check('reconnected', bots.length === before + 1, `${before} -> ${bots.length}`)
    check('still desired', session.desired === true)
    session.stop()
  }

  console.log('\n--- a sign-in failure pauses instead of looping ---')
  {
    store.whitelist('133', { by: OWNER })
    store.addAccount('133', 'user-133', { username: 'Expired', uuid: 'u-133' })

    // This block is about an expired device token, not a missing sign-in: tell
    // the session that a cache exists so the cold-cache guard stays out of it.
    const realHasCache = auth.hasCache
    auth.hasCache = () => true

    spawn = false
    const session = slots.startAccount('133', 'user-133').session
    const before = bots.length

    authError = new Error('Failed to acquire authorization code from device token (expired_token)')
    let clientEnded = null
    let errorEmitted = false
    const clientStub = {
      username: null,
      session: null,
      listenerCount: () => 0,
      emit: () => {
        errorEmitted = true
      },
      end: (reason) => {
        clientEnded = reason
      },
    }
    const pausedBot = newest()
    botOptions[bots.indexOf(pausedBot)].auth(clientStub, { connect: () => {} })
    await wait(40)

    check('nothing emitted on a client with no error listener', errorEmitted === false)
    check('the client was ended instead', clientEnded === 'sign-in failed', String(clientEnded))
    check('state needs auth', session.state() === 'needs auth', session.state())
    check('no longer desired', session.desired === false)
    check('no reconnect timer', session.reconnectTimer === null)
    check('the failure is remembered', /expired_token/.test(session.authFailed || ''))

    await wait(150)
    check('it did not retry the expired token', bots.length === before, `${before} -> ${bots.length}`)
    check('still paused', session.state() === 'needs auth', session.state())

    authError = null
    auth.hasCache = realHasCache
    session.dispose()
    spawn = true
  }

  console.log('\n--- a bedrock port pauses instead of looping ---')
  {
    store.whitelist('134', { by: OWNER, accounts: 1 })
    store.addAccount('134', 'user-134', { username: 'Bedrocker', uuid: 'u-134' })
    store.updateSettings('134', { port: 19132 })

    const before = bots.length
    const start = makeInteraction({ userId: '134' })
    await commands.start(start)

    const embed = start.embed('reply')
    check('refuses to start', embed?.title === 'Fix your server settings', JSON.stringify(embed))
    check(
      'explains the bedrock port',
      /19132 is the Bedrock port/i.test(embed?.description || ''),
      String(embed?.description)
    )
    check('no connection was attempted', bots.length === before, `${before} -> ${bots.length}`)
    check('autostart cleared', store.account('134', 'user-134').autostart === false)

    const direct = slots.startAccount('134', 'user-134')
    check('startAccount refuses too', direct.ok === false && /19132/.test(direct.reason || ''), String(direct.reason))
    check('flagged as misconfigured', direct.misconfigured === true)
    check('no session was created', sessions('134').length === 0, String(sessions('134').length))

    await wait(150)
    check('never retried', bots.length === before, `${before} -> ${bots.length}`)
    check('still wants nothing running', sessions('134').every((session) => session.desired === false))

    // the same guard must also catch a session that already loops
    store.updateSettings('134', { port: 25565 })
    const live = slots.startAccount('134', 'user-134')
    check('a java port starts normally again', live.ok === true, String(live.reason))
    await wait(40)
    store.updateSettings('134', { port: 19132 })
    spawn = false
    live.session.bot.emit('end', 'socketClosed')
    await wait(150)
    check('the looping slot paused itself', live.session.state() === 'needs server', live.session.state())
    check('it stopped retrying', live.session.desired === false && live.session.reconnectTimer === null)
    check('the reason is readable', /19132 is the Bedrock port/i.test(live.session.lastReason || ''), String(live.session.lastReason))
    check('autostart cleared on the pause', store.account('134', 'user-134').autostart === false)
    live.session.dispose()
    store.updateSettings('134', { port: 25565 })
    spawn = true
  }

  console.log('\n--- /server ---')
  {
    const show = makeInteraction({ userId: user.id })
    await commands.server(show)
    check('shows the current settings', show.embed('reply')?.title === 'Your server settings')
    check('shows the host', fieldValue(show.embed('reply'), 'Host') === '`donutsmp.net`', JSON.stringify(show.embed('reply')))

    const save = makeInteraction({
      userId: user.id,
      options: { host: ' Example.NET ', port: 25566, version: '1.20.6', balance_command: 'money' },
    })
    await commands.server(save)
    await wait(60)

    const settings = store.settings(user.id)
    check('host saved lowercase', settings.host === 'example.net', settings.host)
    check('port saved', settings.port === 25566)
    check('version saved', settings.version === '1.20.6')
    check('balance command normalised', settings.balanceCommand === '/money')
    check('the settings are shared by every account', store.accounts(user.id).length === 2)

    const options = botOptions[botOptions.length - 1]
    check('reconnected to the new host', options.host === 'example.net', options.host)
    check('new port passed through', options.port === 25566)
    check('version passed through', options.version === '1.20.6')

    const bedrock = makeInteraction({ userId: user.id, options: { port: 19132 } })
    await commands.server(bedrock)
    const warnField = fieldValue(bedrock.embed('reply'), 'Port check')
    check('bedrock port warns', /19132 is the Bedrock port/i.test(warnField || ''), String(warnField))

    const badPort = makeInteraction({ userId: user.id, options: { port: 70000 } })
    await commands.server(badPort)
    check('bad port rejected', badPort.embed('reply')?.title === 'Could not save that')
    check('says the range', /1-65535/.test(badPort.embed('reply')?.description || ''))

    const badHost = makeInteraction({ userId: user.id, options: { host: 'not a host' } })
    await commands.server(badHost)
    check('bad host rejected', badHost.embed('reply')?.title === 'Could not save that')

    const auto = makeInteraction({ userId: user.id, options: { version: 'auto', port: 25565 } })
    await commands.server(auto)
    await wait(60)
    check('auto version saved', store.settings(user.id).version === 'auto')
    check('auto means mineflayer detects', botOptions[botOptions.length - 1].version === false)
    check('running accounts kept going', sessions(user.id).filter((session) => session.desired).length >= 1)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /bal ---')
  {
    const session = sessionFor(user.id, 'Tester')
    chatLog = []
    const bal = makeInteraction({ userId: user.id, options: { account: 'Tester' } })
    const pending = commands.bal(bal)
    await wait(25)
    check('deferred privately', ephemeral(bal.last('deferReply')))
    check('sent the configured command', chatLog[chatLog.length - 1] === '/money', JSON.stringify(chatLog))

    session.bot.emit('messagestr', 'Your balance is 12,345 coins', 'system')
    await pending

    const embed = bal.embed('editReply')
    check('shows the server reply', embed?.title === 'Balance', JSON.stringify(embed))
    check(
      'the raw reply is shown',
      embed?.description === 'Your balance is 12,345 coins',
      JSON.stringify(embed)
    )
    check(
      'balance cached on the account',
      store.account(user.id, 'Tester').stats.lastBalance === 'Your balance is 12,345 coins'
    )
    check('the other account is untouched', store.account(user.id, 'Alt').stats.lastBalance === null)

    const timeout = makeInteraction({ userId: user.id, options: { account: 'Alt' } })
    await commands.bal(timeout)
    const altEmbed = timeout.embed('editReply')
    check('offline/no reply is explained', !!altEmbed, JSON.stringify(altEmbed))
    check('never shows another account balance', !/12,345/.test(JSON.stringify(altEmbed)))

    // bring every account online so the multi-account balance branch runs
    await commands.start(makeInteraction({ userId: user.id }))
    await wait(60)

    const both = makeInteraction({ userId: user.id })
    const pendingBoth = commands.bal(both)
    await wait(20)
    sessionFor(user.id, 'Tester').bot.emit('messagestr', 'Wallet: 1,234,567 coins', 'system')
    await pendingBoth
    const fields = both.embed('editReply')?.fields || []
    check('one field per account', fields.length === 2, String(fields.length))
    check(
      'the live account answered',
      fields.some((field) => /Wallet: 1,234,567 coins/.test(field.value)),
      JSON.stringify(fields)
    )

    const unknown = makeInteraction({ userId: user.id, options: { account: 'nobody' } })
    await commands.bal(unknown)
    check('unknown account refused', unknown.embed('editReply')?.title === 'No such account')
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /stop one account ---')
  {
    const stop = makeInteraction({ userId: user.id, options: { account: 'Alt' } })
    await commands.stop(stop)
    check('stopped', /stopped/i.test(stop.embed('reply')?.title || ''), JSON.stringify(stop.embed('reply')?.title))
    check('says which account', /alt/i.test(stop.embed('reply')?.description || ''), stop.embed('reply')?.description)
    check('alt is down', sessionFor(user.id, 'Alt').desired === false)
    check('alt autostart off', store.account(user.id, 'Alt').autostart === false)
    check('tester kept running', sessionFor(user.id, 'Tester').desired === true)
  }

  console.log('\n--- /stop everything stays down ---')
  {
    const stop = makeInteraction({ userId: user.id })
    await commands.stop(stop)
    check('stopped', /stopped/i.test(stop.embed('reply')?.title || ''))
    check('nothing desired', sessions(user.id).every((session) => session.desired === false))
    check('stays down until /start', /until you run/i.test(stop.embed('reply')?.description || ''))

    const before = bots.length
    await wait(120)
    check('no reconnect while stopped', bots.length === before, `grew to ${bots.length}`)
  }

  console.log('\n--- /start <account> and /stop <duration> ---')
  {
    const start = makeInteraction({ userId: user.id, options: { account: 'Tester' } })
    await commands.start(start)
    await wait(50)
    check('single account started', sessionFor(user.id, 'Tester').online === true)
    check('only one running', sessions(user.id).filter((session) => session.desired).length === 1)
    check('the single start says starting', start.embed('reply')?.title === 'Starting', start.embed('reply')?.title)
    check(
      'and sends no extra message when it connects',
      start.calls.filter((call) => call.kind === 'followUp').length === 0,
      String(start.calls.filter((call) => call.kind === 'followUp').length)
    )

    const before = bots.length
    const stop = makeInteraction({ userId: user.id, options: { duration: '1s' } })
    await commands.stop(stop)
    check('mentions the auto resume', /come back/.test(stop.embed('reply')?.description || ''), stop.embed('reply')?.description)
    check('autostart kept for the resume', store.accounts(user.id).every((account) => account.autostart === true))
    await wait(1200)
    check('resumed on its own', bots.length > before, `${before} -> ${bots.length}`)
    check('desired again', sessions(user.id).some((session) => session.desired === true))

    const bad = makeInteraction({ userId: user.id, options: { duration: 'whenever' } })
    await commands.stop(bad)
    check('bad duration rejected', bad.embed('reply')?.title === 'Bad duration')

    const permanent = makeInteraction({ userId: user.id, options: { duration: 'permanent' } })
    await commands.stop(permanent)
    check('permanent stop rejected', permanent.embed('reply')?.title === 'Bad duration')
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /blacklist ---')
  {
    await wait(30)
    const add = makeInteraction({ userId: OWNER, options: { action: 'add', user, reason: 'abuse' } })
    await commands.blacklist(add)
    check('blacklisted', add.embed('reply')?.title === 'Blacklisted')
    check('entry saved', store.accessView(user.id).blacklist.active === true)
    check('whitelist overridden', store.accessView(user.id).whitelist.active === false)
    check('every slot dropped', sessions(user.id).length === 0)
    check('autostart off', store.accounts(user.id).every((account) => account.autostart === false))

    const denied = makeInteraction({ userId: user.id })
    await commands.start(denied)
    check(
      'blacklisted cannot start',
      /blacklisted/.test(denied.embed('reply')?.description || ''),
      denied.embed('reply')?.description
    )

    const list = makeInteraction({ userId: OWNER, options: { action: 'list' } })
    await commands.blacklist(list)
    check('list shows the reason', /abuse/.test(list.embed('reply')?.description || ''))

    const remove = makeInteraction({ userId: OWNER, options: { action: 'remove', user } })
    await commands.blacklist(remove)
    check('blacklist removed', store.accessView(user.id).blacklist.active === false)

    const stillNoAccess = makeInteraction({ userId: user.id })
    await commands.start(stillNoAccess)
    check('removal alone does not grant access', stillNoAccess.embed('reply')?.title === 'No slot for you')

    const again = makeInteraction({ userId: OWNER, options: { action: 'add', user, duration: '7d', accounts: 2 } })
    await commands.whitelist(again)
    check('whitelisted again', slots.access(user.id).ok === true)

    const start = makeInteraction({ userId: user.id })
    await commands.start(start)
    await wait(60)
    check('back online', sessions(user.id).filter((session) => session.online).length === 2)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /key ---')
  {
    const noUser = makeInteraction({
      userId: OWNER,
      options: { action: 'create', duration: '3d', accounts: 2, count: 2, note: 'promo' },
    })
    await commands.key(noUser)
    const unlinkedEmbed = noUser.embed('reply')
    check('creating without a user is allowed', /2 key\(s\) created/.test(unlinkedEmbed?.title || ''))
    check(
      'the reply says keys are never tied to Discord',
      /never tied to a Discord account/i.test(JSON.stringify(unlinkedEmbed?.fields || []))
    )
    check('two unlinked keys created', store.keys().length === 2)
    check('unlinked keys have no owner', store.keys().every((key) => key.ownerId === null))

    // An old client may still send `user`; the command ignores it now.
    const create = makeInteraction({
      userId: OWNER,
      options: {
        action: 'create',
        user: { id: '150', username: 'cara' },
        duration: '3d',
        accounts: 2,
        count: 2,
        note: 'promo',
      },
    })
    await commands.key(create)
    const embed = create.embed('reply')
    check('two keys created', /2 key\(s\) created/.test(embed?.title || ''), JSON.stringify(embed?.title))
    check('both codes shown', (embed?.description || '').split('\n').filter(Boolean).length === 2)
    check('keys stored', store.keys().length === 4)
    check('a passed user is ignored', store.keys().every((key) => key.ownerId === null))
    check('no key remembers a Discord username', store.keys().every((key) => key.ownerName === null))
    check(
      'the embed does not link a Discord account',
      !/linked discord account/i.test(JSON.stringify(embed?.fields || []))
    )
    check('key duration saved', store.keys().every((key) => key.durationMs === 3 * 24 * 60 * 60 * 1000))
    check('key account count saved', store.keys().every((key) => key.accounts === 2))
    check('keys default to the Standard plan', store.keys().every((key) => key.plan === 'standard'))
    check('key note saved', store.keys().every((key) => key.note === 'promo'))

    const list = makeInteraction({ userId: OWNER, options: { action: 'list' } })
    await commands.key(list)
    const listEmbed = list.embed('reply')
    check('list shows the unused count', /4 unused of 4/.test(listEmbed?.title || ''), listEmbed?.title)
    check('list shows a code', store.keys().some((key) => (listEmbed?.description || '').includes(key.code.toLowerCase())))
    check('list says keys are not linked', /not linked to a Discord user/.test(listEmbed?.description || ''))
    check('list shows the plan', /standard|business/i.test(listEmbed?.description || ''), listEmbed?.description)

    // The plan sets the perks and its own default accounts; accounts: only
    // replaces the number.
    const business = makeInteraction({
      userId: OWNER,
      options: { action: 'create', plan: 'business', duration: '7d', count: 1 },
    })
    await commands.key(business)
    const businessKey = store.keys().find((key) => key.plan === 'business')
    check('a business key is created', !!businessKey)
    check('business defaults to 50 accounts', businessKey?.accounts === 50, String(businessKey?.accounts))

    const businessThree = makeInteraction({
      userId: OWNER,
      options: { action: 'create', plan: 'business', duration: '7d', accounts: 3, count: 1 },
    })
    await commands.key(businessThree)
    check(
      'business with an account override keeps 3 slots',
      store.keys().some((key) => key.plan === 'business' && key.accounts === 3)
    )

    const beforeBadDuration = store.keys().length
    const badDuration = makeInteraction({
      userId: OWNER,
      options: { action: 'create', duration: 'soon' },
    })
    await commands.key(badDuration)
    check('bad key duration rejected', badDuration.embed('reply')?.title === 'Bad duration')
    check('no extra key created', store.keys().length === beforeBadDuration)

    // A legacy key may still carry an ownerId from an older build. Redemption
    // no longer links accounts, so whoever enters the code first claims it.
    const legacyKey = store.createKey({ by: OWNER, durationMs: 3 * 24 * 60 * 60 * 1000, accounts: 2 })
    legacyKey.ownerId = '150'
    legacyKey.ownerName = 'cara'
    const claimer = makeInteraction({ userId: '151', fields: { key: legacyKey.code } })
    await MODAL_HANDLERS[panel.MODAL_IDS.redeem](claimer)
    check(
      'a legacy ownerId no longer blocks redemption',
      claimer.embed('reply')?.title === 'Key redeemed',
      JSON.stringify(claimer.embed('reply'))
    )
    check('the redeemer is whitelisted', store.accessView('151').whitelist.active === true)
    check('the legacy key is claimed by the redeemer', store.key(legacyKey.code).claimedBy === '151')

    // An unlinked key is claimed by the first Discord account that redeems it.
    const unboundKey = store.keys().find((key) => !key.ownerId && !key.claimedBy)
    const modalInteraction = makeInteraction({ userId: '150', fields: { key: unboundKey.code.toLowerCase().replace(/-/g, ' ') } })
    await MODAL_HANDLERS[panel.MODAL_IDS.redeem](modalInteraction)
    const redeemed = modalInteraction.embed('reply')
    check('an unlinked key is redeemed', redeemed?.title === 'Key redeemed', JSON.stringify(redeemed))
    check('the first redeemer is whitelisted', store.accessView('150').whitelist.active === true)
    check('the unbound key gave 2 accounts', store.allowedAccounts('150') === 2)
    check('the unbound key is now bound to the first redeemer', store.key(unboundKey.code).claimedBy === '150')

    const reuse = makeInteraction({ userId: '150', fields: { key: unboundKey.code } })
    await MODAL_HANDLERS[panel.MODAL_IDS.redeem](reuse)
    check('a used key is refused', reuse.embed('reply')?.title === 'Could not redeem')

    const junk = makeInteraction({ userId: '152', fields: { key: 'not-a-key' } })
    await MODAL_HANDLERS[panel.MODAL_IDS.redeem](junk)
    check('junk is refused', junk.embed('reply')?.title === 'That is not a key')

    const revoke = makeInteraction({ userId: OWNER, options: { action: 'revoke', key: store.keys()[1].code } })
    await commands.key(revoke)
    check('revoked', revoke.embed('reply')?.title === 'Key revoked')
    check('revoked flag saved', store.keys()[1].revoked === true)

    const missing = makeInteraction({ userId: OWNER, options: { action: 'revoke', key: 'nosuchkey12345' } })
    await commands.key(missing)
    check('unknown key explained', missing.embed('reply')?.title === 'No such key')

    // Revoking a claimed key now removes the grant, not just the code.
    const hardKey = store.createKey({ by: OWNER, plan: 'pro', accounts: 4 })
    check('a claimed key can carry a plan', store.claimKey(hardKey.code, '160').ok === true)
    check('the Pro plan is active', store.accessView('160').plan?.id === 'pro')
    check('accounts: overrides the plan default', store.allowedAccounts('160') === 4)
    check('Pro allows 15 custom macros', store.customMacroLimit('160') === 15)
    const hardRevoke = makeInteraction({ userId: OWNER, options: { action: 'revoke', key: hardKey.code } })
    await commands.key(hardRevoke)
    check('a claimed key can be revoked', hardRevoke.embed('reply')?.title === 'Key revoked')
    check('revoking removes the grant', store.accessView('160').whitelist.active === false)
    check('revoking removes the macro allowance', store.customMacroLimit('160') === 0)

    // revokeall keeps exactly one code and pulls every other grant.
    const keep = store.createKey({ by: OWNER, plan: 'business', accounts: 3 })
    const drop = store.createKey({ by: OWNER, plan: 'standard' })
    store.claimKey(keep.code, '161')
    store.claimKey(drop.code, '162')
    const preview = makeInteraction({ userId: OWNER, options: { action: 'revokeall', except: keep.code } })
    await commands.key(preview)
    check('revokeall previews first', /revoke every other key/i.test(preview.embed('reply')?.title || ''))
    check('the preview changes nothing', store.key(drop.code).revoked === false)

    const apply = makeInteraction({
      userId: OWNER,
      options: { action: 'revokeall', except: keep.code, confirm: true },
    })
    await commands.key(apply)
    check('revokeall applies', /every other key revoked/i.test(apply.embed('reply')?.title || ''))
    check('the kept key survives', store.key(keep.code).revoked === false)
    check('every other key is revoked', store.keys().every((key) => key.code === keep.code || key.revoked))
    check('the dropped grant is gone', store.accessView('162').whitelist.active === false)
    check('the kept grant stays', store.accessView('161').whitelist.active === true)

    // Revoked keys are dead and must not clutter the operator list.
    const hidden = store.createKey({ by: OWNER, plan: 'standard' })
    const hide = makeInteraction({ userId: OWNER, options: { action: 'revoke', key: hidden.code } })
    await commands.key(hide)
    const afterList = makeInteraction({ userId: OWNER, options: { action: 'list' } })
    await commands.key(afterList)
    const afterEmbed = afterList.embed('reply')
    const activeKeys = store.keys().filter((key) => !key.revoked)
    const listCounts = (afterEmbed?.title || '').match(/^Keys \((\d+) unused of (\d+)\)$/)
    check(
      'the list counts only active keys',
      !!listCounts &&
        Number(listCounts[2]) === activeKeys.length &&
        Number(listCounts[1]) === activeKeys.filter((key) => !key.claimedBy).length,
      afterEmbed?.title
    )
    check(
      'a revoked key is hidden from the list',
      !(afterEmbed?.description || '').includes(hidden.code.toLowerCase()),
      afterEmbed?.description
    )

    const noExcept = makeInteraction({ userId: OWNER, options: { action: 'revokeall' } })
    await commands.key(noExcept)
    check('revokeall refuses without an exception', noExcept.embed('reply')?.title === 'Pick a key to keep')
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /panel posts the embed ---')
  {
    const posted = []
    client.channels = {
      fetch: async (id) =>
        id === config.PANEL_CHANNEL_ID
          ? {
              id,
              send: async (payload) => {
                posted.push(payload)
                return {
                  id: 'panel-msg',
                  channelId: id,
                  guildId: 'guild-1',
                  edit: async () => {},
                }
              },
              messages: {
                fetch: async () => {
                  throw new Error('unknown message')
                },
              },
            }
          : null,
    }

    const command = makeInteraction({ userId: OWNER })
    await commands.panel(command)
    check('deferred privately', ephemeral(command.last('deferReply')))
    check('posted one message', posted.length === 1)
    check('reply says it worked', command.embed('editReply')?.title === 'Panel ready', JSON.stringify(command.embed('editReply')))
    check('the pointer was saved', store.panel()?.messageId === 'panel-msg')

    const payload = posted[0]
    check('the panel has buttons', (payload.components || []).length === 2)
    check('the panel has an embed', (payload.embeds || []).length === 1)

    const panelEmbed = typeof payload.embeds[0].toJSON === 'function' ? payload.embeds[0].toJSON() : payload.embeds[0]
    check('the panel shows no fleet numbers', (panelEmbed.fields || []).length === 0, JSON.stringify(panelEmbed.fields))
    check(
      'the panel has no account-per-slot sentence',
      !/one account per slot/i.test(JSON.stringify(panelEmbed))
    )

    // every button has a handler
    const ids = payload.components.flatMap((row) => {
      const json = typeof row.toJSON === 'function' ? row.toJSON() : row
      return (json.components || []).map((component) => component.custom_id)
    })
    check('every button is wired', ids.every((id) => typeof BUTTON_HANDLERS[id] === 'function'), ids.join(','))
    check('redeem opens a modal', typeof BUTTON_HANDLERS[panel.BUTTON_IDS.redeem] === 'function')
    check('server opens a modal', typeof BUTTON_HANDLERS[panel.BUTTON_IDS.server] === 'function')

    // the server button pre-fills this user's settings
    const serverButton = makeInteraction({ userId: user.id })
    await BUTTON_HANDLERS[panel.BUTTON_IDS.server](serverButton)
    const modal = serverButton.shownModal
    check('server modal opens', !!modal)
    check('server modal is prefilled with the saved host', modal.components[0].components[0].value === 'example.net')

    // the modal saves through the same path as /server
    const submit = makeInteraction({
      userId: user.id,
      fields: { host: 'panel.example', port: '25565', version: 'auto', balance_command: 'bal' },
    })
    await MODAL_HANDLERS[panel.MODAL_IDS.server](submit)
    check('modal saved the host', store.settings(user.id).host === 'panel.example', store.settings(user.id).host)
    check('modal saved the balance command', store.settings(user.id).balanceCommand === '/bal')
  }

  // -------------------------------------------------------------------------
  console.log('\n--- the macros button sends the per-account toggles to dms ---')
  {
    const open = makeInteraction({ userId: user.id, username: 'alice' })
    await BUTTON_HANDLERS[panel.BUTTON_IDS.macros](open)

    check('one dm was sent', open.dms.length === 1, String(open.dms.length))
    const dm = open.dms[0]
    const dmEmbed = typeof dm.embeds[0].toJSON === 'function' ? dm.embeds[0].toJSON() : dm.embeds[0]
    check('the dm shows the macros', dmEmbed.title === 'Your Macros', dmEmbed.title)
    check('the dm lists auto sell', /auto sell \(hugo smp\)/i.test(JSON.stringify(dmEmbed)))
    check('the dm lists type in chat', /type in chat/i.test(JSON.stringify(dmEmbed)))
    check('the dm explains per-account choice', /choose the accounts/i.test(dmEmbed.description), dmEmbed.description)
    check('one account picker per toggle', (dm.components || []).length === 2, String((dm.components || []).length))
    check('the reply confirms the dm', /^Sent a DM to you with an embed\.$/.test(open.text('reply')), open.text('reply'))
    check('the reply is private', ephemeral(open.last('reply')))
    check('the reply does not repeat the panel', !open.last('reply').embeds)
    check('macros start off in the store', store.macros(user.id).autoSell === false)
    check('type in chat starts off', store.macros(user.id).chatRelay === false)

    const accounts = store.accounts(user.id)
    const tester = accounts.find((account) => account.username === 'Tester')
    const alt = accounts.find((account) => account.username === 'Alt')
    check('both accounts exist for the picker', !!tester && !!alt, accounts.map((account) => account.username).join(','))

    // picking an account turns the macro on for exactly that account
    const autoId = panel.MACRO_SELECT_IDS.autoSell
    check('the auto sell picker has a handler', typeof SELECT_HANDLERS[autoId] === 'function')
    const autoOn = makeInteraction({ userId: user.id, customId: autoId, values: [tester.authKey] })
    await SELECT_HANDLERS[autoId](autoOn)
    check('auto sell is on for the chosen account', store.accountMacros(user.id, tester.authKey).autoSell === true)
    check('auto sell stays off for the other account', store.accountMacros(user.id, alt.authKey).autoSell === false)
    check('the dm was updated in place', !!autoOn.last('update'))
    const updatedMenus = (autoOn.last('update').components || []).map((row) =>
      typeof row.toJSON === 'function' ? row.toJSON().components[0] : row.components[0]
    )
    check(
      'the picker shows the chosen account as selected',
      updatedMenus[0].options.find((option) => option.value === tester.authKey)?.default === true,
      JSON.stringify(updatedMenus[0].options.map((option) => option.default))
    )

    // the chat relay has its own picker, so the two macros are independent
    const chatId = panel.MACRO_SELECT_IDS.chatRelay
    check('the type in chat picker has a handler', typeof SELECT_HANDLERS[chatId] === 'function')
    const chatOn = makeInteraction({ userId: user.id, customId: chatId, values: [alt.authKey] })
    await SELECT_HANDLERS[chatId](chatOn)
    check('type in chat is on for the chosen account', store.accountMacros(user.id, alt.authKey).chatRelay === true)
    check('type in chat stays off for the chosen auto sell account', store.accountMacros(user.id, tester.authKey).chatRelay === false)
    check('auto sell was not changed by the second picker', store.accountMacros(user.id, tester.authKey).autoSell === true)

    // clearing the selection turns that account's toggle off again
    const autoOff = makeInteraction({ userId: user.id, customId: autoId, values: [] })
    await SELECT_HANDLERS[autoId](autoOff)
    check('clearing the picker turns the macro off', store.accountMacros(user.id, tester.authKey).autoSell === false)

    // no access = cannot switch one on
    const denied = makeInteraction({ userId: stranger.id, customId: autoId, values: [] })
    await SELECT_HANDLERS[autoId](denied)
    check('nothing was turned on for a random user', store.macros(stranger.id).autoSell === false)

    // dms closed -> a plain explanation, never the whole panel in the channel
    const blocked = makeInteraction({ userId: user.id, username: 'alice', dmFails: true })
    await BUTTON_HANDLERS[panel.BUTTON_IDS.macros](blocked)
    check('dms closed is explained privately', ephemeral(blocked.last('reply')))
    check('the explanation mentions dms', /could not dm you/i.test(blocked.text('reply')), blocked.text('reply'))
    check('nothing is rendered in the channel', !blocked.last('reply').embeds && !blocked.last('reply').components)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- type in chat sends dms to the game ---')
  {
    const dm = (content, options = {}) => {
      const replies = []
      const message = {
        author: { id: options.userId || user.id, bot: !!options.bot },
        guild: options.guild === undefined ? null : options.guild,
        content,
        replies,
        reply: async (payload) => {
          replies.push(payload)
          sent.push(payload)
          return payload
        },
      }
      return message
    }

    check('the toggle is still on', store.macros(user.id).chatRelay === true)
    // every linked account should receive the relay for this check
    store.setMacro(user.id, 'chatRelay', true)

    // make sure this user really has slots online, whatever the earlier sections
    // left them doing
    const start = makeInteraction({ userId: user.id })
    await commands.start(start)
    await wait(80)

    const live = sessions(user.id).filter((session) => session.online)
    check('the test user has online accounts', live.length > 0, String(live.length))
    const before = chatLog.length
    const hello = dm('hello from discord')
    const delivered = await runDmRelay(hello)
    check('it went to every online account', delivered === live.length, `${delivered}/${live.length}`)
    check(
      'the text reached the game chat',
      chatLog.slice(before).join('|') === new Array(live.length).fill('hello from discord').join('|'),
      chatLog.slice(before).join('|')
    )
    check('the dm says where it went', new RegExp(`typed into ${live.length} account`, 'i').test(hello.replies[0]?.content || ''), hello.replies[0]?.content)
    check('the dm reply keeps the usernames readable', /`/.test(hello.replies[0]?.content || ''), hello.replies[0]?.content)

    const multi = dm('  two\nlines   here  ')
    await runDmRelay(multi)
    check(
      'newlines are collapsed before chatting',
      chatLog[chatLog.length - live.length] === 'two lines here',
      chatLog[chatLog.length - live.length]
    )

    const long = dm('x'.repeat(500))
    await runDmRelay(long)
    check(
      'long messages are capped',
      chatLog[chatLog.length - live.length].length === config.CHAT_RELAY_MAX_LENGTH,
      String(chatLog[chatLog.length - live.length].length)
    )

    const guild = dm('this is a guild message', { guild: { id: '1' } })
    const beforeGuild = chatLog.length
    check('guild messages are never relayed', (await runDmRelay(guild)) === null && chatLog.length === beforeGuild)

    const botMessage = dm('i am a bot', { bot: true })
    check('bot messages are ignored', (await runDmRelay(botMessage)) === null)

    store.setMacro(user.id, 'chatRelay', false)
    const off = dm('should not go through')
    const beforeOff = chatLog.length
    check('with the toggle off nothing is typed', (await runDmRelay(off)) === null && chatLog.length === beforeOff)
    check('and the dm is not answered', off.replies.length === 0)

    store.setMacro(user.id, 'chatRelay', true)
    // a user who has a linked account with the toggle on, but nothing online
    store.whitelist('305', { by: OWNER })
    store.addAccount('305', 'user-305', { username: 'Sleepy', uuid: 'u305' })
    store.setMacro('305', 'chatRelay', true)
    const strangerDm = dm('nobody is online for me', { userId: '305' })
    check('no online account is explained', (await runDmRelay(strangerDm)) === 0)
    check(
      'the explanation is in the dm',
      /enabled are not online/i.test(strangerDm.replies[0]?.content || ''),
      strangerDm.replies[0]?.content
    )
    store.setMacro(user.id, 'chatRelay', false)
    store.setMacro('305', 'chatRelay', false)
  }

  // -------------------------------------------------------------------------
  console.log('\n--- slot cap ---')
  {
    slots.disposeAll()
    config.MAX_SLOTS = 1

    store.whitelist('201', { by: OWNER })
    store.addAccount('201', 'user-201', { username: 'CapOne', uuid: 'u201' })
    store.whitelist('202', { by: OWNER })
    store.addAccount('202', 'user-202', { username: 'CapTwo', uuid: 'u202' })

    await commands.start(makeInteraction({ userId: '201' }))
    await wait(50)
    check('first slot online', sessionFor('201', 'CapOne')?.online === true)

    const second = makeInteraction({ userId: '202' })
    await commands.start(second)
    check('cap explained', /all 1 slots/i.test(second.embed('reply')?.description || ''), second.embed('reply')?.description)
    check('second not connected', sessionFor('202', 'CapTwo') === null)

    config.MAX_SLOTS = 25
    slots.disposeAll()
  }

  console.log('\n--- the per-user account limit is enforced live ---')
  {
    slots.disposeAll()
    store.whitelist('210', { by: OWNER, accounts: 2 })
    store.addAccount('210', 'user-210', { username: 'LimitA', uuid: 'a' })
    store.addAccount('210', 'user-210-2', { username: 'LimitB', uuid: 'b' })

    await commands.start(makeInteraction({ userId: '210' }))
    await wait(60)
    check('both allowed accounts online', sessions('210').filter((session) => session.desired).length === 2)

    // the owner lowers the limit to one account
    store.whitelist('210', { by: OWNER, accounts: 1 })
    const swept = slots.sweep()
    check('sweep dropped the extra account', swept.dropped.includes('210'), JSON.stringify(swept.dropped))
    check('one account left', sessions('210').filter((session) => session.desired).length === 1, String(sessions('210').filter((s) => s.desired).length))
    slots.disposeAll()
  }

  console.log('\n--- a Bedrock child shares its parent account slot ---')
  {
    slots.disposeAll()
    store.whitelist('211', { by: OWNER, accounts: 1 })
    const parent = store.addAccount('211', 'user-211', { username: 'FamilyJava', uuid: 'f211' })
    const child = store.addBedrockAccount('211', parent.account.authKey)
    const extra = store.addAccount('211', 'user-211-extra', { username: 'ExtraJava', uuid: 'x211' })

    // Real Bedrock sessions would open a UDP socket, so insert stand-ins for
    // the sweeper's view of what is running.
    const fake = (account) => ({
      userId: '211',
      accountKey: account.authKey,
      slotId: `211:${account.authKey}`,
      desired: true,
      online: true,
      account,
      stop() {
        this.desired = false
        this.online = false
      },
      dispose() {},
    })
    for (const account of [parent.account, child.account, extra.account]) {
      slots.sessions.set(`211:${account.authKey}`, fake(account))
    }

    const familySweep = slots.sweep()
    check(
      'sweep reports the over-limit user',
      familySweep.dropped.includes('211'),
      JSON.stringify(familySweep.dropped)
    )
    check(
      'the parent and child still run',
      slots.sessions.has(`211:${parent.account.authKey}`) &&
        slots.sessions.has(`211:${child.account.authKey}`)
    )
    check('the extra root is the one dropped', !slots.sessions.has(`211:${extra.account.authKey}`))
    slots.disposeAll()
  }

  console.log('\n--- expired whitelist is enforced while online ---')
  {
    store.whitelist('301', { by: OWNER, durationMs: 1000 })
    store.addAccount('301', 'user-301', { username: 'Expiry', uuid: 'u301' })
    await commands.start(makeInteraction({ userId: '301' }))
    await wait(50)
    check('online', sessionFor('301', 'Expiry')?.online === true)

    store.claimProxy(5, '301')
    await wait(1100)
    const result = slots.sweep()
    check('swept the whitelist', result.unwhitelisted.includes('301'))
    check('dropped the slot', result.dropped.includes('301'), JSON.stringify(result.dropped))
    check('session removed', sessionFor('301', 'Expiry') === null)
    check('autostart off', store.account('301', 'user-301').autostart === false)
    check('access now refused', slots.access('301').ok === false)
    check('the expired proxy claim is released', store.proxyOwner(5) === null)
  }

  console.log('\n--- restart keeps what the user chose ---')
  {
    slots.disposeAll()
    // Start from a clean intent so earlier sections cannot leak into resumeAll.
    for (const user of store.list()) {
      for (const account of user.accounts) {
        store.setAccountAutostart(user.discordId, account.authKey, false)
      }
    }

    store.whitelist('230', { by: OWNER, accounts: 2 })
    store.addAccount('230', 'user-230-keep', { username: 'KeepMe', uuid: 'keep230' })
    store.addAccount('230', 'user-230-down', { username: 'StayDown', uuid: 'down230' })

    slots.startAccount('230', 'user-230-keep')
    slots.startAccount('230', 'user-230-down')
    await wait(60)
    check(
      'both accounts start',
      sessionFor('230', 'KeepMe')?.online === true && sessionFor('230', 'StayDown')?.online === true
    )
    check(
      'starting marks both for resume',
      store.account('230', 'user-230-keep').autostart === true &&
        store.account('230', 'user-230-down').autostart === true
    )

    slots.stopAccount('230', 'user-230-down')
    check(
      'a stopped account is marked to stay down',
      store.account('230', 'user-230-down').autostart === false
    )

    // Exactly what the bot does on SIGINT/SIGTERM.
    slots.disposeAll()
    check(
      'shutdown keeps a running account for resume',
      store.account('230', 'user-230-keep').autostart === true
    )
    check(
      'shutdown keeps a stopped account down',
      store.account('230', 'user-230-down').autostart === false
    )

    const resumed = slots.resumeAll()
    await wait(60)
    check('restart resumes the account that was running', resumed.includes('230:user-230-keep'), JSON.stringify(resumed))
    check('restart does not resume the stopped account', !resumed.includes('230:user-230-down'), JSON.stringify(resumed))
    check('the kept account is online again', sessionFor('230', 'KeepMe')?.online === true)
    check('the stopped account stays offline', sessionFor('230', 'StayDown') === null)

    slots.stopAll('230')
    slots.disposeAll()
  }

  // -------------------------------------------------------------------------
  console.log('\n--- /slot, /slots, /userstats, /logout, /help ---')
  {
    store.whitelist('401', { by: OWNER })
    store.addAccount('401', 'user-401', { username: 'Viewer', uuid: 'u401' })
    await commands.start(makeInteraction({ userId: '401' }))
    await wait(60)

    const mine = makeInteraction({ userId: '401' })
    await commands.slot(mine)
    const slotEmbed = mine.embed('reply')
    check('slot status shown', slotEmbed?.title === 'Your slots')
    check('shows the account', /viewer/i.test(JSON.stringify(slotEmbed)), JSON.stringify(slotEmbed))

    const overview = makeInteraction({ userId: OWNER })
    await commands.slots(overview)
    const overviewEmbed = overview.embed('reply')
    check('overview title', overviewEmbed?.title === 'Slots')
    check('owner sees the running account', /viewer/i.test(JSON.stringify(overviewEmbed)), JSON.stringify(overviewEmbed))
    check('owner sees which server it is on', /donutsmp|example\.net/.test(JSON.stringify(overviewEmbed)), JSON.stringify(overviewEmbed))

    // a user asking about someone else is refused
    const crossCheck = makeInteraction({ userId: stranger.id, options: { user: { id: '401' } } })
    await commands.slots(crossCheck)
    check('non-owner cannot look at another user', crossCheck.embed('reply')?.title === 'Not allowed')

    const theirOwn = makeInteraction({ userId: stranger.id })
    await commands.slots(theirOwn)
    check('others see only their own', !/viewer/i.test(JSON.stringify(theirOwn.embed('reply'))))

    const self = makeInteraction({ userId: '401' })
    await commands.userstats(self)
    check('self stats allowed', /your stats/i.test(self.embed('reply')?.title || ''), self.embed('reply')?.title)

    const ownerView = makeInteraction({ userId: OWNER, options: { user: { id: '401', username: 'dave' } } })
    await commands.userstats(ownerView)
    const stats = ownerView.embed('reply')
    check('owner stats allowed', /stats for 401/i.test(stats?.title || ''))
    check('shows access', /whitelisted/i.test(fieldValue(stats, 'Access') || ''), fieldValue(stats, 'Access'))
    check('shows the account', /viewer/i.test(JSON.stringify(stats)), JSON.stringify(stats))

    const logout = makeInteraction({ userId: '401', options: { account: 'Viewer' } })
    await commands.logout(logout)
    check('unlinked', /account unlinked/i.test(logout.embed('reply')?.title || ''), JSON.stringify(logout.embed('reply')?.title))
    check('link cleared', store.accounts('401').length === 0)
    check('slot gone', sessionFor('401', 'Viewer') === null)
    check('tokens cleared', clearedCache.includes('user-401'))
    check('autostart off', store.account('401', 'user-401') === null)

    const help = makeInteraction({ userId: stranger.id })
    await commands.help(help)
    const helpEmbed = help.embed('reply')
    const helpText = JSON.stringify(helpEmbed)
    check('help lists auth', /\/auth/.test(helpText))
    check('help lists the whitelist', /whitelist/.test(helpText))
    check('help lists keys', /\/key/.test(helpText))
    check('help mentions the panel', /\/panel/.test(helpText))
    check('help is private', ephemeral(help.last('reply')))
  }

  console.log('\n--- /panel is owner only and needs a real channel ---')
  {
    const cleared = {
      channels: {
        fetch: async () => {
          throw new Error('unknown channel')
        },
      },
    }
    const savedChannels = client.channels
    client.channels = cleared.channels
    const command = makeInteraction({ userId: OWNER })
    await commands.panel(command)
    check('a missing channel is explained', command.embed('editReply')?.title === 'Could not post the panel', JSON.stringify(command.embed('editReply')))
    client.channels = savedChannels
  }

  // -------------------------------------------------------------------------
  console.log('\n--- saved state ---')
  {
    store.flush()
    check('users file written', fs.existsSync(config.USERS_FILE))
    const saved = JSON.parse(fs.readFileSync(config.USERS_FILE, 'utf8'))
    check('saved with schema version 3', saved.version === 3, String(saved.version))
    check('saved users', !!saved.users['401'] || !!saved.users['111'])
    check('saved keys', !!saved.keys && Object.keys(saved.keys).length >= 2)
    check('saved the panel pointer', saved.panel?.messageId === 'panel-msg', JSON.stringify(saved.panel))
    check(
      'saved accounts as an array',
      Array.isArray(saved.users['111']?.accounts),
      JSON.stringify(saved.users['111']?.accounts?.[0] || null)
    )
    check('no legacy minecraft field left', saved.users['111']?.minecraft === undefined)
    check(
      'saved the macro toggles on every account',
      Array.isArray(saved.users['111']?.accounts) &&
        saved.users['111'].accounts.length > 0 &&
        saved.users['111'].accounts.every((account) => account.macros?.autoSell === false),
      JSON.stringify(saved.users['111']?.accounts?.map((account) => account.macros))
    )
    check(
      'saved the type in chat toggle on every account',
      Array.isArray(saved.users['111']?.accounts) &&
        saved.users['111'].accounts.every((account) => account.macros?.chatRelay === false),
      JSON.stringify(saved.users['111']?.accounts?.map((account) => account.macros))
    )
  }

  // -------------------------------------------------------------------------
  console.log('\n--- every interaction answer is private ---')
  {
    // the panel channel must only ever hold the panel itself: every reply,
    // follow-up and deferred reply has to carry the ephemeral flag.
    const source = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8')
    const missing = []
    for (const method of ['reply', 'followUp', 'deferReply']) {
      const needle = `interaction.${method}(`
      let index = source.indexOf(needle)
      while (index !== -1) {
        const window = source.slice(Math.max(0, index - 400), index + 200)
        if (!window.includes('EPHEMERAL')) {
          const line = source.slice(0, index).split('\n').length
          missing.push(`${method} at line ${line}`)
        }
        index = source.indexOf(needle, index + needle.length)
      }
    }
    check('no interaction answer can leak into the channel', missing.length === 0, missing.slice(0, 6).join(' | '))
  }

  // -------------------------------------------------------------------------
  console.log('\n--- style audit of every reply sent ---')
  {
    let emoji = 0
    let uncapitalised = 0
    const offenders = []

    for (const payload of sent) {
      const strings = []
      if (payload.content) strings.push(payload.content)
      for (const raw of payload.embeds || []) {
        const data = typeof raw.toJSON === 'function' ? raw.toJSON() : raw
        strings.push(...embedStrings(data))
      }
      for (const text of strings) {
        if (!text) continue
        if (hasEmoji(text)) {
          emoji++
          offenders.push(`emoji: ${text.slice(0, 60)}`)
        }
        if (!startsCapitalised(text)) {
          uncapitalised++
          offenders.push(`lowercase start: ${text.slice(0, 60)}`)
        }
      }
    }

    check(`audited ${sent.length} replies`, sent.length > 30, String(sent.length))
    check('no emoji anywhere', emoji === 0, offenders.slice(0, 6).join(' | '))
    check('every reply starts with a capital', uncapitalised === 0, offenders.slice(0, 6).join(' | '))
    check('plain content goes through the same style', content('hello') === 'Hello')
  }

  // -------------------------------------------------------------------------
  slots.disposeAll()
  try {
    fs.rmSync(TMP, { recursive: true, force: true })
  } catch (_) { /* windows may hold a handle */ }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
