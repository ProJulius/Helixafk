'use strict'

/**
 * Discord webhook alerts.
 *
 * A customer pastes a channel webhook URL on the dashboard, picks which events
 * they care about, and Helix posts an embed to their own channel when an
 * account joins, leaves, gets kicked or dies. Nothing is sent to Helix itself:
 * the webhook belongs to the customer's channel.
 */

const config = require('./config')

/** Hosts Discord uses for incoming webhooks. */
const WEBHOOK_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
])

/** /api/webhooks/<id>/<token> - the only path we ever POST to. */
const WEBHOOK_PATH = /^\/api\/webhooks\/\d{5,32}\/[A-Za-z0-9_-]{10,200}$/

const EVENTS = ['join', 'leave', 'kick', 'death']

const COLORS = {
  join: 0x57f287,
  leave: 0x95a5a6,
  kick: 0xed4245,
  death: 0x992d22,
}

const VERBS = {
  join: 'joined the server',
  leave: 'left the server',
  kick: 'was kicked from the server',
  death: 'died',
}

function cleanText(value, max) {
  if (value === null || value === undefined) return ''
  return String(value).replace(/\s+/g, ' ').trim().slice(0, max)
}

/**
 * Validate and normalise a Discord webhook URL.
 * @returns {string} '' when empty, otherwise a safe https://discord.com URL
 * @throws {Error} when the value is not a Discord webhook
 */
function normalizeWebhookUrl(value) {
  const text = String(value === null || value === undefined ? '' : value).trim()
  if (!text) return ''
  if (text.length > 400) throw new Error('that webhook URL is too long')

  let url
  try {
    url = new URL(text)
  } catch (_) {
    throw new Error('that does not look like a Discord webhook URL')
  }

  if (url.protocol !== 'https:') throw new Error('the webhook URL must start with https://')
  const host = url.hostname.toLowerCase()
  if (!WEBHOOK_HOSTS.has(host)) throw new Error('use a Discord webhook URL from discord.com')
  if (!WEBHOOK_PATH.test(url.pathname)) {
    throw new Error('that does not look like a Discord webhook URL')
  }
  return `https://${host}${url.pathname}`
}

/** Which events a settings object currently allows. */
function enabledEvents(settings) {
  const alerts = (settings && settings.alerts) || {}
  return EVENTS.filter((event) => alerts[event] !== false)
}

/**
 * Build the embed payload for one event.
 * @param {{event: string, name?: string, host?: string, detail?: string, at?: number}} input
 */
function buildAlert(input = {}) {
  const event = EVENTS.includes(input.event) ? input.event : 'join'
  const name = cleanText(input.name, 80) || 'Your account'
  const host = cleanText(input.host, 120) || 'the server'
  const detail = cleanText(input.detail, 1500)
  const at = Number.isFinite(Number(input.at)) ? Number(input.at) : Date.now()

  const title = `${name} ${VERBS[event]}`
  let description
  if (event === 'join') {
    description = `Connected to **${host}**.`
  } else if (event === 'leave') {
    description = detail
      ? `Disconnected from **${host}**.\n${detail}`
      : `Disconnected from **${host}**.`
  } else if (event === 'kick') {
    description = detail || `The server closed the connection to **${host}**.`
  } else {
    description = detail || `Died on **${host}**.`
  }

  return {
    username: 'Helix AFK',
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: title.slice(0, 256),
        description: description.slice(0, 4096),
        color: COLORS[event],
        timestamp: new Date(at).toISOString(),
        footer: { text: `Helix AFK alerts - ${host}`.slice(0, 2048) },
      },
    ],
  }
}

/** The payload behind the dashboard's "Send test" button. */
function buildTestAlert(at = Date.now()) {
  return {
    username: 'Helix AFK',
    allowed_mentions: { parse: [] },
    embeds: [
      {
        title: 'Test alert',
        description:
          'Your Helix AFK webhook is working. Alerts will appear here when your accounts join, leave, get kicked or die.',
        color: COLORS.join,
        timestamp: new Date(at).toISOString(),
        footer: { text: 'Helix AFK alerts' },
      },
    ],
  }
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function retryAfterMs(response) {
  try {
    if (typeof response.json === 'function') {
      const body = await response.json()
      const seconds = Number(body && body.retry_after)
      if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000)
    }
  } catch (_) {
    /* fall through to the header */
  }
  try {
    const header = Number(response.headers && response.headers.get && response.headers.get('retry-after'))
    if (Number.isFinite(header)) return Math.max(0, header * 1000)
  } catch (_) {
    /* ignore */
  }
  return 1000
}

/**
 * POST one payload to a webhook. Never throws: callers get { ok, status?, error? }.
 */
async function sendWebhook(webhookUrl, payload, options = {}) {
  let url
  try {
    url = normalizeWebhookUrl(webhookUrl)
  } catch (err) {
    return { ok: false, error: err.message }
  }
  if (!url) return { ok: false, error: 'no webhook URL is set' }

  const fetchImpl = options.fetch || (typeof fetch === 'function' ? fetch : null)
  if (!fetchImpl) return { ok: false, error: 'fetch is not available in this Node version' }

  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || Number(config.ALERT_WEBHOOK_TIMEOUT) || 10_000)
  let last = { ok: false, error: 'the webhook was not called' }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      const status = Number(response && response.status) || 0

      if (status === 429 && attempt === 0) {
        const delay = Math.min(5000, Math.max(250, await retryAfterMs(response)))
        last = { ok: false, status, error: 'rate limited by Discord' }
        await wait(delay)
        continue
      }

      if (status >= 200 && status < 300) return { ok: true, status }
      return { ok: false, status, error: `Discord answered ${status || 'nothing'}` }
    } catch (err) {
      const message =
        err && err.name === 'AbortError'
          ? 'the webhook timed out'
          : (err && err.message) || String(err)
      return { ok: false, error: message }
    } finally {
      clearTimeout(timer)
    }
  }

  return last
}

/** Send the dashboard test embed. */
function sendTest(webhookUrl, options = {}) {
  return sendWebhook(webhookUrl, buildTestAlert(options.now), options)
}

/**
 * Subscribes to SlotManager events and posts one embed per real event.
 * Repeats are suppressed: a reconnect loop must not flood the channel.
 */
class AlertManager {
  constructor(options = {}) {
    this.store = options.store
    this.slots = options.slots
    this.config = options.config || config
    this.sender = options.sender || sendWebhook
    this.log = options.log || ((message) => console.log(message))
    this.now = options.now || Date.now
    this.started = false
    this.handlers = null
    /** key -> last time an alert was posted */
    this.lastSent = new Map()
  }

  start() {
    if (this.started || !this.slots || typeof this.slots.on !== 'function') return this
    this.started = true
    this.handlers = {
      online: (payload) => this.handle('join', payload),
      offline: (payload) => this.handle('leave', payload),
      kick: (payload) => this.handle('kick', payload),
      death: (payload) => this.handle('death', payload),
    }
    for (const [event, handler] of Object.entries(this.handlers)) {
      this.slots.on(event, handler)
    }
    return this
  }

  stop() {
    if (!this.started) return this
    for (const [event, handler] of Object.entries(this.handlers || {})) {
      if (typeof this.slots.removeListener === 'function') this.slots.removeListener(event, handler)
    }
    this.started = false
    this.handlers = null
    return this
  }

  _settings(userId) {
    try {
      return this.store.settings(userId)
    } catch (_) {
      return null
    }
  }

  _target(userId, authKey, username) {
    let account = null
    try {
      account = this.store.account(userId, authKey)
    } catch (_) {
      account = null
    }
    let settings = null
    try {
      settings =
        typeof this.store.accountSettings === 'function'
          ? this.store.accountSettings(userId, authKey)
          : this.store.settings(userId)
    } catch (_) {
      settings = this._settings(userId)
    }
    return {
      name:
        cleanText(account && account.label, 80) ||
        cleanText(username, 80) ||
        cleanText(account && account.username, 80) ||
        cleanText(authKey, 80) ||
        'Your account',
      host: cleanText(settings && settings.host, 120) || 'the server',
    }
  }

  _windowFor(event) {
    if (event === 'kick') return Number(this.config.ALERT_KICK_DEDUPE_MS) || 10 * 60 * 1000
    if (event === 'death') return Number(this.config.ALERT_DEATH_DEDUPE_MS) || 10_000
    return Number(this.config.ALERT_DEDUPE_MS) || 60_000
  }

  _dedupeKey(event, payload) {
    const base = `${event}:${payload.userId}:${payload.authKey}`
    if (event !== 'kick') return base
    const reason = cleanText(payload.reason, 200).toLowerCase()
    return `${base}:${reason}`
  }

  _prune(now) {
    if (this.lastSent.size < 500) return
    const oldest = now - 60 * 60 * 1000
    for (const [key, at] of this.lastSent) {
      if (at < oldest) this.lastSent.delete(key)
    }
  }

  /**
   * Post one event. Returns a promise that always resolves.
   * @param {'join'|'leave'|'kick'|'death'} event
   */
  handle(event, payload = {}) {
    if (this.config.ALERTS_ENABLED === false) return Promise.resolve({ ok: false, skipped: 'disabled' })
    const userId = payload.userId
    const authKey = payload.authKey
    if (!userId || !authKey) return Promise.resolve({ ok: false, skipped: 'no account' })

    const settings = this._settings(userId)
    if (!settings || !settings.webhookUrl) return Promise.resolve({ ok: false, skipped: 'no webhook' })

    const alerts = settings.alerts || {}
    if (alerts[event] === false) return Promise.resolve({ ok: false, skipped: 'event off' })

    const now = this.now()
    const key = this._dedupeKey(event, payload)
    const last = this.lastSent.get(key) || 0
    if (now - last < this._windowFor(event)) {
      return Promise.resolve({ ok: false, skipped: 'recently sent' })
    }
    this.lastSent.set(key, now)
    this._prune(now)

    const target = this._target(userId, authKey, payload.username)
    const detail =
      event === 'join' ? null : event === 'death' ? payload.message : payload.reason || null
    const body = buildAlert({
      event,
      name: target.name,
      host: target.host,
      detail,
      at: now,
    })

    return Promise.resolve()
      .then(() => this.sender(settings.webhookUrl, body, { config: this.config }))
      .then((result) => {
        if (!result || !result.ok) {
          this.log(
            `[alerts] ${event} alert not sent${result && result.error ? `: ${result.error}` : ''}`
          )
        }
        return result || { ok: false }
      })
      .catch((err) => {
        this.log(`[alerts] ${event} alert failed: ${err.message}`)
        return { ok: false, error: err.message }
      })
  }
}

module.exports = {
  EVENTS,
  COLORS,
  normalizeWebhookUrl,
  enabledEvents,
  buildAlert,
  buildTestAlert,
  sendWebhook,
  sendTest,
  AlertManager,
}
