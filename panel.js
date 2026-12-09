'use strict'

/**
 * the customer panel: one embed plus buttons, posted in the panel channel.
 *
 * everything here is in the house style - professional sentence case, real
 * punctuation and no emojis - and the buttons cover what used to be customer
 * slash commands. owner commands (whitelist, blacklist, keys, /slots) stay as
 * slash commands on purpose.
 */

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require('discord.js')

const config = require('./config')
const { embed, COLORS } = require('./style')
const { ALL_TOGGLES } = require('./macros')

const BUTTON_IDS = {
  redeem: 'panel:redeem',
  start: 'panel:start',
  stop: 'panel:stop',
  auth: 'panel:auth',
  stats: 'panel:stats',
  balance: 'panel:balance',
  server: 'panel:server',
  macros: 'panel:macros',
}

const MODAL_IDS = {
  redeem: 'panel:redeem:modal',
  server: 'panel:server:modal',
}

/** custom id prefix for the per-account buttons on the start picker. */
const START_BUTTON_PREFIX = 'start:account:'

/** one account picker per macro, only ever shown inside the macros dm. */
const MACRO_SELECT_IDS = Object.fromEntries(
  ALL_TOGGLES.map((macro) => [macro.key, `macros:select:${macro.id}`])
)

/**
 * @param {{online?: number}} [summary] kept for call-site compatibility; the
 *   panel deliberately shows no fleet numbers, those are owner-only (/slots).
 */
function payload(summary = {}) {
  void summary

  const description = [
    'This panel runs AFK slots for our servers. Redeem a key to get access, then',
    'press Auth to link your own Minecraft account and Start AFK.',
    '',
    '- Redeem Key - turn a key into slot access.',
    '- Auth - link an account, or see the ones you already linked.',
    '- Start AFK / Stop - control your accounts.',
    '- My Stats - your accounts, their servers and your online time.',
    '- Balance - read your in-game balance.',
    '- Server - change host, port, version or balance command.',
    '- Macros - choose which accounts run your macros in a DM.',
  ].join('\n')

  const panelEmbed = embed({
    title: 'AFK Slots Panel',
    description,
    color: COLORS.brand,
    footer: 'Never share a key - staff never ask for one.',
  })

  const rowOne = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.redeem)
      .setLabel('Redeem Key')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.start)
      .setLabel('Start AFK')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(BUTTON_IDS.stop).setLabel('Stop').setStyle(ButtonStyle.Danger)
  )

  const rowTwo = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(BUTTON_IDS.auth).setLabel('Auth').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(BUTTON_IDS.stats).setLabel('My Stats').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.balance)
      .setLabel('Balance')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.server)
      .setLabel('Server')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(BUTTON_IDS.macros)
      .setLabel('Macros')
      .setStyle(ButtonStyle.Secondary)
  )

  return { embeds: [panelEmbed], components: [rowOne, rowTwo] }
}

/**
 * the account picker shown when a customer presses Start AFK. one button per
 * linked account, so they connect exactly the account they want.
 *
 * @param {{accounts?: Array<{authKey: string, username?: string, state?: string,
 *   server?: string, online?: boolean}>}} [options]
 */
function startPayload(options = {}) {
  const accounts = options.accounts || []

  const description = accounts.length
    ? 'Choose the account you want to connect. It will stay online until you press Stop.'
    : 'You have no linked accounts yet. Press Auth to link one first.'

  const fields = accounts.map((account) => ({
    name: account.username || account.authKey,
    value: `${account.state || 'Offline'}${account.server ? ` on ${account.server}` : ''}`,
    inline: true,
  }))

  const rows = []
  for (let index = 0; index < accounts.length; index += 5) {
    rows.push(
      new ActionRowBuilder().addComponents(
        ...accounts.slice(index, index + 5).map((account) =>
          new ButtonBuilder()
            .setCustomId(`${START_BUTTON_PREFIX}${account.authKey}`)
            .setLabel(String(account.username || account.authKey).slice(0, 80))
            .setStyle(account.online ? ButtonStyle.Secondary : ButtonStyle.Success)
            .setDisabled(!!account.online)
        )
      )
    )
  }

  return {
    embeds: [
      embed({
        title: 'Start an AFK account',
        description,
        fields: fields.slice(0, 25),
        color: COLORS.brand,
      }),
    ],
    components: rows,
  }
}

/**
 * the private macro panel: the bot sends this to the user's dms when they press
 * "Macros" on the customer panel. Every macro gets one account picker, so the
 * user chooses exactly which accounts a macro or the chat relay runs on.
 *
 * @param {{accounts?: object[], toggles?: object}} [options]
 *   `toggles` is keyed by authKey and holds that account's macro state.
 */
function macrosPayload(options = {}) {
  const accounts = options.accounts || []
  const toggles = options.toggles || {}

  const stateFor = (account) => toggles[account.authKey] || {}

  const fields = accounts.length
    ? accounts.map((account) => ({
        name: account.username || account.authKey,
        value: ALL_TOGGLES.map(
          (macro) => `${macro.label}: ${stateFor(account)[macro.key] ? 'On' : 'Off'}`
        ).join('\n'),
        inline: false,
      }))
    : [{ name: 'No accounts linked', value: 'Link an account with /auth first.' }]

  const macroEmbed = embed({
    title: 'Your Macros',
    description:
      'Choose the accounts where each macro should run. A macro only acts on accounts that are online. With Type in Chat on, the DMs you send the bot are typed into the chat of the selected online accounts.',
    fields,
    color: COLORS.brand,
    footer: 'This message is private - only you can see it.',
  })

  const rows = accounts.length
    ? ALL_TOGGLES.map((macro) =>
        new ActionRowBuilder().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId(MACRO_SELECT_IDS[macro.key])
            .setPlaceholder(`${macro.label}: select accounts`)
            .setMinValues(0)
            .setMaxValues(Math.max(1, accounts.length))
            .addOptions(
              accounts.map((account) => ({
                label: String(account.username || account.authKey).slice(0, 100),
                value: account.authKey,
                description: `${stateFor(account)[macro.key] ? 'On' : 'Off'} - ${macro.label}`.slice(
                  0,
                  100
                ),
                default: !!stateFor(account)[macro.key],
              }))
            )
        )
      )
    : []

  return { embeds: [macroEmbed], components: rows }
}

function redeemModal() {
  return new ModalBuilder()
    .setCustomId(MODAL_IDS.redeem)
    .setTitle('Redeem a Key')
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('key')
          .setLabel('Your key')
          .setPlaceholder('3AB3-481A-F840-18AA')
          .setStyle(TextInputStyle.Short)
          .setMinLength(8)
          .setMaxLength(24)
          .setRequired(true)
      )
    )
}

/**
 * @param {{host: string, port: number, version: string, balanceCommand: string}} settings
 */
function serverModal(settings = {}) {
  const inputs = [
    ['host', 'Server address', String(settings.host || config.MC_HOST), 100],
    ['port', 'Port (leave empty to keep)', String(settings.port || config.MC_PORT), 5],
    ['version', 'Version, or auto', String(settings.version || 'auto'), 20],
    ['balance_command', 'Balance command', String(settings.balanceCommand || '/bal'), 64],
  ]

  return new ModalBuilder()
    .setCustomId(MODAL_IDS.server)
    .setTitle('Your Server Settings')
    .addComponents(
      ...inputs.map(([id, label, value, max]) =>
        new ActionRowBuilder().addComponents(
          new TextInputBuilder()
            .setCustomId(id)
            .setLabel(label)
            .setStyle(TextInputStyle.Short)
            .setValue(value)
            .setMaxLength(max)
            .setRequired(id !== 'port')
        )
      )
    )
}

module.exports = {
  payload,
  startPayload,
  redeemModal,
  serverModal,
  macrosPayload,
  BUTTON_IDS,
  MODAL_IDS,
  MACRO_SELECT_IDS,
  START_BUTTON_PREFIX,
}
