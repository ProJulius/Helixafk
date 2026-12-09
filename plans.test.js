'use strict'

/**
 * Offline tests for the plan catalogue. The limits here are the single source
 * of truth for license perks, so they are pinned to the prices on /pricing.
 */

const {
  PLANS,
  LEGACY,
  PLAN_IDS,
  normalizePlan,
  getPlan,
  planForAccounts,
  bestPlan,
  label,
  isUnlimited,
} = require('./plans')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass++
  else fail++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n        ${detail}`}`)
}

console.log('--- catalogue ---')
check('four paid plans ship', PLAN_IDS.length === 4, PLAN_IDS.join(','))
check('the order matches the pricing page', PLAN_IDS.join(',') === 'standard,advanced,pro,business')
check('every id has a definition', PLAN_IDS.every((id) => getPlan(id) && getPlan(id).id === id))

console.log('\n--- limits match /pricing ---')
check('Standard: 1 account', PLANS.standard.accounts === 1)
check('Standard: no proxies', PLANS.standard.proxies === 0)
check('Standard: 1 macro slot', PLANS.standard.macros === 1)
check('Advanced: 5 accounts', PLANS.advanced.accounts === 5)
check('Advanced: 1 proxy', PLANS.advanced.proxies === 1)
check('Advanced: 5 macro slots', PLANS.advanced.macros === 5)
check('Pro: 15 accounts', PLANS.pro.accounts === 15)
check('Pro: unlimited proxies', PLANS.pro.proxies === Infinity)
check('Pro: 15 macro slots', PLANS.pro.macros === 15)
check('Business: 50 accounts', PLANS.business.accounts === 50)
check('Business: unlimited proxies', PLANS.business.proxies === Infinity)
check('Business: unlimited macros', PLANS.business.macros === Infinity)
check('Business gets the full dashboard', PLANS.business.fullDashboard === true)

console.log('\n--- legacy access ---')
check('legacy has no account cap', LEGACY.accounts === null)
check('legacy gets unlimited proxies', LEGACY.proxies === Infinity)
check('legacy gets unlimited macros', LEGACY.macros === Infinity)
check('legacy is flagged', LEGACY.legacy === true)

console.log('\n--- names and aliases ---')
check('an id resolves', normalizePlan('pro') === 'pro')
check('the display name resolves', normalizePlan('Pro') === 'pro')
check('case and spaces are ignored', normalizePlan('  ADVANCED  ') === 'advanced')
check('an empty value is null', normalizePlan('') === null)
check('null is null', normalizePlan(null) === null)
check('undefined is null', normalizePlan(undefined) === null)
check('an unknown value is null', normalizePlan('ultimate') === null)
check('a "plan" suffix is not an id', normalizePlan('business plan') === null)

console.log('\n--- lookups ---')
check('getPlan returns a definition', getPlan('Pro').label === 'Pro')
check('getPlan rejects junk', getPlan('ultimate') === null)
check('label reads a plan', label('pro') === 'Pro')
check('label falls back to full access', label(null) === 'Full access')

console.log('\n--- account sizing ---')
check('1 account is Standard', planForAccounts(1).id === 'standard')
check('3 accounts is Advanced', planForAccounts(3).id === 'advanced')
check('10 accounts is Pro', planForAccounts(10).id === 'pro')
check('30 accounts is Business', planForAccounts(30).id === 'business')
check('0 accounts falls back to Standard', planForAccounts(0).id === 'standard')
check('junk accounts fall back to Standard', planForAccounts('nope').id === 'standard')

console.log('\n--- stacking ---')
check('no grants has no plan', bestPlan([]) === null)
check('the strongest plan wins', bestPlan(['standard', 'pro']).id === 'pro')
check('Advance beats Standard', bestPlan(['standard', 'advanced']).id === 'advanced')
check('Business beats Pro', bestPlan(['pro', 'business']).id === 'business')
check('unknown ids are skipped', bestPlan(['ultimate', 'advanced']).id === 'advanced')
check('a legacy stack is full access', bestPlan(['standard'], { legacy: true }).legacy === true)

console.log('\n--- unlimited helper ---')
check('Business macros are unlimited', isUnlimited(PLANS.business) === true)
check('legacy is unlimited', isUnlimited(LEGACY) === true)
check('Standard is limited', isUnlimited(PLANS.standard) === false)
check('no plan is not unlimited', isUnlimited(null) === false)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
