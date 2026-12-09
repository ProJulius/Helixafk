'use strict'

/** /whitelist and /blacklist duration parsing. */

const { parseDuration, formatDuration, remaining, expiresAtFrom } = require('./duration')

let pass = 0
let fail = 0
const check = (name, got, expected) => {
  const ok = got === expected
  if (ok) pass++
  else fail++
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`}`
  )
}

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const WEEK = 7 * DAY

console.log('--- parseDuration units ---')
check('30m', parseDuration('30m'), 30 * MIN)
check('2h', parseDuration('2h'), 2 * HOUR)
check('7d', parseDuration('7d'), 7 * DAY)
check('3w', parseDuration('3w'), 3 * WEEK)
check('6mo', parseDuration('6mo'), 180 * DAY)
check('1y', parseDuration('1y'), 365 * DAY)
check('45 minutes', parseDuration('45 minutes'), 45 * MIN)
check('2 days', parseDuration('2 days'), 2 * DAY)
check('with a space', parseDuration('12 h'), 12 * HOUR)
check('with a comma as a decimal', parseDuration('1,5h'), 1.5 * HOUR)
check('uppercase', parseDuration('2D'), 2 * DAY)

console.log('\n--- bare numbers mean hours ---')
check('7', parseDuration('7'), 7 * HOUR)
check('1.5', parseDuration('1.5'), 1.5 * HOUR)

console.log('\n--- permanent ---')
check('permanent', parseDuration('permanent'), 0)
check('perm', parseDuration('perm'), 0)
check('forever', parseDuration('forever'), 0)
check('never', parseDuration('never'), 0)
check('permanent is refusable', parseDuration('permanent', { allowPermanent: false }), null)

console.log('\n--- rejections ---')
check('garbage', parseDuration('soon'), null)
check('zero', parseDuration('0h'), null)
check('negative', parseDuration('-3h'), null)
check('empty', parseDuration(''), null)
check('null', parseDuration(null), null)
check('unknown unit', parseDuration('5 lightyears'), null)
check('under a second', parseDuration('0.0001h'), null)
check('two units at once', parseDuration('1d2h'), null)

console.log('\n--- clamping ---')
check('numbers clamp to max', parseDuration(99 * 365 * DAY, { max: DAY }), DAY)
check('text clamps to max', parseDuration('99y', { max: WEEK }), WEEK)

console.log('\n--- formatDuration ---')
check('0 is permanent', formatDuration(0), 'permanent')
check('two units at most', formatDuration(7 * DAY + 4 * HOUR + 30 * MIN), '7d 4h')
check('minutes', formatDuration(9 * MIN), '9m')
check('seconds', formatDuration(1500), '1s')
check('negative', formatDuration(-5), '0m')
check('not a number', formatDuration('x'), '0m')

console.log('\n--- remaining ---')
const now = 1_000_000
check('null is permanent', remaining(null, now), 'permanent')
check('future', remaining(now + 2 * HOUR, now), '2h')
check('past is expired', remaining(now - 1, now), 'expired')

console.log('\n--- expiresAtFrom ---')
check('permanent is null', expiresAtFrom(0, now), null)
check('adds the duration', expiresAtFrom(DAY, now), now + DAY)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
