'use strict'

/**
 * linking and unlinking minecraft accounts, shared by /auth and the panel.
 *
 * per-user rules:
 *  - the whitelist entry says how many accounts a user may link
 *  - the bot as a whole may hold MAX_ACCOUNTS linked accounts
 *  - signing in again with an account that is already linked refreshes it
 *    instead of adding a duplicate
 */

const config = require('./config')
const authModule = require('./auth')

/**
 * what a user has and what they may still add.
 * @returns {{access: object, linked: object[], allowed: number, remaining: number,
 *            full: boolean, botFull: boolean}}
 */
function linkState(store, slots, userId) {
  const access = slots.access(userId)
  const linked = store.accounts(userId)
  // A Bedrock sub-account shares its parent's Microsoft sign-in, so only the
  // root accounts consume the plan's account allowance.
  const roots =
    typeof store.rootAccounts === 'function'
      ? store.rootAccounts(userId)
      : linked.filter((account) => !account.parentAuthKey)
  const allowed = access.allowed || 0
  const remaining = Math.max(0, allowed - roots.length)

  return {
    access,
    linked,
    roots,
    allowed,
    remaining,
    full: !access.ok || roots.length >= allowed,
    botFull: store.totalAccounts() >= (Number(config.MAX_ACCOUNTS) || 100),
  }
}

/**
 * Drop the token cache for a link attempt that will not become an account.
 * Without this the next attempt reuses those tokens (prismarine-auth would not
 * ask for a device code again) and silently signs in the same account.
 */
function dropCache(auth, key) {
  try {
    if (auth && typeof auth.clearCache === 'function') auth.clearCache(key)
  } catch (_) { /* nothing cached */ }
}

/**
 * Run a microsoft sign-in and attach the resulting account to the user.
 *
 * @param {object} options
 * @param {object} options.store
 * @param {object} options.slots
 * @param {string} options.userId
 * @param {function} [options.onCode]  device code callback
 * @param {boolean}  [options.forceRefresh]
 * @param {function} [options.isCancelled] true when the caller gave up
 * @param {object}   [options.auth]    defaults to ./auth (tests swap it)
 * @param {string}   [options.reAuthKey] refresh this existing account instead of adding one
 * @param {string}   [options.expectedUsername] account the user meant to sign in again
 * @returns {Promise<{ok: boolean, reason?: string, account?: object, added?: boolean,
 *                    profile?: object, allowed?: number, cancelled?: boolean}>}
 */
async function linkAccount(options) {
  const {
    store,
    slots,
    userId,
    onCode,
    forceRefresh = false,
    isCancelled,
    auth = authModule,
  } = options

  const state = linkState(store, slots, userId)
  if (!state.access.ok) return { ok: false, reason: state.access.reason }

  /**
   * Re-authenticate one existing account.
   *
   * The dashboard shows "Sign in again" when an account's Microsoft token has
   * expired. That is not a new link: it must work even when the account limit
   * is already full, and it must replace the tokens under a fresh key. A normal
   * link signs in under a new key and then sees the account already exists; the
   * old implementation kept the old, expired cache because `hasCache()` only
   * checks that a file exists, so the account stayed on "needs auth" forever.
   */
  const reAuthKey = options.reAuthKey ? String(options.reAuthKey) : null
  const reAuthTarget = reAuthKey ? store.account(userId, reAuthKey) : null
  if (reAuthKey && !reAuthTarget) {
    return { ok: false, reason: 'that account is not linked' }
  }
  if (reAuthTarget && reAuthTarget.parentAuthKey) {
    return {
      ok: false,
      reason: 'Sign in again on the Java account that owns this Bedrock account.',
    }
  }

  if (!reAuthTarget) {
    if (state.full) {
      return {
        ok: false,
        reason: `you already have ${state.roots.length} of ${state.allowed} accounts allowed`,
        allowed: state.allowed,
      }
    }
    if (state.botFull) {
      return {
        ok: false,
        reason: `the bot already holds ${config.MAX_ACCOUNTS} linked accounts`,
        allowed: state.allowed,
      }
    }
  }

  const cancelled = () => typeof isCancelled === 'function' && !!isCancelled()

  // The cache key has to exist before we know which account signs in. A re-auth
  // also uses a fresh key first, so signing into the wrong Microsoft account
  // can never overwrite the tokens of the account the user meant to refresh.
  const authKey = store.nextAuthKey(userId)

  // A key can outlive the account it was made for: a duplicate sign-in, a link
  // that hit the account limit, or a previous attempt the user closed. Those
  // tokens belong to an old microsoft account, and prismarine-auth would return
  // them without a device code - which is exactly the "it connects the same
  // account again" bug. Throw them away and ask Microsoft again.
  const staleCache = typeof auth.hasCache === 'function' && auth.hasCache(authKey)

  let profile
  try {
    profile = await auth.authenticate({
      user: authKey,
      forceRefresh: !!forceRefresh || staleCache || !!reAuthTarget,
      onCode,
      openBrowser: false,
    })
  } catch (err) {
    dropCache(auth, authKey)
    throw err
  }

  if (cancelled()) {
    dropCache(auth, authKey)
    return { ok: false, reason: 'the sign-in was cancelled', cancelled: true }
  }

  if (reAuthTarget) {
    const expected = String(options.expectedUsername || reAuthTarget.username || '').trim()
    if (
      expected &&
      String(profile.username || '').toLowerCase() !== expected.toLowerCase()
    ) {
      dropCache(auth, authKey)
      return {
        ok: false,
        reason: `Sign in with ${expected}, the account you are re-authenticating.`,
        profile,
      }
    }

    const oldKey = reAuthTarget.authKey
    const moved =
      oldKey === authKey
        ? reAuthTarget
        : typeof store.rekeyAccount === 'function'
          ? store.rekeyAccount(userId, oldKey, authKey)
          : null
    if (!moved) {
      dropCache(auth, authKey)
      return { ok: false, reason: 'that account could not be refreshed', profile }
    }

    moved.username = profile.username || moved.username
    moved.uuid = profile.uuid || moved.uuid || null
    moved.linkedAt = Date.now()

    const wasRunning = slots
      .sessionsFor(userId)
      .some(
        (session) =>
          session.accountKey === oldKey &&
          (session.desired || session.authFailed || session.wantsOnline?.())
      )
    if (oldKey !== authKey) {
      slots.dropAccount(userId, oldKey, 'signed in again')
      if (wasRunning) slots.startAccount(userId, authKey)
      // The old cache holds the expired tokens. Clearing it means a later
      // start can never fall back to them.
      try {
        auth.clearCache(oldKey)
      } catch (_) {
        /* the old cache was already gone */
      }
    } else if (wasRunning) {
      slots.startAccount(userId, authKey)
    }

    return {
      ok: true,
      account: moved,
      added: false,
      profile,
      allowed: state.allowed,
      reauth: true,
    }
  }

  const existing = store.account(userId, profile.username)

  // refreshing an existing link never counts against the limits
  if (!existing) {
    if (store.totalAccounts() >= (Number(config.MAX_ACCOUNTS) || 100)) {
      dropCache(auth, authKey)
      return {
        ok: false,
        reason: `the bot already holds ${config.MAX_ACCOUNTS} linked accounts`,
        profile,
      }
    }
    const after =
      typeof store.rootAccounts === 'function'
        ? store.rootAccounts(userId).length
        : store.accounts(userId).length
    if (after >= state.allowed) {
      dropCache(auth, authKey)
      return {
        ok: false,
        reason: `you already have ${after} of ${state.allowed} accounts allowed`,
        profile,
      }
    }
  }

  const { account, added } = store.addAccount(userId, authKey, profile)
  let linked = account

  // Signed in as an account that was already linked under a different key.
  if (!added && account.authKey !== authKey) {
    const oldKey = account.authKey
    const oldHasCache = typeof auth.hasCache === 'function' ? auth.hasCache(oldKey) : true
    if (!oldHasCache && typeof store.rekeyAccount === 'function') {
      // The old key lost its Microsoft sign-in (a wiped cache, an earlier
      // failed re-link). The tokens just created are the only working ones, so
      // move the account onto them. Dropping them here is what left accounts
      // stuck asking for a device code on every start.
      const moved = store.rekeyAccount(userId, oldKey, authKey)
      if (moved) {
        linked = moved
        const wasRunning = slots
          .sessionsFor(userId)
          .some((session) => session.accountKey === oldKey && session.desired)
        slots.dropAccount(userId, oldKey, 'signed in again')
        if (wasRunning) slots.startAccount(userId, authKey)
      } else {
        dropCache(auth, authKey)
      }
    } else {
      // its tokens live under that key, so this attempt's cache is just litter
      dropCache(auth, authKey)
    }
  }

  // keep it running if the user already had slots going
  if (added) {
    const anyRunning = slots.sessionsFor(userId).some((session) => session.desired)
    if (anyRunning) slots.startAccount(userId, linked.authKey)
  }

  // a slot that paused on an expired sign-in comes back on its own
  for (const session of slots.sessionsFor(userId)) {
    if (session.authFailed) slots.startAccount(userId, session.accountKey)
  }

  return { ok: true, account: linked, added, profile, allowed: state.allowed }
}

/**
 * Unlink one account: stop its slot, drop the link and delete its tokens.
 * @returns {{ok: boolean, reason?: string, account?: object}}
 */
function unlinkAccount(options) {
  const { store, slots, userId, ref, auth = authModule } = options

  const account = store.account(userId, ref)
  if (!account) return { ok: false, reason: 'that account is not linked' }

  // A parent and its Bedrock child share one Microsoft sign-in, so unlinking
  // the parent stops and removes both.
  const children =
    !account.parentAuthKey && typeof store.bedrockChildren === 'function'
      ? store.bedrockChildren(userId, account.authKey)
      : []

  slots.dropAccount(userId, account.authKey, 'logged out')
  for (const child of children) slots.dropAccount(userId, child.authKey, 'logged out')

  store.removeAccount(userId, account.authKey)

  // Children reuse the parent's token cache, so only a root unlink clears it.
  if (!account.parentAuthKey) {
    try {
      auth.clearCache(account.authKey)
    } catch (_) { /* nothing cached */ }
  }

  return { ok: true, account, children }
}

module.exports = { linkAccount, unlinkAccount, linkState }
