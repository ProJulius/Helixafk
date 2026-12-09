'use strict'

/**
 * One shared event-loop pressure gauge.
 *
 * The Pi runs ~15 Minecraft sessions and the web server in a single Node
 * process, so a burst of packet parsing blocks everything else: dashboard
 * requests wait seconds, and the game server kicks sessions for missing their
 * keep-alive, which makes them reconnect and parse the lobby again. That
 * feedback loop is what turns a restart into several minutes of a dead site.
 *
 * `pressure()` exposes the recent p99 event-loop delay so the login queue can
 * slow itself down while the process is saturated instead of piling on more
 * logins. It never throws: if the monitor is unavailable it reports 0.
 */

const SAMPLE_MS = 10_000
/** 250 ms of p99 delay is healthy under load; 2 s is saturated. */
const HEALTHY_MS = 250
const SATURATED_MS = 2_000

let monitor = null
let timer = null
let lastP99 = 0
let lastMax = 0

function sample() {
  if (!monitor) return
  try {
    const p99 = monitor.percentile(99) / 1e6
    const max = monitor.max / 1e6
    if (Number.isFinite(p99)) lastP99 = Math.round(p99)
    // Keep the worst pause until the heartbeat drains it. Resetting this every
    // 10s made a 15s freeze invisible whenever it ended just before a sample.
    if (Number.isFinite(max)) lastMax = Math.max(lastMax, Math.round(max))
    monitor.reset()
  } catch (_) {
    /* a failed sample must never break the caller */
  }
}

function enable() {
  if (monitor) return
  try {
    const { monitorEventLoopDelay } = require('perf_hooks')
    monitor = monitorEventLoopDelay({ resolution: 20 })
    monitor.enable()
    timer = setInterval(sample, SAMPLE_MS)
    if (typeof timer.unref === 'function') timer.unref()
  } catch (_) {
    monitor = null
  }
}

/** Latest p99 plus the worst pause since the previous snapshot. */
function snapshot() {
  if (!monitor) return { p99: 0, max: 0 }
  sample()
  const out = { p99: lastP99, max: lastMax }
  lastMax = 0
  return out
}

/** 0 while the loop is healthy, up to 1 when it is badly stalled. */
function pressure() {
  if (!monitor) return 0
  if (!Number.isFinite(lastP99) || lastP99 <= HEALTHY_MS) return 0
  return Math.min(1, (lastP99 - HEALTHY_MS) / (SATURATED_MS - HEALTHY_MS))
}

enable()

module.exports = { snapshot, pressure, sample }
