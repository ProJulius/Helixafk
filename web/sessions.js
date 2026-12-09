'use strict'

/**
 * Website sessions.
 *
 * The browser only ever holds a random token. The file on disk only ever holds
 * its sha256, so reading `data/web-sessions.json` cannot impersonate anybody.
 *
 * Alongside sessions this keeps "remembered devices": a second random cookie
 * that lets a trusted browser sign back in without re-entering the license key.
 *
 * A device is identified by a random id the browser keeps in its own local
 * storage (see `public/assets/device.js`). Two identical phones on the same
 * Wi-Fi each have their own id, so one can never restore the other. The hashed
 * IP is stored for display only and never decides whether a device matches.
 */

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const VERSION = 1
const DEFAULT_DEVICE_TTL = 365 * 24 * 60 * 60 * 1000

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex')
}

function safeRead(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (_) {
    return null
  }
}

class SessionStore {
  /**
   * @param {{file?: string, ttlMs?: number, deviceTtlMs?: number, now?: function}} [options]
   */
  constructor(options = {}) {
    this.file = options.file || path.join(__dirname, '..', 'data', 'web-sessions.json')
    this.ttlMs = Math.max(60_000, Number(options.ttlMs) || 30 * 24 * 60 * 60 * 1000)
    this.deviceTtlMs = Math.max(60_000, Number(options.deviceTtlMs) || DEFAULT_DEVICE_TTL)
    this.now = options.now || Date.now
    /** @type {Map<string, {discordId: string, createdAt: number, lastSeen: number, expiresAt: number}>} */
    this.sessions = new Map()
    /** @type {Map<string, {discordId: string, ipHash: string, fingerprint: string, createdAt: number, lastSeen: number, expiresAt: number}>} */
    this.devices = new Map()
    this.load()
  }

  load() {
    const data = safeRead(this.file)
    if (!data || typeof data !== 'object') return this
    for (const [hash, entry] of Object.entries(data.sessions || {})) {
      if (!entry || !entry.discordId) continue
      if (Number(entry.expiresAt) <= this.now()) continue
      this.sessions.set(hash, {
        discordId: String(entry.discordId),
        createdAt: Number(entry.createdAt) || this.now(),
        lastSeen: Number(entry.lastSeen) || this.now(),
        expiresAt: Number(entry.expiresAt) || this.now() + this.ttlMs,
        ...(entry.keyCode ? { keyCode: String(entry.keyCode) } : {}),
        ...(entry.ipHash ? { ipHash: String(entry.ipHash) } : {}),
        ...(entry.fingerprint ? { fingerprint: String(entry.fingerprint) } : {}),
        ...(entry.remembered ? { remembered: true } : {}),
      })
    }
    for (const [hash, entry] of Object.entries(data.devices || {})) {
      if (!entry || !entry.discordId) continue
      if (Number(entry.expiresAt) <= this.now()) continue
      this.devices.set(hash, {
        discordId: String(entry.discordId),
        createdAt: Number(entry.createdAt) || this.now(),
        lastSeen: Number(entry.lastSeen) || this.now(),
        expiresAt: Number(entry.expiresAt) || this.now() + this.deviceTtlMs,
        ipHash: String(entry.ipHash || ''),
        fingerprint: String(entry.fingerprint || ''),
        ...(entry.keyCode ? { keyCode: String(entry.keyCode) } : {}),
      })
    }
    return this
  }

  /** atomic write: tmp file + rename, so a crash never leaves half a file. */
  save() {
    const payload = {
      version: VERSION,
      sessions: Object.fromEntries(this.sessions),
      devices: Object.fromEntries(this.devices),
    }
    const dir = path.dirname(this.file)
    try {
      fs.mkdirSync(dir, { recursive: true })
      const tmp = `${this.file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2))
      fs.renameSync(tmp, this.file)
    } catch (err) {
      console.error('could not save web sessions:', err.message)
    }
    return payload
  }

  /** @returns {{token: string, entry: object}} */
  create(discordId, extra = {}) {
    const token = crypto.randomBytes(32).toString('base64url')
    const now = this.now()
    const entry = {
      discordId: String(discordId),
      createdAt: now,
      lastSeen: now,
      expiresAt: now + this.ttlMs,
      ...extra,
    }
    this.sessions.set(hashToken(token), entry)
    this.save()
    return { token, entry }
  }

  /** @returns {object|null} */
  get(token) {
    if (!token) return null
    const hash = hashToken(token)
    const entry = this.sessions.get(hash)
    if (!entry) return null
    if (entry.expiresAt <= this.now()) {
      this.sessions.delete(hash)
      this.save()
      return null
    }
    // touch at most once a minute so a busy dashboard does not rewrite the file
    if (this.now() - entry.lastSeen > 60_000) {
      entry.lastSeen = this.now()
      this.save()
    }
    return entry
  }

  destroy(token) {
    const hash = hashToken(token)
    if (!this.sessions.has(hash)) return false
    this.sessions.delete(hash)
    this.save()
    return true
  }

  /** drop every session of one Discord account (e.g. after a blacklist). */
  destroyForUser(discordId) {
    let removed = 0
    for (const [hash, entry] of [...this.sessions.entries()]) {
      if (entry.discordId === String(discordId)) {
        this.sessions.delete(hash)
        removed++
      }
    }
    if (removed) this.save()
    return removed
  }

  /**
   * Drop every session and remembered device created by one license key. A
   * revoked key must not leave a trusted browser that can sign back in with it.
   */
  destroyForKey(code) {
    const wanted = String(code || '')
    if (!wanted) return 0
    let removed = 0
    for (const [hash, entry] of [...this.sessions.entries()]) {
      if (entry.keyCode === wanted) {
        this.sessions.delete(hash)
        removed++
      }
    }
    for (const [hash, entry] of [...this.devices.entries()]) {
      if (entry.keyCode === wanted) {
        this.devices.delete(hash)
        removed++
      }
    }
    if (removed) this.save()
    return removed
  }

  /**
   * Drop every session *and* remembered device for one account. Used when a
   * website login is deleted: a remembered browser must not be able to restore
   * the old identity on its own.
   */
  purgeUser(discordId) {
    const id = String(discordId)
    let removed = 0
    for (const [hash, entry] of [...this.sessions.entries()]) {
      if (entry.discordId === id) {
        this.sessions.delete(hash)
        removed++
      }
    }
    for (const [hash, entry] of [...this.devices.entries()]) {
      if (entry.discordId === id) {
        this.devices.delete(hash)
        removed++
      }
    }
    if (removed) this.save()
    return removed
  }

  // -------------------------------------------------------------------------
  // Remembered devices (one random per-browser id; never the shared IP)
  // -------------------------------------------------------------------------
  /**
   * @param {string} token raw device token (only its hash is stored)
   * @param {{discordId: string, ipHash?: string, fingerprint?: string, keyCode?: string}} extra
   */
  rememberDevice(token, extra = {}) {
    if (!token || !extra.discordId) return null
    const now = this.now()
    const entry = {
      discordId: String(extra.discordId),
      ipHash: String(extra.ipHash || ''),
      fingerprint: String(extra.fingerprint || ''),
      createdAt: now,
      lastSeen: now,
      expiresAt: now + this.deviceTtlMs,
      ...(extra.keyCode ? { keyCode: String(extra.keyCode) } : {}),
    }
    this.devices.set(hashToken(token), entry)
    this.save()
    return entry
  }

  /** @returns {object|null} the remembered device, or null when unknown/expired */
  device(token) {
    if (!token) return null
    const hash = hashToken(token)
    const entry = this.devices.get(hash)
    if (!entry) return null
    if (entry.expiresAt <= this.now()) {
      this.devices.delete(hash)
      this.save()
      return null
    }
    if (this.now() - entry.lastSeen > 60 * 60 * 1000) {
      entry.lastSeen = this.now()
      this.save()
    }
    return entry
  }

  /**
   * Decide whether a saved device still describes this visitor.
   *
   * Only the random per-browser id counts. Two identical phones on one Wi-Fi
   * share their hardware, language, timezone and IP, but they do not share
   * this id, so one can never be mistaken for the other. The hashed IP is
   * deliberately ignored: it changes with mobile data, a VPN or a new
   * quick-tunnel hostname, and it says nothing about who is holding the phone.
   *
   * @param {object} entry saved device
   * @param {{fingerprint?: string}} identity
   * @returns {{ok: boolean, score: number, exact: boolean}}
   */
  deviceFit(entry, identity = {}) {
    if (!entry) return { ok: false, score: 0, exact: false }
    const saved = String(entry.fingerprint || '')
    const current = String(identity.fingerprint || '')
    const ok = !!saved && saved === current
    return { ok, score: ok ? 100 : 0, exact: ok }
  }

  /**
   * Find a remembered device without its cookie. This is what keeps customers
   * signed in when cookies were cleared but the browser kept its id, so the
   * same phone is recognised without signing in again.
   *
   * @param {string} fingerprint random per-browser id from assets/device.js
   * @returns {{key: string, discordId: string, ipHash: string, fingerprint: string, keyCode?: string, createdAt: number, lastSeen: number, expiresAt: number, score: number}|null}
   */
  findDevice(fingerprint) {
    const wanted = String(fingerprint || '')
    if (!wanted) return null
    let best = null
    for (const [key, entry] of this.devices) {
      if (entry.expiresAt <= this.now()) continue
      if (String(entry.fingerprint || '') !== wanted) continue
      // A cloned browser profile could hold the same id on two devices. In that
      // case the most recently used device wins, so restore does not pick an
      // older account.
      if (!best || Number(entry.lastSeen) > Number(best.lastSeen)) {
        best = { ...entry, key, score: 100 }
      }
    }
    return best
  }

  /** Refresh a saved device after a successful restore, so it keeps up to date. */
  refreshDevice(target, extra = {}) {
    const entry = typeof target === 'string' ? this.devices.get(target) : target
    if (!entry) return null
    if (extra.ipHash) entry.ipHash = String(extra.ipHash)
    if (extra.fingerprint) entry.fingerprint = String(extra.fingerprint)
    entry.lastSeen = this.now()
    this.save()
    return entry
  }

  forgetDevice(token) {
    if (!token) return false
    const hash = hashToken(token)
    if (!this.devices.has(hash)) return false
    this.devices.delete(hash)
    this.save()
    return true
  }

  /** Forget by identity, used when the browser has no device cookie any more. */
  forgetDeviceByFingerprint(fingerprint, discordId = null) {
    const wanted = String(fingerprint || '')
    if (!wanted) return false
    let removed = 0
    for (const [key, entry] of [...this.devices.entries()]) {
      if (discordId && entry.discordId !== String(discordId)) continue
      if (String(entry.fingerprint || '') !== wanted) continue
      this.devices.delete(key)
      removed++
    }
    if (removed) this.save()
    return removed > 0
  }

  forgetDevicesForUser(discordId) {
    let removed = 0
    for (const [hash, entry] of [...this.devices.entries()]) {
      if (entry.discordId === String(discordId)) {
        this.devices.delete(hash)
        removed++
      }
    }
    if (removed) this.save()
    return removed
  }

  prune() {
    const now = this.now()
    let removed = 0
    for (const [hash, entry] of [...this.sessions.entries()]) {
      if (entry.expiresAt <= now) {
        this.sessions.delete(hash)
        removed++
      }
    }
    for (const [hash, entry] of [...this.devices.entries()]) {
      if (entry.expiresAt <= now) {
        this.devices.delete(hash)
        removed++
      }
    }
    if (removed) this.save()
    return removed
  }

  get size() {
    return this.sessions.size
  }

  get deviceCount() {
    return this.devices.size
  }
}

module.exports = { SessionStore, hashToken, VERSION, DEFAULT_DEVICE_TTL }
