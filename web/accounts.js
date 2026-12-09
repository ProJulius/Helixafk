'use strict'

/**
 * Username + password accounts for the website.
 *
 * The Discord bot keeps using Discord ids, so a web account has its own id
 * (`web-<random>`). Redeeming a license key never changes that: username and
 * password accounts stay separate from Discord accounts. Legacy accounts that
 * were bound to a Discord id by an older build keep using that id, which keeps
 * their existing dashboard data (accounts, settings, sessions) exactly where it
 * was.
 *
 * Passwords are salted scrypt hashes; the plain password is never stored.
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const VERSION = 1
const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,31}$/
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }

function normalizeUsername(value) {
  return String(value === null || value === undefined ? '' : value)
    .trim()
    .toLowerCase()
}

function hashPassword(password, salt) {
  return crypto
    .scryptSync(String(password), Buffer.from(salt, 'hex'), SCRYPT.keylen, {
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
    })
    .toString('hex')
}

function sameHash(a, b) {
  const left = Buffer.from(String(a || ''), 'hex')
  const right = Buffer.from(String(b || ''), 'hex')
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right)
}

function safeRead(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const data = JSON.parse(raw)
    return data && typeof data === 'object' ? data : null
  } catch (_) {
    return null
  }
}

class WebAccounts {
  constructor(options = {}) {
    this.file =
      options.file || path.join(__dirname, '..', 'data', 'web-accounts.json')
    this.now = options.now || Date.now
    /** @type {Map<string, object>} id -> account */
    this.byId = new Map()
    /** @type {Map<string, object>} normalized username -> account */
    this.byName = new Map()
    this.load()
  }

  load() {
    const data = safeRead(this.file)
    if (!data) return this
    for (const entry of Object.values(data.accounts || {})) {
      if (!entry || !entry.id || !entry.username) continue
      const account = {
        id: String(entry.id),
        username: String(entry.username),
        nameKey: normalizeUsername(entry.username),
        salt: String(entry.salt || ''),
        hash: String(entry.hash || ''),
        createdAt: Number(entry.createdAt) || this.now(),
        linkedId: entry.linkedId ? String(entry.linkedId) : null,
      }
      if (!account.salt || !account.hash) continue
      this.byId.set(account.id, account)
      this.byName.set(account.nameKey, account)
    }
    return this
  }

  save() {
    try {
      const dir = path.dirname(this.file)
      fs.mkdirSync(dir, { recursive: true })
      const payload = {
        version: VERSION,
        accounts: Object.fromEntries(
          [...this.byId.values()].map((account) => [account.id, { ...account }])
        ),
      }
      const tmp = `${this.file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2))
      fs.renameSync(tmp, this.file)
    } catch (error) {
      console.error('could not save web accounts:', error.message)
    }
  }

  count() {
    return this.byId.size
  }

  /** every saved login, in insertion order */
  list() {
    return [...this.byId.values()]
  }

  get(id) {
    return this.byId.get(String(id)) || null
  }

  find(username) {
    return this.byName.get(normalizeUsername(username)) || null
  }

  /** the account whose identity is this session id (own id or linked Discord id) */
  forIdentity(identity) {
    const id = String(identity)
    const direct = this.byId.get(id)
    if (direct) return direct
    return this.findByLinkedId(id)
  }

  findByLinkedId(identity) {
    const id = String(identity)
    for (const account of this.byId.values()) {
      if (account.linkedId && String(account.linkedId) === id) return account
    }
    return null
  }

  /** the id the dashboard/bot uses for this account */
  identityOf(account) {
    return account && account.linkedId ? String(account.linkedId) : String(account.id)
  }

  register(username, password) {
    const name = normalizeUsername(username)
    if (!USERNAME.test(name)) {
      return { ok: false, error: 'Use 3-32 characters: letters, numbers, dot, dash or underscore.' }
    }
    const secret = String(password === null || password === undefined ? '' : password)
    if (secret.length < 8 || secret.length > 128) {
      return { ok: false, error: 'Your password must be 8-128 characters.' }
    }
    if (this.byName.has(name)) {
      return { ok: false, conflict: true, error: 'That account could not be created.' }
    }

    const salt = crypto.randomBytes(16).toString('hex')
    const account = {
      id: `web-${crypto.randomBytes(12).toString('hex')}`,
      username: name,
      nameKey: name,
      salt,
      hash: hashPassword(secret, salt),
      createdAt: this.now(),
      linkedId: null,
    }
    this.byId.set(account.id, account)
    this.byName.set(account.nameKey, account)
    this.save()
    return { ok: true, account }
  }

  verify(username, password) {
    const account = this.find(username)
    if (!account) return null
    const secret = String(password === null || password === undefined ? '' : password)
    if (!secret) return null
    const expected = account.hash
    const actual = hashPassword(secret, account.salt)
    return sameHash(expected, actual) ? account : null
  }

  /**
   * Delete one username/password login. The account's dashboard data is not
   * touched here: a linked id may belong to a real Discord user.
   * @returns {object|null} the removed account
   */
  remove(accountOrName) {
    const account =
      typeof accountOrName === 'string'
        ? this.byId.get(accountOrName) || this.find(accountOrName)
        : accountOrName
    if (!account) return null
    this.byId.delete(account.id)
    if (this.byName.get(account.nameKey) === account) this.byName.delete(account.nameKey)
    this.save()
    return account
  }

  bind(accountOrId, identity) {
    const account =
      typeof accountOrId === 'string' ? this.get(accountOrId) : accountOrId
    if (!account) return null
    const id = String(identity)
    if (account.linkedId === id) return account
    account.linkedId = id
    this.save()
    return account
  }
}

module.exports = { WebAccounts, normalizeUsername, hashPassword }
