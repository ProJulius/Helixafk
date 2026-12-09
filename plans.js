'use strict'

/**
 * License plans.
 *
 * A key carries a plan id and its own account count. The plan supplies the
 * perks and the default account count; passing `accounts` explicitly only
 * replaces that number and leaves the perks alone. That is how a Business key
 * can be issued with 3 account slots instead of 50.
 *
 * Keys and grants created before plans existed have no plan. They keep full
 * access (`LEGACY`) so upgrading never silently downgrades a customer.
 */

const PLANS = {
  standard: {
    id: 'standard',
    label: 'Standard',
    accounts: 1,
    macros: 1,
    proxies: 0,
    fullDashboard: false,
    legacy: false,
  },
  advanced: {
    id: 'advanced',
    label: 'Advanced',
    accounts: 5,
    macros: 5,
    proxies: 1,
    fullDashboard: true,
    legacy: false,
  },
  pro: {
    id: 'pro',
    label: 'Pro',
    accounts: 15,
    macros: 15,
    proxies: Infinity,
    fullDashboard: true,
    legacy: false,
  },
  business: {
    id: 'business',
    label: 'Business',
    accounts: 50,
    macros: Infinity,
    proxies: Infinity,
    fullDashboard: true,
    legacy: false,
  },
}

/** Plan-less keys, manual whitelists and old grants keep everything. */
const LEGACY = {
  id: 'legacy',
  label: 'Full access',
  accounts: null,
  macros: Infinity,
  proxies: Infinity,
  fullDashboard: true,
  legacy: true,
}

const PLAN_IDS = ['standard', 'advanced', 'pro', 'business']

const RANK = {
  standard: 0,
  advanced: 1,
  pro: 2,
  business: 3,
  legacy: 4,
}

/** @returns {string|null} the canonical plan id, or null when unknown/absent */
function normalizePlan(value) {
  if (value === null || value === undefined) return null
  const id = String(value).trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(PLANS, id) ? id : null
}

/** @returns {object|null} the raw plan definition */
function getPlan(value) {
  const id = normalizePlan(value)
  return id ? PLANS[id] : null
}

/** The cheapest plan that includes this many accounts (Business above 50). */
function planForAccounts(accounts) {
  const count = Number(accounts)
  if (!Number.isFinite(count) || count <= 0) return PLANS.standard
  for (const id of PLAN_IDS) {
    if (PLANS[id].accounts >= count) return PLANS[id]
  }
  return PLANS.business
}

/**
 * The strongest plan in a stack of grants. A plan-less grant means full access.
 * @param {Array<string|null>} ids
 * @param {{legacy?: boolean}} options
 */
function bestPlan(ids, options = {}) {
  if (options.legacy) return LEGACY
  let best = null
  for (const id of ids || []) {
    const definition = getPlan(id)
    if (!definition) continue
    if (!best || RANK[definition.id] > RANK[best.id]) best = definition
  }
  return best
}

/**
 * Stacked keys add up. Accounts are summed by the store already; the other
 * perks are summed here too, with `Infinity` staying unlimited. The strongest
 * plan supplies the id/label so the dashboard still shows a familiar tier.
 * @param {Array<string|null>} ids
 * @returns {object|null}
 */
function combinedPlan(ids) {
  const definitions = []
  for (const id of ids || []) {
    const definition = getPlan(id)
    if (definition) definitions.push(definition)
  }
  if (!definitions.length) return null

  const best = bestPlan(ids)
  let macros = 0
  let proxies = 0
  for (const definition of definitions) {
    if (definition.macros === Infinity) macros = Infinity
    else if (macros !== Infinity) macros += Number(definition.macros) || 0
    if (definition.proxies === Infinity) proxies = Infinity
    else if (proxies !== Infinity) proxies += Number(definition.proxies) || 0
  }
  return { ...best, macros, proxies }
}

/** Human label for a stored plan id (an unknown/absent plan reads as legacy). */
function label(value) {
  const definition = getPlan(value)
  return definition ? definition.label : LEGACY.label
}

/** True when the plan has no practical custom-macro ceiling. */
function isUnlimited(plan) {
  return !!plan && (plan.macros === Infinity || plan.legacy === true)
}

module.exports = {
  PLANS,
  LEGACY,
  PLAN_IDS,
  normalizePlan,
  getPlan,
  planForAccounts,
  bestPlan,
  combinedPlan,
  label,
  isUnlimited,
}
