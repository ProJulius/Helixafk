'use strict'

/**
 * Website owner access shipped with a deploy: `owners.js` turns the configured
 * usernames into the same identities `admin.js owner <username>` would add to
 * `config.EXTRA_OWNER_IDS`.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const config = require('./config')
const { WebAccounts } = require('./web/accounts')
const { resolveOwnerIds, EXTRA_USERNAMES } = require('./owners')
const { SlotManager } = require('./slots')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-owners-'))
const accountsFile = path.join(dir, 'web-accounts.json')

;(async () => {
  console.log('--- owners.js ---')
  {
    check('Julius is configured', EXTRA_USERNAMES.includes('Julius'))

    const db = new WebAccounts({ file: accountsFile })
    const created = db.register('Julius', 'longenough1')
    check('the test login is created', created.ok === true, JSON.stringify(created))

    const ids = resolveOwnerIds({
      config: { OWNER_ID: 'owner-id', EXTRA_OWNER_IDS: ['extra-id'] },
      accounts: db,
    })
    check('the primary owner stays', ids.has('owner-id'))
    check('the configured extra owner stays', ids.has('extra-id'))
    check('the Julius login is an owner', ids.has(created.account.id), [...ids].join(', '))
    check('an unrelated identity is not an owner', ids.has('someone-else') === false)

    const bound = db.bind(created.account.id, 'discord-julius')
    check('the login can bind to Discord', !!bound && bound.linkedId === 'discord-julius')
    const boundIds = resolveOwnerIds({
      config: { OWNER_ID: 'owner-id' },
      accounts: new WebAccounts({ file: accountsFile }),
    })
    check('a bound Julius uses the Discord id', boundIds.has('discord-julius'))
    check('the old web id is not kept as owner', boundIds.has(created.account.id) === false)
  }

  console.log('\n--- missing accounts file ---')
  {
    const ids = resolveOwnerIds({
      config: { OWNER_ID: 'owner-id', EXTRA_OWNER_IDS: [] },
      accounts: new WebAccounts({ file: path.join(dir, 'nope.json') }),
    })
    check('only the primary owner remains', ids.size === 1 && ids.has('owner-id'))
    const noAccounts = resolveOwnerIds({ config: { OWNER_ID: 'owner-id' }, accounts: null })
    check('a null accounts db is safe', noAccounts.size === 1 && noAccounts.has('owner-id'))
  }

  console.log('\n--- SlotManager uses it ---')
  {
    const slots = new SlotManager({
      config: { ...config, OWNER_ID: 'owner-id', EXTRA_OWNER_IDS: [], WEB_ACCOUNTS_FILE: accountsFile },
      store: {},
    })
    check('the primary owner is an owner', slots.isOwner('owner-id') === true)
    check('Julius is an owner by website login', slots.isOwner('discord-julius') === true)
    check('a normal user is not an owner', slots.isOwner('user-1') === false)
  }

  fs.rmSync(dir, { recursive: true, force: true })
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
