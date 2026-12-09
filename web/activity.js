'use strict'

/**
 * Per-user activity feed for the dashboard.
 *
 * The dashboard has a whole Activity view, but the bot cannot afford one log
 * file per customer on the Orange Pi. This module mirrors the interesting
 * slot events (a session starting, a reconnect, a kick) and the dashboard
 * actions (start/stop, account link/unlink, proxy routing, exit checks) into
 * a small in-memory ring per user. Nothing is written to disk.
 *
 * Memory is bounded twice: MAX events per user and MAX characters per field.
 * Users who never log in simply have no buffer.
 */

const DEFAULT_LIMIT = 600
const MAX_TITLE = 80
const MAX_DETAIL = 240
const MAX_NAME = 60
const MAX_ROUTE = 40

/** The views the Activity page offers. */
const RANGE_MS = {
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  all: null,
}

const KINDS = ['session', 'reconnect', 'kick', 'account', 'proxy', 'system']

function cleanText(value, max) {
  return String(value ?? '')
    .replace(/\u00a7[0-9a-fk-or]/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** Accept the range the page sends and fall back to the last 24 hours. */
function normalizeRange(value) {
  const raw = String(value || '').toLowerCase()
  if (raw === '7d' || raw === 'week') return '7d'
  if (raw === '30d' || raw === 'month') return '30d'
  if (raw === 'all' || raw === 'all-time') return 'all'
  return '24h'
}

class ActivityLog {
  constructor({ limit = DEFAULT_LIMIT, now = Date.now } = {}) {
    this.limit = Math.max(20, Number(limit) || DEFAULT_LIMIT)
    this.now = now
    this.buffers = new Map()
    // Start above wall-clock milliseconds so a page cursor survives a bot
    // restart instead of freezing on ids that restarted at 1.
    this.seq = Math.max(0, Math.floor(Number(now()) || 0))
  }

  static key(userId) {
    return String(userId)
  }

  /**
   * Append one event. Returns the stored entry, or null when the event has no
   * title (the timeline always needs something to render).
   */
  push(userId, input) {
    if (userId === undefined || userId === null || userId === '') return null
    const raw = input && typeof input === 'object' ? input : {}
    const title = cleanText(raw.title, MAX_TITLE)
    if (!title) return null

    const kind = KINDS.includes(raw.kind) ? raw.kind : 'system'
    const at = Math.max(0, Number(raw.at) || this.now())
    const entry = {
      id: ++this.seq,
      at,
      kind,
      title,
      detail: cleanText(raw.detail, MAX_DETAIL),
      account: raw.account ? cleanText(raw.account, MAX_NAME) : null,
      route: raw.route ? cleanText(raw.route, MAX_ROUTE) : null,
    }

    const key = ActivityLog.key(userId)
    let buffer = this.buffers.get(key)
    if (!buffer) {
      buffer = []
      this.buffers.set(key, buffer)
    }
    buffer.push(entry)
    if (buffer.length > this.limit) buffer.splice(0, buffer.length - this.limit)
    return entry
  }

  /** Events at or after `since`, oldest first, capped to the newest `limit`. */
  list(userId, { since = 0, limit = 400 } = {}) {
    const buffer = this.buffers.get(ActivityLog.key(userId)) || []
    const from = Math.max(0, Number(since) || 0)
    const events = buffer.filter((event) => event.at >= from)
    const max = Math.max(1, Math.min(this.limit, Number(limit) || 400))
    return events.slice(-max)
  }

  clear(userId) {
    this.buffers.delete(ActivityLog.key(userId))
  }

  /**
   * Count the events in a range and estimate uptime.
   *
   * Uptime is the share of the range each account spent online, averaged over
   * the accounts that existed during it. `onlineMs` is a lifetime figure, so it
   * is clamped to the range window; that is accurate while the account has been
   * running for the whole window and conservative otherwise.
   */
  summary(userId, { accounts = [], range = '24h', since = 0, now = 0, limit = 400 } = {}) {
    const until = Math.max(0, Number(now) || this.now())
    const key = normalizeRange(range)
    const span = RANGE_MS[key]
    const from = Math.max(0, Number(since) || 0, span ? until - span : 0)
    const events = this.list(userId, { since: from, limit })
    const counts = { session: 0, reconnect: 0, kick: 0, account: 0, proxy: 0, system: 0 }
    for (const event of events) counts[event.kind] = (counts[event.kind] || 0) + 1

    let online = 0
    let window = 0
    for (const account of accounts) {
      const linkedAt = Number(account && account.linkedAt) || 0
      const start = Math.max(from, linkedAt)
      const accountWindow = Math.max(0, until - start)
      if (!accountWindow) continue
      window += accountWindow
      online += Math.min(accountWindow, Math.max(0, Number(account.onlineMs) || 0))
    }

    const uptime = window ? Math.min(100, Math.round((online / window) * 1000) / 10) : null

    return {
      range: key,
      since: from || null,
      until,
      events,
      counts,
      sessions: counts.session,
      reconnects: counts.reconnect,
      kicks: counts.kick,
      uptime,
      total: events.length,
    }
  }

  /**
   * Mirror the bot's slot events into the feed. `describe(userId, authKey)`
   * supplies the display name and current route so the timeline reads like the
   * dashboard instead of like a raw log.
   */
  attach(slots, describe) {
    if (!slots || typeof slots.on !== 'function') return this
    const info = (payload) => {
      try {
        return (describe && describe(payload.userId, payload.authKey)) || {}
      } catch (_) {
        return {}
      }
    }

    slots.on('online', (payload) => {
      const account = info(payload)
      const name = account.name || payload.username || 'Account'
      const route = account.route || 'Direct'
      this.push(payload.userId, {
        kind: 'session',
        title: 'Session started',
        detail: `${name} went online via ${route}`,
        account: name,
        route,
      })
    })

    slots.on('kick', (payload) => {
      const account = info(payload)
      const name = account.name || payload.username || 'Account'
      const reason = cleanText(payload.reason, 140) || 'no reason given'
      this.push(payload.userId, {
        kind: 'kick',
        title: 'Kicked from server',
        detail: `${name} · ${reason}`,
        account: name,
        route: account.route || null,
      })
    })

    slots.on('log', (payload) => {
      const message = cleanText(payload.message, MAX_DETAIL)
      if (!/reconnecting in/i.test(message)) return
      const account = info(payload)
      const name = account.name || payload.username || 'Account'
      this.push(payload.userId, {
        kind: 'reconnect',
        title: 'Reconnected',
        detail: `${name} · ${message}`,
        account: name,
        route: account.route || null,
      })
    })

    return this
  }
}

module.exports = { ActivityLog, RANGE_MS, cleanText, normalizeRange, DEFAULT_LIMIT }
