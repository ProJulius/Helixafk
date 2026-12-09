'use strict'

/**
 * The customer panel: embed + buttons + modals, the private start-account picker,
 * and the private macro panel sent by DM.
 * A stub discord client is used for ensurePanel so nothing hits the network.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const config = require('./config')
const { Store } = require('./store')
const panel = require('./panel')
const { ALL_TOGGLES } = require('./macros')
const { hasEmoji, embedStrings } = require('./style')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

/** the first meaningful letter must be uppercase. */
function startsCapitalised(text) {
  const trimmed = String(text).trim().replace(/^[-*]\s+/, '')
  if (!trimmed || !/^\p{L}/u.test(trimmed)) return true
  if (/^https?:\/\//i.test(trimmed)) return true
  return trimmed[0] === trimmed[0].toUpperCase()
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-panel-'))

// the panel suite exercises the controls that ship paused; enable them here
config.DISCORD_AFK_ENABLED = true

/** walk an embed builder or a raw object. */
function embedJson(raw) {
  return typeof raw.toJSON === 'function' ? raw.toJSON() : raw
}

/** walk an action row (builder or raw) into raw components. */
function rowJson(raw) {
  return typeof raw.toJSON === 'function' ? raw.toJSON() : raw
}

/** every string visible in a payload, including select options. */
function payloadStrings(payload) {
  const out = []
  for (const raw of payload.embeds || []) out.push(...embedStrings(embedJson(raw)))
  for (const row of payload.components || []) {
    for (const component of rowJson(row).components || []) {
      if (component.label) out.push(component.label)
      if (component.placeholder) out.push(component.placeholder)
      for (const option of component.options || []) {
        if (option.label) out.push(option.label)
        if (option.description) out.push(option.description)
      }
    }
  }
  return out
}

/** a fake client that behaves like discord.js just enough for ensurePanel. */
function fakeClient(options = {}) {
  const sent = []
  const edited = []
  let existing = options.existing || null

  const message = {
    id: 'msg-1',
    channelId: config.PANEL_CHANNEL_ID,
    guildId: 'guild-1',
    edit: async (payload) => {
      edited.push(payload)
      return message
    },
  }

  const channel = {
    id: config.PANEL_CHANNEL_ID,
    send: async (payload) => {
      sent.push(payload)
      return message
    },
    messages: {
      fetch: async () => {
        if (existing) return message
        throw new Error('unknown message')
      },
    },
  }

  return {
    sent,
    edited,
    channel,
    channels: { fetch: async (id) => (id === config.PANEL_CHANNEL_ID ? channel : null) },
  }
}

;(async () => {
  console.log('--- shipped panel config ---')
  check('panel channel ships', /^\d{17,20}$/.test(config.PANEL_CHANNEL_ID), config.PANEL_CHANNEL_ID)
  check('panel refreshes on a timer', config.PANEL_REFRESH_MS >= 60_000)

  console.log('\n--- embed content ---')
  {
    // even if the caller passes live counters, the customer embed must not show
    // any of them - fleet numbers are owner-only, behind /slots
    const payload = panel.payload({
      online: 3,
      running: 4,
      maxSlots: 25,
      linked: 7,
      totalAccounts: 7,
      maxAccounts: 100,
      whitelisted: 2,
    })

    check('has one embed', payload.embeds.length === 1)
    check('has two button rows', payload.components.length === 2)

    const embed = embedJson(payload.embeds[0])
    const text = JSON.stringify(embed)
    check('title is professional', embed.title === 'AFK Slots Panel', embed.title)
    check('no fields at all', (embed.fields || []).length === 0, JSON.stringify(embed.fields))
    check('no slot counters', !/(3 online|4 running|25 max)/.test(text), text)
    check('no account counters', !/(7 linked|100 max)/.test(text), text)
    check('no customer counter', !/2 whitelisted/.test(text), text)
    check('the account-per-slot sentence is gone', !/one account per slot/i.test(text), text)
    check('the key/whitelist sentence is gone', !/key or whitelist says/i.test(text), text)
    check('describes the buttons', /redeem key/i.test(embed.description) && /my stats/i.test(embed.description))
    check('never mentions a script', !/get script/i.test(text))
    check('never mentions a role', !/get role/i.test(text))
    check('never mentions hwid', !/hwid/i.test(text))
  }

  console.log('\n--- buttons ---')
  {
    const payload = panel.payload({})
    const buttons = payload.components.flatMap((row) => rowJson(row).components || [])
    const ids = buttons.map((button) => button.custom_id)

    check('8 buttons', buttons.length === 8, String(buttons.length))
    check('no duplicates', new Set(ids).size === ids.length)
    check('every id is namespaced', ids.every((id) => id.startsWith('panel:')))
    check('ids match the exported map', ids.every((id) => Object.values(panel.BUTTON_IDS).includes(id)), ids.join(','))
    check('has a redeem button', ids.includes(panel.BUTTON_IDS.redeem))
    check('has auth', ids.includes(panel.BUTTON_IDS.auth))
    check('has start', ids.includes(panel.BUTTON_IDS.start))
    check('has stop', ids.includes(panel.BUTTON_IDS.stop))
    check('has stats', ids.includes(panel.BUTTON_IDS.stats))
    check('has balance', ids.includes(panel.BUTTON_IDS.balance))
    check('has server', ids.includes(panel.BUTTON_IDS.server))
    check('has macros', ids.includes(panel.BUTTON_IDS.macros))
    check('no get script button', !buttons.some((button) => /script/i.test(button.label || '')))
    check('no get role button', !buttons.some((button) => /role/i.test(button.label || '')))
    check('no reset hwid button', !buttons.some((button) => /hwid|reset/i.test(button.label || '')))
    check('no get stats button', !buttons.some((button) => /get stats/i.test(button.label || '')))
    check('labels are short enough', buttons.every((button) => (button.label || '').length <= 80))
  }

  console.log('\n--- start picker ---')
  {
    const accounts = [
      { authKey: 'user-1', username: 'Alpha', state: 'offline', server: 'donutsmp.net:25565', online: false },
      { authKey: 'user-2', username: 'Bravo', state: 'online', server: 'donutsmp.net:25565', online: true },
    ]
    const view = panel.startPayload({ accounts })

    check('start picker has one embed', view.embeds.length === 1)
    check('one button row for two accounts', view.components.length === 1, String(view.components.length))

    const pickerEmbed = embedJson(view.embeds[0])
    check('start picker title', pickerEmbed.title === 'Start an AFK account', pickerEmbed.title)
    check('start picker explains the click', /choose the account/i.test(pickerEmbed.description), pickerEmbed.description)
    check('start picker lists both accounts', /Alpha/.test(JSON.stringify(pickerEmbed)) && /Bravo/.test(JSON.stringify(pickerEmbed)))

    const buttons = view.components.flatMap((row) => rowJson(row).components || [])
    check('one button per account', buttons.length === 2, String(buttons.length))
    check('button label is the account name', buttons[0].label === 'Alpha', buttons[0].label)
    check('button id carries the auth key', buttons[0].custom_id === `${panel.START_BUTTON_PREFIX}user-1`)
    check('every button is enabled/disabled correctly', buttons[0].disabled !== true && buttons[1].disabled === true)

    const empty = panel.startPayload({ accounts: [] })
    check('empty picker explains Auth', /press auth/i.test(embedJson(empty.embeds[0]).description), embedJson(empty.embeds[0]).description)
    check('empty picker has no buttons', empty.components.length === 0)
  }

  console.log('\n--- macros panel (private dm) ---')
  {
    const accounts = [
      { authKey: 'user-1', username: 'Alpha', uuid: 'a' },
      { authKey: 'user-2', username: 'Bravo', uuid: 'b' },
    ]
    const toggles = {
      'user-1': { autoSell: true, chatRelay: false },
      'user-2': { autoSell: false, chatRelay: true },
    }
    const view = panel.macrosPayload({ accounts, toggles })

    check('one embed', view.embeds.length === 1)
    check('one picker per toggle', view.components.length === ALL_TOGGLES.length, String(view.components.length))

    const macrosEmbed = embedJson(view.embeds[0])
    check('title says macros', macrosEmbed.title === 'Your Macros', macrosEmbed.title)
    check('describes auto sell', /auto sell \(hugo smp\)/i.test(JSON.stringify(macrosEmbed)), macrosEmbed.description)
    check('describes type in chat', /type in chat/i.test(JSON.stringify(macrosEmbed)), macrosEmbed.description)
    check('explains per-account choice', /choose the accounts/i.test(macrosEmbed.description), macrosEmbed.description)
    check('shows each account state', /On/.test(JSON.stringify(macrosEmbed)) && /Off/.test(JSON.stringify(macrosEmbed)))

    const rows = view.components.map(rowJson)
    for (const row of rows) {
      const menu = row.components[0]
      check(`select menu for ${menu.custom_id}`, menu.type === 3, String(menu.type))
      check(`select menu lists every account (${menu.custom_id})`, menu.options.length === accounts.length, String(menu.options.length))
      check(`select menu is optional (${menu.custom_id})`, menu.min_values === 0)
    }
    check('auto sell select id is exported', rows[0].components[0].custom_id === panel.MACRO_SELECT_IDS.autoSell)
    check('type in chat select id is exported', rows[1].components[0].custom_id === panel.MACRO_SELECT_IDS.chatRelay)
    check(
      'the selected accounts show as default on',
      rows[0].components[0].options[0].default === true && rows[0].components[0].options[1].default === false,
      JSON.stringify(rows[0].components[0].options.map((option) => option.default))
    )
    check(
      'the type in chat state is remembered per account',
      rows[1].components[0].options[0].default === false && rows[1].components[0].options[1].default === true,
      JSON.stringify(rows[1].components[0].options.map((option) => option.default))
    )

    const none = panel.macrosPayload({ accounts: [], toggles: {} })
    check('no accounts still renders an explanation', /no accounts linked/i.test(JSON.stringify(embedJson(none.embeds[0]))))
    check('no accounts means no pickers', none.components.length === 0)
  }

  console.log('\n--- house style ---')
  {
    const strings = payloadStrings(panel.payload({ online: 1, running: 1, whitelisted: 1 }))
    strings.push(
      ...payloadStrings(
        panel.macrosPayload({
          accounts: [{ authKey: 'user-1', username: 'Alpha', uuid: 'a' }],
          toggles: { 'user-1': { autoSell: true, chatRelay: false } },
        })
      )
    )
    strings.push(
      ...payloadStrings(
        panel.startPayload({
          accounts: [{ authKey: 'user-1', username: 'Alpha', state: 'offline', server: 'x:1', online: false }],
        })
      )
    )
    const emoji = strings.filter((text) => hasEmoji(text))
    const lower = strings.filter((text) => !startsCapitalised(text))
    check('every panel string has no emoji', emoji.length === 0, emoji.join(' | '))
    check('every panel string starts with a capital', lower.length === 0, lower.join(' | '))
  }

  console.log('\n--- modals ---')
  {
    const redeem = panel.redeemModal().toJSON()
    check('redeem modal id', redeem.custom_id === panel.MODAL_IDS.redeem)
    check('redeem gives one input', redeem.components.length === 1)
    check('input is the key', redeem.components[0].components[0].custom_id === 'key')
    check('key input is required', redeem.components[0].components[0].required === true)

    const server = panel.serverModal({ host: 'donutsmp.net', port: 25565, version: 'auto', balanceCommand: '/bal' }).toJSON()
    check('server modal id', server.custom_id === panel.MODAL_IDS.server)
    check('server modal has four inputs', server.components.length === 4)
    const ids = server.components.map((row) => row.components[0].custom_id)
    check('host field', ids.includes('host'))
    check('port field', ids.includes('port'))
    check('version field', ids.includes('version'))
    check('balance field', ids.includes('balance_command'))
    check('port is optional', server.components[1].components[0].required === false)
    check('host is prefilled', server.components[0].components[0].value === 'donutsmp.net')

    const labels = server.components.map((row) => row.components[0].label)
    check('modal labels have no emoji', labels.every((label) => !hasEmoji(label)), labels.join(','))
    check('modal labels start with a capital', labels.every((label) => startsCapitalised(label)), labels.join(','))
  }

  console.log('\n--- ensurePanel ---')
  {
    const store = new Store({ file: path.join(dir, 'users.json'), config })
    const slots = {
      summary: () => ({ online: 1, running: 1, maxSlots: 25, linked: 1, totalAccounts: 1, maxAccounts: 100, whitelisted: 1 }),
    }
    const { ensurePanel } = require('./index')

    const first = fakeClient()
    const message = await ensurePanel({ client: first, store, slots, channelId: config.PANEL_CHANNEL_ID })
    check('posts a new message', !!message && first.sent.length === 1)
    check('remembers the pointer', store.panel()?.messageId === message.id, JSON.stringify(store.panel()))
    check('remembers the channel', store.panel()?.channelId === config.PANEL_CHANNEL_ID)

    const payload = first.sent[0]
    check('posted payload has buttons', (payload.components || []).length === 2)
    check('posted payload has one embed', (payload.embeds || []).length === 1)

    const second = fakeClient({ existing: true })
    await ensurePanel({ client: second, store, slots, channelId: config.PANEL_CHANNEL_ID })
    check('edits the saved message instead of spamming', second.sent.length === 0 && second.edited.length === 1)

    const savedChannel = config.PANEL_CHANNEL_ID
    config.PANEL_CHANNEL_ID = ''
    const none = await ensurePanel({ client: first, store, slots })
    config.PANEL_CHANNEL_ID = savedChannel
    check('no channel configured returns null', none === null)
  }

  console.log('\n--- discord controls paused ---')
  {
    const { ensurePanel, afkControlsEnabled } = require('./index')
    const store = new Store({ file: path.join(dir, 'users-paused.json'), config })
    const saved = config.DISCORD_AFK_ENABLED
    config.DISCORD_AFK_ENABLED = false
    check('afk controls report paused', afkControlsEnabled() === false)
    const paused = await ensurePanel({ client: fakeClient(), store, channelId: config.PANEL_CHANNEL_ID })
    check('the panel is not posted while paused', paused === null)
    config.DISCORD_AFK_ENABLED = saved
  }

  console.log('\n--- missing channel is explained ---')
  {
    const store = new Store({ file: path.join(dir, 'users2.json'), config })
    const slots = { summary: () => ({}) }
    const client = { channels: { fetch: async () => null } }
    const { ensurePanel } = require('./index')
    let message = null
    try {
      await ensurePanel({ client, store, slots, channelId: config.PANEL_CHANNEL_ID })
    } catch (err) {
      message = err.message
    }
    check('throws a readable error', /text channel/.test(message || ''), message)
  }

  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch (_) { /* windows may hold a handle */ }

  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
