'use strict'

/**
 * Serialises Minecraft logins per server route.
 *
 * Why this exists: several accounts logging in to the same server within the
 * same second look like duplicate sessions to some servers. Hugo SMP in
 * particular answers every account after the first with "you are already
 * online" / "you are logging in too fast" when a bot fires five logins at
 * once, even though the accounts and usernames are completely different.
 * Staggering the same five logins by a few seconds lets all of them in.
 *
 * The queue is keyed by destination route:
 *  - host + port, so two different servers never wait on each other
 *  - the account's egress route, so accounts behind different WARP exit IPs
 *    can log in together instead of queueing behind each other
 *
 * One permit is handed out at a time per route. A permit is held from just
 * before the socket opens until the account spawns (or the attempt fails) and
 * then released; the next permit waits `gapMs` plus a small random jitter, so
 * retries cannot fall back into lockstep.
 */

/** Destination key shared by the session queue and its tests. */
function connectKey(host, port, proxy) {
  const name = String(host || '').trim().toLowerCase()
  const number = Number(port) || 25565
  const route = proxy ? `proxy-${proxy.port ?? proxy.egress ?? 'x'}` : 'direct'
  return `${name}:${number}:${route}`
}

class ConnectQueue {
  /**
   * @param {{gapMs?: number, jitterMs?: number, globalGapMs?: number|function,
   *          now?: function, random?: function, unref?: boolean}} [options]
   */
  constructor(options = {}) {
    this.gapMs = Math.max(0, Number(options.gapMs) || 0)
    this.jitterMs = Math.max(0, Number(options.jitterMs) || 0)
    /**
     * Minimum spacing between permits *across every route*. Per-route gaps do
     * nothing when each account has its own proxy exit, because every route
     * looks idle: a restart then released the whole fleet at once, the event
     * loop stalled for seconds, the server timed the sessions out and they all
     * logged in again. A process-wide gap spreads that herd. It may be a
     * function so the bot can widen it while the loop is already saturated.
     */
    this.globalGapMs = options.globalGapMs ?? 0
    this.globalReadyAt = 0
    this.now = typeof options.now === 'function' ? options.now : Date.now
    this.random = typeof options.random === 'function' ? options.random : Math.random
    /** let the pump timer keep a process alive (tests set this, the bot does not need it) */
    this.unref = options.unref !== false
    /** @type {Map<string, {active: boolean, readyAt: number, waiters: function[], timer: any}>} */
    this.routes = new Map()
  }

  _globalGap() {
    const value = typeof this.globalGapMs === 'function' ? this.globalGapMs() : this.globalGapMs
    const gap = Number(value)
    return Number.isFinite(gap) && gap > 0 ? gap : 0
  }

  _globalWait() {
    return Math.max(0, this.globalReadyAt - this.now())
  }

  _takeGlobal() {
    const gap = this._globalGap()
    if (gap > 0) this.globalReadyAt = this.now() + gap
  }

  _state(key) {
    let state = this.routes.get(key)
    if (!state) {
      state = { active: false, readyAt: 0, waiters: [], timer: null }
      this.routes.set(key, state)
    }
    return state
  }

  /** how many sessions are waiting for this route right now. */
  waiting(key) {
    const state = this.routes.get(key)
    return state ? state.waiters.length : 0
  }

  /**
   * Take the route immediately when it is idle and its gap has passed.
   *
   * A `priority` caller (a dev account, which always has its own exit) skips
   * the stagger and the process-wide gap: those exist to stop several accounts
   * on the *same* address from logging in together, and a dev account has a
   * unique exit. It still waits for the route itself, so two sessions can never
   * share one login slot.
   *
   * @param {string} key
   * @param {{priority?: boolean}} [options]
   * @returns {{release: function}|null}
   */
  tryAcquire(key, options = {}) {
    const state = this._state(key)
    if (state.active) return null
    if (!options.priority) {
      if (this.now() < state.readyAt) return null
      if (this._globalWait() > 0) return null
    }
    state.active = true
    this._takeGlobal()
    return this._permit(key)
  }

  /**
   * Wait in FIFO order for this route. Priority callers are served first.
   * @param {string} key
   * @param {{priority?: boolean, timeoutMs?: number}} [options]
   * @returns {Promise<{release: function}|null>} null when the wait timed out
   */
  acquire(key, options = {}) {
    const immediate = this.tryAcquire(key, options)
    if (immediate) return Promise.resolve(immediate)

    return new Promise((resolve) => {
      const waiter = { resolve, priority: options.priority === true, timer: null }
      const state = this._state(key)
      if (waiter.priority) state.waiters.unshift(waiter)
      else state.waiters.push(waiter)

      // A route whose permit was leaked (a torn-down socket that never
      // released) would otherwise leave this account "queued" forever. Give
      // the wait a deadline and let the caller retry from scratch.
      const timeoutMs = Number(options.timeoutMs)
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          waiter.timer = null
          this._drop(key, waiter)
          resolve(null)
        }, timeoutMs)
        if (typeof waiter.timer.unref === 'function' && this.unref) waiter.timer.unref()
      }

      this._pump(key)
    })
  }

  /** remove a waiter that timed out, so it never receives a permit. */
  _drop(key, waiter) {
    const state = this.routes.get(key)
    if (!state) return
    const index = state.waiters.indexOf(waiter)
    if (index >= 0) state.waiters.splice(index, 1)
    if (!state.waiters.length && state.timer) {
      clearTimeout(state.timer)
      state.timer = null
    }
  }

  _permit(key) {
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        this._release(key)
      },
    }
  }

  _release(key) {
    const state = this._state(key)
    if (!state.active) return
    state.active = false
    const jitter = this.jitterMs ? Math.floor(this.random() * this.jitterMs) : 0
    state.readyAt = this.now() + this.gapMs + jitter
    this._pump(key)
  }

  _pump(key) {
    const state = this._state(key)
    if (state.active || !state.waiters.length) {
      if (state.timer) {
        clearTimeout(state.timer)
        state.timer = null
      }
      return
    }

    // A priority waiter skips the stagger and the global gap. Look at the head
    // of the queue (priority waiters are unshifted) so it is admitted first.
    const head = state.waiters[0]
    const priority = !!(head && head.priority)
    const wait = priority
      ? 0
      : Math.max(0, state.readyAt - this.now(), this._globalWait())
    if (wait > 0) {
      if (state.timer) return
      state.timer = setTimeout(() => {
        state.timer = null
        this._pump(key)
      }, wait)
      if (typeof state.timer.unref === 'function' && this.unref) state.timer.unref()
      return
    }

    if (state.timer) {
      clearTimeout(state.timer)
      state.timer = null
    }
    // Re-check: another route may have taken the global slot in this same tick.
    if (!priority && this._globalWait() > 0) {
      this._pump(key)
      return
    }
    state.active = true
    this._takeGlobal()
    const next = state.waiters.shift()
    if (next.timer) {
      clearTimeout(next.timer)
      next.timer = null
    }
    next.resolve(this._permit(key))
  }
}

module.exports = { ConnectQueue, connectKey }
