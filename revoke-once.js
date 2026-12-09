'use strict'

/**
 * One-time license cleanup for the live deployment.
 *
 * The owner can only deploy through the dev portal (ZIP -> Orange Pi), not run
 * `admin.js` on the box. This runs once at startup: every key except the
 * exception is revoked and its grants are removed. A marker file next to
 * `users.json` records that the job is done, so keys created later are never
 * touched and a normal restart is a no-op.
 *
 * The exception key must exist. If it does not, nothing is changed and the job
 * retries on the next start instead of revoking everything.
 */

const fs = require('fs')
const path = require('path')

const EXCEPT_CODE = '1922-0B15-07C2-C092'

function markerPath(config) {
  const dataDir = path.dirname(config.USERS_FILE)
  return path.join(dataDir, `.revoke-all-except-${EXCEPT_CODE}.done`)
}

/**
 * @param {{store: import('./store').Store, config: object}} options
 * @returns {{skipped?: string, revoked?: string[], affected?: string[], error?: string}}
 */
function runOneTimeRevoke({ store, config }) {
  const marker = markerPath(config)
  if (fs.existsSync(marker)) return { skipped: 'already-done' }

  if (!store.key(EXCEPT_CODE)) {
    console.error(
      `[revoke-once] ${EXCEPT_CODE} is not in ${config.USERS_FILE}; no key was revoked`
    )
    return { skipped: 'missing-exception' }
  }

  try {
    const result = store.revokeKeysExcept(EXCEPT_CODE)
    // revokeKeysExcept uses the debounced save; force the file out before the
    // marker exists so a crash cannot leave "done" without the revoke on disk.
    store.flush()

    const report = {
      at: new Date().toISOString(),
      except: EXCEPT_CODE,
      revoked: result.revoked,
      alreadyRevoked: result.alreadyRevoked,
      affected: result.affected,
    }
    fs.writeFileSync(marker, `${JSON.stringify(report, null, 2)}\n`)

    console.log(
      `[revoke-once] kept ${EXCEPT_CODE}; revoked ${result.revoked.length} key(s), ` +
        `${result.affected.length} account(s) lost access`
    )
    return result
  } catch (err) {
    console.error(`[revoke-once] failed, nothing else changed: ${err.message}`)
    return { error: err.message }
  }
}

module.exports = { runOneTimeRevoke, markerPath, EXCEPT_CODE }
