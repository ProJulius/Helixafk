'use strict'

const fs = require('fs')
const path = require('path')
const { Client, GatewayIntentBits, Partials, REST, Routes } = require('discord.js')

const config = require('./config')
const network = require('./network')
const { Store } = require('./store')
const { SlotManager } = require('./slots')
const { DevAccess } = require('./dev')
const { EgressManager, ExternalProxyPool } = require('./egress')
const { AlertManager } = require('./alerts')
const { linkAccount, unlinkAccount, linkState } = require('./accounts')
const { parseDuration, formatDuration, remaining } = require('./duration')
const { formatMillions, formatFull } = require('./balance')
const { normalizeCode, isValidCode } = require('./keys')
const {
  COLORS,
  infoEmbed,
  okEmbed,
  warnEmbed,
  badEmbed,
  mutedEmbed,
  bullets,
  code,
  content,
  embed,
} = require('./style')
const panel = require('./panel')
const macros = require('./macros')
const plans = require('./plans')
const { CustomMacroManager } = require('./custom-macros')
const { QuickTunnel } = require('./tunnel')
const {
  syncPublicUrl,
  readTunnelMessage,
  saveTunnelMessage,
  messageContent,
} = require('./urlsync')
const { startWebServer } = require('./web/server')
const { runOneTimeRevoke } = require('./revoke-once')

// ---------------------------------------------------------------------------
// Discord gateway safety net
// ---------------------------------------------------------------------------
// @discordjs/ws removes its socket error handler while tearing a connection
// down. If the TLS handshake fails at that exact moment (ECONNRESET is common
// after a home-network blip), `ws` emits 'error' on a socket with no listener
// and Node exits. Swallow only *unhandled* socket errors: the shard still sees
// its close event and reconnects, and errors that do have listeners behave
// exactly as before (client.on('shardError')).
try {
  const WebSocket = require('ws')
  const emit = WebSocket.prototype.emit
  WebSocket.prototype.emit = function patchedEmit(event, ...args) {
    if (event === 'error' && this.listenerCount('error') === 0) {
      const err = args[0]
      console.warn(`discord socket error ignored during reconnect: ${err?.message || err}`)
      return false
    }
    return emit.call(this, event, ...args)
  }
} catch (err) {
  console.warn(`websocket safety net not installed: ${err.message}`)
}

// ---------------------------------------------------------------------------
// Process safety net
// ---------------------------------------------------------------------------
// The dashboard and the Discord bot share one Node process. One unhandled
// promise rejection used to end that process (which is what made the site
// vanish on its own). Log the failure, keep serving, and leave a durable trail
// in data/crash.log so the next occurrence can be diagnosed.
const CRASH_LOG = path.join(config.DATA_DIR || path.join(__dirname, 'data'), 'crash.log')

function recordProcessError(label, err) {
  const detail = err && err.stack ? err.stack : String(err)
  console.error(`[guard] ${label}: ${detail}`)
  try {
    fs.mkdirSync(path.dirname(CRASH_LOG), { recursive: true })
    if (fs.statSync(CRASH_LOG).size > 2_000_000) {
      fs.renameSync(CRASH_LOG, `${CRASH_LOG}.1`)
    }
  } catch (_) {
    /* first write, or the old log is already rotated */
  }
  try {
    fs.appendFileSync(CRASH_LOG, `[${new Date().toISOString()}] ${label}: ${detail}\n`)
  } catch (writeError) {
    console.error(`[guard] could not write ${CRASH_LOG}: ${writeError.message}`)
  }
}

process.on('unhandledRejection', (reason) => {
  recordProcessError('unhandled rejection', reason)
})
process.on('uncaughtException', (err) => {
  // Staying alive is deliberate: a single malformed packet, a socket that
  // emitted after its listener was removed, or a broken webhook must not take
  // every online account and the dashboard with it.
  recordProcessError('uncaught exception', err)
})
process.on('exit', (code) => {
  console.log(
    `[guard] process exiting (code ${code}) after ${Math.round(process.uptime())}s`
  )
})

/** Periodic proof of life: a silent OOM/restart is visible in bot.out.log. */
let heartbeatTimer = null
/**
 * Event-loop lag is the number that explains both symptoms of a busy Pi: the
 * dashboard takes seconds to answer and every session is kicked for timing out
 * at the same moment. The gauge lives in `load.js` so the login queue can slow
 * itself down while the process is saturated, not just report it here.
 */
const load = require('./load')

/** cpu share and player-list size, so a regression is visible in one line */
let lastCpuUsage = process.cpuUsage()
let lastCpuAt = Date.now()

function logHeartbeat() {
  try {
    const memory = process.memoryUsage()
    const mb = (bytes) => Math.round(Number(bytes || 0) / 1024 / 1024)
    let accounts = 0
    let active = 0
    let players = 0
    let entities = 0
    try {
      accounts = store.totalAccounts()
      const sessions = slots.activeSessions()
      active = sessions.length
      for (const session of sessions) {
        const bot = session && session.bot
        if (!bot) continue
        if (bot.players) players = Math.max(players, Object.keys(bot.players).length)
        if (bot.entities) entities = Math.max(entities, Object.keys(bot.entities).length)
      }
    } catch (_) {
      /* store not ready yet */
    }
    const now = Date.now()
    const diff = process.cpuUsage(lastCpuUsage)
    const wall = Math.max(1, (now - lastCpuAt) * 1000)
    lastCpuUsage = process.cpuUsage()
    lastCpuAt = now
    const cpu = Math.round(((diff.user + diff.system) / wall) * 100)
    let loop = ''
    {
      const { p99, max } = load.snapshot()
      loop = `, loop p99 ${p99}ms max ${max}ms`
    }
    console.log(
      `[heartbeat] up ${Math.round(process.uptime())}s, rss ${mb(memory.rss)}MB, ` +
        `heap ${mb(memory.heapUsed)}/${mb(memory.heapTotal)}MB${loop}, ` +
        `cpu ${cpu}%, players ${players}, entities ${entities}, ` +
        `accounts ${accounts}, active ${active}`
    )
  } catch (err) {
    console.error(`[heartbeat] failed: ${err.message}`)
  }
}

function startHeartbeat() {
  if (heartbeatTimer) return heartbeatTimer
  // Five minutes so a crash/restart at the ~10 minute mark has two nearby
  // lines instead of none.
  heartbeatTimer = setInterval(logHeartbeat, 5 * 60 * 1000)
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref()
  return heartbeatTimer
}

const EPHEMERAL = 64 // MessageFlags.Ephemeral

/** Discord slash commands, panel buttons and DMs can be paused without stopping the bot. */
function afkControlsEnabled() {
  return config.DISCORD_AFK_ENABLED !== false
}

const store = new Store({ file: config.USERS_FILE, config })
const egress = new EgressManager({ config, poolSize: 6, autoProvision: true })
// Webshare (or another authenticated SOCKS5 provider) is used only by dev
// farm accounts. If the file is missing or empty, keep the old local pool.
const proxyFile = config.DEV_PROXIES_FILE || path.join(__dirname, 'data', 'proxies.txt')
const externalPool = new ExternalProxyPool({ file: proxyFile, label: 'Webshare' })
const externalEgress = externalPool && externalPool.count > 0 ? externalPool : null
console.log(
  externalEgress
    ? `[proxy] external pool: ${externalPool.count} endpoints`
    : `[proxy] no external proxy file at ${proxyFile}; using local exits`
)
const slots = new SlotManager({ store, config, egress, externalEgress })

/**
 * The dev dashboard keys, created on first real boot rather than at import, so
 * requiring this file (commands tests, tooling) never writes dev keys into a
 * store. The same instance is shared with the web server, and installing the
 * guard here makes `dev-N` the only identities that may not run without a proxy.
 */
let devAccess = null
function devAccessFor() {
  if (devAccess) return devAccess
  devAccess = new DevAccess({
    store,
    file: config.DEV_FILE || path.join(path.dirname(config.USERS_FILE), 'dev.json'),
    count: Number(config.DEV_KEYS) || 3,
  })
  const current = devAccess
  slots.requiresProxy = (userId) => !!current.identityById(userId)
  return devAccess
}
const alertManager = new AlertManager({ store, slots, config })
alertManager.start()
const macroManager = new macros.MacroManager({ store, slots, config })
const customMacroManager = new CustomMacroManager({ store, slots, config })

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    // dms carry the "type in chat" relay, so the bot has to see their content
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
  rest: network.restOptions(config),
})

// ---------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------
const WHITELIST_ACTIONS = [
  { name: 'add', value: 'add' },
  { name: 'remove', value: 'remove' },
  { name: 'list', value: 'list' },
]

const KEY_ACTIONS = [
  { name: 'create', value: 'create' },
  { name: 'list', value: 'list' },
  { name: 'revoke', value: 'revoke' },
  { name: 'revokeall', value: 'revokeall' },
]

const PLAN_CHOICES = plans.PLAN_IDS.map((id) => ({ name: plans.getPlan(id).label, value: id }))

const ACCOUNT_OPTION = {
  type: 3,
  name: 'account',
  description: 'Which of your accounts, defaults to all of them.',
  required: false,
}

const COMMAND_BODIES = [
  {
    name: 'auth',
    description: 'Link your own Minecraft account, or add another one.',
  },
  {
    name: 'start',
    description: 'Start your AFK accounts.',
    options: [ACCOUNT_OPTION],
  },
  {
    name: 'stop',
    description: 'Stop your AFK accounts.',
    options: [
      {
        type: 3,
        name: 'duration',
        description: 'Come back by itself after this long, e.g. 2h (omit to stay stopped).',
        required: false,
      },
      ACCOUNT_OPTION,
    ],
  },
  {
    name: 'logout',
    description: 'Unlink one of your Minecraft accounts and delete its tokens.',
    options: [ACCOUNT_OPTION],
  },
  {
    name: 'server',
    description: 'Show or change the server your accounts join.',
    options: [
      { type: 3, name: 'host', description: 'Server address, e.g. donutsmp.net.', required: false },
      { type: 4, name: 'port', description: 'Server port, usually 25565.', required: false },
      { type: 3, name: 'version', description: 'Minecraft version, or auto.', required: false },
      {
        type: 3,
        name: 'balance_command',
        description: 'Chat command the balance button uses, e.g. /bal.',
        required: false,
      },
    ],
  },
  {
    name: 'bal',
    description: 'Read your balance from the server.',
    options: [ACCOUNT_OPTION],
  },
  {
    name: 'slot',
    description: 'Show your accounts, their servers and their state.',
  },
  {
    name: 'slots',
    description: 'Show every account that is online and where.',
    options: [{ type: 6, name: 'user', description: 'Owner: look at one person.', required: false }],
  },
  {
    name: 'whitelist',
    description: 'Owner only: let somebody use slots for a period of time.',
    options: [
      {
        type: 3,
        name: 'action',
        description: 'Add, remove or list.',
        required: true,
        choices: WHITELIST_ACTIONS,
      },
      { type: 6, name: 'user', description: 'Who.', required: false },
      {
        type: 3,
        name: 'duration',
        description: 'e.g. 12h, 7d, permanent - defaults to 7d.',
        required: false,
      },
      {
        type: 4,
        name: 'accounts',
        description: 'How many Minecraft accounts they may link, default 1.',
        required: false,
        min_value: 1,
        max_value: 50,
      },
      { type: 3, name: 'note', description: 'A note for yourself.', required: false },
    ],
  },
  {
    name: 'blacklist',
    description: 'Owner only: block somebody from using the bot.',
    options: [
      {
        type: 3,
        name: 'action',
        description: 'Add, remove or list.',
        required: true,
        choices: WHITELIST_ACTIONS,
      },
      { type: 6, name: 'user', description: 'Who.', required: false },
      {
        type: 3,
        name: 'duration',
        description: 'e.g. 7d - defaults to permanent.',
        required: false,
      },
      { type: 3, name: 'reason', description: 'Why.', required: false },
    ],
  },
  {
    name: 'userstats',
    description: 'Show access, accounts and AFK stats for a user.',
    options: [{ type: 6, name: 'user', description: 'Who (defaults to you).', required: false }],
  },
  {
    name: 'key',
    description: 'Owner only: generate, list or revoke license keys.',
    options: [
      {
        type: 3,
        name: 'action',
        description: 'Create, list, revoke or revoke every key except one.',
        required: true,
        choices: KEY_ACTIONS,
      },
      {
        type: 3,
        name: 'plan',
        description: 'Bundle perks and default accounts: standard, advanced, pro or business.',
        required: false,
        choices: PLAN_CHOICES,
      },
      {
        type: 3,
        name: 'duration',
        description: 'Slot time the key gives, e.g. 7d or permanent.',
        required: false,
      },
      {
        type: 4,
        name: 'accounts',
        description: 'Override the plan account count, 1-50.',
        required: false,
        min_value: 1,
        max_value: 50,
      },
      {
        type: 4,
        name: 'count',
        description: 'How many keys to generate at once, default 1.',
        required: false,
        min_value: 1,
        max_value: 10,
      },
      { type: 3, name: 'note', description: 'A note for yourself.', required: false },
      { type: 3, name: 'key', description: 'The key to revoke.', required: false },
      {
        type: 3,
        name: 'except',
        description: 'For revokeall: the one key code to keep.',
        required: false,
      },
      {
        type: 5,
        name: 'confirm',
        description: 'For revokeall: set true to actually revoke.',
        required: false,
      },
    ],
  },
  {
    name: 'panel',
    description: 'Owner only: post or refresh the customer panel.',
  },
  {
    name: 'help',
    description: 'What every command and button does.',
  },
]

/**
 * Commands are registered per guild only. Guild commands appear instantly and
 * exist exactly once. Registering global commands as well made every command
 * show up twice in each guild, so the global set is explicitly cleared.
 */
async function clearGlobalCommands() {
  const rest = new REST({ version: '10' })
    .setToken(config.DISCORD_TOKEN)
    .setAgent(network.getDispatcher(config))

  await rest.put(Routes.applicationCommands(config.DISCORD_APP_ID), { body: [] })
  console.log('cleared global commands (guild commands are the only copy)')
}

/** guild-scoped commands show up instantly, unlike global ones (~1 hour). */
async function registerGuildCommands(guild) {
  const rest = new REST({ version: '10' })
    .setToken(config.DISCORD_TOKEN)
    .setAgent(network.getDispatcher(config))

  await rest.put(Routes.applicationGuildCommands(config.DISCORD_APP_ID, guild.id), {
    body: COMMAND_BODIES,
  })
  console.log(`registered commands in guild ${guild.name} (${guild.id})`)
}

/** remove every guild command, used while Discord-side AFK controls are paused. */
async function clearGuildCommands(guild) {
  const rest = new REST({ version: '10' })
    .setToken(config.DISCORD_TOKEN)
    .setAgent(network.getDispatcher(config))

  await rest.put(Routes.applicationGuildCommands(config.DISCORD_APP_ID, guild.id), {
    body: [],
  })
  console.log(`cleared commands in guild ${guild.name} (${guild.id})`)
}

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------
/** owner gate: your user id if set, otherwise require administrator. */
function isOwner(interaction) {
  if (slots.ownerIds().size) return slots.isOwner(interaction.user.id)
  return interaction.memberPermissions?.has('Administrator') ?? false
}

function ownerOnly(interaction) {
  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      badEmbed(
        'not allowed',
        `only ${code(config.OWNER_ID || 'the bot owner')} can run that command.`
      ),
    ],
  })
}

/** Slash commands are owner-only; customers keep the panel, DMs and chat relay. */
function ownerOnlyCommand(interaction) {
  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      badEmbed(
        'not allowed',
        'slash commands are owner-only. use the panel buttons, the macro panel in your DMs or chat relay instead.'
      ),
    ],
  })
}

/** Self-service gate: owner, or an active whitelist entry. */
async function requireAccess(interaction) {
  const check = slots.access(interaction.user.id)
  if (check.ok) return true

  await interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      badEmbed(
        'no slot for you',
        `${check.reason}. redeem a key with ${code('/panel')} or ask ${code(
          config.OWNER_ID || 'the owner'
        )} for a whitelist.`
      ),
    ],
  })
  return false
}

// ---------------------------------------------------------------------------
// Presentation helpers
// ---------------------------------------------------------------------------
function displayName(userId, known) {
  if (known && known.username) return `${known.username} (${code(userId)})`
  return code(userId)
}

function onlineTime(ms) {
  const value = Number(ms) || 0
  if (value < 60_000) return 'under a minute'
  return formatDuration(value)
}

function formatWhen(expiresAt) {
  if (expiresAt === null || expiresAt === undefined) return 'permanent'
  const stamp = new Date(expiresAt)
  return `until ${stamp.toISOString().slice(0, 16).replace('T', ' ')} utc`
}

function accessLine(entry) {
  if (!entry) return 'no whitelist'
  return `${remaining(entry.expiresAt)} left (${formatWhen(entry.expiresAt)}), ${entry.accounts} account(s)`
}

function accountLabel(account) {
  return account && account.username ? code(account.username) : 'unlinked'
}

/** redeem codes are shown lowercase so a whole line stays in house style. */
function keyCode(value) {
  return code(String(value || '').toLowerCase())
}

/** Human plan name for key embeds. A plan-less key is a legacy full-access key. */
function planLabel(value) {
  return plans.label(value)
}

/**
 * Revoking a key removes its grant. If that left the account with no access
 * at all, stop its slots too; a customer who still holds another active key
 * keeps running.
 */
function stopUsersWithoutAccess(ids) {
  for (const id of ids || []) {
    if (slots.isOwner(id)) continue
    if (!store.accessView(id).whitelist.active) slots.dropUser(id, 'license revoked')
  }
}

/**
 * Revoking a key keeps the browser signed in on purpose: the dashboard then
 * locks itself and shows the "enter a license key" panel instead of bouncing
 * the customer back to /login. Every access check already returns `ok: false`
 * for that identity, so a locked session cannot start slots or use proxies.
 * The only cleanup needed here is releasing the exits it reserved.
 *
 * A brand-new login that has not claimed a key yet is left alone so it can
 * still redeem one.
 */
function forgetWebsiteSessions(revokedCodes, affectedIds = []) {
  if (!website || !website.sessions) return 0
  const targets = new Set((affectedIds || []).map((id) => String(id)))
  for (const key of store.keys()) {
    if (key.claimedBy) targets.add(String(key.claimedBy))
  }
  let released = 0
  for (const id of targets) {
    if (slots.isOwner(id)) continue
    if (store.accessView(id).whitelist.active) continue
    if (typeof store.releaseProxies === 'function') released += store.releaseProxies(id)
  }
  return released
}

/**
 * A stored balance is either a legacy number or the server's raw reply text.
 * Numbers keep the old millions formatting; text is shown as the server sent it.
 */
function balanceText(value, max = 200) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') return formatMillions(value)
  const text = String(value).trim()
  if (!text) return null
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 3))}...`
}

/** one readable line: account - state on server - balance. */
function accountLine(userId, account) {
  const session = slots.accountSession(userId, account.authKey)
  const state = session ? session.state() : account.autostart ? 'queued' : 'offline'
  const settings = store.settings(userId)
  const stats = account.stats || {}
  const parts = [`${accountLabel(account)} ${state} on ${code(`${settings.host}:${settings.port}`)}`]

  const balance = balanceText(stats.lastBalance, 80)
  if (balance) parts.push(balance)

  return parts.join(' - ')
}

function codePayload(response) {
  return content(
    'sign in to microsoft to link your minecraft account\n' +
      `code: ${code(response.user_code)}\n` +
      `<${response.verification_uri}?otc=${response.user_code}>\n` +
      '_this code works for about 15 minutes. the bot never sees your password._'
  )
}

// ---------------------------------------------------------------------------
// Shared handlers (used by slash commands, panel buttons and modals)
// ---------------------------------------------------------------------------
async function runAuth(interaction) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  const state = linkState(store, slots, userId)

  if (state.roots.length >= state.allowed) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        badEmbed(
          'account limit reached',
          `you already have ${state.roots.length} of ${state.allowed} accounts allowed.\n` +
            bullets(state.linked.map((account) => accountLine(userId, account))) +
            `\nask ${code(config.OWNER_ID || 'the owner')} to raise it, or run /logout first.`
        ),
      ],
    })
  }

  await interaction.deferReply({ flags: EPHEMERAL })

  // show what is already linked BEFORE the device code goes out
  if (state.linked.length) {
    await interaction.editReply({
      embeds: [
        infoEmbed(
          `your accounts (${state.roots.length} of ${state.allowed})`,
          `${bullets(state.linked.map((account) => accountLine(userId, account)))}\n\n` +
            'issuing a sign-in code for one more account...',
          [{ name: 'want to stop here?', value: 'ignore the code, nothing changes.' }]
        ),
      ],
    })
  } else {
    await interaction.editReply({
      embeds: [infoEmbed('linking your account', 'issuing a microsoft sign-in code...')],
    })
  }

  let codeSent = false
  const onCode = (response) => {
    codeSent = true
    interaction.followUp({ flags: EPHEMERAL, content: codePayload(response) }).catch(() => {})
  }

  try {
    const result = await linkAccount({ store, slots, userId, onCode })
    if (!result.ok) {
      return interaction.editReply({
        embeds: [badEmbed('could not link', result.reason || 'unknown reason')],
      })
    }

    const linked = store.accounts(userId)
    const title = result.added ? 'account linked' : 'account refreshed'
    const description = result.added
      ? `${code(result.account.username)} is ready. run /start when you want it online.`
      : `${code(result.account.username)} was already linked, its tokens are fresh again.`

    return interaction.editReply({
      embeds: [
        okEmbed(title, description, [
          { name: 'accounts', value: bullets(linked.map((account) => accountLine(userId, account))) },
          { name: 'limit', value: `${linked.length} of ${state.allowed} used`, inline: true },
        ]),
      ],
    })
  } catch (err) {
    return interaction.editReply({
      embeds: [
        badEmbed(
          'sign-in failed',
          `${err.message}\n${codeSent ? '' : 'no code was issued. '}run /auth again for a fresh code.`
        ),
      ],
    })
  }
}

async function runLogout(interaction, options = {}) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  const ref = options.account || null
  const linked = store.accounts(userId)

  if (!linked.length) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [mutedEmbed('nothing linked', 'you have no minecraft account linked yet.')],
    })
  }

  if (!ref && linked.length > 1) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        badEmbed(
          'pick an account',
          `you have ${linked.length} linked. run ${code('/logout account:name')} with one of:\n` +
            bullets(linked.map((account) => `${accountLabel(account)} - ${account.authKey}`))
        ),
      ],
    })
  }

  const result = unlinkAccount({ store, slots, userId, ref: ref || linked[0].authKey })
  if (!result.ok) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [badEmbed('could not unlink', result.reason || 'unknown reason')],
    })
  }

  const left = store.accounts(userId)
  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      mutedEmbed(
        'account unlinked',
        `${accountLabel(result.account)} is gone, its tokens are deleted and its slot stopped.` +
          (left.length ? `\n${left.length} account(s) left.` : `\nrun ${code('/auth')} to link another one.`)
      ),
    ],
  })
}

/** the account picker shown by the panel's Start AFK button. */
function startPickerFor(userId) {
  const settings = store.settings(userId)
  const accounts = store.accounts(userId).map((account) => {
    const session = slots.accountSession(userId, account.authKey)
    return {
      authKey: account.authKey,
      username: account.username,
      state: session ? session.state() : account.autostart ? 'queued' : 'offline',
      server: `${settings.host}:${settings.port}`,
      online: !!(session && session.online),
    }
  })
  return panel.startPayload({ accounts })
}

async function runStartPicker(interaction) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  if (!store.accounts(userId).length) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        infoEmbed(
          'No accounts linked',
          `Press Auth first to link a Minecraft account, then press Start AFK again.`
        ),
      ],
    })
  }

  // Private on purpose: every reply on the panel is ephemeral, so the channel
  // only ever holds the panel itself and never fills up with button answers.
  const view = startPickerFor(userId)
  return interaction.reply({ ...view, flags: EPHEMERAL })
}

/** how long the picker keeps watching an account before it stops waiting. */
const START_REPLY_TIMEOUT = 5 * 60 * 1000

/**
 * a button on the start picker: connect exactly the account the user chose and
 * then edit that reply to confirm when the account is really on the server.
 */
async function runStartChoice(interaction) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  const authKey = String(interaction.customId).slice(panel.START_BUTTON_PREFIX.length)
  const account = authKey ? store.account(userId, authKey) : null

  if (!account) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [badEmbed('Account not found', 'That account is not linked to you. Press Auth to link it.')],
    })
  }

  const result = slots.startAccount(userId, account.authKey)
  if (!result.ok) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        badEmbed(
          result.misconfigured ? 'Fix your server settings' : 'Could not start',
          result.reason || 'Unknown reason'
        ),
      ],
    })
  }

  const session = result.session
  const name = account.username || account.authKey
  const server = `${session.settings.host}:${session.settings.port}`

  session.onCode((response) => {
    interaction
      .followUp({ flags: EPHEMERAL, content: codePayload(response) })
      .catch(() => {})
  })

  if (session.online) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        okEmbed('Account connected', `${code(name)} is online on ${code(server)} and is AFK now.`),
      ],
    })
  }

  await interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      infoEmbed('Connecting', `${code(name)} is connecting to ${code(server)} now.`),
    ],
  })

  let answered = false
  const finish = (message) => {
    if (answered) return
    answered = true
    clearTimeout(timer)
    session.removeListener('online', onOnline)
    interaction.editReply({ embeds: [message] }).catch(() => {})
  }
  const onOnline = () =>
    finish(
      okEmbed(
        'Account connected',
        `${code(name)} is online on ${code(server)} and is AFK now. It stays online until you press Stop.`
      )
    )
  const timer = setTimeout(
    () =>
      finish(
        warnEmbed(
          'Still connecting',
          `${code(name)} has not reached the server yet. Check its state with /slot.`
        )
      ),
    START_REPLY_TIMEOUT
  )
  if (typeof timer.unref === 'function') timer.unref()

  session.once('online', onOnline)
  if (session.online) onOnline()
  return null
}

async function runStart(interaction, options = {}) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  const account = options.account || null

  if (account) {
    const result = slots.startAccount(userId, account)
    if (!result.ok) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          badEmbed(
            result.misconfigured ? 'fix your server settings' : 'could not start',
            result.reason || 'unknown reason'
          ),
        ],
      })
    }
    const session = result.session
    session.onCode((response) => {
      interaction
        .followUp({ flags: EPHEMERAL, content: codePayload(response) })
        .catch(() => {})
    })
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        infoEmbed('Starting', `${accountLabel(session.account)} is connecting now.`, [
          { name: 'Account', value: accountLabel(session.account) },
          {
            name: 'Server',
            value: code(`${session.settings.host}:${session.settings.port}`),
            inline: true,
          },
        ]),
      ],
    })
  }

  const result = slots.startAll(userId)
  if (!result.ok) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        badEmbed(
          result.misconfigured ? 'Fix your server settings' : 'Could not start',
          result.reason || 'Unknown reason'
        ),
      ],
    })
  }

  // arm sign-in codes for any account that still needs one
  for (const session of slots.sessionsFor(userId)) {
    if (!session.desired) continue
    session.onCode((response) => {
      interaction
        .followUp({ flags: EPHEMERAL, content: `Sign-in needed for your account\n${codePayload(response)}` })
        .catch(() => {})
    })
  }

  const fields = [
    { name: 'Started', value: bullets(result.started), inline: false },
    { name: 'Limit', value: `${result.started.length} of ${result.allowed} accounts`, inline: true },
  ]
  if (result.skipped.length) {
    fields.push({
      name: 'Skipped',
      value: bullets(result.skipped.map((entry) => `${code(entry.account)} - ${entry.reason}`)),
      inline: false,
    })
  }

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      infoEmbed(
        'Starting your accounts',
        'They reconnect by themselves on kicks, disconnects and AFK checks. Check their live state with /slot.',
        fields
      ),
    ],
  })
}

async function runStop(interaction, options = {}) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  let resumeInMs = 0

  if (options.duration) {
    const parsed = parseDuration(options.duration, { max: config.MAX_ACCESS_MS })
    if (parsed === null) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [badEmbed('bad duration', `could not read ${code(options.duration)}. try 30m, 2h or 7d.`)],
      })
    }
    if (parsed === 0) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [badEmbed('bad duration', 'permanent does not make sense for a stop, omit it instead.')],
      })
    }
    resumeInMs = Math.max(parsed, config.STOP_RESUME_MIN_MS)
  }

  const account = options.account || null
  const result = account
    ? slots.stopAccount(userId, account, { resumeInMs })
    : slots.stopAll(userId, { resumeInMs })

  const note = resumeInMs
    ? `they come back by themselves in ${formatDuration(resumeInMs)}.`
    : 'they stay down until you run /start.'

  if (!result.ok) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [warnEmbed('nothing was running', `there was nothing to disconnect. ${note}`)],
    })
  }

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      mutedEmbed(
        'stopped',
        account
          ? `${code(account)} is disconnected. ${note}`
          : `${result.stopped.length} account(s) disconnected. ${note}`
      ),
    ],
  })
}

async function runBalance(interaction, options = {}) {
  if (!(await requireAccess(interaction))) return

  await interaction.deferReply({ flags: EPHEMERAL })
  const userId = interaction.user.id
  const all = store.accounts(userId)

  if (!all.length) {
    return interaction.editReply({
      embeds: [mutedEmbed('no account linked', `run ${code('/auth')} first.`)],
    })
  }

  const targets = options.account
    ? all.filter((account) => store.account(userId, options.account)?.authKey === account.authKey)
    : all

  if (!targets.length) {
    return interaction.editReply({
      embeds: [badEmbed('no such account', `${code(options.account)} is not one of yours.`)],
    })
  }

  const rows = targets.map((account) => ({
    account,
    session: slots.accountSession(userId, account.authKey),
  }))

  const live = rows.filter((row) => row.session && row.session.online)
  if (!live.length) {
    return interaction.editReply({
      embeds: [
        mutedEmbed(
          'not online',
          bullets(
            rows.map((row) => {
              const stats = row.account.stats || {}
              const last =
                stats.lastBalance === null || stats.lastBalance === undefined
                  ? 'no balance read yet'
                  : `last known ${code(balanceText(stats.lastBalance, 80))}`
              return `${accountLabel(row.account)} - ${last}`
            })
          ) + `\nrun ${code('/start')} first.`
        ),
      ],
    })
  }

  const settled = await Promise.allSettled(live.map((row) => row.session.requestBalance()))

  if (live.length === 1 && settled[0].status === 'fulfilled') {
    const value = settled[0].value
    const raw = typeof value === 'string'
    return interaction.editReply({
      embeds: [
        embed({
          title: raw ? 'Balance' : formatMillions(value),
          description: raw ? balanceText(value, 1000) : formatFull(value),
          color: COLORS.warn,
          footer: `${accountLabel(live[0].account)} on ${live[0].session.settings.host}`,
        }),
      ],
    })
  }

  const fields = settled.map((result, index) => {
    const account = live[index].account
    if (result.status === 'fulfilled') {
      return {
        name: account.username || account.authKey,
        value:
          typeof result.value === 'string'
            ? balanceText(result.value, 200)
            : `${formatMillions(result.value)} (${formatFull(result.value)})`,
        inline: true,
      }
    }
    const stats = account.stats || {}
    const last =
      stats.lastBalance === null || stats.lastBalance === undefined
        ? result.reason.message
        : `could not read it, last known ${balanceText(stats.lastBalance, 80)}`
    return { name: account.username || account.authKey, value: last, inline: true }
  })

  return interaction.editReply({
    embeds: [embed({ title: 'your balances', fields, color: COLORS.warn })],
  })
}

async function runServerShow(interaction) {
  const userId = interaction.user.id
  const settings = store.settings(userId)
  const accounts = store.accounts(userId)

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      infoEmbed('your server settings', 'change any of these with /server or the server button.', [
        { name: 'host', value: code(settings.host), inline: true },
        { name: 'port', value: code(settings.port), inline: true },
        { name: 'version', value: code(settings.version), inline: true },
        { name: 'balance command', value: code(settings.balanceCommand), inline: true },
        {
          name: 'accounts using it',
          value: accounts.length ? bullets(accounts.map((account) => accountLabel(account))) : 'none yet',
        },
      ]),
    ],
  })
}

async function runServerSave(interaction, patch) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  if (!Object.keys(patch).length) return runServerShow(interaction)

  let settings
  try {
    settings = store.updateSettings(userId, patch)
  } catch (err) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [badEmbed('could not save that', err.message)],
    })
  }

  // a live connection keeps the old server, so restart everything on the new one.
  // standby sessions count too: they wanted to be online but the old settings
  // blocked them, and a fixed port must bring them back without another /start.
  const running = slots
    .sessionsFor(userId)
    .filter((session) => session.desired || session.standby)
  for (const session of running) {
    const key = session.accountKey
    session.stop()
    slots.startAccount(userId, key)
  }

  const fields = [
    { name: 'host', value: code(settings.host), inline: true },
    { name: 'port', value: code(settings.port), inline: true },
    { name: 'version', value: code(settings.version), inline: true },
    { name: 'balance command', value: code(settings.balanceCommand), inline: true },
  ]

  if (Number(settings.port) === 19132) {
    fields.push({
      name: 'port check',
      value:
        '19132 is the bedrock port, so a java account cannot connect to it. use 25565 unless the staff gave you another java port.',
      inline: false,
    })
  }

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      okEmbed(
        'server saved',
        running.length ? 'reconnecting your accounts on the new settings now.' : 'used next time you start.',
        fields
      ),
    ],
  })
}

async function runSlot(interaction) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  const access = slots.access(userId)
  const user = store.preview(userId)
  const linked = user.accounts

  const description = access.ok
    ? numbersLine(userId, access)
    : `${access.reason}. redeem a key with ${code('/panel')} to get slots.`

  const fields = linked.length
    ? linked.map((account) => {
        const session = slots.accountSession(userId, account.authKey)
        const stats = account.stats || {}
        const live = session ? session.onlineSince : 0
        return {
          name: account.username || account.authKey,
          value: bullets([
            `state ${session ? session.state() : account.autostart ? 'queued' : 'offline'}`,
            `server ${code(`${user.settings.host}:${user.settings.port}`)}`,
            stats.lastBalance === null || stats.lastBalance === undefined
              ? 'balance never read'
              : `balance ${balanceText(stats.lastBalance, 80)}`,
            `online ${onlineTime((Number(stats.totalOnlineMs) || 0) + (live ? Date.now() - live : 0))}`,
            `${Number(stats.sessionsStarted) || 0} starts, ${Number(stats.reconnects) || 0} reconnects`,
          ]),
          inline: false,
        }
      })
    : [{ name: 'accounts', value: `none linked - run ${code('/auth')}`, inline: false }]

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      embed({
        title: 'your slots',
        description,
        fields,
        color: access.ok ? COLORS.info : COLORS.muted,
      }),
    ],
  })
}

function numbersLine(userId, access) {
  const user = store.preview(userId)
  const parts = [access.reason]
  parts.push(`${user.accounts.length} of ${access.allowed} accounts linked`)
  if (user.whitelist) parts.push(`${remaining(user.whitelist.expiresAt)} left`)
  return parts.join(', ')
}

async function runOverview(interaction, options = {}) {
  const owner = isOwner(interaction)
  const filter = options.user || null

  if (filter && !owner && filter.id !== interaction.user.id) return ownerOnly(interaction)

  const targetId = filter ? filter.id : null
  const summary = slots.summary()

  const running = slots
    .activeSessions()
    .filter((session) => (targetId ? session.userId === targetId : owner ? true : session.userId === interaction.user.id))
    .filter((session) => session.desired || session.online)

  const fields = running.slice(0, 20).map((session) => {
    const account = session.account
    const stats = (account && account.stats) || {}
    const settings = store.settings(session.userId)
    return {
      name: account && account.username ? account.username : session.accountKey,
      value: bullets([
        `${code(session.userId)} - ${session.state()}`,
        `server ${code(`${settings.host}:${settings.port}`)}`,
        stats.lastBalance === null || stats.lastBalance === undefined
          ? 'balance never read'
          : `balance ${balanceText(stats.lastBalance, 80)}`,
      ]),
      inline: true,
    }
  })

  if (!fields.length) {
    fields.push({
      name: 'nothing running',
      value: owner ? 'no slots are online right now.' : `run ${code('/start')} to go online.`,
    })
  }

  if (running.length > fields.length) {
    fields.push({
      name: 'and more',
      value: `${running.length - fields.length} more slot(s) not shown.`,
    })
  }

  const servers = new Map()
  for (const session of running) {
    const settings = store.settings(session.userId)
    const key = `${settings.host}:${settings.port}`
    servers.set(key, (servers.get(key) || 0) + 1)
  }
  if (servers.size) {
    fields.push({
      name: 'servers',
      value: bullets([...servers.entries()].map(([server, count]) => `${code(server)} - ${count} slot(s)`)),
    })
  }

  const description =
    `${summary.online} online, ${summary.running} running of ${summary.maxSlots} max - ` +
    `${summary.linked} of ${summary.maxAccounts} accounts linked`

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [infoEmbed('slots', description, fields)],
  })
}

async function runStats(interaction, options = {}) {
  const target = options.user || null
  const self = !target || target.id === interaction.user.id

  if (!self && !isOwner(interaction)) return ownerOnly(interaction)
  if (self && !(await requireAccess(interaction))) return

  const userId = target ? target.id : interaction.user.id
  const access = slots.access(userId)
  const user = store.preview(userId)
  const view = store.accessView(userId)

  const accessText = view.blacklist.active
    ? `blacklisted - ${accessLine(view.blacklist.entry)}`
    : view.whitelist.active
      ? `whitelisted - ${accessLine(view.whitelist.entry)}`
      : view.whitelist.expired
        ? 'whitelist expired'
        : 'no whitelist, no slots'

  const fields = [{ name: 'access', value: accessText, inline: false }]

  if (!user.accounts.length) {
    fields.push({ name: 'accounts', value: `none linked - run ${code('/auth')}` })
  }

  for (const account of user.accounts) {
    const session = slots.accountSession(userId, account.authKey)
    const stats = account.stats || {}
    const live = session && session.onlineSince
    fields.push({
      name: account.username || account.authKey,
      value: bullets([
        `state ${session ? session.state() : account.autostart ? 'queued' : 'offline'}`,
        `server ${code(`${user.settings.host}:${user.settings.port}`)}`,
        stats.lastBalance === null || stats.lastBalance === undefined
          ? 'balance never read'
          : `balance ${balanceText(stats.lastBalance, 80)}`,
        `online ${onlineTime((Number(stats.totalOnlineMs) || 0) + (live ? Date.now() - live : 0))}`,
        `${Number(stats.sessionsStarted) || 0} starts, ${Number(stats.reconnects) || 0} reconnects`,
        stats.lastKick ? `last kick ${String(stats.lastKick).split('\n')[0].slice(0, 120)}` : null,
      ]),
      inline: false,
    })
  }

  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      embed({
        title: self ? 'your stats' : `stats for ${userId}`,
        description: target ? displayName(target.id, target) : `you (${code(userId)})`,
        fields: fields.slice(0, 25),
        color: COLORS.brand,
      }),
    ],
  })
}

async function runRedeem(interaction, rawCode) {
  const userId = interaction.user.id
  const input = String(rawCode || '').trim()

  if (!isValidCode(input)) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [badEmbed('that is not a key', 'keys look like `3AB3-481A-F840-18AA`.')],
    })
  }

  const result = store.claimKey(input, userId)
  if (!result.ok) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [badEmbed('could not redeem', result.reason || 'unknown reason')],
    })
  }

  const entry = result.whitelist
  return interaction.reply({
    flags: EPHEMERAL,
    embeds: [
      okEmbed(
        'key redeemed',
        `you now have access and the key ${keyCode(result.key.code)} is used up.\n` +
          `run ${code('/auth')} to link an account, then ${code('/start')} to go online.`,
        [
          { name: 'time', value: `${remaining(entry.expiresAt)} (${formatWhen(entry.expiresAt)})`, inline: true },
          { name: 'accounts', value: String(entry.accounts), inline: true },
          { name: 'plan', value: planLabel(result.grant.plan), inline: true },
        ]
      ),
    ],
  })
}

// ---------------------------------------------------------------------------
// Macros
// ---------------------------------------------------------------------------
/** the private macro panel payload for one user, with every account's state. */
function macrosPayloadFor(userId) {
  const accounts = store.accounts(userId)
  const toggles = {}
  for (const account of accounts) {
    toggles[account.authKey] = store.accountMacros(userId, account.authKey) || macros.blankMacros()
  }
  return panel.macrosPayload({ accounts, toggles })
}

/** which macro does one of the dm account pickers belong to? */
function macroKeyFromSelectId(customId) {
  const match = macros.ALL_TOGGLES.find(
    (macro) => panel.MACRO_SELECT_IDS[macro.key] === customId
  )
  return match ? match.key : null
}

/**
 * the panel's macros button: send the account pickers to the user's dms and
 * tell them there. The pickers never render in the channel - this is a private
 * dm panel.
 */
async function runMacroPanel(interaction) {
  if (!(await requireAccess(interaction))) return

  const userId = interaction.user.id
  const view = macrosPayloadFor(userId)

  try {
    if (!interaction.user || typeof interaction.user.send !== 'function') {
      throw new Error('this account cannot receive DMs')
    }
    await interaction.user.send(view)
  } catch (err) {
    return interaction.reply({
      flags: EPHEMERAL,
      content: content(
        'I could not DM you. Open your DMs for this server and press Macros again.'
      ),
    })
  }

  return interaction.reply({
    flags: EPHEMERAL,
    content: content('Sent a DM to you with an embed.'),
  })
}

/**
 * one account picker inside the macros dm: the selected accounts get the macro
 * turned on and every unselected account gets it turned off, so the picker is
 * always the full truth.
 */
async function runMacroSelect(interaction) {
  const key = macroKeyFromSelectId(interaction.customId)
  const userId = interaction.user.id

  if (!key) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        badEmbed('Unknown macro', 'That macro does not exist any more. Press the Macros button again.'),
      ],
    })
  }

  const accounts = store.accounts(userId)
  if (!accounts.length) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [badEmbed('No accounts linked', 'Link an account with /auth first.')],
    })
  }

  const selected = new Set(Array.isArray(interaction.values) ? interaction.values : [])
  const turningOn = accounts.some((account) => selected.has(account.authKey))

  // turning a macro on needs a slot; turning it off must always work
  if (turningOn) {
    const access = slots.access(userId)
    if (!access.ok) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          badEmbed(
            'No slot for you',
            `${access.reason}. Redeem a key with the panel first, then turn the macro on.`
          ),
        ],
      })
    }
  }

  for (const account of accounts) {
    store.setAccountMacro(userId, account.authKey, key, selected.has(account.authKey))
  }

  const view = macrosPayloadFor(userId)
  if (typeof interaction.update === 'function') {
    return interaction.update(view)
  }
  return interaction.reply({ ...view, flags: EPHEMERAL })
}

// ---------------------------------------------------------------------------
// type in chat (dm relay)
// ---------------------------------------------------------------------------
/** reply in the dm without ever throwing into the gateway listener. */
async function replyDm(message, text) {
  if (!message || typeof message.reply !== 'function') return
  try {
    await message.reply({ content: content(text) })
  } catch (_) {
    /* the user closed the dm or blocked the bot */
  }
}

/**
 * "type in chat": while the toggle is on for an account, anything a user DMs
 * the bot is typed into that account's chat while it is online.
 *
 * This only ever reads DMs, so a guild message can never leak into a game chat.
 * @returns {Promise<number|null>} how many accounts received it, null when the
 *   message is not a relayed DM at all
 */
async function runDmRelay(message, options = {}) {
  const st = options.store || store
  const sm = options.slots || slots
  const cfg = options.config || config

  if (!message || !message.author || message.author.bot) return null
  if (message.guild) return null

  // preview() never creates a user record, so a random DM cannot write state
  const accounts = (() => {
    try {
      return typeof st.preview === 'function' ? st.preview(message.author.id)?.accounts || [] : []
    } catch (_) {
      return []
    }
  })()

  const enabledKeys = new Set(
    accounts
      .filter((account) =>
        typeof st.accountMacros === 'function'
          ? !!st.accountMacros(message.author.id, account.authKey)?.chatRelay
          : !!account.macros?.chatRelay
      )
      .map((account) => account.authKey)
  )

  // fall back to the legacy user-level toggle for older store stubs
  if (
    !enabledKeys.size &&
    accounts.length === 0 &&
    typeof st.macros === 'function' &&
    st.macros(message.author.id)?.chatRelay
  ) {
    for (const session of sm.sessionsFor(message.author.id)) enabledKeys.add(session.accountKey)
  }
  if (!enabledKeys.size) return null

  const limit = Math.max(1, Number(cfg.CHAT_RELAY_MAX_LENGTH) || 240)
  const text = String(message.content || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
  if (!text) return null

  const online = sm
    .sessionsFor(message.author.id)
    .filter(
      (session) =>
        session &&
        session.online &&
        typeof session.sendChat === 'function' &&
        enabledKeys.has(session.accountKey)
    )

  if (!online.length) {
    await replyDm(
      message,
      'The accounts with Type in Chat enabled are not online right now, so nothing was typed.'
    )
    return 0
  }

  const names = []
  for (const session of online) {
    try {
      session.sendChat(text, limit)
      names.push(session.account?.username || session.username || session.accountKey)
    } catch (_) {
      /* that one dropped between the check and the chat */
    }
  }

  if (!names.length) {
    await replyDm(message, 'None of your accounts accepted the message. They may still be loading.')
    return 0
  }

  await replyDm(
    message,
    `Typed into ${names.length} account(s): ${names.map((name) => code(name)).join(', ')}`
  )
  return names.length
}

// ---------------------------------------------------------------------------
// Command handlers
// ---------------------------------------------------------------------------
const commands = {
  async help(interaction) {
    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        infoEmbed('commands', 'customers only need the panel buttons. these are the slash commands.', [
          {
            name: 'customers',
            value: bullets([
              `${code('/auth')} link an account or add another one`,
              `${code('/start [account]')} go online`,
              `${code('/stop [duration] [account]')} disconnect`,
              `${code('/logout [account]')} unlink an account`,
              `${code('/server ...')} host, port, version, balance command`,
              `${code('/bal [account]')} read a balance`,
              `${code('/slot')} your accounts and their servers`,
              `${code('/panel')} shows the button panel`,
              `${code('macros')} button - your macro toggles in a dm, plus type in chat which sends your dms to the game`,
            ]),
          },
          {
            name: 'owner',
            value: bullets([
              `${code('/whitelist add user duration accounts')} give somebody slots`,
              `${code('/whitelist remove user')} take them away`,
              `${code('/blacklist add user duration reason')} block somebody`,
              `${code('/key create duration:7d accounts:1 count:1')} generate a key; the first person to redeem it claims it`,
              `${code('/key list')} / ${code('/key revoke key:')}`,
              `${code('/slots [user]')} what is online and where`,
              `${code('/userstats [user]')} everything about one person`,
              `${code('/panel')} post or refresh the customer panel`,
            ]),
          },
          {
            name: 'style',
            value:
              'Every reply is written in professional sentence case with proper punctuation and never includes emojis.',
          },
        ]),
      ],
    })
  },

  auth: runAuth,
  logout: (interaction) => runLogout(interaction, { account: interaction.options?.getString?.('account') }),
  start: (interaction) => runStart(interaction, { account: interaction.options?.getString?.('account') }),
  stop: (interaction) =>
    runStop(interaction, {
      account: interaction.options?.getString?.('account'),
      duration: interaction.options?.getString?.('duration'),
    }),
  bal: (interaction) => runBalance(interaction, { account: interaction.options?.getString?.('account') }),
  slot: runSlot,
  slots: (interaction) => runOverview(interaction, { user: interaction.options?.getUser?.('user') }),
  userstats: (interaction) => runStats(interaction, { user: interaction.options?.getUser?.('user') }),

  async server(interaction) {
    if (!(await requireAccess(interaction))) return

    const opt = interaction.options
    const patch = {}
    const host = opt?.getString?.('host') ?? null
    const version = opt?.getString?.('version') ?? null
    const balanceCommand = opt?.getString?.('balance_command') ?? null
    const port = opt?.getInteger?.('port') ?? null

    if (host) patch.host = host
    if (version) patch.version = version
    if (balanceCommand) patch.balanceCommand = balanceCommand
    if (port !== null && port !== undefined) patch.port = port

    if (!Object.keys(patch).length) return runServerShow(interaction)
    return runServerSave(interaction, patch)
  },

  async whitelist(interaction) {
    if (!isOwner(interaction)) return ownerOnly(interaction)

    const action = (interaction.options?.getString?.('action') || 'list').toLowerCase()
    const target = interaction.options?.getUser?.('user') ?? null
    const durationRaw = interaction.options?.getString?.('duration') ?? null
    const accountCount = interaction.options?.getInteger?.('accounts') ?? null
    const note = interaction.options?.getString?.('note') ?? null

    if (action === 'list') {
      const entries = store.listWhitelisted()
      const lines = entries.map((user) => {
        const left = remaining(user.whitelist.expiresAt)
        return `${code(user.discordId)} - ${user.whitelist.accounts} account(s), ${left} left`
      })
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          infoEmbed(
            `whitelisted (${entries.length})`,
            lines.length ? bullets(lines) : 'nobody is whitelisted right now.',
            [
              {
                name: 'how to add',
                value: `${code('/whitelist add user:@name duration:7d accounts:2')}\n` +
                  `or generate keys with ${code('/key create duration:7d accounts:2')}`,
              },
            ]
          ),
        ],
      })
    }

    if (!target) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [badEmbed('pick someone', `run ${code(`/whitelist ${action} user:@someone`)}.`)],
      })
    }

    const name = displayName(target.id, target)

    if (action === 'remove') {
      const had = store.unwhitelist(target.id)
      if (!slots.isOwner(target.id)) slots.dropUser(target.id, 'whitelist removed')
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          (had ? mutedEmbed : warnEmbed)(
            had ? 'whitelist removed' : 'was not whitelisted',
            `${name} ${had ? 'lost' : 'never had'} access and their slots were stopped.`
          ),
        ],
      })
    }

    let durationMs = config.DEFAULT_WHITELIST_MS
    if (durationRaw) {
      const parsed = parseDuration(durationRaw, { max: config.MAX_ACCESS_MS })
      if (parsed === null) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [badEmbed('bad duration', `could not read ${code(durationRaw)}. try 12h, 7d or permanent.`)],
        })
      }
      durationMs = parsed
    }

    const entry = store.whitelist(target.id, {
      by: interaction.user.id,
      durationMs,
      accounts: accountCount ?? config.DEFAULT_ACCOUNTS_PER_USER,
      note,
    })

    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        okEmbed('whitelisted', `${name} can now link and run their own accounts.`, [
          { name: 'time', value: `${remaining(entry.expiresAt)} (${formatWhen(entry.expiresAt)})`, inline: true },
          { name: 'accounts', value: String(entry.accounts), inline: true },
          { name: 'note', value: note ? String(note).slice(0, 200) : 'none', inline: false },
        ]),
      ],
    })
  },

  async blacklist(interaction) {
    if (!isOwner(interaction)) return ownerOnly(interaction)

    const action = (interaction.options?.getString?.('action') || 'list').toLowerCase()
    const target = interaction.options?.getUser?.('user') ?? null
    const durationRaw = interaction.options?.getString?.('duration') ?? null
    const reason = interaction.options?.getString?.('reason') ?? null

    if (action === 'list') {
      const entries = store.listBlacklisted()
      const lines = entries.map(
        (user) =>
          `${code(user.discordId)} - ${remaining(user.blacklist.expiresAt)} left - ${
            user.blacklist.reason || 'no reason'
          }`
      )
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          infoEmbed(
            `blacklisted (${entries.length})`,
            lines.length ? bullets(lines) : 'nobody is blacklisted right now.'
          ),
        ],
      })
    }

    if (!target) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [badEmbed('pick someone', `run ${code(`/blacklist ${action} user:@someone`)}.`)],
      })
    }

    const name = displayName(target.id, target)

    if (action === 'remove') {
      const had = store.unblacklist(target.id)
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          (had ? mutedEmbed : warnEmbed)(
            had ? 'blacklist removed' : 'was not blacklisted',
            had ? `${name} may use the bot again, if they have a key or whitelist.` : `${name} was already clear.`
          ),
        ],
      })
    }

    let durationMs = 0
    if (durationRaw) {
      const parsed = parseDuration(durationRaw, { max: config.MAX_ACCESS_MS })
      if (parsed === null) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [badEmbed('bad duration', `could not read ${code(durationRaw)}. try 7d or permanent.`)],
        })
      }
      durationMs = parsed
    }

    const entry = store.blacklist(target.id, {
      by: interaction.user.id,
      durationMs,
      reason,
    })
    slots.dropUser(target.id, 'blacklisted')
    store.accounts(target.id) // ensure the record exists for the panel counts

    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        okEmbed('blacklisted', `${name} is blocked and every one of their slots was stopped.`, [
          { name: 'time', value: `${remaining(entry.expiresAt)} (${formatWhen(entry.expiresAt)})`, inline: true },
          { name: 'reason', value: entry.reason, inline: false },
        ]),
      ],
    })
  },

  async key(interaction) {
    if (!isOwner(interaction)) return ownerOnly(interaction)

    const action = (interaction.options?.getString?.('action') || 'create').toLowerCase()

    if (action === 'list') {
      // Revoked keys are dead: keep them out of the operator list entirely.
      const keys = store
        .keys()
        .filter((key) => !key.revoked)
        .sort((a, b) => b.createdAt - a.createdAt)
      const lines = keys.slice(0, 20).map((key) => {
        const owner = key.ownerId ? `linked to ${code(key.ownerId)}` : 'not linked to a Discord user'
        const state = key.claimedBy ? `used by ${code(key.claimedBy)}` : owner
        return `${keyCode(key.code)} is ${formatDuration(
          key.durationMs === 0 ? 0 : key.durationMs
        )} of slots for ${key.accounts} account(s) on ${planLabel(key.plan)}, ${state}`
      })
      const unused = keys.filter((key) => !key.claimedBy).length
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          infoEmbed(`keys (${unused} unused of ${keys.length})`, lines.length ? bullets(lines) : 'no active keys.', [
            {
              name: 'create one',
              value: code('/key create plan:business duration:7d accounts:3 count:1'),
            },
          ]),
        ],
      })
    }

    if (action === 'revoke') {
      const raw = interaction.options?.getString?.('key') ?? null
      if (!raw) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [badEmbed('pick a key', `run ${code('/key revoke key:3AB3-481A-F840-18AA')}.`)],
        })
      }
      const revoked = store.revokeKey(raw)
      if (!revoked) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [badEmbed('no such key', `nothing matches ${code(raw)}.`)],
        })
      }
      const affected = Array.isArray(revoked.affected) ? revoked.affected : []
      stopUsersWithoutAccess(affected)
      forgetWebsiteSessions([revoked.code], affected)
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          mutedEmbed(
            'key revoked',
            `${code(revoked.code)} can no longer be redeemed.` +
              (affected.length
                ? ` Its access was removed from ${affected.length} account(s); any that lost all access had their slots stopped.`
                : ' Nobody had redeemed it, so no access had to be removed.')
          ),
        ],
      })
    }

    if (action === 'revokeall') {
      const exceptRaw = interaction.options?.getString?.('except') ?? null
      const confirm = interaction.options?.getBoolean?.('confirm') === true
      if (!exceptRaw) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [
            badEmbed(
              'pick a key to keep',
              `run ${code('/key revokeall except:1922-0B15-07C2-C092 confirm:true')}.`
            ),
          ],
        })
      }
      const kept = store.key(exceptRaw)
      if (!kept) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [badEmbed('no such key', `nothing matches ${code(exceptRaw)}.`)],
        })
      }

      const preview = store.revokeKeysExcept(kept.code, { dryRun: true })
      if (!confirm) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [
            warnEmbed(
              'revoke every other key?',
              `This keeps ${keyCode(kept.code)} and revokes ${preview.revoked.length} other key(s)` +
                (preview.alreadyRevoked.length
                  ? ` (${preview.alreadyRevoked.length} were already revoked)`
                  : '') +
                `.\nTheir access is removed and any account left without a key has its slots stopped.\n` +
                `Run ${code(`/key revokeall except:${kept.code} confirm:true`)} to do it.`
            ),
          ],
        })
      }

      const result = store.revokeKeysExcept(kept.code)
      stopUsersWithoutAccess(result.affected)
      forgetWebsiteSessions(result.revoked, result.affected)
      const lines = result.revoked.slice(0, 20).map((key) => keyCode(key))
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [
          mutedEmbed(
            'every other key revoked',
            bullets([
              `${result.revoked.length} key(s) revoked, ${keyCode(kept.code)} kept.`,
              ...lines,
              result.revoked.length > lines.length
                ? `and ${result.revoked.length - lines.length} more.`
                : '',
              result.affected.length
                ? `Access removed from ${result.affected.length} account(s); slots stopped where no key was left.`
                : 'No redeemed key had access left to remove.',
            ].filter(Boolean))
          ),
        ],
      })
    }

    const durationRaw = interaction.options?.getString?.('duration') ?? null
    const planRaw = interaction.options?.getString?.('plan') ?? null
    // New keys default to Standard; an explicit plan sets the perks and the
    // default account count, while accounts: overrides only the count.
    const planId = planRaw ? plans.normalizePlan(planRaw) : 'standard'
    if (!planId) {
      return interaction.reply({
        flags: EPHEMERAL,
        embeds: [badEmbed('unknown plan', 'pick standard, advanced, pro or business.')],
      })
    }
    const accountRaw = interaction.options?.getInteger?.('accounts') ?? null
    const count = Math.min(Math.max(interaction.options?.getInteger?.('count') ?? 1, 1), 10)
    const note = interaction.options?.getString?.('note') ?? null

    let durationMs = config.DEFAULT_WHITELIST_MS
    if (durationRaw) {
      const parsed = parseDuration(durationRaw, { max: config.MAX_ACCESS_MS })
      if (parsed === null) {
        return interaction.reply({
          flags: EPHEMERAL,
          embeds: [badEmbed('bad duration', `could not read ${code(durationRaw)}. try 12h, 7d or permanent.`)],
        })
      }
      durationMs = parsed
    }

    const created = []
    for (let i = 0; i < count; i++) {
      created.push(
        store.createKey({
          by: interaction.user.id,
          durationMs,
          plan: planId,
          accounts: accountRaw === null ? undefined : accountRaw,
          note,
        })
      )
    }

    return interaction.reply({
      flags: EPHEMERAL,
      embeds: [
        okEmbed(
          `${created.length} key(s) created`,
          bullets(
            created.map(
              (key) =>
                `${keyCode(key.code)} gives ${formatDuration(
                  key.durationMs === 0 ? 0 : key.durationMs
                )} of slots for ${key.accounts} account(s) on ${planLabel(key.plan)}`
            )
          ),
          [
            {
              name: 'how they redeem it',
              value: `they sign in with their username and password at ${code(
                config.WEB_BASE_URL || 'the website'
              )} and enter this key; the first redemption claims it and starts the slot time.`,
            },
            {
              name: 'no Discord link',
              value: 'keys are never tied to a Discord account. Whoever redeems one first keeps it.',
            },
            { name: 'note', value: note ? String(note).slice(0, 200) : 'none' },
          ]
        ),
      ],
    })
  },

  async panel(interaction) {
    if (!isOwner(interaction)) return ownerOnly(interaction)

    await interaction.deferReply({ flags: EPHEMERAL })
    try {
      const message = await ensurePanel({ client, store })
      if (!message) {
        return interaction.editReply({
          embeds: [badEmbed('no panel channel', 'set PANEL_CHANNEL_ID in config.js first.')],
        })
      }
      const link = `https://discord.com/channels/${message.guildId || '@me'}/${message.channelId}/${message.id}`
      return interaction.editReply({
        embeds: [okEmbed('panel ready', `posted in <#${message.channelId}>.`, [{ name: 'link', value: link }])],
      })
    } catch (err) {
      return interaction.editReply({
        embeds: [badEmbed('could not post the panel', err.message)],
      })
    }
  },
}

// ---------------------------------------------------------------------------
// Panel buttons + modals
// ---------------------------------------------------------------------------
const BUTTON_HANDLERS = {
  [panel.BUTTON_IDS.auth]: (interaction) => runAuth(interaction),
  [panel.BUTTON_IDS.stats]: (interaction) => runStats(interaction),
  [panel.BUTTON_IDS.start]: (interaction) => runStartPicker(interaction),
  [panel.BUTTON_IDS.stop]: (interaction) => runStop(interaction),
  [panel.BUTTON_IDS.balance]: (interaction) => runBalance(interaction),
  [panel.BUTTON_IDS.redeem]: (interaction) => interaction.showModal(panel.redeemModal()),
  [panel.BUTTON_IDS.server]: (interaction) =>
    interaction.showModal(panel.serverModal(store.settings(interaction.user.id))),
  [panel.BUTTON_IDS.macros]: (interaction) => runMacroPanel(interaction),
}

// the macro account pickers live inside the dm, so they are only reachable there
const SELECT_HANDLERS = {}
for (const id of Object.values(panel.MACRO_SELECT_IDS)) {
  SELECT_HANDLERS[id] = (interaction) => runMacroSelect(interaction)
}

const MODAL_HANDLERS = {
  [panel.MODAL_IDS.redeem]: async (interaction) => {
    const value = interaction.fields.getTextInputValue('key')
    return runRedeem(interaction, normalizeCode(value))
  },
  [panel.MODAL_IDS.server]: async (interaction) => {
    const patch = {}
    for (const field of ['host', 'port', 'version', 'balance_command']) {
      let value = ''
      try {
        value = interaction.fields.getTextInputValue(field)
      } catch (_) {
        continue
      }
      if (!value || !String(value).trim()) continue
      patch[field === 'balance_command' ? 'balanceCommand' : field] = String(value).trim()
    }
    return runServerSave(interaction, patch)
  },
}

// ---------------------------------------------------------------------------
// Panel posting
// ---------------------------------------------------------------------------
let panelTimer = null

async function ensurePanel(options = {}) {
  if (!afkControlsEnabled()) return null
  const clientRef = options.client || client
  const storeRef = options.store || store
  const channelId = options.channelId || config.PANEL_CHANNEL_ID
  if (!channelId) return null

  const channel = await clientRef.channels.fetch(channelId)
  if (!channel || typeof channel.send !== 'function') {
    throw new Error('the panel channel is not a text channel the bot can post in')
  }

  // customer-facing only: no fleet counters, those live behind /slots
  const payload = panel.payload()
  const saved = storeRef.panel()

  if (saved && String(saved.channelId) === String(channelId) && saved.messageId) {
    try {
      const message = await channel.messages.fetch(saved.messageId)
      await message.edit(payload)
      return message
    } catch (_) {
      /* deleted or missing - post a new one */
    }
  }

  const message = await channel.send(payload)
  storeRef.setPanel({ channelId: String(channelId), messageId: message.id, postedAt: Date.now() })
  return message
}

function startPanelTimer(interval = config.PANEL_REFRESH_MS) {
  if (!afkControlsEnabled()) return null
  if (panelTimer) return panelTimer
  panelTimer = setInterval(() => {
    ensurePanel({ client, store }).catch(() => {})
  }, Math.max(60_000, Number(interval) || 300_000))
  if (typeof panelTimer.unref === 'function') panelTimer.unref()
  return panelTimer
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
slots.on('log', ({ userId, authKey, message }) =>
  console.log(`[slot ${userId}:${authKey}] ${message}`)
)
slots.on('kick', ({ userId, authKey, reason }) =>
  console.log(`[slot ${userId}:${authKey}] kicked: ${String(reason).split('\n')[0].trim()}`)
)
slots.on('authRequired', ({ userId, authKey, message }) =>
  console.log(`[slot ${userId}:${authKey}] sign-in needed: ${String(message).split('\n')[0]}`)
)

client.once('clientReady', () => {
  handleClientReady().catch((err) => {
    recordProcessError('discord ready handler', err)
  })
})

async function handleClientReady() {
  console.log(`discord logged in as ${client.user.tag} (${client.user.id})`)

  try {
    await clearGlobalCommands()
    if (afkControlsEnabled()) {
      for (const guild of client.guilds.cache.values()) {
        await registerGuildCommands(guild)
      }
    } else {
      for (const guild of client.guilds.cache.values()) {
        await clearGuildCommands(guild)
      }
      console.log('discord AFK controls are disabled - website only')
    }
  } catch (err) {
    console.error('command registration failed:', err.message)
  }

  slots.startSweeper()

  // Load the dev keys (and install the "own proxy or nothing" rule) before any
  // dev account can be resumed.
  devAccessFor()

  macroManager.start()
  customMacroManager.start()

  if (config.AUTO_RESUME) {
    // spread the logins: every one parses a fresh lobby on the same JS thread,
    // and a restart that starts all of them at once froze HTTP for ~18 s
    const resumed = slots.resumeAll({ staggerMs: config.STARTUP_STAGGER_MS ?? 3000 })
    if (resumed.length) console.log(`resumed ${resumed.length} slot(s)`)
  }

  if (afkControlsEnabled()) {
    try {
      const message = await ensurePanel({ client, store })
      if (message) console.log(`panel ready in ${message.channelId}`)
      startPanelTimer()
    } catch (err) {
      console.error('could not post the panel:', err.message)
    }
  } else {
    console.log('discord panel is disabled - website only')
  }

  console.log(`ready - ${slots.maxSlots} slots, ${store.totalAccounts()} accounts, ${slots.maxAccounts} max`)

  // the tunnel may have come up before the gateway finished logging in
  if (tunnelUrl) await announceTunnelUrl(tunnelUrl)
}

// register instantly in a guild the bot is invited to later
client.on('guildCreate', async (guild) => {
  try {
    if (afkControlsEnabled()) await registerGuildCommands(guild)
    else await clearGuildCommands(guild)
  } catch (err) {
    console.error(`guild command registration failed for ${guild.id}:`, err.message)
  }
})

client.on('error', (err) => {
  console.error('discord client error:', err.message)
})

client.on('shardError', (err) => {
  console.error('discord gateway error:', err.message)
})

client.on('shardDisconnect', (event, id) => {
  console.warn(`discord gateway ${id} disconnected (${event?.code ?? 'unknown'}) - it reconnects by itself`)
})

// "type in chat": a dm from a user with the toggle on is typed into the game
client.on('messageCreate', (message) => {
  if (!afkControlsEnabled()) return
  runDmRelay(message).catch((err) => console.error('chat relay failed:', err.message))
})

/**
 * Dispatch a slash command. Only the owner may run commands; everybody else
 * keeps the panel buttons, the macro panel in DMs and the chat relay.
 * @returns {Promise<boolean>} whether a handler ran
 */
async function runChatCommand(interaction) {
  if (!isOwner(interaction)) {
    await ownerOnlyCommand(interaction)
    return false
  }
  const handler = commands[interaction.commandName]
  if (!handler) return false
  await handler(interaction)
  return true
}

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isAutocomplete?.()) return

    if (!afkControlsEnabled()) {
      const url = tunnelUrl || config.WEB_BASE_URL || ''
      try {
        await interaction.reply({
          flags: EPHEMERAL,
          content:
            'Discord controls are paused for now. ' +
            `Manage your AFK accounts on the website${url ? `: ${url}` : '.'}`,
        })
      } catch (_) {
        /* interaction already gone */
      }
      return
    }

    if (interaction.isChatInputCommand()) {
      await runChatCommand(interaction)
      return
    }

    if (interaction.isButton()) {
      if (String(interaction.customId).startsWith(panel.START_BUTTON_PREFIX)) {
        await runStartChoice(interaction)
        return
      }
      const handler = BUTTON_HANDLERS[interaction.customId]
      if (!handler) return
      await handler(interaction)
      return
    }

    if (interaction.isStringSelectMenu()) {
      const handler = SELECT_HANDLERS[interaction.customId]
      if (!handler) return
      await handler(interaction)
      return
    }

    if (interaction.isModalSubmit()) {
      const handler = MODAL_HANDLERS[interaction.customId]
      if (!handler) return
      await handler(interaction)
    }
  } catch (err) {
    const label = interaction.customId || interaction.commandName || 'interaction'
    console.error(`${label} failed:`, err)

    const payload = {
      flags: EPHEMERAL,
      embeds: [badEmbed('something broke', err.message || 'unknown error')],
    }
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply(payload)
      else await interaction.reply(payload)
    } catch (_) { /* interaction already gone */ }
  }
})

/** the website runs in this process, so it shares the exact same data. */
let website = null

/** free cloudflare quick tunnel - its random url is posted to discord. */
let tunnel = null
let tunnelUrl = null
let announcedTunnelUrl = null
let syncedUrl = null

/** Mirror the current url into url.txt (local + GitHub) once per address. */
function syncUrlFile(url) {
  if (!url || syncedUrl === url) return
  syncedUrl = url
  syncPublicUrl({ url, config })
    .then((result) => {
      if (!result.ok) {
        if (!result.skipped) {
          console.error(`url.txt not updated: ${result.reason || 'unknown error'}`)
          if (syncedUrl === url) syncedUrl = null
        }
        return
      }
      console.log(result.unchanged ? `url.txt already has ${url}` : `url.txt updated with ${url}`)
    })
    .catch((error) => {
      console.error(`url.txt not updated: ${error.message}`)
      if (syncedUrl === url) syncedUrl = null
    })
}

/**
 * Tell the team channel about a new quick-tunnel address. The same message is
 * edited on every restart (its id lives in data/tunnel-message.json), so the
 * channel does not fill up with one link per boot. When the gateway is not
 * ready yet the url is kept and announced from clientReady instead.
 */
async function announceTunnelUrl(url) {
  tunnelUrl = url
  if (!url) return
  syncUrlFile(url)

  if (config.TUNNEL_ANNOUNCE === false || !config.TUNNEL_CHANNEL_ID) return
  if (!client.isReady()) return
  if (announcedTunnelUrl === url) return

  try {
    const channel = await client.channels.fetch(config.TUNNEL_CHANNEL_ID, { force: true })
    if (!channel || typeof channel.send !== 'function') {
      console.error(`tunnel url not posted: channel ${config.TUNNEL_CHANNEL_ID} cannot receive messages`)
      return
    }

    const content = messageContent(url)
    let edited = false
    if (config.TUNNEL_EDIT_MESSAGE !== false) {
      const saved = readTunnelMessage(config)
      const canFetch =
        saved &&
        saved.channelId === String(channel.id) &&
        channel.messages &&
        typeof channel.messages.fetch === 'function'
      if (canFetch) {
        try {
          const message = await channel.messages.fetch(saved.messageId)
          if (message && typeof message.edit === 'function') {
            await message.edit({ content, allowedMentions: { parse: [] } })
            edited = true
          }
        } catch (_) {
          // The saved message was deleted or is no longer visible: send a new
          // one below and remember its id.
        }
      }
    }

    if (!edited) {
      const message = await channel.send({ content, allowedMentions: { parse: [] } })
      saveTunnelMessage(config, { channelId: String(channel.id), messageId: String(message.id) })
    }
    announcedTunnelUrl = url
    console.log(`tunnel url ${edited ? 'edited in' : 'posted to'} ${channel.id}`)
  } catch (error) {
    console.error(`could not update the tunnel url message: ${error.message}`)
  }
}

/** keep the free quick tunnel alive next to the website. */
function startTunnel() {
  if (config.TUNNEL_ENABLED === false) return
  if (!website || !website.port) {
    console.error('the tunnel was not started because the website is not listening')
    return
  }
  tunnel = new QuickTunnel({
    command: config.TUNNEL_COMMAND,
    target: `http://127.0.0.1:${website.port}`,
    retryDelay: config.TUNNEL_RETRY_MS,
    maxRetryDelay: config.TUNNEL_MAX_RETRY_MS,
    onUrl: (url) => announceTunnelUrl(url),
  })
  tunnel.start()
}

/** boot the website and the discord gateway. */
async function boot() {
  network.install(config)

  // Start the local proxy exits in the background; a slow WireGuard
  // handshake must never delay the website or the Discord login.
  if (config.EGRESS_ENABLED !== false) {
    egress
      .startAll()
      .then(async (results) => {
        const failed = results.filter((result) => !result.ok)
        const ready = results.filter((result) => result.ok)
        if (ready.length) {
          console.log(`Proxy exits ready on ${ready.map((r) => `127.0.0.1:${r.port}`).join(', ')}`)
          // Warm the exit-IP cache so the proxy block shows addresses on load.
          await egress.probeAll()
        }
        if (failed.length) {
          console.error(
            `Proxy exits unavailable: ${failed
              .map((result) => `proxy${result.index + 1} (${result.error})`)
              .join(', ')}`
          )
        }
      })
      .catch((err) => console.error('Proxy exits could not start:', err.message))
    egress.startMonitor()
  }

  // Start the site first: a Discord hiccup must not take the dashboard down.
  if (config.WEB_ENABLED !== false && !website) {
    website = await startWebServer({
      store,
      slots,
      client,
      config,
      egress,
      externalEgress,
      macroRunner: customMacroManager,
      devAccess: devAccessFor(),
    })
    if (website) startTunnel()
  }

  logHeartbeat()
  startHeartbeat()

  console.log('connecting to discord...')
  await network.loginWithRetry(client, { config })
}

if (require.main === module) {
  // One deploy-only cleanup: revoke every key except the kept license. The
  // marker file makes it a no-op after the first successful run.
  try {
    runOneTimeRevoke({ store, config })
  } catch (err) {
    console.error(`one-time license cleanup failed: ${err.message}`)
  }

  boot().catch((err) => {
    console.error('startup failed:', err.message)
    process.exitCode = 1
  })
}

// ---------------------------------------------------------------------------
// Shutdown
// ---------------------------------------------------------------------------
let shuttingDown = false

async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`\n${signal} - shutting down`)

  slots.disposeAll()
  egress.dispose()
  if (externalEgress) externalEgress.dispose()
  macroManager.stop()
  customMacroManager.stop()
  if (panelTimer) clearInterval(panelTimer)
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
  if (tunnel) {
    try {
      tunnel.stop()
    } catch (_) { /* already gone */ }
  }
  if (website && website.site) {
    try {
      await website.site.close()
    } catch (_) { /* already closed */ }
  }
  try {
    store.flush()
  } catch (err) {
    console.error('could not save state:', err.message)
  }

  try {
    await client.destroy()
  } catch (_) { /* already gone */ }

  process.exit(0)
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

module.exports = {
  client,
  store,
  slots,
  commands,
  COMMAND_BODIES,
  BUTTON_HANDLERS,
  MODAL_HANDLERS,
  registerGuildCommands,
  clearGuildCommands,
  clearGlobalCommands,
  afkControlsEnabled,
  isOwner,
  ownerOnlyCommand,
  runChatCommand,
  ensurePanel,
  boot,
  runAuth,
  runStart,
  runStop,
  runStats,
  runBalance,
  runOverview,
  runRedeem,
  runServerSave,
  runSlot,
  runMacroPanel,
  runMacroSelect,
  runDmRelay,
  runStartPicker,
  runStartChoice,
  startPickerFor,
  macrosPayloadFor,
  macroKeyFromSelectId,
  SELECT_HANDLERS,
  macroManager,
  customMacroManager,
}
