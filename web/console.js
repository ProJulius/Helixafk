'use strict'

/**
 * Per-account console buffer for the dashboard.
 *
 * The bot already emits one `log` line for every connection, queue, auth,
 * proxy and macro decision, and one `chat` line for every readable Minecraft
 * message. This module keeps the last few hundred of each in memory so the
 * dashboard can show a console for the selected account without ever touching
 * the disk (the Orange Pi cannot afford log files per account).
 *
 * Memory is bounded twice: MAX_LINES per account and MAX_LINE characters per
 * line. Accounts that were never used simply have no buffer.
 */

const DEFAULT_LIMIT = 250
const MAX_LINE = 400

/** Minecraft formatting codes and stray whitespace make console lines messy. */
function cleanConsoleLine(value, max = MAX_LINE) {
  return String(value ?? '')
    .replace(/\u00a7[0-9a-fk-or]/gi, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

class AccountConsole {
  constructor({ limit = DEFAULT_LIMIT, now = Date.now } = {}) {
    this.limit = Math.max(20, Number(limit) || DEFAULT_LIMIT)
    this.now = now
    this.buffers = new Map()
    // Start above wall-clock milliseconds. A dashboard keeps its cursor across
    // a bot restart; if ids restarted at 1, every new line would look older
    // than that cursor and the console would sit frozen until a page reload.
    this.seq = Math.max(0, Math.floor(Number(now()) || 0))
  }

  static key(userId, authKey) {
    return `${userId}\u0000${authKey}`
  }

  /** Append one line; returns the stored entry or null when it is empty. */
  push(userId, authKey, kind, text) {
    const line = cleanConsoleLine(text)
    if (!line) return null
    const key = AccountConsole.key(userId, authKey)
    let buffer = this.buffers.get(key)
    if (!buffer) {
      buffer = []
      this.buffers.set(key, buffer)
    }
    const entry = { id: ++this.seq, at: this.now(), kind, text: line }
    buffer.push(entry)
    if (buffer.length > this.limit) buffer.splice(0, buffer.length - this.limit)
    return entry
  }

  /**
   * Lines newer than `after`, plus the cursor to send next.
   * The cursor never moves backwards, so a client that raced a clear cannot
   * re-read old lines.
   */
  read(userId, authKey, after = 0) {
    const since = Math.max(0, Number(after) || 0)
    const buffer = this.buffers.get(AccountConsole.key(userId, authKey)) || []
    const last = buffer.length ? buffer[buffer.length - 1].id : 0
    return {
      lines: buffer.filter((line) => line.id > since).slice(),
      cursor: Math.max(since, last),
    }
  }

  clear(userId, authKey) {
    this.buffers.delete(AccountConsole.key(userId, authKey))
  }

  /** Mirror the bot's events into the buffers. Safe with a stub slot manager. */
  attach(slots) {
    if (!slots || typeof slots.on !== 'function') return this
    slots.on('log', ({ userId, authKey, message }) => this.push(userId, authKey, 'log', message))
    slots.on('chat', ({ userId, authKey, text }) => this.push(userId, authKey, 'chat', text))
    return this
  }
}

module.exports = { AccountConsole, cleanConsoleLine, DEFAULT_LIMIT, MAX_LINE }
