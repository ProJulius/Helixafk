'use strict'

/**
 * The /macros page: a small visual editor for customer-built macros.
 *
 * The server owns validation and storage; this file only keeps a draft in the
 * browser, renders the trigger -> steps -> stop flow, and posts the draft on an
 * explicit Save. Built-in macros stay on the dashboard, untouched.
 */
;(function () {
  const $ = (selector) => document.querySelector(selector)
  const $$ = (selector) => Array.from(document.querySelectorAll(selector))

  const elements = {
    loading: $('[data-loading]'),
    locked: $('[data-locked]'),
    app: $('[data-app]'),
    name: $('[data-name]'),
    saveState: $('[data-save-state]'),
    accountsOpen: $('[data-accounts-open]'),
    accountsLabel: $('[data-accounts-label]'),
    enabled: $('[data-enabled]'),
    run: $('[data-run]'),
    save: $('[data-save]'),
    reset: $('[data-reset]'),
    newButton: $('[data-new]'),
    library: $('[data-macro-list]'),
    plan: $('[data-macro-plan]'),
    presetGrid: $('[data-preset-grid]'),
    presetSearch: $('[data-preset-search]'),
    presetCount: $('[data-preset-count]'),
    presetSort: $$('[data-preset-sort]'),
    badgeTrigger: $('[data-badge-trigger]'),
    badgeSteps: $('[data-badge-steps]'),
    actionPalette: $('[data-action-palette]'),
    activityToggle: $('[data-activity-toggle]'),
    activityList: $('[data-macro-activity]'),
    flow: $('[data-flow]'),
    canvas: $('[data-canvas]'),
    canvasStatus: $('[data-canvas-status]'),
    inspector: $('[data-inspector]'),
    toasts: $('[data-toasts]'),
    accountsModal: $('[data-accounts-modal]'),
    accountOptions: $('[data-account-options]'),
    accountSummary: $('[data-account-summary]'),
    assignments: $('[data-assignments]'),
    assignmentsState: $('[data-assignments-state]'),
    confirmModal: $('[data-confirm-modal]'),
    confirmTitle: $('[data-confirm-title]'),
    confirmCopy: $('[data-confirm-copy]'),
    confirmOk: $('[data-confirm-ok]'),
  }

  // The activity switch is a browser preference, not macro state, so it is
  // stored in localStorage and restored on every visit instead of starting off.
  const ACTIVITY_KEY = 'helix-macro-activity'

  function activityVisible() {
    try {
      return localStorage.getItem(ACTIVITY_KEY) === 'on'
    } catch (_) {
      return false
    }
  }

  function paintActivity() {
    const on = Boolean(elements.activityToggle && elements.activityToggle.checked)
    if (elements.activityList) elements.activityList.hidden = !on
    try {
      localStorage.setItem(ACTIVITY_KEY, on ? 'on' : 'off')
    } catch (_) {
      /* Private mode: the choice simply does not persist. */
    }
  }

  function restoreActivity() {
    if (!elements.activityToggle) return
    elements.activityToggle.checked = activityVisible()
    if (elements.activityList) elements.activityList.hidden = !elements.activityToggle.checked
  }

  // The dashboard embeds this page in an iframe. Report the studio's height so
  // the card can grow with the editor instead of clipping or double-scrolling.
  const IS_EMBED = new URLSearchParams(window.location.search).get('embed') === '1'
  let embedTimer = null

  function reportEmbedHeight() {
    if (!IS_EMBED || window.parent === window) return
    const height = Math.max(
      document.body ? document.body.scrollHeight : 0,
      document.documentElement ? document.documentElement.scrollHeight : 0
    )
    if (!height) return
    window.parent.postMessage({ type: 'helix:macro-height', height }, window.location.origin)
  }

  function scheduleEmbedHeight() {
    if (!IS_EMBED) return
    if (embedTimer) window.clearTimeout(embedTimer)
    embedTimer = window.setTimeout(reportEmbedHeight, 60)
  }

  // Follow the dashboard's light/dark choice. Same-origin only; a cross-origin
  // parent throws and the studio simply keeps its cream default.
  function syncParentTheme() {
    if (!IS_EMBED || window.parent === window) return
    let theme = null
    try {
      theme = window.parent.document.documentElement.getAttribute('data-theme')
    } catch (_) {
      return
    }
    if (theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark')
    else document.documentElement.removeAttribute('data-theme')
  }

  // Bring the whole editor into view (its header, name field and flow), not
  // just the canvas. Inside the dashboard frame the parent page does the
  // scrolling so the sticky app header is accounted for.
  function scrollBuilderIntoView() {
    const builder = document.querySelector('.macro-builder')
    if (!builder) return
    if (IS_EMBED && window.parent !== window) {
      const top = builder.getBoundingClientRect().top + window.scrollY
      window.parent.postMessage({ type: 'helix:macro-scroll', top }, window.location.origin)
    } else {
      builder.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  if (IS_EMBED) {
    syncParentTheme()
    window.addEventListener('load', scheduleEmbedHeight)
    if ('ResizeObserver' in window && document.body) {
      new ResizeObserver(scheduleEmbedHeight).observe(document.body)
    }
    scheduleEmbedHeight()
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return
      if (event.source !== window.parent) return
      if (event.data && event.data.type === 'helix:macro-new') {
        switchTo(() => startNew({ focus: true }))
      }
    })
  }

  const FALLBACK_TRIGGERS = [
    {
      type: 'join',
      label: 'Join',
      summary: 'Once, when an assigned account joins the server.',
      icon: 'join',
      fields: [],
    },
    {
      type: 'timer',
      label: 'Timer',
      summary: 'Repeats while an assigned account is online.',
      icon: 'timer',
      fields: [
        { key: 'everySec', label: 'Repeat every', type: 'number', min: 10, max: 86400, default: 60, suffix: ' s' },
      ],
    },
    {
      type: 'chat',
      label: 'Chat message',
      summary: 'When a chat message contains your text.',
      icon: 'chat',
      fields: [
        { key: 'match', label: 'Message contains', type: 'text', maxLength: 120, default: '', required: true },
      ],
    },
    { type: 'death', label: 'Death', summary: 'When an assigned account dies.', icon: 'death', fields: [] },
    {
      type: 'infinite',
      label: 'Infinite',
      summary: 'Runs the steps again and again while the account is online.',
      icon: 'repeat',
      fields: [
        {
          key: 'everySec',
          label: 'Pause between runs',
          type: 'number',
          min: 1,
          max: 3600,
          default: 5,
          suffix: ' s',
          hint: 'The pause starts after a run finishes.',
        },
      ],
    },
    { type: 'manual', label: 'Manual', summary: 'Only when you press Run now.', icon: 'manual', fields: [] },
  ]

  const FALLBACK_ACTIONS = [
    {
      type: 'chat',
      label: 'Send chat',
      summary: 'Type a message or /command into the game.',
      icon: 'chat',
      fields: [
        { key: 'text', label: 'Message or command', type: 'textarea', maxLength: 240, default: '', required: true },
      ],
    },
    {
      type: 'wait',
      label: 'Wait',
      summary: 'Pause before the next step.',
      icon: 'timer',
      fields: [
        { key: 'seconds', label: 'Pause for', type: 'number', min: 0.2, max: 60, step: 0.1, default: 1, suffix: ' s' },
      ],
    },
    { type: 'sell', label: 'Auto sell', summary: 'Run the Hugo SMP /sell cycle.', icon: 'sell', fields: [] },
    { type: 'stop', label: 'Stop account', summary: 'Disconnect this account.', icon: 'stop', fields: [] },
  ]

  // Presets are real macro drafts built from the same catalogue the editor
  // uses. None of them loop a jump: Anti-AFK only turns the camera and takes a
  // short step, so importing it never reintroduces jump-spam behaviour.
  const PRESETS = [
    {
      id: 'auto-sell',
      name: 'Auto Sell',
      tagline: 'Sell on a loop',
      copy: 'Runs the server /sell cycle every 15 minutes while an assigned account is online.',
      icon: 'sell',
      popularity: 96,
      added: 6,
      trigger: { type: 'timer', everySec: 900 },
      steps: [{ type: 'sell' }],
    },
    {
      id: 'anti-afk',
      name: 'Anti-AFK',
      tagline: 'Stay active',
      copy: 'Turns the camera and takes a short step every 4 minutes. No jumping, no spam.',
      icon: 'look',
      popularity: 91,
      added: 5,
      trigger: { type: 'timer', everySec: 240 },
      steps: [
        { type: 'look', yaw: 35, pitch: 0 },
        { type: 'wait', seconds: 0.4 },
        { type: 'move', direction: 'forward', seconds: 0.4 },
        { type: 'look', yaw: -35, pitch: 0 },
      ],
    },
    {
      id: 'stash-deposit',
      name: 'Stash Deposit',
      tagline: 'Bank your loot',
      copy: 'Walks forward and uses the held item every 20 minutes to empty a stash chest.',
      icon: 'inventory',
      popularity: 74,
      added: 4,
      trigger: { type: 'timer', everySec: 1200 },
      steps: [
        { type: 'move', direction: 'forward', seconds: 1 },
        { type: 'look', yaw: 0, pitch: 45 },
        { type: 'use' },
      ],
    },
    {
      id: 'afk-area',
      name: 'Afk area',
      tagline: 'Park at your AFK spot',
      copy: 'Runs /spawn, waits for the teleport, then sends /afk every 30 minutes while an assigned account is online.',
      icon: 'timer',
      popularity: 66,
      added: 3,
      trigger: { type: 'timer', everySec: 1800 },
      steps: [
        { type: 'chat', text: '/spawn' },
        { type: 'wait', seconds: 10 },
        { type: 'chat', text: '/afk' },
        { type: 'wait', seconds: 5 },
      ],
    },
    {
      id: 'death-respawn',
      name: 'Death Respawn',
      tagline: 'Back in the world',
      copy: 'Respawns after a death, waits two seconds, then reconnects if the session dropped.',
      icon: 'respawn',
      popularity: 83,
      added: 2,
      trigger: { type: 'death' },
      steps: [
        { type: 'respawn' },
        { type: 'wait', seconds: 2 },
        { type: 'reconnect', seconds: 5 },
      ],
    },
    {
      id: 'trade-confirm',
      name: 'Trade Confirm',
      tagline: 'Accept trades',
      copy: 'Replies /trade accept when a trade message appears in chat.',
      icon: 'chat',
      popularity: 58,
      added: 1,
      trigger: { type: 'chat', match: 'trade' },
      steps: [{ type: 'chat', text: '/trade accept' }],
    },
  ]

  const ICONS = {
    join:
      '<path d="M13 3h6a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-6"/><path d="M4 12h11"/><path d="m11 8 4 4-4 4"/>',
    disconnect:
      '<path d="M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h6"/><path d="M16 8l4 4-4 4"/><path d="M20 12H9"/>',
    world:
      '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    schedule: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 1.5"/>',
    called:
      '<path d="M4 10v4h3l4 3V7l-4 3z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a8 8 0 0 1 0 11"/>',
    damaged: '<path d="m13 2-8 11h6l-1 9 8-12h-6z"/>',
    mob: '<path d="M5 9a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M9 11h.01M15 11h.01"/><path d="M9.5 15h5"/>',
    player: '<circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/>',
    item: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5"/><path d="M12 12v9"/>',
    teleport: '<path d="M12 3v9"/><path d="m8 8 4 4 4-4"/><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/>',
    sign: '<path d="M5 4h14v9H9l-4 4z"/><path d="M9 8h6M9 11h4"/>',
    idle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    night: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    block: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="m4 7.5 8 4.5 8-4.5"/><path d="M12 12v9"/>',
    timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2"/><path d="M9 2h6"/>',
    death:
      '<circle cx="12" cy="11" r="7"/><path d="M9.2 9.8h.01M14.8 9.8h.01"/><path d="M9.6 14.4c1.5 1 3.3 1 4.8 0"/><path d="M12 18v3"/>',
    chat:
      '<path d="M20 15a2 2 0 0 1-2 2H8l-4 3V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 12h5"/>',
    inventory: '<path d="M4 8h16v12H4z"/><path d="M8 8V5h8v3"/><path d="M9 12h6"/>',
    window: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/><path d="M7 7h.01"/>',
    dialog: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h10M7 14h6"/>',
    durability: '<path d="M14 4 6 14h5l-1 6 8-10h-5z"/>',
    sound:
      '<path d="M4 10v4h3l4 3V7l-4 3z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a8 8 0 0 1 0 11"/>',
    health: '<path d="M12 20s-7-4.5-7-9a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 4.5-7 9-7 9z"/>',
    hunger: '<path d="M6 3v7a3 3 0 0 0 3 3 3 3 0 0 0 3-3V3"/><path d="M9 13v8"/><path d="M17 3c-1.5 2-2 4-2 6s.5 4 2 6v6"/>',
    respawn: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
    repeat:
      '<path d="M17 3l3.5 3.5L17 10"/><path d="M3 11V9a3.5 3.5 0 0 1 3.5-3.5H20"/><path d="M7 21l-3.5-3.5L7 14"/><path d="M21 13v2a3.5 3.5 0 0 1-3.5 3.5H4"/>',
    manual: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
    sell:
      '<circle cx="12" cy="12" r="8"/><path d="M14.5 9.2c-.6-.8-1.6-1.2-2.7-1.2-1.5 0-2.6.8-2.6 2 0 1.4 1.4 1.9 3 2.2 1.7.3 2.9.8 2.9 2.2 0 1.2-1.2 2-2.8 2-1.2 0-2.3-.5-2.9-1.4"/><path d="M12 6.5v11"/>',
    stop: '<path d="M12 3v9"/><path d="M7.5 6.2a8 8 0 1 0 9 0"/>',
    halt: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    jump: '<path d="M12 20V5"/><path d="m7 10 5-5 5 5"/><path d="M5 21h14"/>',
    sneak: '<path d="M4 12h16"/><path d="M7 16h10"/><path d="M12 4v5"/><path d="m9 6 3-3 3 3"/>',
    sprint: '<circle cx="15" cy="4.5" r="1.5"/><path d="m12 8-4 3 2 4-3 5"/><path d="m13 9 3 2-1 4 3 4"/><path d="M4 19h4"/>',
    move: '<path d="M12 3v18"/><path d="M3 12h18"/><path d="m8 7 4-4 4 4"/><path d="m8 17 4 4 4-4"/><path d="m7 8-4 4 4 4"/><path d="m17 8 4 4-4 4"/>',
    look: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    equip: '<path d="M4 8h16v12H4z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/>',
    drop: '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/>',
    use: '<path d="M9 3h6v4H9z"/><path d="M7 7h10v14H7z"/><path d="M10 12h4"/>',
    attack: '<path d="m5 19 9-9"/><path d="m13 5 6 6-3 3-6-6z"/><path d="M4 20h4"/>',
    eat: '<path d="M6 3v7a3 3 0 0 0 6 0V3"/><path d="M9 10v11"/><path d="M17 3v18"/><path d="M15 3h4"/>',
    reconnect: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
    sleep: '<path d="M3 15h13l-4-4h5l4 4v2H3z"/><path d="M7 9h4M9 5h4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    up: '<path d="m6 14 6-6 6 6"/>',
    down: '<path d="m6 10 6 6 6-6"/>',
    grip: '<path stroke-width="2.6" d="M8 6h.01M16 6h.01M8 12h.01M16 12h.01M8 18h.01M16 18h.01"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/>',
  }

  const state = {
    macros: [],
    accounts: [],
    catalog: { triggers: FALLBACK_TRIGGERS, actions: FALLBACK_ACTIONS },
    limits: {},
    draft: null,
    selectedId: null,
    selectedNode: 'trigger',
    dirty: false,
    busy: false,
    running: false,
    accountDraft: new Set(),
    assignmentTimers: new Map(),
    paletteSearch: { trigger: '', step: '' },
    presetSort: 'newest',
    presetSearch: '',
    activity: [],
    lastRun: null,
    status: { text: '', kind: '' },
    confirm: null,
  }

  // -------------------------------------------------------------------------
  // helpers
  // -------------------------------------------------------------------------
  function esc(value) {
    return String(value === undefined || value === null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function icon(name) {
    const body = ICONS[name] || ICONS.manual
    return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value))
  }

  function limit(key, fallback) {
    const raw = state.limits[key]
    if (raw === 'unlimited') return Infinity
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : fallback
  }

  /** The plan's custom-macro allowance; Infinity when the plan is unlimited. */
  function macroAllowance() {
    const raw = state.limits.macros
    if (raw === 'unlimited') return Infinity
    const value = Number(raw)
    return Number.isFinite(value) && value >= 0 ? value : Infinity
  }

  function renderPlan() {
    if (!elements.plan) return
    const allowance = macroAllowance()
    const label = state.limits.planLabel || 'Your plan'
    if (allowance === Infinity) {
      elements.plan.textContent = `${label} - unlimited macros`
    } else if (allowance > 0) {
      elements.plan.textContent = `${label} - ${state.macros.length}/${allowance} macros`
    } else {
      elements.plan.textContent = ''
    }
    elements.plan.hidden = !elements.plan.textContent
    const full = state.macros.length >= allowance
    if (elements.newButton) elements.newButton.disabled = full
    for (const button of $$('[data-new-inline]')) button.disabled = full
  }

  function triggers() {
    const list = state.catalog && state.catalog.triggers
    return Array.isArray(list) && list.length ? list : FALLBACK_TRIGGERS
  }

  function actions() {
    const list = state.catalog && state.catalog.actions
    return Array.isArray(list) && list.length ? list : FALLBACK_ACTIONS
  }

  function triggerInfo(type) {
    return triggers().find((entry) => entry.type === type) || FALLBACK_TRIGGERS[0]
  }

  function actionInfo(type) {
    return actions().find((entry) => entry.type === type) || FALLBACK_ACTIONS[0]
  }

  function entryFor(list, type) {
    return list.find((entry) => entry.type === type) || null
  }

  function fieldsOf(info) {
    return info && Array.isArray(info.fields) ? info.fields : []
  }

  function defaultFor(field) {
    if (!field) return ''
    if (field.default !== undefined) return field.default
    if (field.type === 'number') return Number.isFinite(Number(field.min)) ? Number(field.min) : 0
    if (field.type === 'select') {
      const first = Array.isArray(field.options) ? field.options[0] : null
      return first ? first.value : ''
    }
    return ''
  }

  function blankFields(info) {
    const out = {}
    for (const field of fieldsOf(info)) out[field.key] = defaultFor(field)
    return out
  }

  function fieldLabel(field) {
    const suffix = String(field.suffix || '').trim()
    return suffix ? `${field.label} (${suffix})` : field.label
  }

  function optionLabel(field, value) {
    const list = Array.isArray(field.options) ? field.options : []
    const found = list.find((option) => option.value === value)
    return found ? found.label : String(value)
  }

  function fieldToken(scope, key, stepId) {
    return scope === 'step' ? `step:${stepId}:${key}` : `trigger:${key}`
  }

  function fieldHtml(field, value, scope, stepId) {
    const token = fieldToken(scope, field.key, stepId)
    const attrs = `data-field="${esc(token)}" data-field-scope="${esc(scope)}" data-field-key="${esc(
      field.key
    )}"${scope === 'step' ? ` data-step-id="${esc(stepId)}"` : ''}`
    const hint = field.hint ? `<span class="field-hint">${esc(field.hint)}</span>` : ''
    let control = ''

    if (field.type === 'number') {
      const min = field.min === undefined ? '' : ` min="${esc(field.min)}"`
      const max = field.max === undefined ? '' : ` max="${esc(field.max)}"`
      const step = field.step ? ` step="${esc(field.step)}"` : ' step="1"'
      const mode = field.step && Number(field.step) < 1 ? 'decimal' : 'numeric'
      control = `<input class="input" type="number" inputmode="${mode}"${min}${max}${step}
        value="${esc(value)}" ${attrs}>`
    } else if (field.type === 'select') {
      const options = (Array.isArray(field.options) ? field.options : [])
        .map(
          (option) =>
            `<option value="${esc(option.value)}"${
              String(option.value) === String(value) ? ' selected' : ''
            }>${esc(option.label)}</option>`
        )
        .join('')
      control = `<select class="input" ${attrs}>${options}</select>`
    } else if (field.type === 'textarea') {
      const max = field.maxLength ? ` maxlength="${esc(field.maxLength)}"` : ''
      control = `<textarea class="input" rows="3"${max} placeholder="${esc(
        field.placeholder || ''
      )}" ${attrs}>${esc(value)}</textarea>`
    } else {
      const max = field.maxLength ? ` maxlength="${esc(field.maxLength)}"` : ''
      control = `<input class="input" type="text" autocomplete="off" spellcheck="false"${max}
        value="${esc(value)}" placeholder="${esc(field.placeholder || '')}" ${attrs}>`
    }

    return `
      <label class="field">
        <span class="field-label">${esc(fieldLabel(field))}</span>
        ${control}
        ${hint}
      </label>`
  }

  function fieldSummary(info, entity) {
    const parts = []
    for (const field of fieldsOf(info)) {
      const value = entity ? entity[field.key] : undefined
      if (field.type === 'select') {
        parts.push(optionLabel(field, value))
      } else if (field.type === 'number') {
        if (value === '' || value === undefined || value === null) continue
        parts.push(`${value}${field.suffix || ''}`)
      } else {
        const text = String(value || '').trim()
        if (text) parts.push(text)
      }
    }
    return parts.join(' - ')
  }

  function formatSeconds(value) {
    const seconds = Number(value) || 0
    if (seconds >= 3600 && seconds % 3600 === 0) return `${seconds / 3600}h`
    if (seconds >= 60 && seconds % 60 === 0) return `${seconds / 60}m`
    return `${seconds}s`
  }

  function accountName(account) {
    if (!account) return 'Minecraft account'
    const name = account.username || account.label || 'Minecraft account'
    // A Bedrock child shares its parent's gamertag; name the edition so the two
    // rows stay distinguishable when assigning macros.
    return account.edition === 'bedrock' ? `${name} (Bedrock)` : name
  }

  function statusInfo(account) {
    const raw = String((account && account.state) || 'offline').toLowerCase()
    const table = {
      online: { label: 'Online', kind: 'online' },
      connecting: { label: 'Connecting', kind: 'queued' },
      queued: { label: 'Queued', kind: 'queued' },
      reconnecting: { label: 'Reconnecting', kind: 'queued' },
      paused: { label: 'Paused', kind: 'queued' },
      error: { label: 'Error', kind: 'error' },
      auth: { label: 'Sign-in', kind: 'auth' },
      server: { label: 'Server', kind: 'server' },
      offline: { label: 'Offline', kind: 'offline' },
    }
    return table[raw] || { label: raw, kind: 'offline' }
  }

  function toast(message, kind = 'info') {
    if (!elements.toasts) return
    const node = document.createElement('div')
    node.className = `toast${kind === 'success' ? ' is-success' : kind === 'error' ? ' is-error' : ''}`
    node.textContent = message
    elements.toasts.appendChild(node)
    window.setTimeout(() => {
      node.remove()
    }, kind === 'error' ? 6000 : 4200)
  }

  function newStepId() {
    return `st_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
  }

  function blankStep(type) {
    return { id: newStepId(), type, ...blankFields(entryFor(actions(), type)) }
  }

  function blankDraft() {
    return {
      id: null,
      name: '',
      trigger: { type: 'join', ...blankFields(entryFor(triggers(), 'join')) },
      steps: [],
      accounts: [],
      stop: { onDeath: false, afterSec: 0 },
      enabled: true,
    }
  }

  function hydrate(raw) {
    if (!raw) return blankDraft()
    const trigger = raw.trigger || {}
    const stop = raw.stop || {}

    const triggerInfo = entryFor(triggers(), trigger.type) || triggers()[0]
    const hydratedTrigger = { type: triggerInfo.type, ...blankFields(triggerInfo) }
    for (const field of fieldsOf(triggerInfo)) {
      if (trigger[field.key] !== undefined && trigger[field.key] !== null) {
        hydratedTrigger[field.key] = trigger[field.key]
      }
    }

    const steps = []
    if (Array.isArray(raw.steps)) {
      for (const step of raw.steps) {
        const info = entryFor(actions(), step && step.type)
        if (!info) continue
        const copy = { id: step.id, type: info.type, ...blankFields(info) }
        for (const field of fieldsOf(info)) {
          if (step[field.key] !== undefined && step[field.key] !== null) {
            copy[field.key] = step[field.key]
          }
        }
        steps.push(copy)
      }
    }

    return {
      id: raw.id || null,
      name: String(raw.name || ''),
      trigger: hydratedTrigger,
      steps,
      accounts: Array.isArray(raw.accounts) ? raw.accounts.map(String) : [],
      stop: {
        onDeath: stop.onDeath === true,
        afterSec: Number(stop.afterSec) || 0,
      },
      enabled: raw.enabled === true,
    }
  }

  function triggerSummary(trigger) {
    if (!trigger) return ''
    const info = triggerInfo(trigger.type)
    if (trigger.type === 'timer') return `Every ${formatSeconds(trigger.everySec)} while online`
    if (trigger.type === 'infinite') {
      return `Runs again ${formatSeconds(trigger.everySec)} after it finishes`
    }
    if (trigger.type === 'chat') {
      const match = String(trigger.match || '').trim()
      return match ? `Chat contains "${match}"` : 'No match text yet'
    }
    if (trigger.type === 'schedule') {
      return String(trigger.at || '').trim() ? `Daily at ${trigger.at}` : 'Pick a time'
    }
    return fieldSummary(info, trigger) || info.summary
  }

  function stepSummary(step) {
    if (!step) return ''
    const info = actionInfo(step.type)
    if (step.type === 'chat') return String(step.text || '').trim() || 'No message yet'
    if (step.type === 'wait') return `Pause ${formatSeconds(step.seconds)}`
    if (step.type === 'move') {
      return `Walk ${String(optionLabel(fieldsOf(info)[0] || {}, step.direction)).toLowerCase()} for ${
        step.seconds
      }s`
    }
    return fieldSummary(info, step) || info.summary
  }

  function stopSummary(stop) {
    const parts = []
    if (stop && stop.onDeath) parts.push('stops on death')
    if (stop && Number(stop.afterSec) > 0) parts.push(`stops after ${formatSeconds(stop.afterSec)}`)
    return parts.length ? parts.join(' - ') : 'No stop conditions'
  }

  function accountCountLabel(count) {
    return `${count} account${count === 1 ? '' : 's'}`
  }

  function selectedStepIndex() {
    if (!state.draft || !state.selectedNode || !state.selectedNode.step) return -1
    return state.draft.steps.findIndex((step) => step.id === state.selectedNode.step)
  }

  function sameNode(a, b) {
    if (a === b) return true
    return !!(a && b && a.step && b.step && a.step === b.step)
  }

  // -------------------------------------------------------------------------
  // presets, stats and activity
  // -------------------------------------------------------------------------
  function countText(value) {
    return String(Number(value) || 0)
  }

  function presetById(id) {
    return PRESETS.find((preset) => preset.id === id) || null
  }

  function presetSavedMacro(preset) {
    if (!preset) return null
    const name = preset.name.trim().toLowerCase()
    return (
      state.macros.find(
        (macro) => String(macro.name || '').trim().toLowerCase() === name
      ) || null
    )
  }

  function presetActionCount(preset) {
    return Array.isArray(preset.steps) ? preset.steps.length : 0
  }

  function presetDraft(preset) {
    const triggerInfo = entryFor(triggers(), preset.trigger.type) || triggers()[0]
    const trigger = { type: triggerInfo.type, ...blankFields(triggerInfo), ...preset.trigger }
    const steps = preset.steps.map((config) => {
      const info = entryFor(actions(), config.type) || actions()[0]
      return { ...blankStep(info.type), ...config }
    })
    return {
      name: preset.name,
      trigger,
      steps,
      accounts: [],
      stop: { onDeath: false, afterSec: 0 },
      enabled: true,
    }
  }

  function sortedPresets() {
    const needle = state.presetSearch.trim().toLowerCase()
    const list = PRESETS.filter((preset) => {
      if (!needle) return true
      return `${preset.name} ${preset.tagline} ${preset.copy}`.toLowerCase().includes(needle)
    })
    if (state.presetSort === 'popular') {
      return list.slice().sort((a, b) => b.popularity - a.popularity)
    }
    if (state.presetSort === 'all') {
      return list.slice().sort((a, b) => a.name.localeCompare(b.name))
    }
    return list.slice().sort((a, b) => b.added - a.added)
  }

  function renderPresets() {
    if (!elements.presetGrid) return
    const list = sortedPresets()
    if (elements.presetCount) {
      elements.presetCount.textContent = `${countText(list.length)} preset${list.length === 1 ? '' : 's'}`
    }
    if (!list.length) {
      elements.presetGrid.innerHTML =
        '<p class="preset-empty">No preset matches that search. Try “sell”, “chat” or “respawn”.</p>'
      return
    }
    elements.presetGrid.innerHTML = list
      .map((preset) => {
        const saved = presetSavedMacro(preset)
        const installed = !!saved
        const on = installed && !!saved.enabled
        const actionsCount = presetActionCount(preset)
        const actionLabel = `${actionsCount} action${actionsCount === 1 ? '' : 's'}`
        return `
          <article class="preset-card${installed ? ' is-installed' : ''}${installed && !on ? ' is-off' : ''}">
            <div class="preset-card-head">
              <span class="preset-icon">${icon(preset.icon)}</span>
              <div class="preset-card-copy">
                <strong>${esc(preset.name)}</strong>
                <small>${esc(preset.tagline)}</small>
              </div>
              <label class="switch preset-toggle" title="${
                installed
                  ? `Enable or pause ${esc(preset.name)}`
                  : `Import and enable ${esc(preset.name)}`
              }">
                <input type="checkbox" data-preset-toggle="${esc(preset.id)}"${
                  on ? ' checked' : ''
                }${state.busy ? ' disabled' : ''}>
                <span class="switch-track"></span>
                <span class="sr-only">Enable ${esc(preset.name)}</span>
              </label>
            </div>
            <p class="preset-copy">${esc(preset.copy)}</p>
            <div class="preset-foot">
              <span class="preset-meta">1 trigger &middot; ${esc(actionLabel)}</span>
              <button class="preset-import" type="button" data-preset-import="${esc(preset.id)}"${
                state.busy ? ' disabled' : ''
              }>${installed ? 'Edit' : 'Import'}</button>
            </div>
          </article>`
      })
      .join('')
  }

  function renderActionPalette() {
    if (!elements.actionPalette) return
    elements.actionPalette.innerHTML = actions()
      .map(
        (action) =>
          `<button class="action-chip" type="button" data-add-action="${esc(
            action.type
          )}" data-drag-action="${esc(action.type)}" title="Drag into the flow, or click to append. ${esc(
            action.summary
          )}">${icon(action.icon)}<span>${esc(action.label)}</span></button>`
      )
      .join('')
  }

  function activityTime(date) {
    try {
      return new Intl.DateTimeFormat(undefined, {
        hour: '2-digit',
        minute: '2-digit',
      }).format(date)
    } catch (_) {
      return date.toLocaleTimeString()
    }
  }

  function renderActivity() {
    if (!elements.activityList) return
    if (!state.activity.length) {
      elements.activityList.innerHTML =
        '<p class="activity-empty">No runs yet in this session. Press Run now, or let a trigger fire.</p>'
      return
    }
    elements.activityList.innerHTML = state.activity
      .map(
        (entry) => `
        <div class="activity-row">
          <span><strong>${esc(entry.name)}</strong> &middot; <span class="${
            entry.ok ? 'is-ok' : 'is-bad'
          }">${esc(entry.summary)}</span></span>
          <span class="activity-time">${esc(activityTime(entry.at))}</span>
        </div>`
      )
      .join('')
  }

  function pushActivity(entry) {
    state.activity.unshift({ at: new Date(), ...entry })
    state.activity = state.activity.slice(0, 6)
    renderActivity()
  }

  function macroStats() {
    let assigned = 0
    let daily = 0
    for (const macro of state.macros) {
      const accounts = Array.isArray(macro.accounts) ? macro.accounts.length : 0
      assigned += accounts
      if (!macro.enabled) continue
      const trigger = macro.trigger || {}
      const every = Number(trigger.everySec)
      if ((trigger.type === 'timer' || trigger.type === 'infinite') && every > 0) {
        daily += Math.floor(86400 / every) * Math.max(1, accounts)
      }
    }
    return {
      macros: state.macros.length,
      assigned,
      triggers: triggers().length,
      actions: actions().length,
      daily,
    }
  }

  function reportEmbedStats() {
    if (!IS_EMBED || window.parent === window) return
    window.parent.postMessage(
      { type: 'helix:macro-stats', stats: macroStats() },
      window.location.origin
    )
  }

  // -------------------------------------------------------------------------
  // API
  // -------------------------------------------------------------------------
  async function api(path, options = {}) {
    const init = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    }
    const device = window.helixDevice
    if (device && device.headers) Object.assign(init.headers, device.headers)
    else if (device && device.id) init.headers[device.header || 'X-Helix-Device'] = device.id
    if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(options.body)
    }

    const response = await fetch(path, init)
    let data = null
    try {
      data = await response.json()
    } catch (_) {
      data = null
    }

    if (response.status === 401) {
      window.location.replace('/login')
      throw new Error('Please sign in again.')
    }
    if (!response.ok) {
      const error = new Error((data && data.error) || 'That request did not work.')
      error.status = response.status
      throw error
    }
    return data
  }

  // -------------------------------------------------------------------------
  // page states
  // -------------------------------------------------------------------------
  function showApp() {
    if (elements.loading) elements.loading.hidden = true
    if (elements.locked) elements.locked.hidden = true
    if (elements.app) elements.app.hidden = false
  }

  function showLocked() {
    if (elements.loading) elements.loading.hidden = true
    if (elements.app) elements.app.hidden = true
    if (elements.locked) elements.locked.hidden = false
  }

  function showFatal(error) {
    if (!elements.loading) return
    elements.loading.replaceChildren()
    const iconNode = document.createElement('span')
    iconNode.className = 'notice-icon'
    iconNode.textContent = '!'
    const title = document.createElement('strong')
    title.textContent = 'Could not load your macro studio.'
    const copy = document.createElement('p')
    copy.textContent = (error && error.message) || 'Try again in a moment.'
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'btn btn-ghost btn-small'
    retry.textContent = 'Try again'
    retry.addEventListener('click', () => window.location.reload())
    elements.loading.append(iconNode, title, copy, retry)
  }

  function applyPayload(data) {
    if (!data) return
    if (Array.isArray(data.macros)) state.macros = data.macros
    if (Array.isArray(data.accounts)) state.accounts = data.accounts
    if (data.catalog) state.catalog = data.catalog
    if (data.limits) state.limits = data.limits
  }

  // -------------------------------------------------------------------------
  // rendering
  // -------------------------------------------------------------------------
  function renderAll() {
    renderPresets()
    renderPlan()
    renderLibrary()
    renderAssignments()
    renderToolbar()
    renderFlow()
    renderInspector()
    renderActionPalette()
    renderActivity()
    renderSaveState()
    renderStatus()
    reportEmbedStats()
  }

  function renderLibrary() {
    if (!elements.library) return
    if (!state.macros.length) {
      elements.library.innerHTML =
        '<p class="macro-empty">No saved macros yet. Use New macro or import a preset above to start.</p>'
      return
    }
    elements.library.innerHTML = state.macros
      .map((macro) => {
        const active = macro.id === state.selectedId ? ' is-active' : ''
        const steps = `${macro.steps.length} step${macro.steps.length === 1 ? '' : 's'}`
        const accounts = macro.accounts.length
          ? accountCountLabel(macro.accounts.length)
          : 'no accounts'
        return `
          <button class="macro-nav-item${active}" type="button" data-macro-id="${esc(macro.id)}">
            <strong>${esc(macro.name)}</strong>
            <small>${esc(triggerInfo(macro.trigger.type).label)} - ${esc(steps)} - ${esc(accounts)}</small>
          </button>`
      })
      .join('')
  }

  function assignmentCountText(macro) {
    const linked = state.accounts.filter((account) => macro.accounts.includes(account.authKey))
    if (!linked.length) return 'Not assigned'
    return `${linked.length}/${state.accounts.length}`
  }

  function assignmentCard(macro) {
    const active = macro.id === state.selectedId ? ' is-active' : ''
    const off = macro.enabled ? '' : ' is-off'
    const steps = `${macro.steps.length} step${macro.steps.length === 1 ? '' : 's'}`
    const linked = state.accounts.filter((account) => macro.accounts.includes(account.authKey))
    const accounts = state.accounts.length
      ? state.accounts
          .map((account) => {
            const on = macro.accounts.includes(account.authKey)
            return `
              <label class="assignment-account${on ? ' is-on' : ''}" title="${esc(
                statusInfo(account).label
              )}">
                <input type="checkbox" data-assign-macro="${esc(macro.id)}" data-assign-account="${esc(
                  account.authKey
                )}"${on ? ' checked' : ''}>
                <span>${esc(accountName(account))}</span>
              </label>`
          })
          .join('')
      : '<p class="assignment-note">No Minecraft accounts linked yet. <a href="/dashboard">Link one on the dashboard</a> to assign macros.</p>'

    return `
      <article class="assignment-card${active}${off}" data-assignment-card="${esc(macro.id)}">
        <div class="assignment-card-head">
          <div class="assignment-card-copy">
            <strong>${esc(macro.name)}</strong>
            <small>${esc(triggerInfo(macro.trigger.type).label)} - ${esc(steps)}</small>
          </div>
          <span class="assignment-count${linked.length ? ' is-set' : ''}" data-assign-count="${esc(
            macro.id
          )}">${esc(assignmentCountText(macro))}</span>
        </div>
        <div class="assignment-accounts">${accounts}</div>
        <div class="assignment-foot">
          <label class="switch assignment-switch" title="Enable or pause this macro">
            <input type="checkbox" data-assign-enabled="${esc(macro.id)}"${macro.enabled ? ' checked' : ''}>
            <span class="switch-track"></span>
            <span class="sr-only">Enable ${esc(macro.name)}</span>
          </label>
          <span class="assignment-foot-text">${macro.enabled ? 'Enabled' : 'Paused'}</span>
          <button class="text-link assignment-edit" type="button" data-assign-edit="${esc(
            macro.id
          )}">Edit macro</button>
        </div>
      </article>`
  }

  function renderAssignments() {
    if (!elements.assignments) return
    if (!state.macros.length) {
      elements.assignments.innerHTML =
        '<p class="assignment-empty">No saved macros yet. Name one above and press Save; it will show up here.</p>'
      return
    }
    elements.assignments.innerHTML = state.macros.map(assignmentCard).join('')
  }

  function scheduleAssignmentSave(id) {
    const timer = state.assignmentTimers.get(id)
    if (timer) window.clearTimeout(timer)
    state.assignmentTimers.set(
      id,
      window.setTimeout(() => persistAssignment(id), 400)
    )
  }

  async function persistAssignment(id) {
    state.assignmentTimers.delete(id)
    const macro = state.macros.find((entry) => entry.id === id)
    if (!macro) return
    if (elements.assignmentsState) elements.assignmentsState.textContent = 'Saving...'
    const body = {
      id: macro.id,
      name: macro.name,
      trigger: macro.trigger,
      steps: macro.steps,
      accounts: macro.accounts.slice(),
      stop: macro.stop,
      enabled: macro.enabled,
    }
    try {
      await api(`/api/macros/${encodeURIComponent(id)}`, { method: 'PUT', body })
      if (elements.assignmentsState) elements.assignmentsState.textContent = 'Saved'
      renderPresets()
      reportEmbedStats()
    } catch (error) {
      if (elements.assignmentsState) elements.assignmentsState.textContent = ''
      toast(error.message, 'error')
      try {
        const data = await api('/api/macros')
        applyPayload(data)
        if (state.draft && state.draft.id) {
          const fresh = state.macros.find((entry) => entry.id === state.draft.id)
          if (fresh) state.draft.accounts = fresh.accounts.slice()
        }
        renderAll()
      } catch (_) {
        /* the toast above already explains the failure */
      }
    }
  }

  function renderToolbar() {
    if (!state.draft) return
    if (elements.name && document.activeElement !== elements.name) {
      elements.name.value = state.draft.name
    }
    if (elements.name) elements.name.maxLength = limit('name', 48)
    if (elements.enabled) elements.enabled.checked = !!state.draft.enabled
    if (elements.accountsLabel) {
      const count = state.draft.accounts.length
      elements.accountsLabel.textContent = count ? accountCountLabel(count) : 'Accounts'
    }
    if (elements.run) {
      elements.run.disabled = !state.draft.id || state.running
      elements.run.textContent = state.running ? 'Running...' : 'Run now'
      elements.run.title = state.draft.id
        ? 'Run this macro on its assigned accounts now'
        : 'Save this macro before running it'
    }
    if (elements.save) elements.save.disabled = state.busy || state.running
    if (elements.badgeTrigger) {
      const info = triggerInfo(state.draft.trigger.type)
      elements.badgeTrigger.textContent = info.label
      elements.badgeTrigger.classList.add('is-trigger')
    }
    if (elements.badgeSteps) {
      const count = state.draft.steps.length
      elements.badgeSteps.textContent = `${count} action${count === 1 ? '' : 's'}`
    }
  }

  function renderSaveState() {
    if (!elements.saveState || !state.draft) return
    let text = 'Saved'
    let pending = false
    if (!state.draft.id) {
      text = 'Draft'
      pending = true
    } else if (state.dirty) {
      text = 'Unsaved changes'
      pending = true
    }
    elements.saveState.textContent = text
    elements.saveState.classList.toggle('is-dirty', pending)
  }

  function renderStatus() {
    if (!elements.canvasStatus) return
    const status = state.status || {}
    elements.canvasStatus.textContent = status.text || ''
    elements.canvasStatus.className = `canvas-status${
      status.kind === 'ok' ? ' is-ok' : status.kind === 'error' ? ' is-error' : ''
    }`
  }

  function setStatus(text, kind = '') {
    state.status = { text: text || '', kind }
    renderStatus()
  }

  function renderFlow() {
    if (!elements.flow || !state.draft) return
    const draft = state.draft
    const selected = state.selectedNode
    const parts = []

    const triggerActive = selected === 'trigger' ? ' is-selected' : ''
    parts.push(`
      <div class="macro-node is-trigger${triggerActive}" role="button" tabindex="0" data-select-trigger
        aria-label="Trigger: ${esc(triggerInfo(draft.trigger.type).label)}">
        <span class="macro-node-icon">${icon(triggerInfo(draft.trigger.type).icon)}</span>
        <span class="macro-node-copy">
          <span class="macro-node-kicker">Trigger</span>
          <span class="macro-node-title">${esc(triggerInfo(draft.trigger.type).label)}</span>
          <span class="macro-node-sub">${esc(triggerSummary(draft.trigger))}</span>
        </span>
        <span class="macro-node-port" aria-hidden="true"></span>
      </div>`)

    draft.steps.forEach((step, index) => {
      parts.push(`
        <div class="macro-link">
          <button class="macro-add" type="button" data-add-step="${index}" aria-label="Insert a step here">${icon(
            'plus'
          )}</button>
        </div>`)

      const info = actionInfo(step.type)
      const active = selected && selected.step === step.id ? ' is-selected' : ''
      const upDisabled = index === 0 ? ' disabled' : ''
      const downDisabled = index === draft.steps.length - 1 ? ' disabled' : ''
      parts.push(`
        <div class="macro-node${active}" role="button" tabindex="0" data-select-step="${esc(step.id)}"
          data-drag-step="${esc(step.id)}"
          aria-label="Step ${index + 1}: ${esc(info.label)}. Drag to reorder."
          title="Drag to reorder">
          <span class="macro-node-icon">${icon(info.icon)}</span>
          <span class="macro-node-copy">
            <span class="macro-node-kicker">Step ${index + 1}</span>
            <span class="macro-node-title">${esc(info.label)}</span>
            <span class="macro-node-sub">${esc(stepSummary(step))}</span>
          </span>
          <span class="macro-node-tools">
            <span class="macro-drag-grip" aria-hidden="true">${icon('grip')}</span>
            <button class="macro-tool" type="button" data-tool="up" data-step-id="${esc(
              step.id
            )}" aria-label="Move step up"${upDisabled}>${icon('up')}</button>
            <button class="macro-tool" type="button" data-tool="down" data-step-id="${esc(
              step.id
            )}" aria-label="Move step down"${downDisabled}>${icon('down')}</button>
            <button class="macro-tool" type="button" data-tool="delete" data-step-id="${esc(
              step.id
            )}" aria-label="Delete step">${icon('trash')}</button>
          </span>
        </div>`)
    })

    parts.push(`
      <div class="macro-link">
        <button class="macro-add" type="button" data-add-step="${draft.steps.length}" aria-label="Add a step">${icon(
          'plus'
        )}</button>
      </div>`)

    if (!draft.steps.length) {
      parts.push('<p class="macro-empty">Use + to add your first action.</p>')
    }

    const stopActive = selected === 'stop' ? ' is-selected' : ''
    const stopSet =
      (draft.stop && draft.stop.onDeath) || (draft.stop && Number(draft.stop.afterSec) > 0)
        ? ' is-set'
        : ''
    parts.push(`
      <div class="macro-node is-stop${stopSet}${stopActive}" role="button" tabindex="0" data-select-stop
        aria-label="Stop conditions">
        <span class="macro-node-icon">${icon('stop')}</span>
        <span class="macro-node-copy">
          <span class="macro-node-kicker">Finish</span>
          <span class="macro-node-title">Stop conditions</span>
          <span class="macro-node-sub">${esc(stopSummary(draft.stop))}</span>
        </span>
      </div>`)

    elements.flow.innerHTML = parts.join('')
  }

  function optionCards(list, activeType, attr, query) {
    const needle = String(query || '').trim().toLowerCase()
    return list
      .map((entry) => {
        const active = entry.type === activeType
        const haystack = `${entry.label} ${entry.summary} ${entry.type}`.toLowerCase()
        const hidden = needle && !haystack.includes(needle) ? ' is-hidden' : ''
        return `
          <button class="option-card${active ? ' is-active' : ''}${hidden}" type="button"
            data-${attr}="${esc(entry.type)}" aria-pressed="${active ? 'true' : 'false'}">
            <span class="option-icon">${icon(entry.icon)}</span>
            <strong>${esc(entry.label)}</strong>
            <small>${esc(entry.summary)}</small>
          </button>`
      })
      .join('')
  }

  function paletteHtml(kind, list, activeType) {
    const isTrigger = kind === 'trigger'
    const query = state.paletteSearch[kind] || ''
    const noun = isTrigger ? 'trigger' : 'action'
    return `
      <label class="palette-search">
        <span class="palette-search-icon" aria-hidden="true">${icon('look')}</span>
        <input class="input" type="search" autocomplete="off" spellcheck="false"
          placeholder="Search ${list.length} ${noun}s..." aria-label="Search ${noun}s"
          data-palette-search="${kind}" value="${esc(query)}">
      </label>
      <div class="option-grid" data-palette-grid="${kind}">${optionCards(
        list,
        activeType,
        isTrigger ? 'trigger-type' : 'action-type',
        query
      )}</div>
      <p class="palette-empty" data-palette-empty="${kind}" hidden>No ${noun} matches that search.</p>`
  }

  function applyPaletteFilter(input) {
    if (!input) return
    const kind = input.dataset.paletteSearch
    const query = input.value.trim().toLowerCase()
    state.paletteSearch[kind] = input.value
    const fields = input.closest('.inspector') || document
    const grid = fields.querySelector(`[data-palette-grid="${kind}"]`)
    if (!grid) return
    let shown = 0
    grid.querySelectorAll('[data-trigger-type], [data-action-type]').forEach((card) => {
      const match = !query || card.textContent.toLowerCase().includes(query)
      card.classList.toggle('is-hidden', !match)
      if (match) shown += 1
    })
    const empty = fields.querySelector(`[data-palette-empty="${kind}"]`)
    if (empty) empty.hidden = shown > 0
  }

  function writeField(target) {
    if (!state.draft || !target) return
    const scope = target.dataset.fieldScope
    const key = target.dataset.fieldKey
    if (!scope || !key) return
    let value = target.value
    if (target.type === 'number') value = target.value === '' ? '' : Number(target.value)
    if (scope === 'trigger') {
      state.draft.trigger[key] = value
    } else {
      const step = state.draft.steps.find((entry) => entry.id === target.dataset.stepId)
      if (!step) return
      step[key] = value
    }
    markDirty()
  }

  function runResultHtml(run) {
    const rows = (Array.isArray(run.results) ? run.results : [])
      .map((result) => {
        const label = result.account || result.authKey || 'Account'
        const reason = result.reason || (result.ok ? 'Done' : 'Failed')
        return `<div><span class="${result.ok ? 'is-ok' : 'is-bad'}">${
          result.ok ? '&#10003;' : '&#10005;'
        } ${esc(label)}</span> - ${esc(reason)}</div>`
      })
      .join('')
    const fallback =
      run.reason && !rows ? `<div>${esc(run.reason)}</div>` : rows
    return `<div class="macro-run-result"><strong>${
      run.ok ? 'Last run finished' : 'Last run failed'
    }</strong>${fallback}</div>`
  }

  function triggerInspector() {
    const draft = state.draft
    const info = triggerInfo(draft.trigger.type)
    const fields = fieldsOf(info).map((field) =>
      fieldHtml(field, draft.trigger[field.key], 'trigger')
    )

    if (!fields.length) {
      fields.push(
        '<p class="inspector-note">This trigger has no extra options. It fires by itself while an assigned account is online.</p>'
      )
    }

    return `
      <div class="inspector-head">
        <p class="inspector-kicker">Trigger</p>
        <h2 class="inspector-title">${esc(info.label)}</h2>
        <p class="inspector-copy">${esc(info.summary)}</p>
      </div>
      ${paletteHtml('trigger', triggers(), draft.trigger.type)}
      <div class="inspector-fields">${fields.join('')}</div>
      <div class="inspector-actions">
        <button class="btn btn-ghost btn-small" type="button" data-run-inline>Run now</button>
        ${
          draft.id
            ? '<button class="btn btn-danger btn-small" type="button" data-delete-macro>Delete macro</button>'
            : ''
        }
      </div>
      <p class="inspector-note">${
        draft.accounts.length
          ? `Runs only on the ${esc(accountCountLabel(draft.accounts.length))} you assigned.`
          : 'No accounts assigned yet. Pick them in Account assignments below.'
      }</p>
      ${
        draft.trigger.type === 'infinite'
          ? '<p class="inspector-note">Infinite runs the steps in order, waits the pause, then starts again while the account stays online.</p>'
          : ''
      }
      ${
        draft.trigger.type === 'infinite' && !draft.steps.length
          ? '<p class="inspector-note">Add at least one step, otherwise the loop has nothing to do.</p>'
          : ''
      }`
  }

  function stepInspector(index) {
    const draft = state.draft
    const step = draft.steps[index]
    const info = actionInfo(step.type)
    const fields = fieldsOf(info).map((field) => fieldHtml(field, step[field.key], 'step', step.id))

    if (!fields.length) {
      fields.push(
        '<p class="inspector-note">This step has no options. It runs as soon as the run reaches it.</p>'
      )
    }

    return `
      <div class="inspector-head">
        <p class="inspector-kicker">Step ${index + 1} of ${draft.steps.length}</p>
        <h2 class="inspector-title">${esc(info.label)}</h2>
        <p class="inspector-copy">${esc(info.summary)}</p>
      </div>
      ${paletteHtml('step', actions(), step.type)}
      <div class="inspector-fields">${fields.join('')}</div>
      <div class="inspector-actions">
        <button class="btn btn-ghost btn-small" type="button" data-step-up${
          index === 0 ? ' disabled' : ''
        }>Move up</button>
        <button class="btn btn-ghost btn-small" type="button" data-step-down${
          index === draft.steps.length - 1 ? ' disabled' : ''
        }>Move down</button>
        <button class="btn btn-danger btn-small" type="button" data-step-delete>Delete step</button>
      </div>`
  }

  function stopInspector() {
    const stop = state.draft.stop
    return `
      <div class="inspector-head">
        <p class="inspector-kicker">Stop conditions</p>
        <h2 class="inspector-title">When should a run end?</h2>
        <p class="inspector-copy">These are checked between steps. Leave both off to always run every step.</p>
      </div>
      <div class="inspector-fields">
        <label class="choice-row">
          <span class="choice-copy">
            <strong>Stop after a death</strong>
            <small>End this run if the account dies before the steps finish.</small>
          </span>
          <span class="switch">
            <input type="checkbox" data-stop-death${stop.onDeath ? ' checked' : ''}>
            <span class="switch-track"></span>
          </span>
        </label>
        <label class="field">
          <span class="field-label">Stop after (seconds)</span>
          <input class="input" type="number" inputmode="numeric" min="0"
            max="${limit('maxRun', 3600)}" step="5" value="${esc(stop.afterSec)}" data-stop-after>
          <span class="field-hint">0 means no time limit. Up to ${formatSeconds(
            limit('maxRun', 3600)
          )} per run.</span>
        </label>
      </div>
      <p class="inspector-note">A run also ends early if the account disconnects or a step fails.</p>`
  }

  function renderInspector() {
    if (!elements.inspector) return
    if (!state.draft) {
      elements.inspector.innerHTML = `
        <div class="inspector-head">
          <p class="inspector-kicker">Macro studio</p>
          <h2 class="inspector-title">Start with a trigger.</h2>
          <p class="inspector-copy">Create a macro, choose what starts it, then add the actions it should run.</p>
        </div>
        <div class="inspector-actions">
          <button class="btn btn-pink btn-small" type="button" data-new-inline>New macro</button>
        </div>`
      return
    }

    let html = ''
    if (state.lastRun) html += runResultHtml(state.lastRun)

    if (state.selectedNode === 'stop') {
      html += stopInspector()
    } else if (state.selectedNode && state.selectedNode.step) {
      const index = selectedStepIndex()
      if (index < 0) {
        state.selectedNode = 'trigger'
        html += triggerInspector()
      } else {
        html += stepInspector(index)
      }
    } else {
      html += triggerInspector()
    }

    elements.inspector.innerHTML = html
  }

  function renderAccountOptions() {
    if (!elements.accountOptions) return
    if (!state.accounts.length) {
      elements.accountOptions.innerHTML = `
        <div class="macro-account-empty">
          No Minecraft accounts are linked yet.
          <a href="/dashboard">Link one on the dashboard</a> to run macros.
        </div>`
      updateAccountSummary()
      return
    }

    elements.accountOptions.innerHTML = state.accounts
      .map((account) => {
        const info = statusInfo(account)
        const checked = state.accountDraft.has(account.authKey)
        const strong = accountName(account)
        const small = account.username && account.label && account.label !== account.username
          ? account.label
          : account.online
            ? 'Ready to run now'
            : 'Skipped while offline'
        return `
          <label class="account-choice">
            <input type="checkbox" value="${esc(account.authKey)}" data-account-key${
              checked ? ' checked' : ''
            }>
            <span class="account-choice-copy">
              <strong>${esc(strong)}</strong>
              <small>${esc(small)}</small>
            </span>
            <span class="status status-${info.kind}"><i></i>${esc(info.label)}</span>
          </label>`
      })
      .join('')
    updateAccountSummary()
  }

  function updateAccountSummary() {
    if (!elements.accountSummary) return
    const count = state.accountDraft.size
    elements.accountSummary.textContent = `${accountCountLabel(count)} selected`
  }

  // -------------------------------------------------------------------------
  // draft mutations
  // -------------------------------------------------------------------------
  function markDirty() {
    if (!state.draft) return
    state.dirty = true
    renderSaveState()
    renderFlow()
    renderLibrary()
    renderToolbar()
  }

  function selectNode(node) {
    if (sameNode(state.selectedNode, node)) return
    state.selectedNode = node
    renderFlow()
    renderInspector()
  }

  function syncNameField() {
    if (elements.name) elements.name.value = state.draft ? state.draft.name : ''
  }

  function selectSaved(macro, options = {}) {
    state.draft = hydrate(macro)
    state.selectedId = macro.id
    state.selectedNode = 'trigger'
    state.dirty = false
    state.paletteSearch = { trigger: '', step: '' }
    state.lastRun = null
    setStatus('')
    renderAll()
    syncNameField()
    if (options.focus) {
      const input = elements.name
      if (input) {
        input.focus()
        input.select()
      }
    }
  }

  function startNew(options = {}) {
    state.draft = blankDraft()
    state.selectedId = null
    state.selectedNode = 'trigger'
    state.dirty = false
    state.paletteSearch = { trigger: '', step: '' }
    state.lastRun = null
    setStatus('')
    renderAll()
    syncNameField()
    if (options.focus && elements.name) elements.name.focus()
  }

  function switchTo(next) {
    if (!state.dirty) {
      next()
      return
    }
    askConfirm({
      title: 'Discard unsaved changes?',
      copy: 'This macro has edits that have not been saved. Switching now will lose them.',
      ok: 'Discard changes',
      danger: true,
      onConfirm: () => {
        state.dirty = false
        next()
      },
    })
  }

  async function installPreset(preset, options = {}) {
    if (!preset || state.busy) return
    const existing = presetSavedMacro(preset)

    if (existing) {
      if (options.enable !== undefined) {
        if (!!existing.enabled === options.enable) return
        state.busy = true
        renderPresets()
        try {
          const data = await api(`/api/macros/${encodeURIComponent(existing.id)}`, {
            method: 'PUT',
            body: {
              id: existing.id,
              name: existing.name,
              trigger: existing.trigger,
              steps: existing.steps,
              accounts: existing.accounts,
              stop: existing.stop,
              enabled: options.enable,
            },
          })
          applyPayload(data)
          if (state.draft && state.draft.id === existing.id) {
            state.draft.enabled = options.enable
          }
          toast(
            options.enable ? `${preset.name} enabled.` : `${preset.name} paused.`,
            'success'
          )
        } catch (error) {
          toast(error.message, 'error')
        } finally {
          state.busy = false
          renderAll()
        }
        return
      }
      switchTo(() => selectSaved(existing))
      return
    }

    state.busy = true
    renderPresets()
    try {
      const data = await api('/api/macros', { method: 'POST', body: presetDraft(preset) })
      applyPayload(data)
      if (data && data.macro) selectSaved(data.macro)
      toast(`${preset.name} added to your macros.`, 'success')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      state.busy = false
      renderAll()
    }
  }

  function resetDraft() {
    if (!state.draft) return
    if (!state.dirty) {
      toast('The builder already matches the saved macro.')
      return
    }
    askConfirm({
      title: 'Reset the builder?',
      copy: 'Unsaved edits to this macro will be discarded and the saved version will be loaded again.',
      ok: 'Reset builder',
      danger: true,
      onConfirm: () => {
        const saved = state.draft && state.draft.id
          ? state.macros.find((macro) => macro.id === state.draft.id)
          : null
        if (saved) selectSaved(saved)
        else startNew()
        toast('Builder reset.', 'success')
      },
    })
  }

  function addStep(index, type = 'chat') {
    if (!state.draft) return
    const step = blankStep(entryFor(actions(), type) ? type : 'chat')
    const at = Math.max(0, Math.min(Number(index) || 0, state.draft.steps.length))
    state.draft.steps.splice(at, 0, step)
    state.selectedNode = { step: step.id }
    markDirty()
    renderInspector()
  }

  function setTriggerType(type) {
    if (!state.draft) return
    const info = entryFor(triggers(), type)
    if (!info) return
    const next = { type, ...blankFields(info) }
    for (const field of fieldsOf(info)) {
      if (state.draft.trigger[field.key] !== undefined) next[field.key] = state.draft.trigger[field.key]
    }
    state.draft.trigger = next
    state.selectedNode = 'trigger'
    markDirty()
    renderInspector()
  }

  function setStepType(index, type) {
    if (!state.draft) return
    const current = state.draft.steps[index]
    if (!current) return
    const info = entryFor(actions(), type)
    if (!info) return
    const next = { id: current.id, type, ...blankFields(info) }
    for (const field of fieldsOf(info)) {
      if (current[field.key] !== undefined) next[field.key] = current[field.key]
    }
    state.draft.steps[index] = next
    state.selectedNode = { step: next.id }
    markDirty()
    renderInspector()
  }

  function moveStep(index, direction) {
    if (!state.draft) return
    const steps = state.draft.steps
    const to = index + direction
    if (index < 0 || index >= steps.length || to < 0 || to >= steps.length) return
    const [step] = steps.splice(index, 1)
    steps.splice(to, 0, step)
    markDirty()
    renderInspector()
  }

  function reorderStep(draggedId, targetId, after) {
    if (!state.draft) return
    const steps = state.draft.steps
    const from = steps.findIndex((step) => step.id === draggedId)
    if (from < 0) return
    const before = steps.map((step) => step.id).join('|')

    const [step] = steps.splice(from, 1)
    let to = steps.findIndex((entry) => entry.id === targetId)
    if (to < 0) to = steps.length
    else if (after) to += 1
    steps.splice(to, 0, step)

    if (steps.map((entry) => entry.id).join('|') === before) return
    state.selectedNode = { step: step.id }
    markDirty()
    renderInspector()
    const position = steps.findIndex((entry) => entry.id === step.id) + 1
    if (elements.canvasStatus) elements.canvasStatus.textContent = `Step moved to ${position}.`
  }

  function deleteStep(index) {
    if (!state.draft) return
    const steps = state.draft.steps
    if (index < 0 || index >= steps.length) return
    const removing = steps[index].id
    steps.splice(index, 1)
    if (state.selectedNode && state.selectedNode.step === removing) {
      state.selectedNode = 'trigger'
    }
    markDirty()
    renderInspector()
  }

  // -------------------------------------------------------------------------
  // save, run, delete
  // -------------------------------------------------------------------------
  function fieldProblem(info, values, label, node, stepId, scope) {
    for (const field of fieldsOf(info)) {
      const value = values ? values[field.key] : undefined
      const focus = `[data-field="${fieldToken(scope, field.key, stepId)}"]`
      if (field.required && !String(value === undefined || value === null ? '' : value).trim()) {
        return { message: `${label}: ${field.label} is required.`, node, focus }
      }
      if (field.type === 'number') {
        const number = Number(value)
        const min = field.min === undefined ? -Infinity : Number(field.min)
        const max = field.max === undefined ? Infinity : Number(field.max)
        if (!Number.isFinite(number) || number < min || number > max) {
          return {
            message: `${label}: ${field.label} must be a number between ${min} and ${max}.`,
            node,
            focus,
          }
        }
      }
      const text = String(value === undefined || value === null ? '' : value)
      if (field.maxLength && text.length > Number(field.maxLength)) {
        return {
          message: `${label}: ${field.label} is longer than ${field.maxLength} characters.`,
          node,
          focus,
        }
      }
    }
    return null
  }

  function validate() {
    const draft = state.draft
    if (!draft) return { message: 'Create a macro first.' }

    if (!String(draft.name || '').trim()) {
      return { message: 'Give this macro a name.', focus: '[data-name]' }
    }

    const triggerProblem = fieldProblem(
      triggerInfo(draft.trigger.type),
      draft.trigger,
      'The trigger',
      'trigger',
      null,
      'trigger'
    )
    if (triggerProblem) return triggerProblem

    for (let index = 0; index < draft.steps.length; index += 1) {
      const step = draft.steps[index]
      const problem = fieldProblem(
        actionInfo(step.type),
        step,
        `Step ${index + 1}`,
        { step: step.id },
        step.id,
        'step'
      )
      if (problem) return problem
    }

    return null
  }

  async function save() {
    if (!state.draft || state.busy) return
    const problem = validate()
    if (problem) {
      if (problem.node) state.selectedNode = problem.node
      renderAll()
      if (problem.openAccounts) openAccounts()
      toast(problem.message, 'error')
      if (problem.focus) {
        window.setTimeout(() => {
          const field = document.querySelector(problem.focus)
          if (field) field.focus()
        }, 0)
      }
      return
    }

    state.busy = true
    renderToolbar()
    const draft = state.draft
    if (draft.id && state.assignmentTimers.has(draft.id)) {
      window.clearTimeout(state.assignmentTimers.get(draft.id))
      state.assignmentTimers.delete(draft.id)
    }
    const payload = {
      name: String(draft.name).trim(),
      trigger: draft.trigger,
      steps: draft.steps,
      accounts: draft.accounts,
      stop: draft.stop,
      enabled: !!draft.enabled,
    }

    try {
      const data = draft.id
        ? await api(`/api/macros/${encodeURIComponent(draft.id)}`, {
            method: 'PUT',
            body: { ...payload, id: draft.id },
          })
        : await api('/api/macros', { method: 'POST', body: payload })

      applyPayload(data)
      if (data && data.macro) {
        selectSaved(data.macro)
      }
      const assigned = state.draft ? state.draft.accounts.length : 0
      if (!assigned && !state.accounts.length) {
        setStatus('Saved. Link an account to run it.', 'ok')
        toast('Macro saved. Link an account on the dashboard to run it.', 'success')
      } else if (!assigned) {
        setStatus('Saved. Assign an account below to start it.', 'ok')
        toast('Macro saved. Pick its accounts in Account assignments.', 'success')
      } else {
        setStatus('Saved. Ready to run.', 'ok')
        toast('Macro saved.', 'success')
      }
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      state.busy = false
      renderToolbar()
    }
  }

  async function runNow() {
    const draft = state.draft
    if (!draft || state.running) return
    if (!draft.id) {
      toast('Save this macro before running it.', 'error')
      return
    }
    if (state.dirty) {
      toast('Save your changes before running this macro.', 'error')
      return
    }
    if (!draft.accounts.length) {
      toast('Assign an account in Account assignments first.', 'error')
      const section = document.getElementById('assignments')
      if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }

    state.running = true
    renderToolbar()
    setStatus(`Running "${draft.name}"...`)
    try {
      const data = await api(`/api/macros/${encodeURIComponent(draft.id)}/run`, {
        method: 'POST',
        body: { accounts: draft.accounts },
      })
      const run = (data && data.run) || { ok: false, reason: 'The bot returned no result.' }
      state.lastRun = run
      const results = Array.isArray(run.results) ? run.results : []
      const done = results.filter((entry) => entry.ok).length
      const failed = results.length - done
      if (run.ok && failed) {
        setStatus(`Ran on ${done} of ${results.length} accounts.`, 'ok')
        toast(`Macro ran on ${done} of ${results.length} accounts.`, 'success')
      } else if (run.ok) {
        setStatus(`Ran on ${accountCountLabel(done)}.`, 'ok')
        toast('Macro ran.', 'success')
      } else {
        setStatus(run.reason || 'The macro could not run.', 'error')
        toast(run.reason || 'The macro could not run.', 'error')
      }
      pushActivity({
        name: draft.name || 'Macro',
        ok: !!run.ok,
        summary: run.ok
          ? failed
            ? `ran on ${done} of ${results.length} accounts`
            : `ran on ${accountCountLabel(done)}`
          : run.reason || 'could not run',
      })
      renderInspector()
    } catch (error) {
      setStatus(error.message, 'error')
      toast(error.message, 'error')
      pushActivity({ name: draft.name || 'Macro', ok: false, summary: error.message })
    } finally {
      state.running = false
      renderToolbar()
    }
  }

  async function deleteMacro() {
    const draft = state.draft
    if (!draft || !draft.id) return
    if (state.assignmentTimers.has(draft.id)) {
      window.clearTimeout(state.assignmentTimers.get(draft.id))
      state.assignmentTimers.delete(draft.id)
    }
    const data = await api(`/api/macros/${encodeURIComponent(draft.id)}`, { method: 'DELETE' })
    applyPayload(data)
    toast('Macro deleted.', 'success')
    if (state.macros.length) selectSaved(state.macros[0])
    else startNew()
  }

  function askDelete() {
    if (!state.draft || !state.draft.id) return
    askConfirm({
      title: 'Delete this macro?',
      copy: `"${state.draft.name}" and all of its steps will be removed. This cannot be undone.`,
      ok: 'Delete macro',
      danger: true,
      onConfirm: deleteMacro,
    })
  }

  // -------------------------------------------------------------------------
  // modals
  // -------------------------------------------------------------------------
  function openAccounts() {
    if (!state.draft) return
    state.accountDraft = new Set(state.draft.accounts)
    renderAccountOptions()
    if (elements.accountsModal) elements.accountsModal.hidden = false
  }

  function closeAccounts() {
    if (elements.accountsModal) elements.accountsModal.hidden = true
  }

  function commitAccounts() {
    if (!state.draft) return
    state.draft.accounts = state.accounts
      .filter((account) => state.accountDraft.has(account.authKey))
      .map((account) => account.authKey)
    markDirty()
    closeAccounts()
  }

  function selectAllAccounts(all) {
    if (all) state.accountDraft = new Set(state.accounts.map((account) => account.authKey))
    else state.accountDraft = new Set()
    $$('[data-account-key]').forEach((input) => {
      input.checked = state.accountDraft.has(input.value)
    })
    updateAccountSummary()
  }

  function askConfirm(options) {
    state.confirm = options
    if (elements.confirmTitle) elements.confirmTitle.textContent = options.title || 'Are you sure?'
    if (elements.confirmCopy) elements.confirmCopy.textContent = options.copy || ''
    if (elements.confirmOk) {
      elements.confirmOk.textContent = options.ok || 'Confirm'
      elements.confirmOk.className = `btn ${options.danger ? 'btn-danger' : 'btn-pink'} btn-small`
      elements.confirmOk.disabled = false
    }
    if (elements.confirmModal) elements.confirmModal.hidden = false
  }

  function closeConfirm() {
    state.confirm = null
    if (elements.confirmModal) elements.confirmModal.hidden = true
    if (elements.confirmOk) elements.confirmOk.disabled = false
  }

  function confirmAccepted() {
    const handler = state.confirm && state.confirm.onConfirm
    if (!handler) {
      closeConfirm()
      return
    }
    if (elements.confirmOk) elements.confirmOk.disabled = true
    Promise.resolve()
      .then(handler)
      .catch((error) => toast(error.message, 'error'))
      .finally(closeConfirm)
  }

  // -------------------------------------------------------------------------
  // load
  // -------------------------------------------------------------------------
  async function load() {
    try {
      const me = await api('/api/me')
      if (!me || !me.access || !me.access.ok) {
        showLocked()
        return
      }
      const data = await api('/api/macros')
      applyPayload(data)
      if (state.macros.length) selectSaved(state.macros[0])
      else startNew()
      showApp()
    } catch (error) {
      if (error.status === 403) {
        showLocked()
        return
      }
      showFatal(error)
    }
  }

  // -------------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------------
  if (elements.name) {
    elements.name.addEventListener('input', () => {
      if (!state.draft) return
      state.draft.name = elements.name.value
      markDirty()
    })
  }

  if (elements.enabled) {
    elements.enabled.addEventListener('change', () => {
      if (!state.draft) return
      state.draft.enabled = elements.enabled.checked
      markDirty()
    })
  }

  if (elements.save) {
    elements.save.addEventListener('click', (event) => {
      event.preventDefault()
      save()
    })
  }

  if (elements.run) {
    elements.run.addEventListener('click', (event) => {
      event.preventDefault()
      runNow()
    })
  }

  if (elements.newButton) {
    elements.newButton.addEventListener('click', () => {
      switchTo(() => startNew({ focus: true }))
    })
  }

  if (elements.presetGrid) {
    elements.presetGrid.addEventListener('change', (event) => {
      const toggle = event.target.closest('[data-preset-toggle]')
      if (!toggle) return
      const preset = presetById(toggle.dataset.presetToggle)
      if (preset) installPreset(preset, { enable: toggle.checked })
    })
    elements.presetGrid.addEventListener('click', (event) => {
      const button = event.target.closest('[data-preset-import]')
      if (!button) return
      const preset = presetById(button.dataset.presetImport)
      if (preset) installPreset(preset)
    })
  }

  if (elements.presetSearch) {
    elements.presetSearch.addEventListener('input', () => {
      state.presetSearch = elements.presetSearch.value
      renderPresets()
    })
  }

  if (elements.presetSort.length) {
    elements.presetSort.forEach((button) => {
      button.addEventListener('click', () => {
        state.presetSort = button.dataset.presetSort
        elements.presetSort.forEach((other) => {
          const active = other === button
          other.classList.toggle('is-active', active)
          other.setAttribute('aria-pressed', active ? 'true' : 'false')
        })
        renderPresets()
      })
    })
  }

  // -- pointer dragging -----------------------------------------------------
  // The studio lives in an iframe, and HTML5 drag events are unreliable there
  // (and on touch screens), so dragging is driven by pointer events instead.
  let dragState = null
  let suppressChipClickUntil = 0

  const clearDropMarks = () => {
    if (!elements.flow) return
    elements.flow.classList.remove('is-drop-end')
    elements.flow.querySelectorAll('.is-drop-before, .is-drop-after').forEach((node) => {
      node.classList.remove('is-drop-before', 'is-drop-after')
    })
  }

  function dropTargetAt(x, y) {
    const el = document.elementFromPoint(x, y)
    if (!el) return { step: null, flow: false }
    return {
      step: el.closest('[data-drag-step]'),
      flow: !!el.closest('.macro-flow'),
    }
  }

  function markDropTarget(x, y, drag) {
    clearDropMarks()
    const target = dropTargetAt(x, y)
    if (target.step && (drag.kind !== 'step' || target.step.dataset.dragStep !== drag.id)) {
      const rect = target.step.getBoundingClientRect()
      const after = y > rect.top + rect.height / 2
      target.step.classList.add(after ? 'is-drop-after' : 'is-drop-before')
      return
    }
    if (drag.kind === 'action' && target.flow) {
      elements.flow.classList.add('is-drop-end')
    }
  }

  function cleanupDrag() {
    if (!dragState) return
    if (dragState.ghost && dragState.ghost.parentNode) dragState.ghost.remove()
    if (dragState.node) dragState.node.classList.remove('is-dragging')
    if (dragState.chip) dragState.chip.classList.remove('is-dragging-source')
    dragState = null
    clearDropMarks()
    document.body.classList.remove('is-pointer-dragging')
  }

  if (elements.actionPalette) {
    elements.actionPalette.addEventListener('click', (event) => {
      if (performance.now() < suppressChipClickUntil) {
        event.preventDefault()
        return
      }
      const chip = event.target.closest('[data-add-action]')
      if (!chip || !state.draft) return
      addStep(state.draft.steps.length, chip.dataset.addAction)
    })
  }

  if (elements.reset) {
    elements.reset.addEventListener('click', resetDraft)
  }

  if (elements.activityToggle) {
    elements.activityToggle.addEventListener('change', paintActivity)
  }

  if (elements.accountsOpen) {
    elements.accountsOpen.addEventListener('click', openAccounts)
  }

  if (elements.library) {
    elements.library.addEventListener('click', (event) => {
      const item = event.target.closest('[data-macro-id]')
      if (!item) return
      const id = item.dataset.macroId
      if (id === state.selectedId) return
      const macro = state.macros.find((entry) => entry.id === id)
      if (!macro) return
      switchTo(() => selectSaved(macro))
    })
  }

  function updateAssignmentCard(macro) {
    if (!elements.assignments) return
    const card = elements.assignments.querySelector(`[data-assignment-card="${macro.id}"]`)
    if (!card) return
    card.classList.toggle('is-off', !macro.enabled)
    const stateLabel = card.querySelector('.assignment-foot-text')
    if (stateLabel) stateLabel.textContent = macro.enabled ? 'Enabled' : 'Paused'
    const count = card.querySelector(`[data-assign-count="${macro.id}"]`)
    if (count) {
      const text = assignmentCountText(macro)
      count.textContent = text
      count.classList.toggle('is-set', text !== 'Not assigned')
    }
  }

  if (elements.assignments) {
    elements.assignments.addEventListener('change', (event) => {
      const accountInput = event.target.closest('[data-assign-account]')
      if (accountInput) {
        const macro = state.macros.find((entry) => entry.id === accountInput.dataset.assignMacro)
        if (!macro) return
        const key = accountInput.dataset.assignAccount
        const next = new Set(macro.accounts)
        if (accountInput.checked) next.add(key)
        else next.delete(key)
        macro.accounts = Array.from(next)
        const chip = accountInput.closest('.assignment-account')
        if (chip) chip.classList.toggle('is-on', accountInput.checked)
        if (state.draft && state.draft.id === macro.id) {
          state.draft.accounts = macro.accounts.slice()
          renderToolbar()
        }
        updateAssignmentCard(macro)
        renderLibrary()
        renderPresets()
        reportEmbedStats()
        scheduleAssignmentSave(macro.id)
        return
      }

      const enabledInput = event.target.closest('[data-assign-enabled]')
      if (enabledInput) {
        const macro = state.macros.find((entry) => entry.id === enabledInput.dataset.assignEnabled)
        if (!macro) return
        macro.enabled = enabledInput.checked
        if (state.draft && state.draft.id === macro.id) {
          state.draft.enabled = macro.enabled
          if (elements.enabled) elements.enabled.checked = macro.enabled
        }
        updateAssignmentCard(macro)
        renderPresets()
        reportEmbedStats()
        scheduleAssignmentSave(macro.id)
      }
    })

    elements.assignments.addEventListener('click', (event) => {
      const edit = event.target.closest('[data-assign-edit]')
      if (!edit) return
      const macro = state.macros.find((entry) => entry.id === edit.dataset.assignEdit)
      if (!macro) return
      switchTo(() => {
        selectSaved(macro)
        window.requestAnimationFrame(() => {
          window.setTimeout(scrollBuilderIntoView, 80)
        })
      })
    })
  }

  if (elements.flow) {
    elements.flow.addEventListener('click', (event) => {
      const tool = event.target.closest('[data-tool]')
      if (tool) {
        event.preventDefault()
        const id = tool.dataset.stepId
        const index = state.draft
          ? state.draft.steps.findIndex((step) => step.id === id)
          : -1
        if (index < 0) return
        if (tool.dataset.tool === 'up') moveStep(index, -1)
        else if (tool.dataset.tool === 'down') moveStep(index, 1)
        else if (tool.dataset.tool === 'delete') deleteStep(index)
        return
      }

      const add = event.target.closest('[data-add-step]')
      if (add) {
        event.preventDefault()
        addStep(Number(add.dataset.addStep))
        return
      }

      if (event.target.closest('[data-select-trigger]')) {
        selectNode('trigger')
        return
      }
      if (event.target.closest('[data-select-stop]')) {
        selectNode('stop')
        return
      }
      const step = event.target.closest('[data-select-step]')
      if (step) {
        selectNode({ step: step.dataset.selectStep })
      }
    })

    document.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return
      if (!state.draft) return

      const chip = event.target.closest('[data-drag-action]')
      if (chip) {
        dragState = {
          kind: 'action',
          type: chip.dataset.dragAction,
          chip,
          startX: event.clientX,
          startY: event.clientY,
          active: false,
          ghost: null,
        }
        return
      }

      const node = event.target.closest('[data-drag-step]')
      if (node) {
        if (event.target.closest('button')) return
        dragState = {
          kind: 'step',
          id: node.dataset.dragStep,
          node,
          startX: event.clientX,
          startY: event.clientY,
          active: false,
          ghost: null,
        }
      }
    })

    window.addEventListener('pointermove', (event) => {
      if (!dragState) return
      const dx = event.clientX - dragState.startX
      const dy = event.clientY - dragState.startY

      if (!dragState.active) {
        if (Math.sqrt(dx * dx + dy * dy) < 6) return
        dragState.active = true
        document.body.classList.add('is-pointer-dragging')
        const source = dragState.chip || dragState.node
        const ghost = source.cloneNode(true)
        ghost.classList.add('drag-ghost')
        ghost.removeAttribute('data-drag-step')
        ghost.removeAttribute('data-select-step')
        ghost.removeAttribute('data-add-action')
        ghost.removeAttribute('data-drag-action')
        ghost.removeAttribute('draggable')
        ghost.style.width = `${source.getBoundingClientRect().width}px`
        document.body.appendChild(ghost)
        dragState.ghost = ghost
        if (dragState.kind === 'action') dragState.chip.classList.add('is-dragging-source')
        else dragState.node.classList.add('is-dragging')
        if (elements.canvasStatus) {
          elements.canvasStatus.textContent =
            dragState.kind === 'action'
              ? 'Drop the action on a step, or in the flow to add it at the end.'
              : 'Drop the step where it should go.'
        }
      }

      event.preventDefault()
      dragState.ghost.style.left = `${event.clientX}px`
      dragState.ghost.style.top = `${event.clientY}px`
      markDropTarget(event.clientX, event.clientY, dragState)
    })

    window.addEventListener('pointerup', (event) => {
      if (!dragState) return
      const drag = dragState
      if (!drag.active) {
        cleanupDrag()
        return
      }

      suppressChipClickUntil = performance.now() + 400
      const marked = elements.flow.querySelector('.is-drop-before, .is-drop-after')
      const after = marked ? marked.classList.contains('is-drop-after') : false
      const atEnd = elements.flow.classList.contains('is-drop-end')

      if (drag.kind === 'action') {
        if (marked || atEnd) {
          let index = state.draft.steps.length
          if (marked) {
            const at = state.draft.steps.findIndex((step) => step.id === marked.dataset.dragStep)
            if (at >= 0) index = at + (after ? 1 : 0)
          }
          const info = actionInfo(drag.type)
          cleanupDrag()
          addStep(index, drag.type)
          setStatus(`${info.label} added as step ${Math.min(index + 1, state.draft.steps.length)}.`)
          return
        }
      } else if (marked && marked.dataset.dragStep !== drag.id) {
        const targetId = marked.dataset.dragStep
        const draggedId = drag.id
        cleanupDrag()
        reorderStep(draggedId, targetId, after)
        return
      }

      cleanupDrag()
      renderStatus()
    })

    window.addEventListener('pointercancel', () => {
      cleanupDrag()
      renderStatus()
    })

    document.documentElement.addEventListener('pointerleave', () => {
      if (!dragState || !dragState.active) return
      cleanupDrag()
      renderStatus()
    })

    elements.flow.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      const target = event.target
      if (!target.matches('[data-select-trigger], [data-select-stop], [data-select-step]')) return
      event.preventDefault()
      target.click()
    })
  }

  if (elements.inspector) {
    elements.inspector.addEventListener('click', (event) => {
      const triggerCard = event.target.closest('[data-trigger-type]')
      if (triggerCard) {
        setTriggerType(triggerCard.dataset.triggerType)
        return
      }

      const actionCard = event.target.closest('[data-action-type]')
      if (actionCard) {
        const index = selectedStepIndex()
        if (index < 0) return
        setStepType(index, actionCard.dataset.actionType)
        return
      }

      if (event.target.closest('[data-step-up]')) {
        const index = selectedStepIndex()
        if (index >= 0) moveStep(index, -1)
        return
      }
      if (event.target.closest('[data-step-down]')) {
        const index = selectedStepIndex()
        if (index >= 0) moveStep(index, 1)
        return
      }
      if (event.target.closest('[data-step-delete]')) {
        const index = selectedStepIndex()
        if (index >= 0) deleteStep(index)
        return
      }
      if (event.target.closest('[data-delete-macro]')) {
        askDelete()
        return
      }
      if (event.target.closest('[data-run-inline]')) {
        runNow()
        return
      }
      if (event.target.closest('[data-new-inline]')) {
        switchTo(() => startNew({ focus: true }))
      }
    })

    elements.inspector.addEventListener('input', (event) => {
      const target = event.target
      if (!state.draft) return

      const search = target.closest('[data-palette-search]')
      if (search) {
        applyPaletteFilter(search)
        return
      }

      const field = target.closest('[data-field]')
      if (field && field.tagName !== 'SELECT') {
        writeField(field)
        return
      }

      const after = target.closest('[data-stop-after]')
      if (after) {
        if (after.value !== '') state.draft.stop.afterSec = Number(after.value)
        markDirty()
        return
      }
    })

    elements.inspector.addEventListener('change', (event) => {
      const field = event.target.closest('select[data-field]')
      if (field) {
        writeField(field)
        return
      }
      const death = event.target.closest('[data-stop-death]')
      if (death && state.draft) {
        state.draft.stop.onDeath = death.checked
        markDirty()
      }
    })
  }

  if (elements.accountOptions) {
    elements.accountOptions.addEventListener('change', (event) => {
      const input = event.target.closest('[data-account-key]')
      if (!input) return
      if (input.checked) state.accountDraft.add(input.value)
      else state.accountDraft.delete(input.value)
      updateAccountSummary()
    })
  }

  $$('[data-accounts-close]').forEach((button) => {
    button.addEventListener('click', closeAccounts)
  })
  $$('[data-confirm-cancel]').forEach((button) => {
    button.addEventListener('click', closeConfirm)
  })

  const selectAll = $('[data-accounts-all]')
  if (selectAll) selectAll.addEventListener('click', () => selectAllAccounts(true))
  const clearAll = $('[data-accounts-clear]')
  if (clearAll) clearAll.addEventListener('click', () => selectAllAccounts(false))
  const accountsDone = $('[data-accounts-done]')
  if (accountsDone) accountsDone.addEventListener('click', commitAccounts)
  if (elements.confirmOk) elements.confirmOk.addEventListener('click', confirmAccepted)

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    if (elements.confirmModal && !elements.confirmModal.hidden) {
      closeConfirm()
      return
    }
    if (elements.accountsModal && !elements.accountsModal.hidden) closeAccounts()
  })

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-assignments-jump]')) return
    const section = document.getElementById('assignments')
    if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' })
  })

  document.addEventListener('click', async (event) => {
    if (!event.target.closest('[data-logout]')) return
    try {
      await api('/api/logout', { method: 'POST' })
    } catch (_) {
      /* the login page can be shown even when the session already expired */
    }
    window.location.replace('/login')
  })

  window.addEventListener('beforeunload', (event) => {
    if (!state.dirty) return
    event.preventDefault()
    event.returnValue = ''
    return ''
  })

  restoreActivity()
  load()
})()
