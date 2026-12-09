'use strict'

/**
 * Maintenance CLI regression suite.
 *
 * Covers the two account operations an owner actually needs on a live install:
 * removing a website login (plus its sessions and remembered devices) and
 * granting owner access to an existing login without moving its data.
 *
 * Everything runs against a temporary data folder and a temporary config file.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const { WebAccounts } = require('./web/accounts')
const { SessionStore } = require('./web/sessions')
const { Store } = require('./store')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-admin-'))
const DATA = path.join(ROOT, 'data')
fs.mkdirSync(DATA, { recursive: true })

const CONFIG_FILE = path.join(ROOT, 'config.js')
fs.writeFileSync(
  CONFIG_FILE,
  `'use strict'
const path = require('path')
module.exports = {
  OWNER_ID: 'owner-1',
  EXTRA_OWNER_IDS: [],
  DATA_DIR: path.join(__dirname, 'data'),
  USERS_FILE: path.join(__dirname, 'data', 'users.json'),
  WEB_ACCOUNTS_FILE: path.join(__dirname, 'data', 'web-accounts.json'),
  WEB_SESSIONS_FILE: path.join(__dirname, 'data', 'web-sessions.json'),
  MC_HOST: 'example.net',
  MC_PORT: 25565,
  MC_VERSION: '1.21.11',
  BALANCE_COMMAND: '/bal',
  MAX_ACCOUNTS_PER_USER: 50,
  DEFAULT_ACCOUNTS_PER_USER: 1,
  DEFAULT_WHITELIST_MS: 7 * 24 * 60 * 60 * 1000,
  MAX_ACCESS_MS: 365 * 24 * 60 * 60 * 1000,
}
`
)

const config = require(CONFIG_FILE)

function run(...args) {
  return spawnSync(process.execPath, [path.join(__dirname, 'admin.js'), ...args], {
    cwd: __dirname,
    env: { ...process.env, HELIX_CONFIG: CONFIG_FILE },
    encoding: 'utf8',
  })
}

function main() {
  const accounts = new WebAccounts({ file: config.WEB_ACCOUNTS_FILE })
  const preview = accounts.register('preview', 'preview1234')
  const julius = accounts.register('julius', 'julius1234')
  check('test setup creates both logins', preview.ok === true && julius.ok === true)

  const store = new Store({ file: config.USERS_FILE, config })
  store.addAccount(preview.account.id, store.nextAuthKey(preview.account.id), {
    username: 'PreviewMiner',
    uuid: 'uuid-preview',
  })
  store.addAccount(julius.account.id, store.nextAuthKey(julius.account.id), {
    username: 'YourGoatShadow',
    uuid: 'uuid-julius',
  })
  const keepKey = store.createKey({
    by: 'owner-1',
    code: 'KEEP-KEEP-KEEP',
    plan: 'business',
    accounts: 3,
  })
  const dropKey = store.createKey({ by: 'owner-1', code: 'DROP-DROP-DROP', plan: 'standard' })
  const otherKey = store.createKey({ by: 'owner-1', code: 'OTHR-OTHR-OTHR', plan: 'pro' })
  store.claimKey(dropKey.code, julius.account.id)
  store.claimKey(otherKey.code, julius.account.id)
  store.save()

  const sessions = new SessionStore({ file: config.WEB_SESSIONS_FILE })
  sessions.create(preview.account.id, {})
  sessions.create(julius.account.id, {})
  sessions.rememberDevice('device-preview', {
    discordId: preview.account.id,
    fingerprint: 'preview-browser',
  })

  console.log('\n--- list ---')
  {
    const result = run('list')
    check('list exits cleanly', result.status === 0, result.stderr)
    check('list shows preview', /\bpreview\b/.test(result.stdout))
    check('list shows julius', /\bjulius\b/.test(result.stdout))
  }

  console.log('\n--- delete a login ---')
  {
    const refused = run('delete', 'preview')
    check('delete needs --yes', refused.status !== 0)
    check(
      'a refused delete changes nothing',
      new WebAccounts({ file: config.WEB_ACCOUNTS_FILE }).find('preview') !== null
    )

    const deleted = run('delete', 'preview', '--yes')
    check('delete exits cleanly', deleted.status === 0, deleted.stderr)
    check('the login is gone', new WebAccounts({ file: config.WEB_ACCOUNTS_FILE }).find('preview') === null)
    check(
      'its sessions and devices are gone',
      new SessionStore({ file: config.WEB_SESSIONS_FILE }).purgeUser(preview.account.id) === 0
    )
    const after = new Store({ file: config.USERS_FILE, config })
    check('its dashboard data is gone', !after.data.users[preview.account.id])
    check('another login keeps its data', !!after.data.users[julius.account.id])
  }

  console.log('\n--- grant owner ---')
  {
    const granted = run('owner', 'julius')
    check('owner exits cleanly', granted.status === 0, granted.stderr)
    const text = fs.readFileSync(CONFIG_FILE, 'utf8')
    check(
      'the identity is added to EXTRA_OWNER_IDS',
      text.includes(`EXTRA_OWNER_IDS: ['${julius.account.id}']`),
      text
    )
    check(
      'a config backup is written',
      fs.readdirSync(ROOT).some((name) => name.startsWith('config.js.bak-'))
    )
    const again = run('owner', 'julius')
    check('granting twice is harmless', again.status === 0 && /already/.test(again.stdout))
    const listed = run('list')
    check('list marks the login as owner', /julius\s+\S+\s+\(owner\)/.test(listed.stdout), listed.stdout)
  }

  console.log('\n--- revoke owner ---')
  {
    const revoked = run('revoke-owner', 'julius')
    check('revoke exits cleanly', revoked.status === 0, revoked.stderr)
    const text = fs.readFileSync(CONFIG_FILE, 'utf8')
    check('the extra owner list is empty again', /EXTRA_OWNER_IDS:\s*\[\s*\]/.test(text), text)
  }

  console.log('\n--- revoke every key except one ---')
  {
    const refused = run('revoke-keys', '--except', keepKey.code)
    check('revoke-keys needs --yes', refused.status !== 0)

    const typo = run('revoke-keys', '--except', 'AAAA-BBBB-ZZZZ', '--yes')
    check('an unknown exception is refused', typo.status !== 0)
    check(
      'a refused run changes nothing',
      new Store({ file: config.USERS_FILE, config }).key(dropKey.code).revoked === false
    )

    const dry = run('revoke-keys', '--except', keepKey.code, '--dry-run')
    check('the dry run exits cleanly', dry.status === 0, dry.stderr)
    check('the dry run says what it would do', /Would revoke/.test(dry.stdout), dry.stdout)
    check(
      'the dry run writes nothing',
      new Store({ file: config.USERS_FILE, config }).key(dropKey.code).revoked === false
    )

    const applied = run('revoke-keys', '--except', keepKey.code, '--yes')
    check('the bulk revoke exits cleanly', applied.status === 0, applied.stderr)
    const after = new Store({ file: config.USERS_FILE, config })
    check('the exception is kept', after.key(keepKey.code).revoked === false)
    check(
      'every other key is revoked',
      after.key(dropKey.code).revoked === true && after.key(otherKey.code).revoked === true
    )
    check(
      'the claimed access is gone',
      after.accessView(julius.account.id).whitelist.active === false
    )
  }

  fs.rmSync(ROOT, { recursive: true, force: true })
  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
}

try {
  main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
