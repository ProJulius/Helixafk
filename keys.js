'use strict'

/**
 * redeem keys: 64 bits of randomness, shown as four groups of four.
 *
 * a key looks like `3AB3-481A-F840-18AA` (16 hexadecimal characters, 4 groups
 * of 4). the code is normalised on the way in, so people can type it lowercase,
 * without the dashes, or with spaces around it. older 12-character keys
 * (`ABCD-EFGH-JKLM`) are still accepted so already-issued keys keep working.
 */

const crypto = require('crypto')

/** hexadecimal keeps every key the same shape as the example */
const ALPHABET = '0123456789ABCDEF'
const LENGTH = 16
const GROUP = 4

/** keys issued before the 16-character format */
const LEGACY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const LEGACY_LENGTH = 12

function generateCode(randomBytes = crypto.randomBytes) {
  const bytes = randomBytes(LENGTH)
  let out = ''
  for (let i = 0; i < LENGTH; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length]
  }
  return groupCode(out)
}

function groupCode(raw) {
  const clean = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '')
  const groups = []
  for (let i = 0; i < clean.length; i += GROUP) groups.push(clean.slice(i, i + GROUP))
  return groups.join('-')
}

/** uppercase, strip junk, regroup. returns '' for empty input. */
function normalizeCode(input) {
  if (input === null || input === undefined) return ''
  const clean = String(input)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  if (!clean) return ''
  return groupCode(clean)
}

function isValidCode(input) {
  const length = normalizeCode(input).replace(/-/g, '').length
  return length === LENGTH || length === LEGACY_LENGTH
}

/** true when the input only uses characters a key format can produce. */
function looksLikeCode(input) {
  const clean = normalizeCode(input).replace(/-/g, '')
  if (clean.length === LENGTH) return [...clean].every((ch) => ALPHABET.includes(ch))
  if (clean.length === LEGACY_LENGTH) {
    return [...clean].every((ch) => LEGACY_ALPHABET.includes(ch))
  }
  return false
}

module.exports = {
  generateCode,
  normalizeCode,
  isValidCode,
  looksLikeCode,
  ALPHABET,
  LENGTH,
  LEGACY_ALPHABET,
  LEGACY_LENGTH,
}
