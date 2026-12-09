'use strict'

/**
 * Extra owner identities shipped with the code.
 *
 * The live deployment can only be updated through the dev portal ZIP, and the
 * portal deliberately never copies `config.js`. Keeping the extra owners here
 * lets a normal deploy grant the same dashboard owner access as
 * `admin.js owner <username>` without touching the live config.
 *
 * A username is resolved through `data/web-accounts.json`: the owner identity
 * is the linked Discord id when the login is bound, otherwise its `web-...` id.
 */

const EXTRA_IDS = []

/** Website logins that should be treated as the owner. */
const EXTRA_USERNAMES = ['Julius']

/**
 * @param {{config: object, accounts?: {find: Function, identityOf: Function}|null}} options
 * @returns {Set<string>}
 */
function resolveOwnerIds({ config, accounts }) {
  const ids = new Set()
  if (config.OWNER_ID) ids.add(String(config.OWNER_ID))
  for (const id of config.EXTRA_OWNER_IDS || []) {
    if (id) ids.add(String(id))
  }
  for (const id of EXTRA_IDS) {
    if (id) ids.add(String(id))
  }
  if (accounts) {
    for (const username of EXTRA_USERNAMES) {
      const account = accounts.find(username)
      if (account) ids.add(String(accounts.identityOf(account)))
    }
  }
  return ids
}

module.exports = { EXTRA_IDS, EXTRA_USERNAMES, resolveOwnerIds }
