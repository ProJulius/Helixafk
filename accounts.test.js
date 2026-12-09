'use strict'

/**
 * Account-linking regression suite.
 *
 * Two real bugs are covered here:
 *  1. A cache key from an abandoned/duplicate link attempt kept its Microsoft
 *     tokens. prismarine-auth then returned them without a device code, so
 *     "Connect another account" silently signed the same account in again.
 *     Every attempt with a warm cache must force a fresh sign-in.
 *  2. clearCache() looked for `<key>.json`, but prismarine-auth 3.x stores
 *     `<sha1(key).slice(0,6)>_<name>-cache.json`. Tokens were never deleted.
 *
 * Everything runs offline against a fake auth module.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const config = require('./config')
const auth = require('./auth')
const { linkAccount } = require('./accounts')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const PROFILE = { username: 'Tester', uuid: 'uuid-tester', accessToken: 'token' }

function fakeStore() {
  const accounts = []
  return {
    accounts: () => accounts,
    account: (id, ref) => {
      const wanted = String(ref || '').toLowerCase()
      return (
        accounts.find((account) => account.authKey.toLowerCase() === wanted) ||
        accounts.find((account) => (account.username || '').toLowerCase() === wanted) ||
        null
      )
    },
    nextAuthKey: () => 'user-1-2',
    totalAccounts: () => accounts.length,
    addAccount: (id, authKey, profile) => {
      const existing = accounts.find(
        (account) => (account.username || '').toLowerCase() === String(profile.username).toLowerCase()
      )
      if (existing) return { account: existing, added: false }
      const account = {
        authKey,
        username: profile.username,
        uuid: profile.uuid,
      }
      accounts.push(account)
      return { account, added: true }
    },
    rekeyAccount: (id, fromKey, toKey) => {
      const account = accounts.find((entry) => entry.authKey === fromKey)
      if (!account) return null
      if (accounts.some((entry) => entry.authKey === toKey)) return null
      account.authKey = toKey
      for (const child of accounts) {
        if (child.parentAuthKey === fromKey) child.parentAuthKey = toKey
      }
      return account
    },
  }
}

const fakeSlots = {
  access: () => ({ ok: true, reason: 'owner', allowed: 5 }),
  sessionsFor: () => [],
  startAccount: () => {},
  dropAccount: () => {},
}

function fakeAuth({ cached = false, profile = PROFILE } = {}) {
  const calls = []
  const cleared = []
  return {
    calls,
    cleared,
    hasCache: () => cached,
    authenticate: async (opts) => {
      calls.push(opts)
      if (typeof opts.onCode === 'function') {
        opts.onCode({ user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/link' })
      }
      return profile
    },
    clearCache: (key) => {
      cleared.push(key)
      return 1
    },
  }
}

async function main() {
  console.log('\n--- fresh sign-in keys ---')

  {
    const store = fakeStore()
    const authStub = fakeAuth({ cached: false })
    const result = await linkAccount({ store, slots: fakeSlots, userId: '1', auth: authStub })
    check('a new key links the account', result.ok === true && store.accounts().length === 1)
    check('a cold cache is not wiped', authStub.calls[0].forceRefresh === false)
  }

  {
    const store = fakeStore()
    const authStub = fakeAuth({ cached: true })
    const result = await linkAccount({ store, slots: fakeSlots, userId: '1', auth: authStub })
    check('a warm cache still links', result.ok === true)
    check(
      'a warm cache forces a new microsoft sign-in',
      authStub.calls[0].forceRefresh === true,
      JSON.stringify(authStub.calls[0])
    )
  }

  {
    const store = fakeStore()
    const authStub = fakeAuth({ cached: false })
    await linkAccount({ store, slots: fakeSlots, userId: '1', auth: authStub, forceRefresh: true })
    check('an explicit refresh is honoured', authStub.calls[0].forceRefresh === true)
  }

  console.log('\n--- cancelled sign-in ---')

  {
    const store = fakeStore()
    const authStub = fakeAuth({ cached: true })
    const result = await linkAccount({
      store,
      slots: fakeSlots,
      userId: '1',
      auth: authStub,
      isCancelled: () => true,
    })
    check('a cancelled sign-in adds nothing', result.ok === false && result.cancelled === true)
    check('a cancelled sign-in stores no account', store.accounts().length === 0)
    check('a cancelled sign-in drops its tokens', authStub.cleared.length === 1)
  }

  console.log('\n--- duplicate account ---')

  {
    const store = fakeStore()
    store.addAccount('1', 'user-1', { username: 'Tester', uuid: 'uuid-tester' })
    const authStub = fakeAuth({ cached: true })
    const result = await linkAccount({ store, slots: fakeSlots, userId: '1', auth: authStub })
    check('signing in twice does not add a duplicate', store.accounts().length === 1)
    check('the second sign-in reports a refresh', result.ok === true && result.added === false)
    check(
      'the unused attempt key is cleaned up',
      authStub.cleared.includes('user-1-2'),
      JSON.stringify(authStub.cleared)
    )
  }

  console.log('\n--- a re-link after the cache was lost ---')

  {
    // The account row still points at `user-1`, but that key no longer holds a
    // Microsoft sign-in (the cache was wiped, or an earlier re-link dropped
    // it). The tokens from this attempt are the only working ones, so the row
    // has to follow them instead of being left asking for a device code.
    const store = fakeStore()
    store.addAccount('1', 'user-1', { username: 'Tester', uuid: 'uuid-tester' })
    const authStub = fakeAuth({ cached: false })
    const result = await linkAccount({ store, slots: fakeSlots, userId: '1', auth: authStub })
    check('the re-link succeeds', result.ok === true && result.added === false)
    check('the account keeps the new key', store.accounts()[0].authKey === 'user-1-2')
    check('the result reports the moved account', result.account.authKey === 'user-1-2')
    check('the fresh tokens are kept', authStub.cleared.length === 0, JSON.stringify(authStub.cleared))
  }

  {
    // A warm old key is the working sign-in, so the attempt's extra cache is
    // still litter.
    const store = fakeStore()
    store.addAccount('1', 'user-1', { username: 'Tester', uuid: 'uuid-tester' })
    const authStub = fakeAuth({ cached: true })
    const result = await linkAccount({ store, slots: fakeSlots, userId: '1', auth: authStub })
    check('a warm key is not moved', result.account.authKey === 'user-1')
    check('the attempt key is dropped', authStub.cleared.includes('user-1-2'))
  }

  console.log('\n--- prismarine-auth cache files ---')

  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-auth-'))
    const previous = config.AUTH_CACHE_DIR
    config.AUTH_CACHE_DIR = dir
    try {
      const key = 'user-123-2'
      const hash = auth.cacheHash(key)
      check('the cache hash matches prismarine-auth', hash === '020d20', hash)
      fs.writeFileSync(path.join(dir, `${hash}_sisu-cache.json`), '{"accessToken":"x"}')
      fs.writeFileSync(path.join(dir, `${hash}_mca-cache.json`), '{"accessToken":"y"}')
      check('hasCache sees a saved sign-in', auth.hasCache(key) === true)
      check('another key has no cache', auth.hasCache('user-999') === false)
      check('clearCache deletes every token file', auth.clearCache(key) === 2)
      check('the files really are gone', auth.hasCache(key) === false)
      fs.writeFileSync(path.join(dir, `${key}.json`), '{}')
      check('legacy key files are still cleared', auth.clearCache(key) === 1)
    } finally {
      config.AUTH_CACHE_DIR = previous
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
