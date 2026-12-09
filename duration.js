'use strict'

/**
 * duration parsing for /whitelist and /blacklist.
 *
 * accepted: 30m, 2h, 7d, 3w, 6mo, 1y, "45 minutes", "2 days", "permanent".
 * a bare number is read as hours, which is what people usually mean.
 */

const UNIT_MS = {
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60 * 1000,
  min: 60 * 1000,
  mins: 60 * 1000,
  minute: 60 * 1000,
  minutes: 60 * 1000,
  h: 60 * 60 * 1000,
  hr: 60 * 60 * 1000,
  hrs: 60 * 60 * 1000,
  hour: 60 * 60 * 1000,
  hours: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  weeks: 7 * 24 * 60 * 60 * 1000,
  mo: 30 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
  months: 30 * 24 * 60 * 60 * 1000,
  y: 365 * 24 * 60 * 60 * 1000,
  year: 365 * 24 * 60 * 60 * 1000,
  years: 365 * 24 * 60 * 60 * 1000,
}

const PERMANENT = /^(perm|perma|permanent|forever|never|inf|infinite|lifetime)$/i

/**
 * @param {string|number} input
 * @param {{max?: number, allowPermanent?: boolean}} [opts]
 * @returns {number|null} milliseconds, 0 for permanent, or null when invalid
 */
function parseDuration(input, opts = {}) {
  const { max = 10 * 365 * 24 * 60 * 60 * 1000, allowPermanent = true } = opts

  if (input === null || input === undefined) return null
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input <= 0) return null
    return Math.min(Math.round(input), max)
  }

  // a comma is read as a decimal point (1,5h) - thousands make no sense here
  const text = String(input).trim().toLowerCase().replace(/,/g, '.')
  if (!text) return null
  if (PERMANENT.test(text)) return allowPermanent ? 0 : null

  const match = text.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-z]+)?$/)
  if (!match) return null

  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return null

  // bare numbers mean hours
  const unit = match[2] || 'h'
  const unitMs = UNIT_MS[unit]
  if (!unitMs) return null

  const ms = amount * unitMs
  if (ms < 1000) return null
  return Math.min(Math.round(ms), max)
}

/**
 * human readable, always lowercase: "7d 4h", "9m", "permanent".
 */
function formatDuration(ms) {
  if (ms === 0) return 'permanent'
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '0m'

  const units = [
    ['y', 365 * 24 * 60 * 60 * 1000],
    ['mo', 30 * 24 * 60 * 60 * 1000],
    ['d', 24 * 60 * 60 * 1000],
    ['h', 60 * 60 * 1000],
    ['m', 60 * 1000],
    ['s', 1000],
  ]

  let left = Math.floor(ms)
  const parts = []
  for (const [label, size] of units) {
    if (left >= size) {
      const value = Math.floor(left / size)
      left -= value * size
      parts.push(`${value}${label}`)
      if (parts.length === 2) break
    }
  }

  return parts.length ? parts.join(' ') : '0m'
}

/** shorthand for "the remaining time until a timestamp". */
function remaining(expiresAt, now = Date.now()) {
  if (expiresAt === null || expiresAt === undefined) return 'permanent'
  const left = expiresAt - now
  if (left <= 0) return 'expired'
  return formatDuration(left)
}

/** endsAt is null for permanent entries. */
function expiresAtFrom(ms, now = Date.now()) {
  if (ms === 0) return null
  return now + ms
}

module.exports = { parseDuration, formatDuration, remaining, expiresAtFrom }
