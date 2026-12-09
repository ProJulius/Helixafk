'use strict'

/**
 * persistent store, schema v3:
 *  - whitelist/blacklist entries (with expiry + account counts)
 *  - per-user list of linked minecraft accounts, each with autostart + stats
 *  - shared per-user server settings
 *  - redeem keys
 *  - the panel message pointer
 *  - v2 -> v3 migration
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const config = require('./config')
const { Store, isActive, sanitizeSettings, blankStats, clampAccounts, VERSION } = require('./store')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-store-'))

const MIN = 60 * 1000
const DAY = 24 * 60 * MIN

function fresh(name = 'users.json', options = {}) {
  const target = path.join(dir, name)
  try {
    fs.unlinkSync(target)
  } catch (_) { /* not there */ }
  return new Store({ file: target, config, ...options })
}

/** deterministic key codes for the key tests. */
function counterFactory() {
  let n = 0
  return () => {
    n += 1
    return `AAAA-BBBB-${String(n).padStart(4, '0')}`
  }
}

const OWNER = '1280146743236890769'

;(async () => {
  console.log('--- blank user ---')
  {
    const store = fresh()
    const user = store.user('1')
    check('creates a record', !!user && user.discordId === '1')
    check('no access by default', user.whitelist === null && user.blacklist === null)
    check('no accounts by default', Array.isArray(user.accounts) && user.accounts.length === 0)
    check('defaults to the configured server', user.settings.host === config.MC_HOST)
    check('defaults to the configured balance command', user.settings.balanceCommand === '/bal')
    check('no webhook by default', user.settings.webhookUrl === '')
    check(
      'alerts default to on',
      user.settings.alerts.join === true &&
        user.settings.alerts.leave === true &&
        user.settings.alerts.kick === true &&
        user.settings.alerts.death === true
    )
    check('peek does not create', store.peek('2') === null)
    check('schema version is 3', store.data.version === VERSION && VERSION === 3)
    check('keys start empty', store.keys().length === 0)
    check('no panel pointer yet', store.panel() === null)
  }

  console.log('\n--- preview never writes ---')
  {
    const store = fresh('preview.json')
    const preview = store.preview('42')
    check('returns a full shape', preview.settings.host === config.MC_HOST)
    check('has an accounts array', Array.isArray(preview.accounts))
    check('does not add the user', store.peek('42') === null)
  }

  console.log('\n--- whitelist ---')
  {
    const store = fresh('whitelist.json')
    const before = Date.now()
    const entry = store.whitelist('555', { by: OWNER })
    check('defaults to 7 days', entry.expiresAt - entry.addedAt === config.DEFAULT_WHITELIST_MS)
    check('records who added it', entry.addedBy === OWNER)
    check('defaults to 1 account', entry.accounts === 1)
    check('is active', store.accessView('555').whitelist.active === true)
    check('started roughly now', entry.addedAt >= before && entry.addedAt <= Date.now())

    const multi = store.whitelist('554', { by: OWNER, accounts: 3 })
    check('stores the account count', multi.accounts === 3)
    check('allowedAccounts follows the whitelist', store.allowedAccounts('554') === 3)

    const clamped = store.whitelist('553', { by: OWNER, accounts: 999 })
    check(
      'clamps to MAX_ACCOUNTS_PER_USER',
      clamped.accounts === config.MAX_ACCOUNTS_PER_USER,
      String(clamped.accounts)
    )

    const twoHours = store.whitelist('556', { by: OWNER, durationMs: 2 * 60 * MIN, note: 'trial' })
    check('honours a custom duration', Math.round((twoHours.expiresAt - twoHours.addedAt) / MIN) === 120)
    check('keeps the note', twoHours.note === 'trial')

    const forever = store.whitelist('557', { by: OWNER, durationMs: 0 })
    check('duration 0 means permanent', forever.expiresAt === null)
    check('permanent never expires', store.accessView('557').whitelist.active === true)

    check('unwhitelist returns true', store.unwhitelist('555') === true)
    check('unwhitelist twice returns false', store.unwhitelist('555') === false)
    check('access is gone', store.accessView('555').whitelist.active === false)
    check('no whitelist means no accounts', store.allowedAccounts('555') === 0)
  }

  console.log('\n--- blacklist ---')
  {
    const store = fresh('blacklist.json')
    store.whitelist('9', { by: OWNER })
    const entry = store.blacklist('9', { by: OWNER, reason: 'abuse' })
    check('blacklist clears the whitelist', store.accessView('9').whitelist.active === false)
    check('blacklist is active', store.accessView('9').blacklist.active === true)
    check('defaults to permanent', entry.expiresAt === null)
    check('keeps the reason', entry.reason === 'abuse')
    check('blacklist removes account allowance', store.allowedAccounts('9') === 0)

    const timed = store.blacklist('10', { by: OWNER, durationMs: DAY })
    check('honours a duration', Math.round((timed.expiresAt - timed.addedAt) / MIN) === 1440)

    store.whitelist('9', { by: OWNER })
    check('whitelisting again clears the blacklist', store.accessView('9').blacklist.active === false)

    check('unblacklist works', store.unblacklist('10') === true)
    check('unblacklist twice is false', store.unblacklist('10') === false)
  }

  console.log('\n--- expiry + prune ---')
  {
    const store = fresh('sweep.json')
    const now = Date.now()
    store.whitelist('20', { by: OWNER, durationMs: DAY, now })
    store.whitelist('21', { by: OWNER, durationMs: DAY, now })
    store.blacklist('22', { by: OWNER, durationMs: DAY, now })

    const later = now + 2 * DAY
    check('expired whitelist reads as expired', store.accessView('20', later).whitelist.expired === true)
    check('expired whitelist is not active', store.accessView('20', later).whitelist.active === false)

    const pruned = store.pruneExpired(later)
    check('prunes the whitelists', pruned.unwhitelisted.sort().join(',') === '20,21')
    check('prunes the blacklist', pruned.unblacklisted.join(',') === '22')
    check('the entry is gone', store.peek('20').whitelist === null)
    check('nothing left to prune', store.pruneExpired(later).unwhitelisted.length === 0)
  }

  console.log('\n--- isActive ---')
  check('null entry', isActive(null, Date.now()) === false)
  check('no expiry means permanent', isActive({ expiresAt: null }, Date.now()) === true)
  check('future expiry', isActive({ expiresAt: Date.now() + 1000 }, Date.now()) === true)
  check('past expiry', isActive({ expiresAt: Date.now() - 1000 }, Date.now()) === false)

  console.log('\n--- settings ---')
  {
    const store = fresh('settings.json')
    const saved = store.updateSettings('30', {
      host: '  Example.NET ',
      port: 25566,
      version: '1.20.6',
      balanceCommand: 'money',
    })
    check('host is trimmed and lowered', saved.host === 'example.net')
    check('port saved', saved.port === 25566)
    check('version saved', saved.version === '1.20.6')
    check('balance command gets a slash', saved.balanceCommand === '/money')

    check('auto version', store.updateSettings('30', { version: 'AUTO' }).version === 'auto')
    check('keeps the old value on a partial update', store.settings('30').host === 'example.net')

    const throws = (fn) => {
      try {
        fn()
        return false
      } catch (_) {
        return true
      }
    }
    check('rejects a bad host', throws(() => store.updateSettings('30', { host: 'not a host' })))
    check('rejects port 0', throws(() => store.updateSettings('30', { port: 0 })))
    check('rejects port 70000', throws(() => store.updateSettings('30', { port: 70000 })))
    check('rejects a bad version', throws(() => store.updateSettings('30', { version: 'latest-ish' })))
    check('rejects an empty balance command', throws(() => store.updateSettings('30', { balanceCommand: '  ' })))
    check(
      'rejects a newline in the balance command',
      throws(() => store.updateSettings('30', { balanceCommand: '/bal\n/stop' }))
    )

    check('edition defaults to java', store.settings('30').edition === 'java')
    check('bedrock offline defaults off', store.settings('30').bedrockOffline === false)
    check(
      'bedrock edition saves (case-insensitive)',
      store.updateSettings('30', { edition: 'BEDROCK' }).edition === 'bedrock'
    )
    check(
      'offline mode saves a string true',
      store.updateSettings('30', { bedrockOffline: 'true' }).bedrockOffline === true
    )
    check('rejects an unknown edition', throws(() => store.updateSettings('30', { edition: 'switch' })))
    check(
      'a partial update keeps the edition',
      store.updateSettings('30', { port: 19132 }).edition === 'bedrock'
    )

    const webhook = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789'
    const withHook = store.updateSettings('30', {
      webhookUrl: webhook,
      alerts: { join: true, leave: false, kick: 'true', death: false },
    })
    check('webhook saved', withHook.webhookUrl === webhook)
    check('alert toggles saved', withHook.alerts.leave === false && withHook.alerts.death === false)
    check('string true is accepted', withHook.alerts.kick === true)
    check('missing toggles default on', withHook.alerts.join === true)
    check('a partial toggle patch keeps the rest', store.updateSettings('30', { alerts: { join: false } }).alerts.join === false)
    check('the webhook survives a partial update', store.settings('30').webhookUrl === webhook)
    check('clearing the webhook disables alerts', store.updateSettings('30', { webhookUrl: '' }).webhookUrl === '')
    check('rejects a non-discord webhook', throws(() => store.updateSettings('30', { webhookUrl: 'https://example.com/api/webhooks/1/x' })))
    check('rejects http webhooks', throws(() => store.updateSettings('30', { webhookUrl: 'http://discord.com/api/webhooks/123/abcdefghijklmnop' })))
    check('sanitizeSettings is exported', typeof sanitizeSettings === 'function')
  }

  console.log('\n--- accounts ---')
  {
    const store = fresh('accounts.json')
    store.whitelist('40', { by: OWNER, accounts: 3 })

    check('first cache key', store.nextAuthKey('40') === 'user-40')
    const first = store.addAccount('40', store.nextAuthKey('40'), { username: 'Tester', uuid: 'uuid-1' })
    check('adds the account', first.added === true && first.account.username === 'Tester')
    check('stores uuid', first.account.uuid === 'uuid-1')
    check('second cache key', store.nextAuthKey('40') === 'user-40-2')
    check('autostart off by default', first.account.autostart === false)
    check(
      'the experimental proxy is off by default',
      first.account.proxy.enabled === false && first.account.proxy.egress === null
    )
    check('stats start zeroed', first.account.stats.sessionsStarted === 0)
    check('has every stat field', Object.keys(blankStats()).every((key) => key in first.account.stats))

    const dup = store.addAccount('40', 'user-40-99', { username: 'tester', uuid: 'uuid-1' })
    check('re-signing in refreshes instead of duplicating', dup.added === false)
    check('only one account stored', store.accounts('40').length === 1)
    check('refresh keeps the original cache key', store.accounts('40')[0].authKey === 'user-40')

    const second = store.addAccount('40', store.nextAuthKey('40'), { username: 'Alt', uuid: 'uuid-2' })
    check('second account added', second.added === true && store.accounts('40').length === 2)

    check('finds by username, case-insensitive', store.account('40', 'ALT').authKey === second.account.authKey)
    check('finds by cache key', store.account('40', 'user-40')?.uuid === 'uuid-1')
    check('unknown account is null', store.account('40', 'nobody') === null)

    check('setAccountAutostart true', store.setAccountAutostart('40', 'Tester', true) === true)
    check('autostart stored', store.account('40', 'Tester').autostart === true)
    check('setAccountAutostart false', store.setAccountAutostart('40', 'Tester', false) === false)
    check('unknown autostart returns false', store.setAccountAutostart('40', 'nobody', true) === false)

    const proxy = store.setAccountProxy('40', 'Tester', {
      enabled: true,
      egress: 1,
      exitIp: '2a09:bac1:5520::14:2e7',
      checkedAt: 1234,
    })
    check('the experimental proxy can be enabled', proxy.enabled === true && proxy.egress === 1)
    check('the exit IP is saved', proxy.exitIp === '2a09:bac1:5520::14:2e7')
    check('the check time is saved', proxy.checkedAt === 1234)
    check(
      'an invalid egress is dropped',
      store.setAccountProxy('40', 'Tester', { egress: 99 }).egress === null
    )
    check('unknown account proxy is null', store.setAccountProxy('40', 'nobody', { enabled: true }) === null)
    check(
      'turning the proxy off clears the exit IP',
      store.setAccountProxy('40', 'Tester', { enabled: false, exitIp: null }).exitIp === null
    )

    store.recordBalance('40', 'Tester', 1234567)
    check('stores the balance', store.account('40', 'Tester').stats.lastBalance === 1234567)
    check('stamps the balance', typeof store.account('40', 'Tester').stats.lastBalanceAt === 'number')

    store.recordBalance('40', 'Tester', 'Your balance is 1,234 coins')
    check(
      'stores a raw balance reply',
      store.account('40', 'Tester').stats.lastBalance === 'Your balance is 1,234 coins'
    )

    store.recordKick('40', 'Tester', 'You are already online\nmore text')
    check('stores the kick', store.account('40', 'Tester').stats.lastKick === 'You are already online\nmore text')
    check('stamps the kick', typeof store.account('40', 'Tester').stats.lastKickAt === 'number')

    store.addStat('40', 'Tester', 'reconnects', 1)
    store.addStat('40', 'Tester', 'reconnects', 2)
    check('addStat accumulates', store.account('40', 'Tester').stats.reconnects === 3)
    check('addStat on an unknown account is 0', store.addStat('40', 'nobody', 'reconnects', 1) === 0)

    check('removeAccount returns the record', store.removeAccount('40', 'Alt').username === 'Alt')
    check('one account left', store.accounts('40').length === 1)
    check('removing twice is null', store.removeAccount('40', 'Alt') === null)
    check('clearAccounts wipes them', store.clearAccounts('40').length === 1 && store.accounts('40').length === 0)
  }

  console.log('\n--- bedrock sub-accounts ---')
  {
    const store = fresh('bedrock-accounts.json')
    store.whitelist('41', { by: OWNER, accounts: 1 })
    const parent = store.addAccount('41', store.nextAuthKey('41'), {
      username: 'JavaUser',
      uuid: 'uuid-java',
    })
    const child = store.addBedrockAccount('41', parent.account.authKey)

    check('creates a Bedrock child', child.ok === true && child.added === true)
    check('the child points at its parent', child.account.parentAuthKey === parent.account.authKey)
    check(
      'the child is Bedrock on the Bedrock port',
      child.account.server.edition === 'bedrock' && child.account.server.port === 19132
    )
    check('the child has its own cache key', child.account.authKey !== parent.account.authKey)
    check('rootAccounts counts only the parent', store.rootAccounts('41').length === 1)
    check(
      'bedrockChildren lists the child',
      store.bedrockChildren('41', parent.account.authKey).length === 1
    )
    check(
      'the child does not consume a plan slot',
      store.accounts('41').length === 2 && store.rootAccounts('41').length === 1
    )
    check(
      'username lookup prefers the root account',
      store.account('41', 'javauser').authKey === parent.account.authKey
    )
    check(
      'the child still resolves by its own cache key',
      store.account('41', child.account.authKey).parentAuthKey === parent.account.authKey
    )
    check(
      'creating the same child twice is idempotent',
      store.addBedrockAccount('41', parent.account.authKey).added === false
    )
    check(
      'a Bedrock child cannot get its own child',
      store.addBedrockAccount('41', child.account.authKey).ok === false
    )

    const relink = store.addAccount('41', 'user-41-99', {
      username: 'JavaUser',
      uuid: 'uuid-java',
    })
    check(
      'a Java link refreshes the parent, not the child',
      relink.added === false && relink.account.authKey === parent.account.authKey
    )

    store.clearAccountSettings('41', child.account.authKey)
    check(
      'clearing settings keeps the child on Bedrock',
      store.accountSettings('41', child.account.authKey).edition === 'bedrock'
    )
    store.setAccountSettings('41', child.account.authKey, { edition: 'java', port: 25565 })
    check(
      'the child cannot be switched back to Java',
      store.accountSettings('41', child.account.authKey).edition === 'bedrock'
    )
    check(
      'the child can still use a custom Bedrock port',
      store.accountSettings('41', child.account.authKey).port === 25565
    )

    const removed = store.removeAccount('41', parent.account.authKey)
    check('unlink returns the parent', removed.authKey === parent.account.authKey)
    check('the child is removed with the parent', store.accounts('41').length === 0)
  }

  console.log('\n--- moving an account onto a new cache key ---')
  {
    const store = fresh('rekey-accounts.json')
    const parent = store.addAccount('50', 'user-50', { username: 'Stuck', uuid: 'uuid-stuck' })
    const child = store.addBedrockAccount('50', 'user-50')
    store.addAccount('50', 'user-50-9', { username: 'Other', uuid: 'uuid-other' })

    const moved = store.rekeyAccount('50', 'user-50', 'user-50-4')
    check('the account moves', moved && moved.authKey === 'user-50-4')
    check('the old key is gone', store.account('50', 'user-50') === null)
    check('the new key resolves', store.account('50', 'user-50-4')?.username === 'Stuck')
    check(
      'the Bedrock child follows its parent',
      store.account('50', child.account.authKey)?.parentAuthKey === 'user-50-4'
    )
    check('the username still resolves to the root', store.account('50', 'stuck').authKey === 'user-50-4')
    check(
      'the moved key is not handed out again',
      store.nextAuthKey('50') === 'user-50-5',
      store.nextAuthKey('50')
    )
    check(
      'the plan count is unchanged',
      store.rootAccounts('50').length === 2 && store.accounts('50').length === 3
    )

    const clash = store.rekeyAccount('50', 'user-50-4', 'user-50-9')
    check('two accounts are never merged onto one key', clash === null)
    check('a refused move leaves the account alone', store.account('50', 'user-50-4')?.username === 'Stuck')
    check('an unknown key cannot move', store.rekeyAccount('50', 'user-50-404', 'user-50-5') === null)
    check('moving onto itself is a no-op', store.rekeyAccount('50', 'user-50-4', 'user-50-4') === null)
  }

  console.log('\n--- 100 account cap ---')
  {
    const store = fresh('cap.json')
    const many = []
    for (let i = 0; i < config.MAX_ACCOUNTS + 5; i++) {
      many.push(store.addAccount(`u${i}`, `user-u${i}`, { username: `Name${i}`, uuid: `id-${i}` }))
    }
    check(
      'store accepts every add (the slots layer enforces the cap)',
      many.length === config.MAX_ACCOUNTS + 5
    )
    check('totalAccounts counts them all', store.totalAccounts() === config.MAX_ACCOUNTS + 5)
    check('MAX_ACCOUNTS is 100', config.MAX_ACCOUNTS === 100)
    check('allAccounts tags the owner', store.allAccounts()[0].userId === 'u0')
  }

  console.log('\n--- keys ---')
  {
    const store = fresh('keys.json', { codeFactory: counterFactory() })

    const key = store.createKey({ by: OWNER, durationMs: 7 * DAY, accounts: 2, note: 'promo' })
    check('generates a formatted code', /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key.code), key.code)
    check('records the creator', key.createdBy === OWNER)
    check('stores duration', key.durationMs === 7 * DAY)
    check('stores account count', key.accounts === 2)
    check('a key without a plan is legacy full access', key.plan === null)
    check('starts unused', key.claimedBy === null && key.revoked === false)
    check('is listed', store.keys().length === 1)

    const throws = (fn) => {
      try {
        fn()
        return false
      } catch (_) {
        return true
      }
    }

    const business = store.createKey({ by: OWNER, plan: 'business' })
    check('a plan stores its id', business.plan === 'business')
    check('business defaults to 50 accounts', business.accounts === 50)
    const businessThree = store.createKey({ by: OWNER, plan: 'business', accounts: 3 })
    check('accounts: overrides the plan default', businessThree.accounts === 3)
    check('the business perks stay on an override', businessThree.plan === 'business')
    const standard = store.createKey({ by: OWNER, plan: 'standard' })
    check('standard defaults to 1 account', standard.accounts === 1)
    check(
      'an unknown plan is rejected',
      throws(() => store.createKey({ by: OWNER, plan: 'gold' }))
    )

    const normalised = store.createKey({ by: OWNER, code: 'zzzz yyyy xxxx' })
    check('custom codes are normalised', normalised.code === 'ZZZZ-YYYY-XXXX', normalised.code)
    check('lookup normalises input', !!store.key('zzzzyyyyxxxx'))

    check(
      'a duplicate custom code is rejected',
      throws(() => store.createKey({ by: OWNER, code: 'ZZZZ-YYYY-XXXX' }))
    )

    const claimed = store.claimKey(key.code, '77')
    check('a valid key claims', claimed.ok === true)
    check('claim whitelists the user', store.accessView('77').whitelist.active === true)
    check('claim copies the duration', store.peek('77').whitelist.expiresAt - Date.now() > 6 * DAY)
    check('claim copies the accounts', store.allowedAccounts('77') === 2)
    check('a legacy claim keeps full access', store.accessView('77').plan?.legacy === true)
    check('a legacy claim has no macro ceiling', store.customMacroLimit('77') === Infinity)
    check('claim copies the note', store.peek('77').whitelist.note === 'promo')
    check('claim records who used it', store.key(key.code).claimedBy === '77')
    check('a used key cannot be claimed again', store.claimKey(key.code, '78').ok === false)
    check('a missing key fails', store.claimKey('nosuchkey1234', '78').ok === false)

    const revoked = store.createKey({ by: OWNER, accounts: 1 })
    check('revokeKey works', store.revokeKey(revoked.code).revoked === true)
    check('a revoked key cannot be claimed', store.claimKey(revoked.code, '79').ok === false)
    check('revoking twice still returns the key', store.revokeKey(revoked.code).revoked === true)
    check('revoking a missing key is null', store.revokeKey('nosuchkey1234') === null)

    const planKey = store.createKey({ by: OWNER, plan: 'pro', accounts: 4 })
    check('a plan key claims', store.claimKey(planKey.code, '81').ok === true)
    check('the grant keeps the plan', store.accessView('81').plan?.id === 'pro')
    check('the explicit account count stays', store.allowedAccounts('81') === 4)
    check('Pro allows 15 custom macros', store.customMacroLimit('81') === 15)
    const hardRevoked = store.revokeKey(planKey.code)
    check('hard revoke names the affected user', hardRevoked.affected.includes('81'))
    check('hard revoke removes the grant', store.accessView('81').whitelist.active === false)
    check('hard revoke removes the macro allowance', store.customMacroLimit('81') === 0)

    const blocked = store.createKey({ by: OWNER, accounts: 1 })
    store.blacklist('80', { by: OWNER })
    check('blacklisted users cannot claim', store.claimKey(blocked.code, '80').ok === false)
    check('a blocked claim does not burn the key', store.key(blocked.code).claimedBy === null)

    check('deleteKey works', store.deleteKey(blocked.code) === true)
    check('deleteKey twice is false', store.deleteKey(blocked.code) === false)

    const active = store.keys().filter((k) => !k.claimedBy && !k.revoked).length
    check('counts only usable keys', store.counts().keys === active)
  }

  console.log('\n--- stacked keys ---')
  {
    const store = fresh('stack.json', { codeFactory: counterFactory() })
    const now = Date.now()
    const first = store.createKey({ by: OWNER, durationMs: DAY, accounts: 2, now })
    const second = store.createKey({ by: OWNER, durationMs: 3 * DAY, accounts: 3, now })

    check('the first key claims', store.claimKey(first.code, '91', { now }).ok === true)
    check('the first key sets its allowance', store.allowedAccounts('91', now) === 2)
    check('a second key claims on the same account', store.claimKey(second.code, '91', { now }).ok === true)
    check('the second key adds its accounts', store.allowedAccounts('91', now) === 5)
    check('the cached total keeps the stack total', store.peek('91').whitelist.accounts === 5)
    check('both grants are kept', store.accessView('91', now).whitelist.grants.length === 2)
    check(
      'the stack expires with the later key',
      store.accessView('91', now).whitelist.expiresAt === now + 3 * DAY
    )

    const middle = now + 2 * DAY
    check('access survives the first expiry', store.accessView('91', middle).whitelist.active === true)
    check('only the second key accounts remain', store.allowedAccounts('91', middle) === 3)
    check(
      'the expiry follows the remaining key',
      store.accessView('91', middle).whitelist.expiresAt === now + 3 * DAY
    )

    const pruned = store.pruneExpired(middle)
    check('pruning keeps the whitelist alive', store.peek('91').whitelist !== null)
    check('the expired key is reported', pruned.prunedGrants.includes('91'))
    check('only the dead grant is removed', store.peek('91').whitelist.grants.length === 1)
    check('the surviving grant is the second key', store.peek('91').whitelist.grants[0].code === second.code)
    check('the allowance stayed at the second key', store.allowedAccounts('91', middle) === 3)

    const end = now + 4 * DAY
    check('the whole stack expires at the end', store.accessView('91', end).whitelist.active === false)
    const last = store.pruneExpired(end)
    check('the final grant removes the entry', last.unwhitelisted.includes('91'))
    check('no whitelist is left', store.peek('91').whitelist === null)
  }

  console.log('\n--- stacked plan perks ---')
  {
    const store = fresh('stack-plans.json', { codeFactory: counterFactory() })
    const standard = store.createKey({ by: OWNER, plan: 'standard' })
    const pro = store.createKey({ by: OWNER, plan: 'pro' })
    store.claimKey(standard.code, '93')
    store.claimKey(pro.code, '93')

    const view = store.accessView('93')
    check('a stack keeps every account slot', view.whitelist.accounts === 16, String(view.whitelist.accounts))
    check('a stack adds the macro perks', view.plan?.macros === 16, JSON.stringify(view.plan))
    check('a stack keeps unlimited proxies', view.plan?.proxies === Infinity, JSON.stringify(view.plan))
    check('the strongest plan names the tier', view.plan?.id === 'pro')

    const twoAdvanced = fresh('stack-advanced.json', { codeFactory: counterFactory() })
    const one = twoAdvanced.createKey({ by: OWNER, plan: 'advanced' })
    const two = twoAdvanced.createKey({ by: OWNER, plan: 'advanced' })
    twoAdvanced.claimKey(one.code, '94')
    twoAdvanced.claimKey(two.code, '94')
    check('two advanced keys give two proxies', twoAdvanced.accessView('94').plan?.proxies === 2)

    store.revokeKey(standard.code)
    const after = store.accessView('93')
    check('revoking one key drops only its slots', after.whitelist.accounts === 15)
    check('revoking one key drops only its macros', after.plan?.macros === 15)
    check('the remaining key still has unlimited proxies', after.plan?.proxies === Infinity)
  }

  console.log('\n--- exclusive proxy claims ---')
  {
    const store = fresh('proxy-claims.json')
    check('no exit is claimed at first', store.proxyOwner(0) === null)
    check('one customer can claim an exit', store.claimProxy(2, '71').ok === true)
    check('the claim names its owner', store.proxyOwner(2) === '71')
    check(
      'another customer cannot take it',
      store.claimProxy(2, '72').ok === false && store.proxyOwner(2) === '71'
    )
    check('the owner can claim it again', store.claimProxy(2, '71').ok === true)
    check('the same owner gets its exits', store.proxyClaimsFor('71').join(','), '2')
    check('a second customer claims a different exit', store.claimProxy(0, '72').ok === true)
    check('the two customers never overlap', store.proxyClaimsFor('72').join(','), '0')

    store.flush()
    const reloaded = new Store({ file: path.join(dir, 'proxy-claims.json'), config })
    check('claims survive a restart', reloaded.proxyOwner(2) === '71' && reloaded.proxyOwner(0) === '72')

    check('a stranger cannot release a claim', store.releaseProxy(2, '72') === false)
    check('the owner releases its exit', store.releaseProxy(2, '71') === true && store.proxyOwner(2) === null)
    check('the freed exit can be claimed again', store.claimProxy(2, '72').ok === true)
    check('releasing every exit only touches one customer', store.releaseProxies('72') === 2)
    check('no claims are left for that customer', store.proxyClaimsFor('72').length === 0)
  }


  {
    const store = fresh('stack-permanent.json', { codeFactory: counterFactory() })
    const now = Date.now()
    const timed = store.createKey({ by: OWNER, durationMs: DAY, accounts: 2, now })
    const forever = store.createKey({ by: OWNER, durationMs: 0, accounts: 1, now })

    store.claimKey(timed.code, '92', { now })
    store.claimKey(forever.code, '92', { now })
    check('a permanent key makes the stack permanent', store.accessView('92', now).whitelist.expiresAt === null)

    const later = now + 5 * DAY
    check('the timed key still runs out', store.accessView('92', later).whitelist.grants.find((g) => g.code === timed.code).active === false)
    check('the permanent grant stays active', store.allowedAccounts('92', later) === 1)
    store.pruneExpired(later)
    check('the permanent grant survives the prune', store.peek('92').whitelist.grants.length === 1)
    check('the permanent grant is the one left', store.peek('92').whitelist.grants[0].code === forever.code)
  }

  console.log('\n--- bulk revoke ---')
  {
    const store = fresh('revoke-all.json', { codeFactory: counterFactory() })
    const throws = (fn) => {
      try {
        fn()
        return false
      } catch (_) {
        return true
      }
    }
    const keep = store.createKey({ by: OWNER, plan: 'business', accounts: 3 })
    const drop = store.createKey({ by: OWNER, plan: 'standard' })
    const unclaimed = store.createKey({ by: OWNER, plan: 'pro' })
    store.claimKey(keep.code, '95')
    store.claimKey(drop.code, '96')

    const dry = store.revokeKeysExcept(keep.code, { dryRun: true })
    check('the dry run lists the candidates', dry.revoked.length === 2 && dry.total === 3)
    check(
      'the dry run changes nothing',
      store.key(drop.code).revoked === false && store.accessView('96').whitelist.active === true
    )
    check('the dry run reports the affected account', dry.affected.includes('96'))

    const applied = store.revokeKeysExcept(keep.code)
    check('bulk revoke keeps the exception', store.key(keep.code).revoked === false)
    check(
      'bulk revoke revokes every other key',
      store.key(drop.code).revoked === true && store.key(unclaimed.code).revoked === true
    )
    check('bulk revoke strips the other grant', store.accessView('96').whitelist.active === false)
    check('bulk revoke keeps the exception grant', store.accessView('95').whitelist.active === true)
    check('the kept plan is still Business', store.accessView('95').plan?.id === 'business')
    check('bulk revoke reports affected ids', applied.affected.includes('96'))
    check(
      'a missing exception throws instead of wiping everything',
      throws(() => store.revokeKeysExcept('AAAA-BBBB-ZZZZ'))
    )
  }

  console.log('\n--- legacy whitelist grant ---')
  {
    const store = fresh('legacy-grant.json')
    store.whitelist('93', { by: OWNER, accounts: 2 })
    const view = store.accessView('93')
    check('a manual whitelist reads as one grant', view.whitelist.grants.length === 1)
    check('the implicit grant has no code', view.whitelist.grants[0].code === null)
    check('the implicit grant keeps the accounts', view.whitelist.accounts === 2)
  }

  console.log('\n--- panel pointer ---')
  {
    const store = fresh('panel.json')
    check('starts null', store.panel() === null)
    const saved = store.setPanel({ channelId: '123', messageId: '456', postedAt: 1 })
    check('stores the pointer', saved.messageId === '456')
    check('reads it back', store.panel().channelId === '123')
    check('clearing works', store.setPanel(null) === null && store.panel() === null)
  }

  console.log('\n--- queries ---')
  {
    const store = fresh('queries.json')
    const now = Date.now()
    store.whitelist('60', { by: OWNER, durationMs: 7 * DAY, now })
    store.whitelist('61', { by: OWNER, durationMs: DAY, now })
    store.whitelist('62', { by: OWNER, durationMs: 0, now })
    store.blacklist('63', { by: OWNER, now })
    store.addAccount('60', 'user-60', { username: 'A', uuid: 'a' })
    store.addAccount('60', 'user-60-2', { username: 'B', uuid: 'b' })
    store.addAccount('61', 'user-61', { username: 'C', uuid: 'c' })

    const listed = store.listWhitelisted(now).map((user) => user.discordId)
    check('sorted by soonest expiry', listed.join(',') === '61,60,62', listed.join(','))
    check('blacklisted listed', store.listBlacklisted(now).map((u) => u.discordId).join(',') === '63')

    const counts = store.counts(now)
    check('counts whitelisted', counts.whitelisted === 3)
    check('counts blacklisted', counts.blacklisted === 1)
    check('counts linked accounts', counts.linked === 3, String(counts.linked))
    check('counts users', counts.users === 4, String(counts.users))

    check('clampAccounts has a floor of 1', clampAccounts(0, config) === 1)
    check('clampAccounts has a ceiling', clampAccounts(500, config) === config.MAX_ACCOUNTS_PER_USER)
    check('clampAccounts falls back for junk', clampAccounts('nope', config) === config.DEFAULT_ACCOUNTS_PER_USER)
  }

  console.log('\n--- persistence ---')
  {
    const store = fresh('persist.json')
    store.whitelist('70', { by: OWNER, durationMs: DAY, note: 'kept', accounts: 2 })
    store.addAccount('70', 'user-70', { username: 'Tester', uuid: 'ui' })
    store.addAccount('70', 'user-70-2', { username: 'Alt', uuid: 'ai' })
    store.updateSettings('70', { host: 'other.example' })
    store.setAccountAutostart('70', 'Tester', true)
    store.setAccountProxy('70', 'Tester', {
      enabled: true,
      egress: 2,
      exitIp: '2001:db8::1',
      checkedAt: 99,
    })
    store.recordBalance('70', 'Alt', 4200)
    const key = store.createKey({ by: OWNER, durationMs: DAY, accounts: 1, code: 'PERS-IST1-NG01' })
    store.setPanel({ channelId: '1', messageId: '2', postedAt: 3 })
    store.flush()

    check('file written', fs.existsSync(path.join(dir, 'persist.json')))

    const reloaded = new Store({ file: path.join(dir, 'persist.json'), config })
    check('whitelist survives', reloaded.accessView('70').whitelist.active === true)
    check('note survives', reloaded.peek('70').whitelist.note === 'kept')
    check('account count survives', reloaded.peek('70').whitelist.accounts === 2)
    check('accounts survive', reloaded.accounts('70').map((a) => a.username).join(',') === 'Tester,Alt')
    check('autostart survives', reloaded.account('70', 'Tester').autostart === true)
    check(
      'the experimental proxy survives',
      reloaded.account('70', 'Tester').proxy.enabled === true &&
        reloaded.account('70', 'Tester').proxy.egress === 2 &&
        reloaded.account('70', 'Tester').proxy.exitIp === '2001:db8::1'
    )
    check('per-account stats survive', reloaded.account('70', 'Alt').stats.lastBalance === 4200)
    check('settings survive', reloaded.settings('70').host === 'other.example')
    check('keys survive', reloaded.key(key.code).accounts === 1)
    check('panel pointer survives', reloaded.panel().messageId === '2')
  }

  console.log('\n--- v2 -> v3 migration ---')
  {
    const target = path.join(dir, 'v2.json')
    fs.writeFileSync(
      target,
      JSON.stringify({
        version: 2,
        users: {
          '90': {
            discordId: '90',
            whitelist: { addedBy: OWNER, addedAt: 1, expiresAt: null, note: 'legacy' },
            blacklist: null,
            minecraft: { username: 'OldLink', uuid: 'old-uuid', linkedAt: 2 },
            settings: { host: 'legacy.example', port: 25565, version: '1.20.6', balanceCommand: '/bal' },
            autostart: true,
            stats: { sessionsStarted: 4, reconnects: 2, totalOnlineMs: 900000, lastBalance: 777 },
            createdAt: 1,
          },
          '91': {
            discordId: '91',
            whitelist: null,
            blacklist: null,
            minecraft: { username: null, uuid: null, linkedAt: null },
            settings: {},
            autostart: false,
            stats: {},
            createdAt: 1,
          },
        },
      })
    )

    const store = new Store({ file: target, config })
    const migrated = store.peek('90')
    check('drops the old minecraft field', migrated.minecraft === undefined)
    check('drops the flat stats field', migrated.stats === undefined)
    check('drops the flat autostart field', migrated.autostart === undefined)
    check('creates one account', migrated.accounts.length === 1)
    check('keeps the legacy cache key', migrated.accounts[0].authKey === 'user-90')
    check('keeps the username', migrated.accounts[0].username === 'OldLink')
    check('keeps the uuid', migrated.accounts[0].uuid === 'old-uuid')
    check('moves autostart onto the account', migrated.accounts[0].autostart === true)
    check('moves the stats onto the account', migrated.accounts[0].stats.sessionsStarted === 4)
    check('keeps the last balance', migrated.accounts[0].stats.lastBalance === 777)
    check('backfills every stat field', Object.keys(blankStats()).every((k) => k in migrated.accounts[0].stats))
    check('keeps the settings', migrated.settings.host === 'legacy.example')
    check('backfills whitelist accounts', migrated.whitelist.accounts === 1)
    check('keeps the whitelist note', migrated.whitelist.note === 'legacy')
    check('an unlinked user gets no accounts', store.peek('91').accounts.length === 0)
    check('keys default to empty', Object.keys(store.data.keys).length === 0)
  }

  console.log('\n--- corrupt file is quarantined, not lost ---')
  {
    const target = path.join(dir, 'corrupt.json')
    fs.writeFileSync(target, '{ not json')
    const originalWarn = console.warn
    let warned = ''
    console.warn = (message) => {
      warned = String(message)
    }
    const store = new Store({ file: target, config })
    console.warn = originalWarn

    check('starts empty instead of crashing', store.list().length === 0)
    check('mentions the problem', /could not read/.test(warned), warned)
    const quarantined = fs.readdirSync(dir).filter((name) => name.startsWith('corrupt.json.corrupt-'))
    check('keeps a copy', quarantined.length === 1, quarantined.join(','))
  }

  console.log('\n--- debounced save ---')
  {
    const store = fresh('debounce.json')
    store.whitelist('95', { by: OWNER })
    check('the in-memory change is immediate', store.accessView('95').whitelist.active === true)
    store.flush()
    check('flush writes to disk', fs.existsSync(path.join(dir, 'debounce.json')))
    const reloaded = new Store({ file: path.join(dir, 'debounce.json'), config })
    check('reload sees it', reloaded.accessView('95').whitelist.active === true)
  }

  fs.rmSync(dir, { recursive: true, force: true })
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
