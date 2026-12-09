'use strict'

/**
 * shared presentation helpers.
 *
 * house style: every reply is written like a normal professional message -
 * sentence case, real punctuation, proper nouns capitalised - and no emojis
 * anywhere.
 */

const { EmbedBuilder } = require('discord.js')

const COLORS = {
  ok: 0x4ade80,
  warn: 0xfbbf24,
  bad: 0xf87171,
  info: 0x60a5fa,
  muted: 0x71717a,
  brand: 0xfb3fae,
}

const FOOTER = 'helix afk slots'

/** Anything pictographic counts as an emoji for the house rule. */
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{20E3}]/gu

function stripEmoji(text) {
  return String(text).replace(EMOJI, '')
}

/** collapse whitespace plus drop emojis, so a stray emoji can never ship. */
function clean(text) {
  if (text === null || text === undefined) return ''
  return stripEmoji(text)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function hasEmoji(text) {
  const found = String(text).match(EMOJI)
  return !!(found && found.length)
}

/**
 * Things that must keep their exact casing: code spans (ids, names, commands),
 * mentions and urls. Everything else is polished into professional prose.
 */
const PROTECTED = /(`[^`\n]+`|<@!?\d+>|<@&\d+>|<#\d+>|https?:\/\/[^\s>]+)/g

/**
 * Proper nouns and technical terms that always keep a fixed casing, even when
 * the rest of the sentence is written in normal lowercase prose.
 */
const GLOSSARY = [
  [/\bafk\b/gi, 'AFK'],
  [/\bminecraft\b/gi, 'Minecraft'],
  [/\bdiscord\b/gi, 'Discord'],
  [/\bmicrosoft\b/gi, 'Microsoft'],
  [/\bmojang\b/gi, 'Mojang'],
  [/\bgithub\b/gi, 'GitHub'],
  [/\bhugo\s+smp\b/gi, 'Hugo SMP'],
  [/\bjava\b/gi, 'Java'],
  [/\bbedrock\b/gi, 'Bedrock'],
  [/\bdms\b/gi, 'DMs'],
  [/\bdm\b/gi, 'DM'],
  [/\bids\b/gi, 'IDs'],
  [/\bid\b/gi, 'ID'],
  [/\butc\b/gi, 'UTC'],
  [/\bapi\b/gi, 'API'],
  [/\bi\b(?!\.)/g, 'I'],
]

/**
 * Sentence case one plain-text chunk: capitalise the first letter, the start of
 * every line/list item and the first word after . ! or ?. Existing capitals are
 * never lowered, so authored names survive.
 */
function polish(text, atStart) {
  let out = String(text)
  for (const [pattern, replacement] of GLOSSARY) out = out.replace(pattern, replacement)

  if (atStart) {
    out = out.replace(
      /^([ \t]*(?:[-*_>]\s+)?)(\p{Ll})/u,
      (match, prefix, letter) => prefix + letter.toUpperCase()
    )
  }
  out = out.replace(
    /(\n[ \t]*(?:[-*_>]\s+)?)(\p{Ll})/gu,
    (match, prefix, letter) => prefix + letter.toUpperCase()
  )
  out = out.replace(
    /([.!?][ \t]+)(\p{Ll})/gu,
    (match, prefix, letter) => prefix + letter.toUpperCase()
  )
  return out
}

/**
 * House voice: professional sentence case with real punctuation. Code spans,
 * mentions and urls are left exactly as written.
 */
function tone(text) {
  const source = clean(text)
  if (!source) return ''

  let out = ''
  let index = 0
  for (const match of source.matchAll(PROTECTED)) {
    out += polish(source.slice(index, match.index), index === 0)
    out += match[0]
    index = match.index + match[0].length
  }
  out += polish(source.slice(index), index === 0)
  return out
}

/** payload content for a plain (non-embed) reply. */
function content(text) {
  return tone(text).slice(0, 2000)
}

/** walk every string inside an embed payload. */
function embedStrings(payload) {
  const out = []
  const push = (value) => {
    if (value === null || value === undefined) return
    out.push(String(value))
  }

  push(payload.title)
  push(payload.description)
  push(payload.footer?.text)
  push(payload.author?.name)
  for (const field of payload.fields || []) {
    push(field.name)
    push(field.value)
  }
  return out
}

/**
 * Build an embed in the house style.
 * @param {{title?: string, description?: string, fields?: Array<{name: string, value: string, inline?: boolean}>, color?: number, footer?: string}} options
 */
function embed(options = {}) {
  const builder = new EmbedBuilder()
  if (options.title) builder.setTitle(tone(options.title).slice(0, 256))
  if (options.description) builder.setDescription(tone(options.description).slice(0, 4096))
  if (options.color !== undefined) builder.setColor(options.color)
  if (options.fields && options.fields.length) {
    builder.addFields(
      options.fields.slice(0, 25).map((field) => ({
        name: tone(field.name).slice(0, 256) || '-',
        value: tone(field.value).slice(0, 1024) || '-',
        inline: !!field.inline,
      }))
    )
  }
  builder.setFooter({ text: tone(options.footer || FOOTER).slice(0, 2048) })
  return builder
}

const infoEmbed = (title, description, fields = []) =>
  embed({ title, description, fields, color: COLORS.info })

const okEmbed = (title, description, fields = []) =>
  embed({ title, description, fields, color: COLORS.ok })

const warnEmbed = (title, description, fields = []) =>
  embed({ title, description, fields, color: COLORS.warn })

const badEmbed = (title, description, fields = []) =>
  embed({ title, description, fields, color: COLORS.bad })

const mutedEmbed = (title, description, fields = []) =>
  embed({ title, description, fields, color: COLORS.muted })

/** "- item" lines, one per entry. */
function bullets(items) {
  return items.filter(Boolean).map((item) => `- ${item}`).join('\n') || '-'
}

/** wrap a value so Discord never renders it as a mention. */
function code(value) {
  return `\`${String(value).replace(/`/g, '')}\``
}

/** display name with the id kept readable. */
function who(userId, username) {
  return username ? `${username} (${code(userId)})` : code(userId)
}

module.exports = {
  COLORS,
  FOOTER,
  embed,
  infoEmbed,
  okEmbed,
  warnEmbed,
  badEmbed,
  mutedEmbed,
  bullets,
  code,
  who,
  clean,
  tone,
  content,
  stripEmoji,
  hasEmoji,
  embedStrings,
}
