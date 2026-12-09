'use strict'

/**
 * The data behind the dev dashboard page.
 *
 * Kept separate from `web/server.js` so the HTTP routes stay small and this
 * can be unit tested with fake stores.
 */

const { ECONOMICS, HUGO, parseStarMessage } = require('../dev')

const usd = (stars) => Number(stars || 0) * ECONOMICS.usdPerStar

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100
}

function round4(value) {
  return Math.round(Number(value || 0) * 10000) / 10000
}

/** USD needs more places now that one star is $0.00072. */
function round6(value) {
  return Math.round(Number(value || 0) * 1000000) / 1000000
}

/**
 * @param {{store: object, slots: object, egress?: object, stars: object,
 *          userId: string, now?: function}} options
 */
function buildState(options) {
  const { store, slots, egress, stars, userId, cashout } = options
  const now = options.now || Date.now
  const id = String(userId)
  const starView = stars.view(id, now())
  const sessionStartedAt = Math.max(0, Number(starView.sessionStartedAt) || 0)
  const cashoutMain =
    cashout && typeof cashout.mainUsername === 'function' ? cashout.mainUsername(id) : null
  const cashoutRunning =
    cashout && typeof cashout.isRunning === 'function' ? cashout.isRunning(id) : false
  const accounts = []

  for (const account of store.accounts(id) || []) {
    const session = slots.accountSession(id, account.authKey)
    // Read `online` once: `session.state()` consults the same getter, and a
    // teardown between the two calls used to report online + "queued" at once.
    const online = !!(session && session.online)
    const state = session ? (online ? 'online' : session.state()) : 'offline'
    // The row timer follows the earning session, not the TCP lifetime. After a
    // cashout resets the star session, the accounts that stayed online start
    // their visible uptime from zero again.
    const onlineSince = session && session.onlineSince ? Number(session.onlineSince) : 0
    const settings = typeof store.accountSettings === 'function'
      ? store.accountSettings(id, account.authKey)
      : store.settings(id)
    const proxy = account.proxy || {}
    const proxyIndex = Number(proxy.egress)
    const proxyOn =
      proxy.enabled === true && Number.isInteger(proxyIndex) && !!egress && !!egress.entry(proxyIndex)
    const entry = proxyOn ? egress.entry(proxyIndex) : null
 // An account that is already connected can still carry a working proxy
 // after its saved route was reset (for example by a dashboard reload).
 const sessionProxy =
 session && !session.authFailed && session.proxy && (session.proxy.host || session.proxy.port)
 ? session.proxy
 : null
 const routed = proxyOn || !!sessionProxy
    const accountStars = Number(starView.sessionByAccount[account.authKey]) || 0
    const stats = account.stats || {}
    const children =
      !account.parentAuthKey && typeof store.bedrockChildren === 'function'
        ? store.bedrockChildren(id, account.authKey) || []
        : []
    const proxyRunning = !!(
      proxyOn &&
      egress &&
      typeof egress.isRunning === 'function' &&
      egress.isRunning(proxyIndex)
    )
    const proxyProbe =
      proxyOn && egress && egress.exitIps && typeof egress.exitIps.get === 'function'
        ? egress.exitIps.get(proxyIndex)
        : null
    const proxyHealthy = !!(
      proxyRunning && (proxyProbe ? proxyProbe.ok !== false : !!proxy.exitIp)
    )
    accounts.push({
      authKey: account.authKey,
      username: account.username || null,
      label: account.label || null,
      /** the saved /tpa destination, which can never be cashed out itself */
      isMain: !!(
        cashoutMain &&
        (account.username || account.authKey) &&
        String(account.username || account.authKey).toLowerCase() === String(cashoutMain).toLowerCase()
      ),
      edition: settings.edition === 'bedrock' ? 'bedrock' : 'java',
      parentAuthKey: account.parentAuthKey || null,
      bedrockChildKey: children.length ? children[0].authKey : null,
      server: { host: settings.host, port: settings.port, version: settings.version },
      online,
      state,
      desired: !!(session && (session.desired || session.standby)),
      since: onlineSince ? Math.max(onlineSince, sessionStartedAt) : null,
      lastKick: stats.lastKick || null,
      autostart: account.autostart === true,
      /** true when the row needs a fresh Microsoft sign-in, not another start */
      needsAuth: !!(session && session.authFailed),
      /** Current block position, used to tell the AFK area from the hub. */
      position: session && typeof session.position === 'function' ? session.position() : null,
      /** why the slot is in that state, shown under the account name */
      reason: session
        ? session.authFailed || session.misconfigured || session.lastReason || null
        : null,
      proxy: {
        enabled: routed,
        configured: proxyOn,
 live: !!sessionProxy,
 running: proxyRunning || !!sessionProxy,
        healthy: proxyHealthy || (online && routed),
        index: proxyOn ? proxyIndex : null,
        label: proxyOn
 ? `Proxy ${proxyIndex + 1}`
 : sessionProxy
 ? 'Proxy'
 : null,
        port: entry ? entry.port : sessionProxy ? Number(sessionProxy.port) || null : null,
        ip: proxy.exitIp || (entry && entry.exitIp) || (sessionProxy && sessionProxy.host) || null,
      },
      starsToday: accountStars,
      usdToday: round6(usd(accountStars)),
      skelliesToday: round4(accountStars / ECONOMICS.starsPerSkelly),
      /** what this account is making per day while it keeps running */
      usdPerDay: routed ? ECONOMICS.usdPerAccountDay : 0,
    })
  }

  const online = accounts.filter((account) => account.online)
  const proxied = accounts.filter((account) => account.proxy.enabled)
  const starsToday = Number(starView.sessionStars) || 0
  const starsTotal = Number(starView.starsTotal) || 0
  const paying = online.filter((account) => account.proxy.enabled).length

  return {
    ok: true,
    user: { id, name: options.name || null },
    day: starView.day,
    session: {
      startedAt: starView.sessionStartedAt || null,
      active: !!starView.sessionStartedAt,
      lastLine: starView.lastLine || null,
      recent: starView.recent || [],
    },
    economics: { ...ECONOMICS },
    server: { ...HUGO },
    cashout: { mainUsername: cashoutMain || null, running: cashoutRunning },
    history:
      typeof stars.history === 'function'
        ? stars.history(id, 7, now())
        : [{ day: starView.day, stars: starView.starsToday }],
    limits: {
      accounts: Number(store.allowedAccounts ? store.allowedAccounts(id) : 0) || null,
      slotsInUse: typeof slots.onlineCount === 'function' ? slots.onlineCount() : null,
      maxSlots: Number(slots.maxSlots) || null,
    },
    accounts,
    totals: {
      accounts: accounts.length,
      online: online.length,
      proxied: proxied.length,
      /** accounts that are both online and on their own exit right now */
      earning: paying,
      starsToday,
      starsTotal,
      skelliesToday: round4(starsToday / ECONOMICS.starsPerSkelly),
      skelliesTotal: round4(starsTotal / ECONOMICS.starsPerSkelly),
      ingameToday: Math.round(starsToday * ECONOMICS.ingamePerStar),
      ingameTotal: Math.round(starsTotal * ECONOMICS.ingamePerStar),
      usdToday: round6(usd(starsToday)),
      usdTotal: round6(usd(starsTotal)),
      donutToday: Math.round(starsToday * ECONOMICS.donutPerStar),
      donutTotal: Math.round(starsTotal * ECONOMICS.donutPerStar),
      /** what the currently earning accounts make in a full day */
      usdPerDay: round6(paying * ECONOMICS.usdPerAccountDay),
      donutPerDay: Math.round(paying * ECONOMICS.donutPerAccountDay),
      starsPerMinute: paying * ECONOMICS.starsPerMinute,
    },
  }
}

/**
 * Everything a freshly linked dev account needs: Hugo SMP, its own exit, and
 * the account running.
 */
async function prepareAccount(options) {
  const { store, slots, proxies, stars, userId, authKey } = options
  const id = String(userId)
  // Hugo SMP's Java port belongs on the Java account. A Bedrock child shares
  // the sign-in but speaks the Bedrock protocol on 19132, so forcing the Java
  // port on it would make it unreachable.
  const account = typeof store.account === 'function' ? store.account(id, authKey) : null
  const current =
    typeof store.accountSettings === 'function' ? store.accountSettings(id, authKey) : null
  const isBedrock = !!(
    (account && (account.parentAuthKey || account.edition === 'bedrock')) ||
    (current && current.edition === 'bedrock')
  )
  let settings = current
  if (!isBedrock) {
    try {
      settings = store.setAccountSettings(id, authKey, HUGO)
    } catch (err) {
      settings = current
    }
  }
  const proxy = await proxies.ensure(id, authKey)
  let started = false
  let reason = null
  if (proxy.ok) {
    beginSessionIfIdle({ store, slots, stars, userId: id, authKey })
    try {
      const result = slots.startAccount(id, authKey)
      started = !!(result && result.ok)
      if (!started) reason = (result && result.reason) || null
    } catch (err) {
      started = false
      reason = err.message || null
    }
  } else {
    reason = proxy.reason || null
  }
  return { settings, proxy, started, reason }
}

/** true when this account has a session that is running or trying to run. */
function accountRunning(slots, userId, authKey) {
  if (!slots || typeof slots.accountSession !== 'function') return false
  const session = slots.accountSession(String(userId), authKey)
  return !!(session && (session.online || session.connecting || session.desired))
}

/**
 * Start a shard session only when none is active.
 *
 * The session belongs to the farm rather than to one account. Reconnecting or
 * individually starting an account must not wipe the counters, and accounts
 * that are temporarily all offline (kicks, proxy restarts) keep the same
 * session. Only `stopAllAccounts()` ends it.
 *
 * @returns {boolean} true when a new session was started
 */
function beginSessionIfIdle(options) {
  const { store, slots, stars, userId, authKey } = options
  if (!stars) return false
  const id = String(userId)
  const current = typeof stars.sessionOf === 'function' ? stars.sessionOf(id) : null
  if (current && current.startedAt) return false
  if (typeof stars.view === 'function') {
    const view = stars.view(id)
    if (view && view.sessionStartedAt) return false
  }
  if (authKey && accountRunning(slots, id, authKey)) return false
  for (const account of store.accounts(id) || []) {
    if (authKey && account.authKey === authKey) continue
    if (accountRunning(slots, id, account.authKey)) return false
  }
  stars.startSession(id)
  return true
}

/**
 * Start every linked dev account, provision its exit first, and report what
 * happened. A failure on one account must not stop the rest.
 *
 * @returns {Promise<{ok: boolean, started: Array<string>, skipped: Array<object>, reason?: string}>}
 */
async function startAllAccounts(options) {
  const { store, slots, proxies, stars, userId } = options
  const id = String(userId)
  const accounts = store.accounts(id) || []
  const started = []
  const skipped = []
  if (!accounts.length) {
    return { ok: false, started, skipped, reason: 'No accounts are linked.' }
  }
  beginSessionIfIdle({ store, slots, stars, userId: id })
  for (const account of accounts) {
    const label = account.username || account.authKey
    if (accountRunning(slots, id, account.authKey)) {
      skipped.push({ account: label, reason: 'already running' })
      continue
    }
    const prepared = await prepareAccount({
      store,
      slots,
      proxies,
      stars,
      userId: id,
      authKey: account.authKey,
    })
    if (prepared.started) {
      started.push(label)
    } else {
      skipped.push({
        account: label,
        reason: prepared.reason || (prepared.proxy && prepared.proxy.reason) || 'could not start',
      })
    }
  }
  return {
    ok: started.length > 0,
    started,
    skipped,
    reason: started.length ? undefined : skipped[0] && skipped[0].reason,
  }
}

/**
 * Stop every account, clear automatic resume, and end the shard session.
 * This is the only action that resets the session counter.
 *
 * @returns {{ok: boolean, stopped: Array<string>, sessionEnded: boolean}}
 */
function stopAllAccounts(options) {
  const { store, slots, stars, userId } = options
  const id = String(userId)
  const result = slots.stopAll(id) || {}
  for (const account of (store.accounts && store.accounts(id)) || []) {
    if (typeof store.setAccountAutostart === 'function') {
      store.setAccountAutostart(id, account.authKey, false)
    }
  }
  stars.endSession(id)
  return { ok: true, stopped: result.stopped || [], sessionEnded: true }
}

/**
 * Wire the dev-only account behaviour onto the slot events.
 *
 * HugoSMP only pays while the account is in its AFK area. Leaving the area,
 * dying, or being kicked drops that status, and joining again does not restore
 * it: the account has to run `/afk` again after every rejoin. The command is
 * sent a few seconds after `online` so the server has finished the join and is
 * ready to accept chat.
 *
 * A payout line (`[HugoSMP] You received`) is the star ledger, so the totals
 * follow the server instead of a local guess.
 *
 * @param {{slots: object, devAccess: object, devStars: object, store?: object,
 *          afkDelayMs?: number, now?: function, setTimeout?: function,
 *          clearTimeout?: function}} options
 * @returns {{detach: function}}
 */
function attachDevSlots(options) {
  const { slots, devAccess, devStars, store, cashout } = options
  const now = typeof options.now === 'function' ? options.now : Date.now
  const parseMs = (value, fallback) =>
    value === undefined ? fallback : Math.max(0, Number(value) || 0)
  // Seven seconds is enough for the spawn sequence and the server's command
  // registration, but short enough that a reconnect is back in AFK before the
  // next payout tick.
  const delayMs = parseMs(options.afkDelayMs, 7_000)
  const later = options.setTimeout || setTimeout
  const cancelLater = options.clearTimeout || clearTimeout
  if (!slots || typeof slots.on !== 'function') return { detach() {} }

  /** account key -> timestamps; the identity is part of the key. */
  const keyOf = (userId, authKey) => String(userId) + '\u0000' + String(authKey)
  const joinedAt = new Map()
  const afkTimers = new Map()
  /** account key -> bounded look oscillation, so AFK bots never spin */
  const nudgeState = new Map()
  let detached = false

  /**
   * HugoSMP's spawn is around y=74, z=-40; the AFK arenas are elsewhere
   * (x in the thousands, or y=67/68). Used only by the keepalive nudge: at
   * the hub the account is about to be moved, so the extra look/swing is
   * pointless. `/afk` itself is sent after every join, regardless of position.
   */
  const atHubSpawn = (position) => {
    if (!position) return true
    const x = Number(position.x)
    const y = Number(position.y)
    const z = Number(position.z)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return true
    return y >= 70 && Math.abs(x) <= 64 && z >= -96 && z <= 8
  }

  /**
   * Keep an idle AFK connection warm. A proxy/NAT can drop a connection that
   * sends nothing for a while, which the server reports as
   * `disconnect.timeout` from an AFK lobby. A small look/swing every 20s is
   * enough traffic to hold the socket open and is ignored by the AFK area.
   */
  const keepAliveMs = parseMs(options.keepAliveMs, 20_000)
  const repeat = options.setInterval || setInterval
  const cancelRepeat = options.clearInterval || clearInterval

  /** Send `/afk` for one online session. */
  const sendAfk = (userId, authKey) => {
    // Auto cashout owns these accounts until it explicitly puts them back in
    // AFK. A pending join timer (or a reconnect) must not pull a bot out of
    // the shop GUI with a stray `/afk`.
    if (cashout && typeof cashout.holdsAfk === 'function' && cashout.holdsAfk(userId, authKey)) {
      return false
    }
    const session = slots.accountSession(String(userId), authKey)
    if (!session || !session.online) return false
    // Always send it after a join. A kick or disconnect clears the server-side
    // AFK flag, while the saved position can still look like an AFK arena;
    // skipping on position left KrispyCup standing in a normal world and
    // earning nothing. The command is also what re-enters AFK after a rejoin.
    try {
      session.sendChat('/afk')
      if (typeof devStars.note === 'function') {
        devStars.note(userId, authKey, '→ /afk (7s after join)')
      }
      return true
    } catch (_) {
      /* the connection dropped between the check and the send */
      return false
    }
  }

  /**
   * Arm one `/afk` for this join. A second `online` for the same account (a
   * reconnect before the first timer fired) replaces the pending send, so the
   * account gets exactly one command per join.
   */
  const scheduleAfk = (userId, authKey) => {
    const key = keyOf(userId, authKey)
    joinedAt.set(key, now())
    const pending = afkTimers.get(key)
    if (pending !== undefined) cancelLater(pending)
    const timer = later(() => {
      afkTimers.delete(key)
      if (detached) return
      if (!devAccess.identityById(userId)) return
      sendAfk(userId, authKey)
    }, delayMs)
    if (timer && typeof timer.unref === 'function') timer.unref()
    afkTimers.set(key, timer)
  }

  const onOnline = ({ userId, authKey }) => {
    if (!devAccess.identityById(userId)) return
    scheduleAfk(userId, authKey)
  }

  const onChat = ({ userId, authKey, text }) => {
    if (!devAccess.identityById(userId)) return
    // Keep the last chat lines so the dashboard can show that the bot really is
    // seeing the server's message.
    devStars.observe(userId, authKey, text)
    const stars = parseStarMessage(text)
    if (!stars) return
    devStars.credit(userId, authKey, stars)
  }

  slots.on('online', onOnline)
  slots.on('chat', onChat)

  // The bot resumes saved accounts before the website (and therefore this
  // module) starts. Those sessions already emitted `online`; arm the same
  // delayed command for them instead of waiting for a reconnect.
  if (store && typeof store.accounts === 'function') {
    for (const identity of devAccess.keys || []) {
      const id = String(identity.id)
      for (const account of store.accounts(id) || []) {
        const session =
          typeof slots.accountSession === 'function'
            ? slots.accountSession(id, account.authKey)
            : null
        if (session && session.online) scheduleAfk(id, account.authKey)
      }
    }
  }

  const nudge = () => {
    if (detached) return
    if (!store || typeof store.accounts !== 'function') return
    for (const identity of devAccess.keys || []) {
      const id = String(identity.id)
      for (const account of store.accounts(id) || []) {
        const session =
          typeof slots.accountSession === 'function'
            ? slots.accountSession(id, account.authKey)
            : null
        if (!session || !session.online || !session.bot) continue
        if (cashout && typeof cashout.holdsAfk === 'function' && cashout.holdsAfk(id, account.authKey)) {
          continue
        }
        const position =
          typeof session.position === 'function' ? session.position() : null
        if (!position || atHubSpawn(position)) continue
        const entity = session.bot.entity
        const yaw = entity && Number.isFinite(entity.yaw) ? entity.yaw : 0
        const key = keyOf(id, account.authKey)
        const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle))
        let state = nudgeState.get(key)
        // A teleport (or a reconnect) changes the yaw by a large jump. Start a
        // new, bounded oscillation and skip the look packet for this tick, so
        // the account does not snap its head around immediately after arriving.
        const jumped = !state || Math.abs(wrap(yaw - state.lastYaw)) > 0.6
        try {
          if (jumped) {
            state = { base: wrap(yaw), phase: 0, lastYaw: wrap(yaw) }
            nudgeState.set(key, state)
          } else {
            // Step through 0, +10 degrees, 0, -10 degrees. The old +0.4 rad
            // every 20s was a full spin every ~30s, which made a bot look like
            // it was rotating on a pole.
            const offsets = [0, 0.18, 0, -0.18]
            state.phase = (state.phase + 1) % offsets.length
            const target = wrap(state.base + offsets[state.phase])
            if (Math.abs(offsets[state.phase]) > 0.01) {
              const turned = session.bot.look(target, 0, true)
              if (turned && typeof turned.catch === 'function') turned.catch(() => {})
            }
            state.lastYaw = target
          }
          if (typeof session.bot.swingArm === 'function') session.bot.swingArm()
        } catch (_) {
          /* the connection dropped during the nudge */
        }
      }
    }
  }
  const nudgeTimer = keepAliveMs > 0 ? repeat(nudge, keepAliveMs) : null
  if (nudgeTimer && typeof nudgeTimer.unref === 'function') nudgeTimer.unref()

  return {
    detach() {
      detached = true
      if (nudgeTimer) cancelRepeat(nudgeTimer)
      for (const timer of afkTimers.values()) cancelLater(timer)
      afkTimers.clear()
      nudgeState.clear()
      const off = slots.off || slots.removeListener
      if (typeof off !== 'function') return
      off.call(slots, 'online', onOnline)
      off.call(slots, 'chat', onChat)
    },
  }
}

/**
 * Route every dev account and bring back the ones that were running before.
 *
 * A dev account is not allowed to connect without its own exit, so after a
 * restart the slot manager refuses any account whose saved exit is gone. This
 * gives each account an exit again (claiming or growing the pool) and then
 * starts the accounts that were running before the restart.
 *
 * @param {{store: object, slots: object, proxies: object, ids: Array<string>}} options
 * @returns {Promise<Array<{id: string, routed: Array, started: Array}>>}
 */
async function routeDevAccounts(options) {
  const { store, slots, proxies } = options
  const ids = (options.ids || []).map(String)
  const done = []
  for (const id of ids) {
    let routed = []
    try {
      routed = await proxies.ensureAll(id)
    } catch (_) {
      routed = []
    }
    const started = []
    for (const account of store.accounts(id) || []) {
      if (!account.autostart) continue
      const session = slots.accountSession(id, account.authKey)
      if (session && (session.online || session.connecting)) continue
      const result = slots.startAccount(id, account.authKey)
      if (result && result.ok) started.push(account.authKey)
    }
    done.push({ id, routed, started })
  }
  return done
}

module.exports = {
  buildState,
  prepareAccount,
  attachDevSlots,
  routeDevAccounts,
  beginSessionIfIdle,
  startAllAccounts,
  stopAllAccounts,
  round2,
  round4,
}
