'use strict'

/**
 * The deploy-only cleanup that revokes every key except the kept license at
 * startup. It must be idempotent: a normal restart, or any key created after
 * the first run, must never be revoked by it.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const base = require('./config')
const { Store } = require('./store')
const { runOneTimeRevoke, markerPath, EXCEPT_CODE } = require('./revoke-once')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const OWNER = '1280146743236890769'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-revoke-once-'))

function fresh(name) {
  const folder = path.join(dir, name.replace(/\.json$/, ''))
  fs.mkdirSync(folder, { recursive: true })
  const file = path.join(folder, 'users.json')
  const config = { ...base, USERS_FILE: file }
  return { file, config, store: new Store({ file, config }) }
}

;(async () => {
  console.log('--- one-time bulk revoke ---')
  {
    const { config, store } = fresh('users.json')
    const keep = store.createKey({ by: OWNER, code: EXCEPT_CODE, plan: 'business' })
    const dropOne = store.createKey({ by: OWNER, code: 'AAAA-BBBB-CCCC-DDDD', plan: 'standard' })
    const dropTwo = store.createKey({ by: OWNER, code: 'EEEE-FFFF-1111-2222', plan: 'pro' })
    store.claimKey(keep.code, 'user-keep')
    store.claimKey(dropOne.code, 'user-one')
    store.claimKey(dropTwo.code, 'user-two')
    store.flush()

    check('the marker starts absent', fs.existsSync(markerPath(config)) === false)
    const result = runOneTimeRevoke({ store, config })

    check('the kept key survives', store.key(EXCEPT_CODE).revoked === false)
    check(
      'every other key is revoked',
      store.key(dropOne.code).revoked === true && store.key(dropTwo.code).revoked === true
    )
    check('the result names the revoked keys', result.revoked.length === 2, JSON.stringify(result))
    check('the result names the affected accounts', result.affected.includes('user-one'))
    check('the revoked customer lost access', store.accessView('user-one').whitelist.active === false)
    check('the kept customer keeps access', store.accessView('user-keep').whitelist.active === true)
    check('a marker records the run', fs.existsSync(markerPath(config)))

    const reloaded = new Store({ file: config.USERS_FILE, config })
    check('the revoke reached disk', reloaded.accessView('user-one').whitelist.active === false)

    const later = store.createKey({ by: OWNER, code: 'LLLL-LLLL-LLLL-LLLL', plan: 'standard' })
    const second = runOneTimeRevoke({ store, config })
    check('a second start is a no-op', second.skipped === 'already-done', JSON.stringify(second))
    check('a key created later is never revoked', store.key(later.code).revoked === false)
  }

  console.log('\n--- missing exception is safe ---')
  {
    const { config, store } = fresh('missing.json')
    const other = store.createKey({ by: OWNER, code: 'AAAA-BBBB-CCCC-DDDD', plan: 'standard' })
    store.claimKey(other.code, 'user-other')
    store.flush()

    const result = runOneTimeRevoke({ store, config })
    check('a missing exception skips the job', result.skipped === 'missing-exception')
    check('nothing is revoked', store.key(other.code).revoked === false)
    check('access is untouched', store.accessView('user-other').whitelist.active === true)
    check('no done marker is written', fs.existsSync(markerPath(config)) === false)
  }

  fs.rmSync(dir, { recursive: true, force: true })
  console.log(`\n${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
})().catch((err) => {
  console.error('suite crashed:', err)
  process.exit(1)
})
