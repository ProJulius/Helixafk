'use strict'

/**
 * The per-account row menu must let the user unlink / delete an account.
 * The owner asked to drop the "Create Bedrock account" item entirely.
 */

const fs = require('fs')
const path = require('path')

let pass = 0
let fail = 0
const check = (name, got, expected) => {
  const ok = got === expected
  if (ok) pass++
  else fail++
  let line = (ok ? 'PASS' : 'FAIL') + '  ' + name
  if (!ok) line += '\n        got ' + JSON.stringify(got) + ', expected ' + JSON.stringify(expected)
  console.log(line)
}

const source = fs.readFileSync(path.join(__dirname, 'web', 'public', 'assets', 'dashboard.js'), 'utf8')
const menu = source.slice(source.indexOf('function rowMenu('), source.indexOf('function overviewRow('))

check('the menu is found', menu.length > 0, true)
check('no bedrock item is rendered', /data-row-bedrock/.test(menu), false)
check('no bedrock label is rendered', /Create Bedrock/i.test(source), false)
check('the unlink item is rendered', /data-row-unlink/.test(menu), true)
check('the unlink item is the destructive one', /class="row-menu-item is-danger" type="button" data-row-unlink=/.test(menu), true)
check('the unlink item says Unlink account', /data-row-unlink="\$\{esc\(account\.authKey\)\}">Unlink account</.test(menu), true)
check('the bedrock request handler is gone', /data-row-bedrock/.test(source), false)
check('the createBedrock helper is gone', /function createBedrock/.test(source), false)
check('the delete route is still called by askUnlink', /method: 'DELETE'/.test(source), true)

console.log('\n' + pass + ' passed, ' + fail + ' failed')
process.exit(fail ? 1 : 0)
