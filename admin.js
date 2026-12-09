#!/usr/bin/env node
'use strict'

/**
 * Server-side account maintenance for the website logins.
 *
 * The bot keeps website logins in `data/web-accounts.json` and everything else
 * (access, linked Minecraft accounts, macros) in `data/users.json`. These are
 * live files, so run this while Helix is stopped:
 *
 *   node admin.js list
 *   node admin.js owner Julius
 *   node admin.js delete preview --yes
 *   node admin.js revoke-owner Julius
 *   node admin.js revoke-keys --except 1922-0B15-07C2-C092 --dry-run
 *   node admin.js revoke-keys --except 1922-0B15-07C2-C092 --yes
 *
 * `owner` adds the account's dashboard identity to EXTRA_OWNER_IDS in config.js.
 * The identity is the linked Discord id when the login is bound, otherwise its
 * synthetic `web-...` id. Nothing else about the account changes, so its linked
 * Minecraft accounts stay exactly where they are.
 *
 * `delete` removes the login, its sessions and its remembered devices. A login
 * that still uses its own `web-...` identity also loses its dashboard data; a
 * login bound to a Discord id keeps that id's data unless `--purge` is passed.
 *
 * HELIX_CONFIG can point at a different config file (used by the tests).
 */

const fs = require('fs')
const path = require('path')

const ROOT = __dirname
const CONFIG_PATH = path.resolve(process.env.HELIX_CONFIG || path.join(ROOT, 'config.js'))

function fail(message) {
  console.error(`\n${message}\n`)
  process.exit(1)
}

let config
try {
  config = require(CONFIG_PATH)
} catch (error) {
  fail(`Could not load ${CONFIG_PATH}: ${error.message}`)
}

const { WebAccounts } = require('./web/accounts')
const { SessionStore } = require('./web/sessions')
const { Store } = require('./store')

const argv = process.argv.slice(2)
const command = String(argv[0] || 'list').toLowerCase()
const flags = new Set(argv.filter((value) => value.startsWith('--') && !value.includes('=')))
const words = argv.slice(1).filter((value) => !value.startsWith('--'))

/** Value of `--name value` or `--name=value`, or null. */
function optionValue(name) {
  const inline = argv.find((value) => value.startsWith(`${name}=`))
  if (inline) return inline.slice(name.length + 1)
  const index = argv.indexOf(name)
  if (index >= 0 && index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
    return argv[index + 1]
  }
  return null
}

function currentOwnerIds() {
  const ids = new Set()
  if (config.OWNER_ID) ids.add(String(config.OWNER_ID))
  for (const id of config.EXTRA_OWNER_IDS || []) {
    if (id) ids.add(String(id))
  }
  return ids
}

function accountsDb() {
  return new WebAccounts({ file: config.WEB_ACCOUNTS_FILE })
}

function sessionsDb() {
  return new SessionStore({
    file: config.WEB_SESSIONS_FILE,
    ttlMs: config.WEB_SESSION_MS,
    deviceTtlMs: config.WEB_DEVICE_MS,
  })
}

function dataStore() {
  return new Store({ file: config.USERS_FILE, config })
}

function identityOf(account) {
  return account.linkedId ? String(account.linkedId) : String(account.id)
}

function knownUsernames(db) {
  const names = db.list().map((account) => account.username)
  return names.length ? names.join(', ') : 'none'
}

function readConfig() {
  try {
    return fs.readFileSync(CONFIG_PATH, 'utf8')
  } catch (error) {
    fail(`Could not read ${CONFIG_PATH}: ${error.message}`)
  }
}

function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

function parseIds(inner) {
  const ids = []
  const pattern = /(['"])((?:\\.|(?!\1).)*)\1/g
  let match
  while ((match = pattern.exec(inner))) ids.push(match[2])
  return ids
}

function renderIds(ids) {
  return ids
    .map((id) => `'${String(id).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
    .join(', ')
}

/**
 * Add or remove one id in EXTRA_OWNER_IDS.
 * @returns {'changed'|'present'|'absent'|'no-section'}
 */
function updateExtraOwners(identity, mode) {
  const source = readConfig()
  const section = /(\bEXTRA_OWNER_IDS\s*:\s*\[)([\s\S]*?)(\])/
  const match = section.exec(source)
  let next = null

  if (match) {
    const ids = parseIds(match[2])
    const has = ids.includes(String(identity))
    if (mode === 'add' && has) return 'present'
    if (mode === 'remove' && !has) return 'absent'
    const updated =
      mode === 'add'
        ? [...ids, String(identity)]
        : ids.filter((id) => id !== String(identity))
    next =
      source.slice(0, match.index) +
      match[1] +
      renderIds(updated) +
      match[3] +
      source.slice(match.index + match[0].length)
  } else if (mode === 'add') {
    // A config from before extra owners existed: add the option after OWNER_ID.
    const owner = /^([ \t]*)OWNER_ID\s*:.*$/m.exec(source)
    if (!owner) return 'no-section'
    const insert = `${owner[0]}\n${owner[1]}EXTRA_OWNER_IDS: [${renderIds([identity])}],`
    next = source.slice(0, owner.index) + insert + source.slice(owner.index + owner[0].length)
  } else {
    return 'absent'
  }

  fs.writeFileSync(`${CONFIG_PATH}.bak-${Date.now()}`, source)
  atomicWrite(CONFIG_PATH, next)
  return 'changed'
}

function grantOwner(identity) {
  if (currentOwnerIds().has(String(identity))) return 'present'
  return updateExtraOwners(identity, 'add')
}

function revokeOwner(identity) {
  if (String(identity) === String(config.OWNER_ID || '')) return 'primary'
  return updateExtraOwners(identity, 'remove')
}

function printAccounts() {
  const db = accountsDb()
  const accounts = db.list().sort((a, b) => a.username.localeCompare(b.username))
  if (!accounts.length) {
    console.log(`No website accounts in ${config.WEB_ACCOUNTS_FILE}.`)
    return
  }
  const owners = currentOwnerIds()
  console.log(`Website accounts in ${config.WEB_ACCOUNTS_FILE}:\n`)
  for (const account of accounts) {
    const identity = identityOf(account)
    const badges = []
    if (account.linkedId) badges.push(`linked from ${account.id}`)
    if (owners.has(identity)) badges.push('owner')
    console.log(
      `  ${account.username.padEnd(24)} ${identity}${badges.length ? `  (${badges.join(', ')})` : ''}`
    )
  }
  console.log('')
}

function findAccount(db, username) {
  const account = db.find(username)
  if (!account) {
    fail(`No website account named "${username}". Known accounts: ${knownUsernames(db)}`)
  }
  return account
}

function ownerCommand() {
  if (!words[0]) fail('Usage: node admin.js owner <username>')
  const db = accountsDb()
  const account = findAccount(db, words[0])
  const identity = identityOf(account)
  const result = grantOwner(identity)

  if (result === 'present') {
    console.log(`"${account.username}" (${identity}) already has owner access.`)
    return
  }
  if (result === 'no-section') {
    fail(
      `Could not find EXTRA_OWNER_IDS or OWNER_ID in ${CONFIG_PATH}.\n` +
        'Add this line to config.js next to OWNER_ID and run the command again:\n' +
        "  EXTRA_OWNER_IDS: [],"
    )
  }
  if (result !== 'changed') {
    fail(`Could not update EXTRA_OWNER_IDS in ${CONFIG_PATH}.`)
  }

  console.log(`Granted owner access to "${account.username}" (${identity}).`)
  console.log(`Updated ${CONFIG_PATH} (a .bak copy was written next to it).`)
  console.log('Restart Helix for the new access level to take effect.')
  if (account.linkedId) {
    console.log(
      'The login is bound to a Discord id, so that Discord id is the one that becomes an owner.'
    )
  }
}

function deleteCommand() {
  if (!words[0]) fail('Usage: node admin.js delete <username> --yes [--purge]')
  const db = accountsDb()
  const account = findAccount(db, words[0])
  const identity = identityOf(account)
  const bound = !!account.linkedId
  const purge = flags.has('--purge')

  if (!flags.has('--yes')) {
    fail(
      `Refusing to delete "${account.username}" (${identity}) without --yes.\n` +
        `Run: node admin.js delete ${account.username} --yes` +
        (bound ? '\nIts Dashboard data is kept because the login is bound to a Discord id.' : '')
    )
  }

  db.remove(account)
  const sessionsRemoved = sessionsDb().purgeUser(identity)

  let dataRemoved = false
  if (!bound || purge) {
    const store = dataStore()
    if (store.data.users && store.data.users[identity]) {
      delete store.data.users[identity]
      store.save()
      dataRemoved = true
    }
  }

  const ownerResult = revokeOwner(identity)
  const ownerRemoved = ownerResult === 'changed'

  console.log(`Deleted website login "${account.username}".`)
  console.log(`  identity:           ${identity}`)
  console.log(`  sessions/devices:   ${sessionsRemoved} removed`)
  console.log(`  dashboard data:     ${dataRemoved ? 'removed' : bound && !purge ? 'kept (Discord id)' : 'none'}`)
  if (ownerRemoved) {
    console.log(`  owner grant:        removed from ${CONFIG_PATH}`)
  } else if (ownerResult === 'primary') {
    console.log('  owner grant:        kept (this is the primary OWNER_ID)')
  }
  if (config.WEB_ACCOUNTS_FILE && !fs.existsSync(config.WEB_ACCOUNTS_FILE)) {
    console.log(`  note:               ${config.WEB_ACCOUNTS_FILE} no longer exists`)
  }
  console.log('\nStart Helix again when you are ready.')
}

function revokeCommand() {
  if (!words[0]) fail('Usage: node admin.js revoke-owner <username>')
  const db = accountsDb()
  const account = findAccount(db, words[0])
  const identity = identityOf(account)
  const result = revokeOwner(identity)

  if (result === 'primary') {
    fail(
      `"${account.username}" resolves to OWNER_ID (${identity}). That is the main owner and ` +
        'cannot be removed here; change OWNER_ID in config.js instead.'
    )
  }
  if (result === 'absent') {
    console.log(`"${account.username}" (${identity}) is not an extra owner. Nothing to change.`)
    return
  }
  if (result !== 'changed') fail(`Could not update EXTRA_OWNER_IDS in ${CONFIG_PATH}.`)

  console.log(`Removed owner access from "${account.username}" (${identity}).`)
  console.log('Restart Helix for the change to take effect.')
}

function revokeKeysCommand() {
  const exceptRaw = optionValue('--except')
  const dryRun = flags.has('--dry-run')
  if (!exceptRaw) {
    fail(
      'Usage: node admin.js revoke-keys --except <code> [--dry-run] [--yes]\n' +
        'The except code is required so a typo can never revoke every key.'
    )
  }
  if (!dryRun && !flags.has('--yes')) {
    fail(
      `Refusing to revoke every key except ${exceptRaw} without --yes.\n` +
        `Preview first: node admin.js revoke-keys --except ${exceptRaw} --dry-run`
    )
  }

  const store = dataStore()
  const kept = store.key(exceptRaw)
  if (!kept) fail(`No key matches "${exceptRaw}". Nothing was changed.`)

  const result = store.revokeKeysExcept(kept.code, { dryRun })
  console.log(
    `${dryRun ? 'Would revoke' : 'Revoked'} ${result.revoked.length} key(s), keeping ${result.kept.code}.`
  )
  if (result.alreadyRevoked.length) {
    console.log(`  already revoked:    ${result.alreadyRevoked.length}`)
  }
  console.log(
    `  access removed:     ${result.affected.length} account(s)` +
      (result.affected.length ? ` (${result.affected.join(', ')})` : '')
  )
  if (dryRun) {
    console.log(`\nNothing was written. Re-run with --yes to apply it.`)
    return
  }

  store.flush()
  console.log('\nStop Helix while you run this, then start it again. Revoked grants')
  console.log('are gone from users.json and existing website sessions end on the')
  console.log('next request. Any account left without access had its slots stopped.')
}

function help() {
  return `Usage:
  node admin.js list
  node admin.js owner <username>
  node admin.js delete <username> --yes [--purge]
  node admin.js revoke-owner <username>
  node admin.js revoke-keys --except <code> [--dry-run] [--yes]

Stop Helix before deleting, changing an account or revoking keys: the bot keeps
these files in memory and would overwrite them on its next save.`
}

function printHelp() {
  console.log(help())
}

if (command === 'list') printAccounts()
else if (command === 'owner' || command === 'grant-owner') ownerCommand()
else if (command === 'delete' || command === 'delete-account') deleteCommand()
else if (command === 'revoke-owner' || command === 'revoke') revokeCommand()
else if (command === 'revoke-keys' || command === 'revokeall') revokeKeysCommand()
else if (command === 'help' || command === '--help' || command === '-h') printHelp()
else fail(`Unknown command "${command}".\n\n${help()}`)
