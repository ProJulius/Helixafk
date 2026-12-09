'use strict'

/**
 * Website session storage. A revoked key must not only invalidate the cookie it
 * was signed in with; it must also forget every remembered browser that could
 * mint a new session from the same key.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const { SessionStore } = require('./web/sessions')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'helix-sessions-'))
const file = path.join(dir, 'sessions.json')
const now = Date.now()

{
  console.log('--- sessions by key ---')
  const store = new SessionStore({ file, now: () => now })
  const first = store.create('user-1', { keyCode: 'AAAA-BBBB-CCCC-DDDD', fingerprint: 'phone-1' })
  const second = store.create('user-2', { keyCode: 'EEEE-FFFF-1111-2222', fingerprint: 'phone-2' })
  store.rememberDevice('device-1', {
    discordId: 'user-1',
    keyCode: 'AAAA-BBBB-CCCC-DDDD',
    fingerprint: 'phone-1',
  })
  store.rememberDevice('device-2', {
    discordId: 'user-2',
    keyCode: 'EEEE-FFFF-1111-2222',
    fingerprint: 'phone-2',
  })

  check('both sessions exist', !!store.get(first.token) && !!store.get(second.token))
  check('both remembered browsers exist', !!store.device('device-1') && !!store.device('device-2'))

  const removed = store.destroyForKey('AAAA-BBBB-CCCC-DDDD')
  check('the revoked key removes its session and device', removed === 2, String(removed))
  check('the revoked session is gone', store.get(first.token) === null)
  check('the revoked remembered browser is gone', store.device('device-1') === null)
  check('the other session survives', !!store.get(second.token))
  check('the other remembered browser survives', !!store.device('device-2'))
  check('an empty code is a no-op', store.destroyForKey('') === 0)

  const reloaded = new SessionStore({ file, now: () => now })
  check('the removal reached disk', reloaded.get(first.token) === null && !!reloaded.get(second.token))
}

fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
