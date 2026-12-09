'use strict'

const { __test } = require('./auth')

const {
 createAuthScheduler,
 isRateLimitError,
 isExpiredSignIn,
 runWithRateLimitRetry,
 fetchProfileOnce,
 fetchProfileWithRetry,
} = __test

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
 if (ok) pass++
 else fail++
 console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `\n ${detail}`}`)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const screenshotError = new Error(
 '429 Too Many Requests { "path": "/authentication/login_with_xbox" }'
)
check('recognises the exact microsoft 429 message', isRateLimitError(screenshotError) === true)
check('does not treat a normal auth failure as rate limiting', isRateLimitError(new Error('invalid token')) === false)

;(async () => {
 // The scheduler is the part that stops a farm-wide burst; the delayed
 // 429 retry is the part that drains microsoft's limiter without failing
 // the account permanently.
 const scheduler = createAuthScheduler(2)
 let active = 0
 let maxActive = 0
 await Promise.all(
 Array.from({ length: 6 }, () =>
 scheduler.run(async () => {
 active += 1
 maxActive = Math.max(maxActive, active)
 await sleep(8)
 active -= 1
 })
 ),
 )
 check('never runs more than two microsoft token requests at once', maxActive === 2, `maxActive=${maxActive}`)
 check('drains the scheduler after the burst', scheduler.stats().active === 0 && scheduler.stats().waiting === 0)

 let calls = 0
 const delays = []
 const result = await runWithRateLimitRetry(
 async () => {
 calls += 1
 if (calls < 3) throw screenshotError
 return 'ok'
 },
 {
 run: (task) => scheduler.run(task),
 retries: 4,
 baseMs: 100,
 maxMs: 1000,
 sleep: async (ms) => delays.push(ms),
 },
 )
 check('retries a 429 until the token request succeeds', result === 'ok' && calls === 3, `calls=${calls}`)
 check('backs off between 429 attempts', delays.length === 2 && delays.every((ms) => ms >= 100), JSON.stringify(delays))

 let exhaustedCalls = 0
 let exhausted = null
 try {
 await runWithRateLimitRetry(
 async () => {
 exhaustedCalls += 1
 throw screenshotError
 },
 { retries: 2, baseMs: 10, maxMs: 10, sleep: async () => {} },
 )
 } catch (err) {
 exhausted = err
 }
 check('gives up after the retry budget', exhaustedCalls === 3, `calls=${exhaustedCalls}`)
 check('labels the exhausted error so the dashboard can explain it', exhausted && exhausted.code === 'MICROSOFT_RATE_LIMITED', exhausted && exhausted.message)

 let plainCalls = 0
 const plain = new Error('bad password')
 let plainError = null
 try {
 await runWithRateLimitRetry(
 async () => {
 plainCalls += 1
 throw plain
 },
 { retries: 5, sleep: async () => {} },
 )
 } catch (err) {
 plainError = err
 }
 check('does not retry non-429 auth failures', plainCalls === 1 && plainError === plain)

 // --- profile lookup classification ---
 const fetchProfileError = async (callsAllowed) => {
  let calls = 0
  let error = null
  try {
   await fetchProfileWithRetry('token', {
    retries: 3,
    baseMs: 1,
    sleep: async () => {},
    fetchOnce: async () => {
     calls += 1
     const err = new Error(`minecraft profile request failed: ${callsAllowed}`)
     err.status = callsAllowed
     throw err
    },
   })
  } catch (err) {
   error = err
  }
  return { calls, error }
 }

 const limited = await fetchProfileError(429)
 check('a throttled profile lookup is retried', limited.calls === 4, `calls=${limited.calls}`)
 check('and is labelled as mojang throttling', limited.error && limited.error.code === 'PROFILE_RATE_LIMITED', limited.error && limited.error.code)

 const missing = await fetchProfileError(404)
 check('a 404 is not retried', missing.calls === 1, `calls=${missing.calls}`)
 check('and means the account has no minecraft profile', missing.error && missing.error.code === 'NO_MINECRAFT_PROFILE', missing.error && missing.error.code)

 const broken = await fetchProfileError(500)
 check('a 5xx is retried too', broken.calls === 4, `calls=${broken.calls}`)
 check('and is not reported as no entitlement', broken.error && broken.error.code === 'PROFILE_UNAVAILABLE', broken.error && broken.error.code)

 const okProfile = await fetchProfileWithRetry('token', {
  fetchOnce: async () => ({ id: 'uuid-1', name: 'Steve' }),
 })
 check('a good profile comes back unchanged', okProfile.name === 'Steve', JSON.stringify(okProfile))

 const res429 = { ok: false, status: 429, text: async () => 'NOT_FOUND' }
 let rawStatus = null
 try {
  await fetchProfileOnce('token', { fetch: async () => res429 })
 } catch (err) {
  rawStatus = err.status
 }
 check('the raw call keeps the http status on its error', rawStatus, 429)

 const resOk = { ok: true, status: 200, json: async () => ({ id: 'uuid-2', name: 'Alex' }) }
 const rawProfile = await fetchProfileOnce('token', { fetch: async () => resOk })
 check('the raw call returns the profile body', rawProfile.id, 'uuid-2')

 check(
  'a dead refresh token is recognised',
  isExpiredSignIn(new Error('400 Bad Request {"error":"invalid_grant","error_description":"The user could not be authenticated as the grant is expired"}')),
  true
 )
 check(
  'a throttle is not reported as a dead sign-in',
  isExpiredSignIn(new Error('429 Too Many Requests')) === false,
  true
 )

 console.log(`${pass} passed, ${fail} failed`)
 if (fail) process.exit(1)
})().catch((err) => {
 console.error(err)
 process.exit(1)
})