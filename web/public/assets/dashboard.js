'use strict'

;(function () {
  const $ = (selector) => document.querySelector(selector)
  const $$ = (selector) => Array.from(document.querySelectorAll(selector))

  const elements = {
    loading: $('[data-loading]'),
    locked: $('[data-locked]'),
    lockedUser: $('[data-locked-user]'),
    redeemForm: $('[data-redeem-form]'),
    redeemInput: $('[data-redeem-input]'),
    redeemError: $('[data-redeem-error]'),
    redeemSubmit: $('[data-redeem-submit]'),
    redeemExtraForm: $('[data-redeem-extra-form]'),
    redeemExtraInput: $('[data-redeem-extra-input]'),
    redeemExtraError: $('[data-redeem-extra-error]'),
    redeemExtraSubmit: $('[data-redeem-extra-submit]'),
    app: $('[data-app]'),
    avatar: $('[data-avatar]'),
    keyChip: $('[data-key-chip]'),
    accessPill: $('[data-access-pill]'),
    accessBanner: $('[data-access-banner]'),
    accessTitle: $('[data-access-title]'),
    accessCopy: $('[data-access-copy]'),

    statAccounts: $('[data-stat-accounts]'),
    statAccountsTotal: $('[data-stat-accounts-total]'),
    statOnline: $('[data-stat-online]'),
    statSession: $('[data-stat-session]'),
    connectedPill: $('[data-connected-pill]'),
    accountList: $('[data-account-list]'),
    overviewAdd: $('[data-view-panel="overview"] .account-add-row'),
    empty: $('[data-empty]'),

    statLinked: $('[data-stat-linked]'),
    statOnlineAccounts: $('[data-stat-online-accounts]'),
    statLinkedTotal: $('[data-stat-linked-total]'),
    statTotalOnline: $('[data-stat-total-online]'),
    statSessions: $('[data-stat-sessions]'),
    accountsTable: $('[data-accounts-table]'),
    accountsEmpty: $('[data-accounts-empty]'),
    filterCount: (name) => $(`[data-filter-count="${name}"]`),
    settingsForm: $('[data-settings-form]'),
    settingsAccount: $('[data-settings-account]'),
    saveState: $('[data-save-state]'),
    labelInput: $('[data-label-input]'),
    labelCount: $('[data-label-count]'),
    bedrockField: $('[data-bedrock-field]'),
    bedrockNote: $('[data-bedrock-note]'),
    macrosCard: $('[data-macros-card]'),
    macroList: $('[data-macro-list]'),
    macroAccountPick: $('[data-macro-account]'),
    detailsCard: $('.details-card'),
    detailsAccount: $('[data-details-account]'),
    detailList: $('[data-detail-list]'),
    detailError: $('[data-detail-error]'),
    capacityLabel: $('[data-capacity-label]'),
    capacityCopy: $('[data-capacity-copy]'),
    capacityFill: $('[data-capacity-fill]'),
    capacityOnline: $('[data-capacity-online]'),
    capacityFree: $('[data-capacity-free]'),
    alertsForm: $('[data-alerts-form]'),
    alertsState: $('[data-alerts-state]'),
    alertsCard: $('#alerts-card'),

    quickAutosell: $('[data-quick-autosell]'),
    licenseHint: $('[data-license-hint]'),

    proxyGraph: $('[data-proxy-graph]'),
    proxyGraphBody: $('[data-proxy-graph-body]'),
    proxyHint: $('[data-proxy-hint]'),
    proxyNodes: $('[data-proxy-nodes]'),
    proxyAccounts: $('[data-proxy-accounts]'),
    proxyLines: $('[data-proxy-lines]'),
    proxyDragLines: $('[data-proxy-drag-lines]'),
    proxyList: $('[data-proxy-list]'),
    proxyEmpty: $('[data-proxy-empty]'),
    proxyStatRoutes: $('[data-proxy-stat-routes]'),
    proxyStatInUse: $('[data-proxy-stat-inuse]'),
    proxyStatInUseTotal: $('[data-proxy-stat-inuse-total]'),
    proxyStatIdle: $('[data-proxy-stat-idle]'),
    proxyStatLive: $('[data-proxy-stat-live]'),
    proxyStatLiveTotal: $('[data-proxy-stat-live-total]'),
    routesChart: $('[data-routes-chart]'),
    routesPill: $('[data-routes-pill]'),
    lastCheckCopy: $('[data-last-check-copy]'),
    lastCheckLive: $('[data-last-check-live]'),
    lastCheckIp: $('[data-last-check-ip]'),
    lastCheckPlace: $('[data-last-check-place]'),
    lastCheckTime: $('[data-last-check-time]'),
    lastCheckAgain: $('[data-last-check-again]'),
    proxyBanner: $('[data-proxy-banner]'),
    proxyBannerTitle: $('[data-proxy-banner-title]'),
    proxyBannerCopy: $('[data-proxy-banner-copy]'),
    proxyBannerButton: $('[data-proxy-banner-button]'),
    ownerProxyActions: $('[data-owner-proxy-actions]'),
    proxyGenerate: $('[data-proxy-generate]'),

    activityRange: $('[data-activity-range]'),
    filtersToggle: $('[data-filters-toggle]'),
    activityGrid: $('.activity-grid'),
    activitySessions: $('[data-activity-sessions]'),
    activityReconnects: $('[data-activity-reconnects]'),
    activityKicks: $('[data-activity-kicks]'),
    activityUptime: $('[data-activity-uptime]'),
    activityCopy: $('[data-activity-copy]'),
    timeline: $('[data-timeline]'),
    timelineEmpty: $('[data-timeline-empty]'),
    liveList: $('[data-live-list]'),
    liveCopy: $('[data-live-copy]'),
    activityCount: (kind) => $(`[data-activity-count="${kind}"]`),

    consoleDrawer: $('[data-console-drawer]'),
    chatCard: $('[data-chat-card]'),
    chatAccount: $('[data-chat-account]'),
    chatAccountPick: $('[data-chat-account-pick]'),
    consoleLog: $('[data-console-log]'),
    chatState: $('[data-chat-state]'),
    chatForm: $('[data-chat-form]'),

    toasts: $('[data-toasts]'),
    linkModal: $('[data-link-modal]'),
    linkCode: $('[data-link-code]'),
    linkUrl: $('[data-link-url]'),
    linkStatus: $('[data-link-status]'),
    linkError: $('[data-link-error]'),
    confirmModal: $('[data-confirm-modal]'),
    confirmTitle: $('[data-confirm-title]'),
    confirmCopy: $('[data-confirm-copy]'),
    confirmOk: $('[data-confirm-ok]'),
    licenseModal: $('[data-license-modal]'),
    licenseKey: $('[data-license-key]'),
    licensePlan: $('[data-license-plan]'),
    licenseStatus: $('[data-license-status]'),
    licenseExpiry: $('[data-license-expiry]'),
    licenseAccounts: $('[data-license-accounts]'),
    licenseKeys: $('[data-license-keys]'),
    licenseDevice: $('[data-license-device]'),
  }

  const state = {
    me: null,
    selected: null,
    settingsDirty: false,
    alertsDirty: false,
    link: { id: null, timer: null, seq: 0 },
    confirm: null,
    loading: false,
    refreshing: false,
    entranceAnimated: false,
    proxyTarget: null,
    graphFrame: null,
    graphDrag: null,
    suppressClickUntil: 0,
    console: { key: null, cursor: 0, loading: false, ready: false },
    accountFilter: 'all',
    assignTarget: null,
    activity: null,
    activityLoading: false,
    activityReload: false,
    activityRange: '24h',
    activityFilters: { session: true, reconnect: true, kick: true, account: false, proxy: false },
    untestedIndex: null,
    checkIndex: null,
  }

  const SVG_NS = 'http://www.w3.org/2000/svg'

  /**
   * The URL is the source of truth for which panel to show. `view.js` normally
   * sets data-view in <head>, but a cached older copy of it does not know about
   * the Macros tab and would leave the visitor on Overview. Deriving the view
   * here as well keeps every dashboard URL correct after a deploy.
   */
  function viewFromPath() {
    const path = String(window.location.pathname || '/').replace(/\/+$/, '') || '/'
    if (path === '/accounts') return 'accounts'
    if (path === '/proxies') return 'proxies'
    if (path === '/activity') return 'activity'
    if (path === '/dashboard/macros' || path.indexOf('/dashboard/macros/') === 0) {
      return 'macros'
    }
    return 'overview'
  }

  const PANEL_VIEWS = $$('[data-view-panel]').map((panel) => panel.dataset.viewPanel)
  const PATH_VIEW = viewFromPath()
  const STORED_VIEW = document.documentElement.getAttribute('data-view')
  const VIEW = PANEL_VIEWS.includes(PATH_VIEW)
    ? PATH_VIEW
    : PANEL_VIEWS.includes(STORED_VIEW)
      ? STORED_VIEW
      : 'overview'

  if (document.documentElement.getAttribute('data-view') !== VIEW) {
    document.documentElement.setAttribute('data-view', VIEW)
    const titles = {
      overview: 'Dashboard - Helix AFK',
      accounts: 'Accounts - Helix AFK',
      proxies: 'Proxies - Helix AFK',
      activity: 'Activity - Helix AFK',
      macros: 'Macros - Helix AFK',
    }
    document.title = titles[VIEW] || titles.overview
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function pad(value) {
    return String(value).padStart(2, '0')
  }

  // Counters never carry a leading zero: 0, 1, 9, 10...
  function count(value) {
    return String(Number(value) || 0)
  }

  function formatDuration(ms) {
    const value = Math.max(0, Number(ms) || 0)
    if (value < 60_000) return value ? 'under 1m' : '--'
    const minutes = Math.floor(value / 60_000)
    if (minutes < 60) return `${minutes}m`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) {
      const rest = minutes % 60
      return rest ? `${hours}h ${rest}m` : `${hours}h`
    }
    const days = Math.floor(hours / 24)
    const rest = hours % 24
    return rest ? `${days}d ${rest}h` : `${days}d`
  }

  function formatSession(ms) {
    const value = Math.max(0, Number(ms) || 0)
    if (!value) return '--'
    const minutes = Math.floor(value / 60_000)
    if (minutes < 60) return `${minutes}m`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) {
      const rest = minutes % 60
      return rest ? `${hours}h ${rest}m` : `${hours}h`
    }
    const days = Math.floor(hours / 24)
    const rest = hours % 24
    return rest ? `${days}d ${rest}h` : `${days}d`
  }

  function formatDate(value) {
    if (!value) return 'No expiry'
    const date = new Date(Number(value))
    if (Number.isNaN(date.getTime())) return 'No expiry'
    return date.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
  }

  function formatShortDate(value) {
    if (!value) return 'not long ago'
    const date = new Date(Number(value))
    if (Number.isNaN(date.getTime())) return 'not long ago'
    return date.toLocaleDateString(undefined, { day: '2-digit', month: 'short' })
  }

  function formatMoney(value) {
    if (value === null || value === undefined || value === '') return 'Not read yet'
    if (typeof value === 'string') return value.trim() || 'Not read yet'
    const number = Number(value)
    if (!Number.isFinite(number)) return 'Not read yet'
    if (Math.abs(number) >= 1_000_000) {
      return `$${(number / 1_000_000).toFixed(number >= 10_000_000 ? 1 : 2).replace(/\.0+$/, '')}m`
    }
    return `$${number.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
  }

  function timeAgo(value) {
    const at = Number(value) || 0
    if (!at) return 'Never'
    const diff = Math.max(0, Date.now() - at)
    if (diff < 60_000) return 'just now'
    const minutes = Math.floor(diff / 60_000)
    if (minutes < 60) return `${minutes} min ago`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours}h ago`
    return formatShortDate(at)
  }

  function cleanKick(value) {
    if (!value) return 'None'
    const text = String(value)
      .replace(/[{}"]/g, ' ')
      .replace(/\b(extra|text|bold|italic|underlined|strikethrough|obfuscated|color)\b\s*:/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return text.length > 110 ? `${text.slice(0, 107)}...` : text
  }

  function accountName(account) {
    return account.label || account.username || 'Minecraft account'
  }

  function selectedAccount() {
    if (!state.me || !state.me.accounts) return null
    return state.me.accounts.find((account) => account.authKey === state.selected) || null
  }

  function initial(value) {
    const text = String(value || '').trim()
    return (text ? text[0] : '?').toUpperCase()
  }

  function avatarClass(key) {
    const text = String(key || '')
    let hash = 0
    for (let index = 0; index < text.length; index++) {
      hash = (hash * 31 + text.charCodeAt(index)) >>> 0
    }
    return `avatar-${hash % 6}`
  }

  function avatar(account, extra = '') {
    const name = accountName(account)
    return `<span class="account-avatar ${avatarClass(account.authKey)}${extra ? ` ${extra}` : ''}" aria-hidden="true">${esc(initial(name))}</span>`
  }

  function currentSession(account) {
    if (!account.online || !account.onlineSince) return 0
    return Math.max(0, Date.now() - Number(account.onlineSince))
  }

  function statusInfo(account) {
    const raw = String(account.state || 'offline')
    const labels = {
      online: 'Online',
      connecting: 'Connecting',
      queued: 'Queued',
      reconnecting: 'Reconnecting',
      paused: 'Paused',
      'needs auth': 'Needs auth',
      'needs server': 'Needs server',
      offline: 'Stopped',
    }
    let kind = 'offline'
    if (raw === 'online') kind = 'online'
    else if (['connecting', 'queued', 'reconnecting', 'paused'].includes(raw)) kind = 'connecting'
    else if (raw === 'needs auth') kind = 'auth'
    else if (raw === 'needs server') kind = 'server'
    return { label: labels[raw] || raw, kind }
  }

  function routeInfo(account) {
    const settings = account.settings || {}
    if (settings.edition === 'bedrock') {
      // Bedrock is RakNet/UDP; the TCP proxy exits cannot carry it.
      return { raw: 'bedrock', label: 'Bedrock', detail: 'UDP direct' }
    }
    const proxy = account.proxy || {}
    const index = Number(proxy.egress)
    if (!proxy.enabled || !Number.isInteger(index)) {
      return { raw: 'direct', label: 'Direct', detail: 'Normal connection' }
    }
    const entry = ((state.me && state.me.proxies) || []).find(
      (item) => Number(item.index) === index
    )
    return {
      raw: String(index),
      label: (entry && entry.label) || `Proxy ${index + 1}`,
      detail: proxy.exitIp || (entry && entry.exitIp) || 'Exit IP pending',
    }
  }

  function isOverview() {
    return VIEW !== 'accounts' && VIEW !== 'proxies' && VIEW !== 'activity'
  }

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
      throw new Error((data && data.error) || 'That request did not work.')
    }
    return data
  }

  function toast(message, kind = 'info') {
    if (!elements.toasts) return
    const node = document.createElement('div')
    node.className = `toast${kind === 'success' ? ' is-success' : kind === 'error' ? ' is-error' : ''}`
    node.textContent = message
    elements.toasts.appendChild(node)
    window.setTimeout(() => node.remove(), kind === 'error' ? 6000 : 4200)
  }

  function showFatal(error) {
    if (!elements.loading) return
    elements.loading.replaceChildren()
    const icon = document.createElement('span')
    icon.className = 'notice-icon'
    icon.textContent = '!'
    const title = document.createElement('strong')
    title.textContent = 'Could not load your dashboard.'
    const copy = document.createElement('p')
    copy.textContent = error.message || 'Try again in a moment.'
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'btn btn-ghost btn-small'
    retry.textContent = 'Try again'
    retry.addEventListener('click', () => window.location.reload())
    elements.loading.append(icon, title, copy, retry)
  }

  function setText(node, value) {
    if (node) node.textContent = value
  }

  // -------------------------------------------------------------------------
  // Load + render
  // -------------------------------------------------------------------------

  function apply(data, options = {}) {
    state.me = data
    const accounts = data.accounts || []
    if (!accounts.length) state.selected = null
    else if (!accounts.some((account) => account.authKey === state.selected)) {
      state.selected = accounts[0].authKey
      state.settingsDirty = false
    }

    if (elements.loading) elements.loading.hidden = true
    const unlocked = !!(data.access && data.access.ok)
    if (elements.app) elements.app.hidden = !unlocked
    if (elements.locked) elements.locked.hidden = unlocked
    if (!unlocked && elements.lockedUser) {
      const name = (data.user && (data.user.displayName || data.user.username)) || ''
      elements.lockedUser.textContent = name ? `Signed in as ${name}.` : ''
    }
    render()
    if (elements.licenseModal && !elements.licenseModal.hidden) openLicense()

    if (!state.entranceAnimated) {
      state.entranceAnimated = true
      const view = $(`[data-view-panel="${VIEW}"]`)
      if (view) {
        view.classList.remove('reveal')
        void view.offsetHeight
        view.classList.add('reveal')
      }
    }
  }

  async function load(options = {}) {
    if (state.loading) return
    state.loading = true
    try {
      const data = await api('/api/me')
      apply(data)
      restorePendingAccount()
      restorePendingFocus()
      if (VIEW === 'activity' && !state.activity) loadActivity()
    } catch (error) {
      if (!state.me) showFatal(error)
      else toast(error.message, 'error')
    } finally {
      state.loading = false
    }
  }

  function render() {
    if (!state.me) return
    const me = state.me
    const accounts = me.accounts || []
    renderIdentity(me)
    renderAccess(me)
    renderOverview(accounts)
    renderAccounts(accounts)
    renderSelected()
    renderProxyGraph(accounts)
    renderProxyPage()
    renderActivity()
    renderAlerts()
    renderQuickActions()
    renderNav()
  }

  function renderNav() {
    $$('.app-nav a[data-nav], .mobile-nav a[data-nav]').forEach((link) => {
      if (link.dataset.nav === VIEW) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    })
  }

  function renderIdentity(me) {
    const user = me.user || {}
    const name =
      user.webUsername ||
      user.displayName ||
      user.username ||
      `Discord ${user.discordId || ''}`.trim()
    if (elements.avatar) elements.avatar.textContent = initial(name)

    const whitelist = (me.access && me.access.whitelist) || null
    const keys =
      whitelist && Array.isArray(whitelist.grants)
        ? whitelist.grants.filter((grant) => grant.code && grant.masked)
        : []
    const activeKeys = keys.filter((grant) => grant.active !== false)

    if (keys.length > 1) {
      if (elements.keyChip) {
        elements.keyChip.hidden = false
        elements.keyChip.textContent = `${activeKeys.length} keys`
      }
      setText(
        elements.licenseHint,
        activeKeys.length
          ? `${activeKeys.length} keys active \u00b7 ${count(whitelist.accounts || 0)} accounts`
          : 'No active keys'
      )
    } else if (me.key && me.key.masked) {
      if (elements.keyChip) {
        elements.keyChip.hidden = false
        elements.keyChip.textContent = me.key.masked
      }
      setText(elements.licenseHint, `${me.key.masked} is active`)
    } else {
      if (elements.keyChip) elements.keyChip.hidden = true
      setText(elements.licenseHint, 'No key redeemed yet')
    }

    if (elements.licenseKey) {
      elements.licenseKey.textContent =
        keys.length > 1
          ? `${keys.length} keys`
          : me.key && me.key.masked
            ? me.key.masked
            : 'No key'
    }
  }

  function renderAccess(me) {
    if (!elements.accessPill) return
    elements.accessPill.classList.remove('is-off', 'is-blocked')
    if (!me.access || !me.access.ok) {
      const blocked = !!(me.access && me.access.blacklist)
      elements.accessPill.textContent = blocked ? 'Blocked' : 'Inactive'
      elements.accessPill.classList.add(blocked ? 'is-blocked' : 'is-off')
      if (elements.accessBanner) {
        elements.accessBanner.hidden = false
        setText(elements.accessTitle, blocked ? 'That account is blocked.' : 'Your access is inactive.')
        const reason = (me.access && me.access.reason) || 'your license has no active slot time'
        setText(
          elements.accessCopy,
          blocked
            ? `${reason}. Ask the Helix team in Discord if you think this is a mistake.`
            : `${reason}. Ask the Helix team in Discord to renew your license.`
        )
      }
    } else {
      const whitelist = me.access.whitelist
      const expires = whitelist ? whitelist.expiresAt : null
      elements.accessPill.textContent =
        me.access.reason === 'owner'
          ? 'Owner access'
          : expires
            ? `Active until ${formatDate(expires)}`
            : 'Active'
      if (elements.accessBanner) elements.accessBanner.hidden = true
    }
  }

  function renderOverview(accounts) {
    const online = accounts.filter((account) => account.online)
    setText(elements.statAccounts, count(accounts.length))
    setText(elements.statAccountsTotal, count(accounts.length))
    setText(elements.statOnline, count(online.length))
    const longest = online.reduce((value, account) => Math.max(value, currentSession(account)), 0)
    setText(elements.statSession, formatSession(longest))
    setText(elements.connectedPill, `${accounts.length} connected`)

    if (elements.accountList) {
      elements.accountList.innerHTML = accounts.map(overviewRow).join('')
    }
    if (elements.empty) elements.empty.hidden = accounts.length > 0
    if (elements.overviewAdd) elements.overviewAdd.hidden = accounts.length === 0
  }

  function featurePills(account) {
    const macros = account.macros || {}
    const pills = [
      ['autoSell', 'Auto sell'],
      ['chatRelay', 'Chat'],
    ]
    return pills
      .map(
        ([key, label]) => `
          <button class="pill pill-toggle ${macros[key] ? 'is-on' : 'is-off'}" type="button"
            data-macro-quick="${esc(key)}" data-key="${esc(account.authKey)}"
            aria-pressed="${macros[key] ? 'true' : 'false'}"
            title="${macros[key] ? 'Turn off' : 'Turn on'} ${esc(label)} for ${esc(accountName(account))}">
            ${esc(label)}
          </button>`
      )
      .join('')
  }

  function rowMenu(account) {
    return `
      <div class="row-menu" data-row-menu-panel hidden>
        <button class="row-menu-item" type="button" data-row-settings="${esc(account.authKey)}">Account settings</button>
        <button class="row-menu-item" type="button" data-row-console="${esc(account.authKey)}">Open console</button>
        <button class="row-menu-item is-danger" type="button" data-row-unlink="${esc(account.authKey)}">Unlink account</button>
      </div>`
  }

  function overviewRow(account) {
    const info = statusInfo(account)
    const running = account.online || account.desired
    const name = accountName(account)
    const route = routeInfo(account)
    const selected = account.authKey === state.selected
    const timing = account.online ? currentSession(account) : account.onlineMs
    return `
      <div class="account-card overview-row${account.online ? ' is-online' : ''}${selected ? ' is-selected' : ''}"
        data-account="${esc(account.authKey)}" tabindex="0" role="button" aria-pressed="${selected ? 'true' : 'false'}">
        ${avatar(account)}
        <div class="account-main">
          <div class="account-name"><strong>${esc(name)}</strong>${
            account.edition === 'bedrock' ? '<em class="account-badge">Bedrock</em>' : ''
          }${selected ? '<em class="account-badge">Editing</em>' : ''}</div>
          <span class="account-sub">${esc(route.label)} &middot; ${esc(route.detail)}</span>
          ${
            account.reason && ['needs auth', 'needs server', 'error'].includes(account.state)
              ? `<span class="account-reason">${esc(account.reason)}</span>`
              : ''
          }
        </div>
        <span class="status status-${info.kind}"><i></i>${esc(info.label)}</span>
        <div class="account-session"><small>Session</small><strong>${esc(formatSession(timing))}</strong></div>
        <div class="feature-pills">${featurePills(account)}</div>
        <div class="row-actions">
          <button class="btn ${running ? 'btn-cream' : 'btn-pink'} btn-small" type="button"
            data-action="${running ? 'stop' : 'start'}" data-key="${esc(account.authKey)}">${running ? 'Stop' : 'Start'}</button>
          <button class="icon-btn row-more" type="button" data-row-menu="${esc(account.authKey)}"
            aria-label="More actions for ${esc(name)}" aria-expanded="false">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="19" cy="12" r="1.7" fill="currentColor"/></svg>
          </button>
        </div>
        ${rowMenu(account)}
      </div>`
  }

  function accountsRow(account) {
    const info = statusInfo(account)
    const name = accountName(account)
    const route = routeInfo(account)
    const selected = account.authKey === state.selected
    const timing = account.online ? currentSession(account) : account.onlineMs
    return `
      <div class="account-card accounts-row${account.online ? ' is-online' : ''}${selected ? ' is-selected' : ''}"
        data-account="${esc(account.authKey)}" tabindex="0" role="button" aria-pressed="${selected ? 'true' : 'false'}">
        ${avatar(account)}
        <div class="account-main">
          <div class="account-name"><strong>${esc(name)}</strong>${
            account.edition === 'bedrock' ? '<em class="account-badge">Bedrock</em>' : ''
          }${selected ? '<em class="account-badge">Editing</em>' : ''}</div>
          <span class="account-sub">${account.edition === 'bedrock' ? 'Bedrock account' : 'Minecraft account'} &middot; linked ${esc(formatShortDate(account.linkedAt))} &middot; ${esc(route.label)}</span>
        </div>
        <span class="status status-${info.kind}"><i></i>${esc(info.label)}</span>
        <div class="account-session"><small>${account.online ? 'Session' : 'Total'}</small><strong>${esc(formatSession(timing))}</strong></div>
        <div class="feature-pills">${featurePills(account)}</div>
        <div class="row-actions">
          <button class="icon-btn row-gear" type="button" data-action="settings" data-key="${esc(account.authKey)}"
            title="Account settings" aria-label="Settings for ${esc(name)}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 3.8v2.1M12 18.1v2.1M20.2 12h-2.1M5.9 12H3.8M17.8 6.2l-1.5 1.5M7.7 16.3l-1.5 1.5M17.8 17.8l-1.5-1.5M7.7 7.7 6.2 6.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
          </button>
          <button class="icon-btn row-more" type="button" data-row-menu="${esc(account.authKey)}"
            aria-label="More actions for ${esc(name)}" aria-expanded="false">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="19" cy="12" r="1.7" fill="currentColor"/></svg>
          </button>
        </div>
        ${rowMenu(account)}
      </div>`
  }

  function renderAccounts(accounts) {
    const online = accounts.filter((account) => account.online)
    const connecting = accounts.filter((account) => statusInfo(account).kind === 'connecting')
    const totalOnline = accounts.reduce((sum, account) => sum + (Number(account.onlineMs) || 0), 0)
    const totalSessions = accounts.reduce(
      (sum, account) => sum + (Number(account.stats && account.stats.sessionsStarted) || 0),
      0
    )

    setText(elements.statLinked, count(accounts.length))
    setText(elements.statOnlineAccounts, count(online.length))
    setText(elements.statLinkedTotal, count(accounts.length))
    setText(elements.statTotalOnline, totalOnline ? formatDuration(totalOnline) : '--')
    setText(elements.statSessions, count(totalSessions))

    const counts = { all: accounts.length, online: online.length, connecting: connecting.length }
    for (const key of ['all', 'online', 'connecting']) {
      const node = elements.filterCount(key)
      if (node) node.textContent = count(counts[key])
    }
    $$('[data-account-filter]').forEach((button) => {
      button.classList.toggle('is-active', button.dataset.accountFilter === state.accountFilter)
    })

    let filtered = accounts
    if (state.accountFilter === 'online') filtered = online
    else if (state.accountFilter === 'connecting') filtered = connecting

    if (elements.accountsTable) {
      elements.accountsTable.innerHTML = filtered.map(accountsRow).join('')
    }
    if (elements.accountsEmpty) elements.accountsEmpty.hidden = filtered.length > 0
    renderCapacity(accounts, online, connecting)
  }

  function renderCapacity(accounts, online, connecting) {
    const me = state.me || {}
    const access = me.access || {}
    const allowed = Math.max(1, Number(access.allowed) || Number(me.limits && me.limits.maxAccounts) || 1)
    const used = accounts.length
    const free = Math.max(0, allowed - used)
    setText(elements.capacityLabel, `${used} / ${allowed} slots`)
    setText(
      elements.capacityCopy,
      `${access.reason === 'owner' ? 'Owner access' : 'Your license'} allows ${allowed} linked account${allowed === 1 ? '' : 's'}.`
    )
    if (elements.capacityFill) {
      elements.capacityFill.style.width = `${Math.min(100, (used / allowed) * 100)}%`
    }
    setText(elements.capacityOnline, `${count(online.length)} online \u00b7 ${count(connecting.length)} connecting`)
    setText(elements.capacityFree, `${count(free)} free slot${free === 1 ? '' : 's'}`)
  }

  function renderQuickActions() {
    const account = selectedAccount()
    if (elements.quickAutosell) {
      elements.quickAutosell.checked = !!(account && account.macros && account.macros.autoSell)
      elements.quickAutosell.disabled = !account
    }
  }

  // -------------------------------------------------------------------------
  // Settings, macros, details, alerts
  // -------------------------------------------------------------------------

  function renderSelected() {
    const account = selectedAccount()
    const form = elements.settingsForm
    if (form) {
      Array.from(form.elements).forEach((input) => {
        if (!input.dataset.alwaysEnabled) input.disabled = !account
      })
    }

    if (!account) {
      if (elements.macrosCard) elements.macrosCard.hidden = true
      if (elements.detailsCard) elements.detailsCard.hidden = true
      if (elements.macroList) elements.macroList.innerHTML = ''
      setText(elements.settingsAccount, 'no account yet')
      setText(elements.detailsAccount, 'this account')
      if (elements.detailList) elements.detailList.innerHTML = ''
      return
    }

    if (elements.macrosCard) elements.macrosCard.hidden = false
    if (elements.detailsCard) elements.detailsCard.hidden = false
    renderSettings(account)
    renderMacros(account)
    renderDetails(account)
  }

  /** Java is the default; Bedrock reveals its extra sign-in choice. */
  function selectedEdition() {
    const form = elements.settingsForm
    return form && form.elements.edition.value === 'bedrock' ? 'bedrock' : 'java'
  }

  function toggleEditionFields() {
    const form = elements.settingsForm
    if (!form) return
    const bedrock = selectedEdition() === 'bedrock'
    if (elements.bedrockField) elements.bedrockField.hidden = !bedrock
    if (elements.bedrockNote) elements.bedrockNote.hidden = !bedrock
    form.elements.bedrockOffline.disabled = !bedrock
    form.elements.port.placeholder = bedrock ? '19132' : '25565'
    form.elements.version.placeholder = bedrock ? '1.21.60 or auto' : '1.21.11 or auto'
  }

  /** Move the port to the edition's usual default when it is still untouched. */
  function syncEditionPort() {
    const form = elements.settingsForm
    if (!form) return
    const bedrock = selectedEdition() === 'bedrock'
    const port = form.elements.port
    const value = String(port.value || '').trim()
    if (bedrock && (!value || value === '25565')) port.value = '19132'
    else if (!bedrock && (!value || value === '19132')) port.value = '25565'
  }

  function renderSettings(account) {
    setText(elements.settingsAccount, accountName(account))
    const form = elements.settingsForm
    if (!form) return
    if (!state.settingsDirty) {
      const settings = account.settings || state.me.settings || {}
      form.elements.edition.value = settings.edition === 'bedrock' ? 'bedrock' : 'java'
      form.elements.bedrockOffline.value = settings.bedrockOffline ? 'true' : 'false'
      form.elements.host.value = settings.host || ''
      form.elements.port.value = settings.port || ''
      form.elements.version.value = settings.version || 'auto'
      form.elements.balanceCommand.value = settings.balanceCommand || '/bal'
      form.elements.label.value = account.label || ''
      if (elements.saveState) {
        elements.saveState.hidden = true
        elements.saveState.textContent = 'Saved'
      }
    }
    // A Bedrock child must stay Bedrock: its tokens belong to the parent's Java
    // sign-in, and it has no Java profile of its own.
    form.elements.edition.disabled = !!account.parentAuthKey
    form.elements.edition.title = account.parentAuthKey
      ? 'Bedrock sub-accounts stay on Bedrock Edition.'
      : ''
    toggleEditionFields()
    updateLabelCount()
  }

  function updateLabelCount() {
    if (!elements.labelCount) return
    const value = elements.labelInput ? elements.labelInput.value.length : 0
    elements.labelCount.textContent = `${value} / 40`
  }

  function accountOptions(selected) {
    return (state.me.accounts || [])
      .map((account) => {
        const edition = account.edition === 'bedrock' ? ' (Bedrock)' : ''
        const suffix = `${edition}${account.online ? ' (online)' : ''}`
        const selectedAttr = account.authKey === selected ? ' selected' : ''
        return `<option value="${esc(account.authKey)}"${selectedAttr}>${esc(
          `${accountName(account)}${suffix}`
        )}</option>`
      })
      .join('')
  }

  function renderMacros(account) {
    if (elements.macroAccountPick) elements.macroAccountPick.innerHTML = accountOptions(account.authKey)
    const macros = state.me.macros || []
    if (!elements.macroList) return
    elements.macroList.innerHTML = macros
      .map((macro) => {
        const checked = !!(account.macros && account.macros[macro.key])
        return `
          <div class="macro-row">
            <div class="macro-copy">
              <strong>${esc(macro.label)}</strong>
              <p>${esc(macro.summary || '')}</p>
            </div>
            <label class="switch">
              <input type="checkbox" data-macro="${esc(macro.key)}" data-key="${esc(account.authKey)}"${checked ? ' checked' : ''}>
              <span class="switch-track"></span>
              <span class="sr-only">Toggle ${esc(macro.label)}</span>
            </label>
          </div>`
      })
      .join('')
  }

  function renderDetails(account) {
    setText(elements.detailsAccount, accountName(account))
    const stats = account.stats || {}
    const settings = account.settings || state.me.settings || {}
    const live = currentSession(account)
    const total = Number(account.onlineMs) || 0
    const route = routeInfo(account)
    const rows = [
      ['State', statusInfo(account).label],
      ['Route', `${route.label} \u00b7 ${route.detail}`],
      ['Edition', settings.edition === 'bedrock' ? 'Bedrock' : 'Java'],
      ['Server', `${settings.host}:${settings.port}`],
      ['Version', settings.version === 'auto' ? 'Auto-detect' : settings.version],
      ['Total online', formatDuration(total)],
      ['Current session', live ? formatDuration(live) : '--'],
      ['Sessions started', String(stats.sessionsStarted || 0)],
      ['Reconnects', String(stats.reconnects || 0)],
      ['Last balance', formatMoney(account.balance)],
      ['Last kick', cleanKick(stats.lastKick)],
    ]
    if (elements.detailList) {
      elements.detailList.innerHTML = rows
        .map(
          ([label, value]) =>
            `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`
        )
        .join('')
    }
    if (elements.detailError) elements.detailError.hidden = true

    const balanceButton = $('[data-balance]')
    if (balanceButton) {
      balanceButton.disabled = !account.online
      balanceButton.title = account.online ? '' : 'The account must be online to read a balance.'
    }
  }

  function renderAlerts() {
    const form = elements.alertsForm
    if (!form || state.alertsDirty) return
    const settings = (state.me && state.me.settings) || {}
    const alerts = settings.alerts || {}
    form.elements.webhookUrl.value = settings.webhookUrl || ''
    for (const key of ['join', 'leave', 'kick', 'death']) {
      const input = form.elements[key]
      if (input) input.checked = alerts[key] !== false
    }
    if (elements.alertsState) elements.alertsState.hidden = true
  }

  // -------------------------------------------------------------------------
  // Proxy graph
  // -------------------------------------------------------------------------

  function accountRoute(account) {
    const proxy = account.proxy || {}
    const routed = !!proxy.enabled && Number.isInteger(Number(proxy.egress))
    return routed ? String(Number(proxy.egress)) : 'direct'
  }

  function renderProxyGraph(accounts) {
    const card = elements.proxyGraph
    if (!card) return
    if (state.graphDrag) cleanupProxyDrag()
    const me = state.me || {}
    const proxies = me.proxies || []
    const show = accounts.length > 0
    card.hidden = !show
    if (!show) {
      state.proxyTarget = null
      if (elements.proxyNodes) elements.proxyNodes.innerHTML = ''
      if (elements.proxyAccounts) elements.proxyAccounts.innerHTML = ''
      if (elements.proxyLines) elements.proxyLines.innerHTML = ''
      return
    }

    const target = state.proxyTarget
    const directSelected = !!(target && target.kind === 'direct')
    const directNode = `
      <div class="proxy-node is-direct${directSelected ? ' is-selected' : ''}" data-graph-node="direct">
        <button class="proxy-node-main" type="button" data-proxy-target="direct" aria-pressed="${directSelected}">
          <span class="proxy-node-kicker">Direct</span>
          <strong>Normal connection</strong>
          <small>Your own internet</small>
        </button>
      </div>`

    const proxyNodes = proxies
      .map((proxy) => {
        const index = Number(proxy.index)
        const selected = !!(target && target.kind === 'proxy' && target.index === index)
        const label = proxy.label || `Proxy ${index + 1}`
        const ip = proxy.exitIp || 'Exit IP pending'
        const stateText = proxy.running ? 'Proxy on' : 'Not running'
        return `
          <div class="proxy-node is-proxy${selected ? ' is-selected' : ''}${proxy.running ? ' is-running' : ''}" data-graph-node="${index}">
            <button class="proxy-node-main" type="button" data-proxy-target="${index}" aria-pressed="${selected}">
              <span class="proxy-node-kicker">${esc(label)}</span>
              <strong>${esc(ip)}</strong>
              <small>${esc(stateText)} &middot; 127.0.0.1:${esc(proxy.port)}</small>
            </button>
            <button class="proxy-node-test" type="button" data-proxy-test="${index}" title="Check this exit IP" aria-label="Check ${esc(label)} exit IP">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>`
      })
      .join('')

    if (elements.proxyNodes) elements.proxyNodes.innerHTML = directNode + proxyNodes

    if (elements.proxyAccounts) {
      elements.proxyAccounts.innerHTML =
        accounts
          .map((account) => {
            const route = accountRoute(account)
            const entry = proxies.find((item) => Number(item.index) === Number(route))
            const routeLabel = route === 'direct' ? 'Direct' : (entry && entry.label) || `Proxy ${Number(route) + 1}`
            const detail = route === 'direct' ? 'Normal connection' : (entry && entry.exitIp) || 'Exit IP pending'
            const selected = account.authKey === state.selected
            return `
              <button class="account-node${account.online ? ' is-online' : ''}${selected ? ' is-selected' : ''}" type="button"
                data-proxy-account="${esc(account.authKey)}" data-graph-account="${esc(account.authKey)}"
                data-graph-route="${route}" aria-pressed="${selected}">
                <span class="account-node-dot" aria-hidden="true"></span>
                <span class="account-node-copy">
                  <strong>${esc(accountName(account))}</strong>
                  <small>${esc(routeLabel)} &middot; ${esc(detail)}</small>
                </span>
              </button>`
          })
          .join('') ||
        '<p class="proxy-graph-empty">Connect an account to route it through a proxy.</p>'
    }

    renderProxyHint()

    drawProxyLines()
    scheduleProxyLines()
  }

  function targetFromRaw(raw) {
    if (raw === 'direct') return { kind: 'direct', label: 'Direct' }
    const index = Number(raw)
    const proxy = ((state.me && state.me.proxies) || []).find(
      (entry) => Number(entry.index) === index
    )
    return {
      kind: 'proxy',
      index,
      label: (proxy && proxy.label) || `Proxy ${index + 1}`,
    }
  }

  function renderProxyHint() {
    if (!elements.proxyHint) return
    const drag = state.graphDrag
    if (drag && drag.active) {
      const label = drag.hoverRaw
        ? drag.hoverRaw === 'direct'
          ? 'Direct'
          : targetFromRaw(drag.hoverRaw).label
        : null
      elements.proxyHint.textContent = label
        ? `Release to connect to ${label}.`
        : 'Drag to Direct or a proxy.'
      elements.proxyHint.classList.add('is-armed')
      return
    }
    const target = state.proxyTarget
    if (target) {
      elements.proxyHint.textContent = `Now pick an account for ${target.kind === 'direct' ? 'Direct' : target.label}.`
      elements.proxyHint.classList.add('is-armed')
    } else {
      elements.proxyHint.textContent =
        ((state.me && state.me.proxies) || []).length > 0
          ? 'Pick a proxy, then an account.'
          : 'Direct connections only.'
      elements.proxyHint.classList.remove('is-armed')
    }
  }

  function scheduleProxyLines() {
    if (!elements.proxyLines) return
    if (state.graphFrame) cancelAnimationFrame(state.graphFrame)
    state.graphFrame = requestAnimationFrame(() => {
      state.graphFrame = null
      drawProxyLines()
    })
  }

  function drawProxyLines() {
    const svg = elements.proxyLines
    const body = elements.proxyGraphBody
    if (!svg || !body) return
    const rect = body.getBoundingClientRect()
    if (!rect.width || !rect.height) {
      svg.innerHTML = ''
      return
    }
    svg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`)
    svg.setAttribute('width', rect.width)
    svg.setAttribute('height', rect.height)

    const starts = new Map()
    for (const node of body.querySelectorAll('[data-graph-node]')) {
      const box = node.getBoundingClientRect()
      starts.set(node.dataset.graphNode, {
        x: box.left - rect.left + box.width / 2,
        y: box.bottom - rect.top,
      })
    }

    const paths = []
    for (const node of body.querySelectorAll('[data-graph-account]')) {
      const route = node.dataset.graphRoute || 'direct'
      const start = starts.get(route) || starts.get('direct')
      if (!start) continue
      const box = node.getBoundingClientRect()
      const end = {
        x: box.left - rect.left + box.width / 2,
        y: box.top - rect.top,
      }
      const middle = (start.y + end.y) / 2
      paths.push(
        `<path class="proxy-line${route === 'direct' ? ' is-direct' : ' is-proxy'}" data-route="${esc(route)}" d="M ${start.x} ${start.y} C ${start.x} ${middle}, ${end.x} ${middle}, ${end.x} ${end.y}"/>` +
          `<circle class="proxy-line-dot${route === 'direct' ? ' is-direct' : ' is-proxy'}" cx="${end.x}" cy="${end.y}" r="3"/>`
      )
    }
    svg.innerHTML = paths.join('')
  }

  function accountNodeStart(button) {
    const body = elements.proxyGraphBody
    if (!body || !button) return null
    const rect = body.getBoundingClientRect()
    const box = button.getBoundingClientRect()
    return { x: box.left - rect.left + box.width / 2, y: box.top - rect.top }
  }

  function graphPoint(event) {
    const body = elements.proxyGraphBody
    if (!body) return null
    const rect = body.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function proxyNodeAt(event) {
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    const button = hit && hit.closest ? hit.closest('[data-proxy-target]') : null
    if (!button) return null
    return { button, box: button.closest('.proxy-node'), raw: button.dataset.proxyTarget }
  }

  function updateDragLine(point) {
    const drag = state.graphDrag
    if (!drag || !point || !drag.path) return
    const { start } = drag
    const middle = (start.y + point.y) / 2
    drag.path.setAttribute(
      'd',
      `M ${start.x} ${start.y} C ${start.x} ${middle}, ${point.x} ${middle}, ${point.x} ${point.y}`
    )
    if (drag.dot) {
      drag.dot.setAttribute('cx', point.x)
      drag.dot.setAttribute('cy', point.y)
    }
  }

  function startProxyDrag(event) {
    if (event.button !== undefined && event.button !== 0) return
    const button = event.target.closest('[data-proxy-account]')
    if (!button) return
    if (state.graphDrag) cleanupProxyDrag()
    const start = accountNodeStart(button)
    if (!start) return
    state.graphDrag = {
      key: button.dataset.proxyAccount,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      start,
      active: false,
      path: null,
      dot: null,
      dropTarget: null,
      hoverRaw: null,
    }
    document.addEventListener('pointermove', moveProxyDrag, { passive: false })
    document.addEventListener('pointerup', endProxyDrag)
    document.addEventListener('pointercancel', cancelProxyDrag)
  }

  function moveProxyDrag(event) {
    const drag = state.graphDrag
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.active) {
      if (Math.hypot(dx, dy) < 5) return
      drag.active = true
      if (elements.proxyGraphBody) elements.proxyGraphBody.classList.add('is-dragging')
      const layer = elements.proxyDragLines
      if (layer && elements.proxyGraphBody) {
        const rect = elements.proxyGraphBody.getBoundingClientRect()
        layer.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`)
        layer.setAttribute('width', rect.width)
        layer.setAttribute('height', rect.height)
        layer.innerHTML = ''
        const path = document.createElementNS(SVG_NS, 'path')
        path.setAttribute('class', 'proxy-line is-dragging')
        const dot = document.createElementNS(SVG_NS, 'circle')
        dot.setAttribute('class', 'proxy-line-dot is-dragging')
        dot.setAttribute('r', '4')
        layer.appendChild(path)
        layer.appendChild(dot)
        drag.path = path
        drag.dot = dot
      }
      renderProxyHint()
    }
    event.preventDefault()
    updateDragLine(graphPoint(event))

    const hit = proxyNodeAt(event)
    const box = hit ? hit.box : null
    if (drag.dropTarget !== box) {
      if (drag.dropTarget) drag.dropTarget.classList.remove('is-drop-target')
      drag.dropTarget = box
      drag.hoverRaw = hit ? hit.raw : null
      if (box) box.classList.add('is-drop-target')
      renderProxyHint()
    }
  }

  function cleanupProxyDrag() {
    const drag = state.graphDrag
    if (!drag) return
    if (drag.dropTarget) drag.dropTarget.classList.remove('is-drop-target')
    if (elements.proxyGraphBody) elements.proxyGraphBody.classList.remove('is-dragging')
    if (elements.proxyDragLines) elements.proxyDragLines.innerHTML = ''
    document.removeEventListener('pointermove', moveProxyDrag)
    document.removeEventListener('pointerup', endProxyDrag)
    document.removeEventListener('pointercancel', cancelProxyDrag)
    state.graphDrag = null
  }

  async function endProxyDrag(event) {
    const drag = state.graphDrag
    if (!drag || drag.pointerId !== event.pointerId) return
    const active = drag.active
    const key = drag.key
    const hit = active ? proxyNodeAt(event) : null
    const raw = hit ? hit.raw : null
    cleanupProxyDrag()
    renderProxyHint()
    if (!active) return
    state.suppressClickUntil = Date.now() + 400
    if (!raw) return
    state.proxyTarget = targetFromRaw(raw)
    renderProxyGraph((state.me && state.me.accounts) || [])
    try {
      await connectAccountProxy(key)
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  function cancelProxyDrag(event) {
    const drag = state.graphDrag
    if (!drag || (event && drag.pointerId !== event.pointerId)) return
    if (drag.active) state.suppressClickUntil = Date.now() + 400
    cleanupProxyDrag()
    renderProxyHint()
  }

  async function connectAccountProxy(key, target = state.proxyTarget) {
    if (!target) return
    const account = (state.me.accounts || []).find((entry) => entry.authKey === key)
    if (!account) return
    const name = accountName(account)
    const body = target.kind === 'direct' ? { enabled: false } : { enabled: true, egress: target.index }
    const data = await api(`/api/account/${encodeURIComponent(key)}/proxy`, {
      method: 'POST',
      body,
    })
    state.proxyTarget = null
    state.assignTarget = null
    state.selected = key
    apply(data)
    toast(
      target.kind === 'direct'
        ? `${name} now uses the normal connection.`
        : `${name} now connects through ${target.label}.`,
      'success'
    )
  }

  async function testPoolProxy(index, button) {
    if (button) button.disabled = true
    try {
      const data = await api(`/api/proxy/${index}/test`, { method: 'POST' })
      apply(data)
      const result = data.proxyTest || {}
      toast(`Proxy ${Number(index) + 1} exit IP: ${result.ip || 'unknown'}`, 'success')
    } finally {
      if (button && button.isConnected) button.disabled = false
    }
  }

  async function generateProxy(button) {
    if (button) {
      button.disabled = true
      button.textContent = 'Generating...'
    }
    try {
      const data = await api('/api/proxy/generate', { method: 'POST' })
      apply(data)
      const result = data.proxyGenerate || {}
      toast(
        `Proxy ${Number(result.index) + 1} is ready${result.ip ? ` · ${result.ip}` : ''}.`,
        'success'
      )
    } finally {
      if (button && button.isConnected) {
        button.disabled = false
        button.textContent = 'Generate proxy'
      }
    }
  }

  // -------------------------------------------------------------------------
  // Proxies page
  // -------------------------------------------------------------------------

  function routeUsage(accounts) {
    const usage = {}
    for (const account of accounts) {
      const route = accountRoute(account)
      usage[route] = (usage[route] || 0) + 1
    }
    return usage
  }

  function renderProxyPage() {
    const list = elements.proxyList
    if (!list) return
    const me = state.me || {}
    const proxies = me.proxies || []
    const accounts = me.accounts || []
    const usage = routeUsage(accounts)
    const routes = 1 + proxies.length
    const inUse = Object.keys(usage).filter((key) => usage[key] > 0).length
    const live = proxies.filter((proxy) => proxy.running).length

    setText(elements.proxyStatRoutes, count(routes))
    setText(elements.proxyStatInUse, count(inUse))
    setText(elements.proxyStatInUseTotal, count(routes))
    setText(elements.proxyStatIdle, count(Math.max(0, routes - inUse)))
    setText(elements.proxyStatLive, count(live))
    setText(elements.proxyStatLiveTotal, count(proxies.length))
    setText(elements.routesPill, `${inUse} in use`)

    const directAccounts = accounts.filter((account) => accountRoute(account) === 'direct')
    const directRow = proxyRow({
      raw: 'direct',
      index: 'DIR',
      title: 'Direct',
      subtitle: 'Normal connection \u00b7 your own internet',
      detail: '',
      accounts: directAccounts,
      stateText: directAccounts.length ? 'In use' : 'Idle',
      stateClass: directAccounts.length ? 'is-active' : '',
      canTest: false,
    })

    const proxyRows = proxies
      .map((proxy) => {
        const index = Number(proxy.index)
        const routed = accounts.filter((account) => accountRoute(account) === String(index))
        const untested = !proxy.checkedAt
        const stateText = routed.length ? 'In use' : untested ? 'Untested' : 'Idle'
        return proxyRow({
          raw: String(index),
          index: count(index + 1),
          title: proxy.label || `Proxy ${index + 1}`,
          subtitle: proxy.exitIp || 'Exit IP pending',
          detail: `${proxy.running ? 'CONNECTED' : 'NOT RUNNING'} \u00b7 127.0.0.1:${proxy.port}`,
          accounts: routed,
          stateText,
          stateClass: routed.length ? 'is-active' : untested ? 'is-untested' : '',
          canTest: true,
          untested,
        })
      })
      .join('')

    list.innerHTML = directRow + proxyRows
    const owner = !!(me.user && me.user.owner)
    if (elements.ownerProxyActions) elements.ownerProxyActions.hidden = !owner
    if (elements.proxyEmpty) {
      const heading = elements.proxyEmpty.querySelector('h3')
      const copy = elements.proxyEmpty.querySelector('p')
      if (heading) heading.textContent = owner ? 'No proxies yet.' : 'Direct connections only.'
      if (copy) {
        copy.textContent = owner
          ? 'Generate a private exit whenever you need one. It stays reserved for you, ready for any account.'
          : 'Your plan does not include proxy exits yet. Every account uses your own internet.'
      }
      elements.proxyEmpty.hidden = proxies.length > 0
    }

    renderRoutesChart(proxies, usage)
    renderLastCheck(proxies)
    renderUntested(proxies)
  }

  function proxyRow(options) {
    const selected = state.assignTarget === options.raw
    const avatars = options.accounts
      .slice(0, 3)
      .map(
        (account) =>
          `<span class="proxy-avatar ${avatarClass(account.authKey)}" title="${esc(accountName(account))}">${esc(initial(accountName(account)))}</span>`
      )
      .join('')
    const extra =
      options.accounts.length > 3
        ? `<span class="proxy-more">+${options.accounts.length - 3}</span>`
        : ''
    const picker = selected
      ? `<div class="proxy-picker">
           <div class="proxy-picker-head">
             <span>Send an account to ${esc(options.title)}</span>
             <button class="text-link" type="button" data-proxy-assign-cancel>Close</button>
           </div>
           <div class="proxy-picker-list">
             ${
               (state.me.accounts || [])
                 .map(
                   (account) => `
                     <button class="proxy-picker-account" type="button" data-proxy-assign-account="${esc(account.authKey)}">
                       <span class="account-avatar ${avatarClass(account.authKey)}" aria-hidden="true">${esc(initial(accountName(account)))}</span>
                       ${esc(accountName(account))}
                     </button>`
                 )
                 .join('') || '<span class="tiny-note">No accounts connected yet.</span>'
             }
           </div>
         </div>`
      : ''
    return `
      <div class="proxy-row is-direct-maybe${options.raw === 'direct' ? ' is-direct' : ''}${selected ? ' is-selected' : ''}${options.untested ? ' is-untested' : ''}" data-proxy-row="${esc(options.raw)}">
        <span class="proxy-index">${esc(options.index)}</span>
        <div class="proxy-main">
          <strong>${esc(options.title)}</strong>
          <span>${esc(options.subtitle)}${options.detail ? ` &middot; ${esc(options.detail)}` : ''}</span>
        </div>
        <span class="route-state ${options.stateClass}">${esc(options.stateText)}</span>
        <div class="proxy-avatars">${avatars}${extra}</div>
        <div class="proxy-actions">
          ${
            options.canTest
              ? `<button class="btn btn-cream" type="button" data-proxy-row-test="${esc(options.raw)}">Test</button>`
              : ''
          }
          <button class="btn btn-cream" type="button" data-proxy-assign="${esc(options.raw)}">${selected ? 'Cancel' : 'Assign'}</button>
        </div>
        ${picker}
      </div>`
  }

  function renderRoutesChart(proxies, usage) {
    if (!elements.routesChart) return
    const rows = [{ raw: 'direct', label: 'Direct' }].concat(
      proxies.map((proxy) => ({ raw: String(proxy.index), label: `Proxy ${Number(proxy.index) + 1}` }))
    )
    const counts = rows.map((row) => usage[row.raw] || 0)
    const max = Math.max(1, ...counts)
    elements.routesChart.innerHTML = rows
      .map((row) => {
        const count = usage[row.raw] || 0
        return `
          <div class="route-row">
            <span class="route-name">${esc(row.label)}</span>
            <span class="route-bar"><span class="route-fill" data-route-width="${(count / max) * 100}"></span></span>
            <span class="route-count">${count}</span>
          </div>`
      })
      .join('')
    elements.routesChart.querySelectorAll('[data-route-width]').forEach((node) => {
      node.style.width = `${node.dataset.routeWidth}%`
    })
  }

  function renderLastCheck(proxies) {
    const checked = proxies
      .filter((proxy) => Number(proxy.checkedAt) > 0)
      .sort((a, b) => Number(b.checkedAt) - Number(a.checkedAt))[0]
    if (!checked) {
      state.checkIndex = null
      setText(elements.lastCheckCopy, 'No proxy checked yet')
      setText(elements.lastCheckIp, 'Not checked')
      setText(elements.lastCheckPlace, 'Proxy network')
      setText(elements.lastCheckTime, 'Never')
      if (elements.lastCheckLive) elements.lastCheckLive.hidden = true
      if (elements.lastCheckAgain) elements.lastCheckAgain.disabled = true
      return
    }
    state.checkIndex = Number(checked.index)
    setText(elements.lastCheckCopy, `Proxy ${Number(checked.index) + 1} \u00b7 ${timeAgo(checked.checkedAt)}`)
    setText(elements.lastCheckIp, checked.exitIp || 'Not checked')
    setText(elements.lastCheckPlace, 'Proxy network')
    setText(elements.lastCheckTime, `Checked ${timeAgo(checked.checkedAt)}`)
    if (elements.lastCheckLive) elements.lastCheckLive.hidden = !checked.running
    if (elements.lastCheckAgain) elements.lastCheckAgain.disabled = false
  }

  function renderUntested(proxies) {
    const untested = proxies.find((proxy) => !proxy.checkedAt)
    state.untestedIndex = untested ? Number(untested.index) : null
    if (!elements.proxyBanner) return
    if (!untested) {
      elements.proxyBanner.hidden = true
      return
    }
    elements.proxyBanner.hidden = false
    setText(elements.proxyBannerTitle, `Proxy ${Number(untested.index) + 1} is untested`)
    setText(elements.proxyBannerCopy, 'Exit IP pending - run a check before assigning accounts.')
    setText(elements.proxyBannerButton, `Check Proxy ${Number(untested.index) + 1}`)
  }

  // -------------------------------------------------------------------------
  // Activity
  // -------------------------------------------------------------------------

  const RANGE_COPY = {
    '24h': 'the last 24 hours',
    '7d': 'the last 7 days',
    '30d': 'the last 30 days',
    all: 'all time',
  }

  function dayLabel(value) {
    const date = new Date(Number(value))
    if (Number.isNaN(date.getTime())) return ''
    const today = new Date()
    const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    const days = Math.round((startOf(today) - startOf(date)) / 86_400_000)
    const label = date.toLocaleDateString(undefined, { day: '2-digit', month: 'long' })
    if (days === 0) return `Today \u00b7 ${label}`
    if (days === 1) return `Yesterday \u00b7 ${label}`
    return label
  }

  function eventIcon(kind) {
    if (kind === 'session') return '&#9654;'
    if (kind === 'reconnect') return '&#8635;'
    if (kind === 'kick') return '&#215;'
    if (kind === 'account') return '+'
    if (kind === 'proxy') return '&#8644;'
    return '&#9632;'
  }

  function eventTag(event) {
    if (event.kind === 'kick') return { text: 'Kick', className: 'is-kick' }
    if (event.kind === 'account') return { text: 'Account', className: 'is-account' }
    if (event.kind === 'system') return { text: 'System', className: 'is-system' }
    if (event.route) return { text: event.route, className: '' }
    if (event.kind === 'proxy') return { text: 'Proxy', className: '' }
    return { text: 'Session', className: '' }
  }

  function activityCopyText(range = state.activityRange) {
    return `All accounts, all routes - ${RANGE_COPY[range] || 'the last 24 hours'}.`
  }

  function renderActivity() {
    const view = state.activity
    const summary = (view && view.summary) || {}
    setText(elements.activitySessions, count(summary.sessions || 0))
    setText(elements.activityReconnects, count(summary.reconnects || 0))
    setText(elements.activityKicks, count(summary.kicks || 0))
    setText(
      elements.activityUptime,
      summary.uptime === null || summary.uptime === undefined ? '--' : String(summary.uptime)
    )
    setText(elements.activityCopy, activityCopyText())
    setText(elements.activityCount('session'), count(summary.sessions || 0))
    setText(elements.activityCount('reconnect'), count(summary.reconnects || 0))
    setText(elements.activityCount('kick'), count(summary.kicks || 0))
    setText(elements.activityCount('account'), count(summary.accounts || 0))
    setText(elements.activityCount('proxy'), count(summary.proxies || 0))

    if (elements.activityRange) elements.activityRange.value = state.activityRange

    const events = ((view && view.events) || [])
      .filter((event) => {
        if (event.kind === 'system') return true
        return !!state.activityFilters[event.kind]
      })
      .sort((a, b) => Number(b.at) - Number(a.at))

    if (elements.timeline) {
      if (!events.length) {
        elements.timeline.innerHTML = ''
      } else {
        const groups = []
        for (const event of events) {
          const label = dayLabel(event.at)
          let group = groups[groups.length - 1]
          if (!group || group.label !== label) {
            group = { label, events: [] }
            groups.push(group)
          }
          group.events.push(event)
        }
        elements.timeline.innerHTML = groups
          .map(
            (group) => `
              <div class="timeline-day">
                <span class="timeline-day-label">${esc(group.label)}</span>
                <div class="timeline-events">
                  ${group.events.map(eventRow).join('')}
                </div>
              </div>`
          )
          .join('')
      }
    }
    if (elements.timelineEmpty) elements.timelineEmpty.hidden = events.length > 0

    renderLive()
  }

  function eventRow(event) {
    const tag = eventTag(event)
    const time = new Date(Number(event.at))
    const clock = Number.isNaN(time.getTime())
      ? '--:--'
      : `${pad(time.getHours())}:${pad(time.getMinutes())}`
    return `
      <div class="event-row event-${esc(event.kind)}">
        <span class="event-icon" aria-hidden="true">${eventIcon(event.kind)}</span>
        <div class="event-copy">
          <strong>${esc(event.title)}</strong>
          <span>${esc(event.detail || '')}</span>
        </div>
        <time class="event-time" datetime="${new Date(Number(event.at) || Date.now()).toISOString()}">${clock}</time>
        <span class="event-tag ${tag.className}">${esc(tag.text)}</span>
      </div>`
  }

  function renderLive() {
    if (!elements.liveList) return
    const accounts = (state.me && state.me.accounts) || []
    const online = accounts.filter((account) => account.online || statusInfo(account).kind === 'connecting')
    const trulyOnline = accounts.filter((account) => account.online)
    setText(
      elements.liveCopy,
      trulyOnline.length
        ? `${trulyOnline.length} account${trulyOnline.length === 1 ? '' : 's'} online.`
        : 'No accounts are online.'
    )
    elements.liveList.innerHTML =
      online
        .map((account) => {
          const route = routeInfo(account)
          const live = account.online ? currentSession(account) : 0
          return `
            <div class="live-row">
              <span class="live-avatar ${avatarClass(account.authKey)}" aria-hidden="true">${esc(initial(accountName(account)))}</span>
              <div class="live-main">
                <strong>${esc(accountName(account))}</strong>
                <span>${account.online ? '<i class="live-dot" aria-hidden="true"></i>' : ''}${esc(route.label)} ${
                  account.online ? '' : `\u00b7 ${esc(statusInfo(account).label)}`
                }</span>
              </div>
              <span class="live-time">${esc(account.online ? formatSession(live) : '--')}</span>
            </div>`
        })
        .join('') || '<p class="tiny-note">Start an account to see it here.</p>'
  }

  async function loadActivity() {
    if (!state.me) return
    if (!state.me.access || !state.me.access.ok) return
    // A range change while a request is in flight must not be dropped: the
    // picker would say "All time" while the data stayed on the old range.
    if (state.activityLoading) {
      state.activityReload = true
      return
    }
    state.activityLoading = true
    state.activityReload = false
    try {
      const data = await api(`/api/activity?range=${encodeURIComponent(state.activityRange)}`)
      state.activity = data
      renderActivity()
    } catch (error) {
      if (!state.activity) {
        state.activity = { events: [], summary: {} }
        renderActivity()
      }
    } finally {
      state.activityLoading = false
      if (state.activityReload) {
        state.activityReload = false
        loadActivity()
      }
    }
  }

  // -------------------------------------------------------------------------
  // Console drawer
  // -------------------------------------------------------------------------

  const CONSOLE_LIMIT = 250
  const CONSOLE_POLL_MS = 3_000

  function formatClock(value) {
    const date = new Date(Number(value) || Date.now())
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  }

  function consoleLineNode(line) {
    const kind = line && line.kind === 'chat' ? 'chat' : line && line.kind === 'out' ? 'out' : 'log'
    const at = Number(line && line.at) || Date.now()
    const row = document.createElement('div')
    row.className = `console-line console-${kind}`
    const stamp = document.createElement('time')
    stamp.className = 'console-time'
    stamp.dateTime = new Date(at).toISOString()
    stamp.textContent = formatClock(at)
    const text = document.createElement('span')
    text.className = 'console-text'
    text.textContent = String((line && line.text) || '')
    row.append(stamp, text)
    return row
  }

  function consoleAtBottom(node) {
    return node.scrollHeight - node.scrollTop - node.clientHeight < 48
  }

  function appendConsoleLines(lines) {
    const node = elements.consoleLog
    if (!node || !Array.isArray(lines) || !lines.length) return
    const stick = consoleAtBottom(node)
    const empty = node.querySelector('[data-console-empty]')
    if (empty) empty.remove()
    const fragment = document.createDocumentFragment()
    for (const line of lines) fragment.appendChild(consoleLineNode(line))
    node.appendChild(fragment)
    while (node.childElementCount > CONSOLE_LIMIT) node.firstElementChild.remove()
    if (stick) node.scrollTop = node.scrollHeight
  }

  function resetConsole(account) {
    state.console = {
      key: account ? account.authKey : null,
      cursor: 0,
      loading: false,
      ready: false,
    }
    const node = elements.consoleLog
    if (!node) return
    node.replaceChildren()
    node.scrollTop = 0
    const empty = document.createElement('p')
    empty.className = 'console-empty'
    empty.dataset.consoleEmpty = ''
    empty.textContent =
      'No output yet. Start the account to see connection, queue, auth and chat lines.'
    node.appendChild(empty)
  }

  async function loadConsole() {
    const account = selectedAccount()
    const node = elements.consoleLog
    if (!account || !node) return
    if (!elements.consoleDrawer || elements.consoleDrawer.hidden) return
    if (!elements.app || elements.app.hidden) return
    const view = state.console
    if (view.key !== account.authKey || view.loading) return
    view.loading = true
    try {
      const data = await api(
        `/api/account/${encodeURIComponent(account.authKey)}/console?after=${view.cursor}`
      )
      if (state.console !== view) return
      appendConsoleLines((data && data.lines) || [])
      view.cursor = Math.max(view.cursor, Number(data && data.cursor) || 0)
      view.ready = true
    } catch (_) {
      if (state.console !== view) return
      const empty = node.querySelector('[data-console-empty]')
      if (!view.ready && empty) empty.textContent = 'Could not reach the console. Retrying...'
    } finally {
      if (state.console === view) view.loading = false
    }
  }

  function renderChat(account) {
    setText(elements.chatAccount, `Live output from ${accountName(account)}`)
    if (elements.chatAccountPick) elements.chatAccountPick.innerHTML = accountOptions(account.authKey)
    if (state.console.key !== account.authKey) {
      resetConsole(account)
      loadConsole()
    }
    const enabled = !!(account.macros && account.macros.chatRelay)
    const online = !!account.online
    const max = (state.me.site && state.me.site.chatMaxLength) || 240
    const form = elements.chatForm
    const input = form ? form.elements.message : null
    const button = form ? form.querySelector('button[type="submit"]') : null

    if (!enabled) setText(elements.chatState, 'Type in Chat is off')
    else if (!online) setText(elements.chatState, 'On - account offline')
    else setText(elements.chatState, 'On - ready to send')

    if (input) {
      input.maxLength = max
      input.disabled = !enabled || !online
      input.placeholder = !enabled
        ? 'Turn on Type in Chat in Account settings first.'
        : !online
          ? 'The account must be online.'
          : 'Type a message or /command...'
    }
    if (button) button.disabled = !enabled || !online
  }

  function openConsole(key) {
    const account =
      ((state.me && state.me.accounts) || []).find((entry) => entry.authKey === key) ||
      selectedAccount()
    if (!account) {
      toast('Connect an account first.', 'error')
      return
    }
    if (state.selected !== account.authKey) selectAccount(account.authKey)
    if (elements.consoleDrawer) elements.consoleDrawer.hidden = false
    document.body.classList.add('has-drawer')
    renderChat(account)
    loadConsole()
    const close = elements.consoleDrawer && elements.consoleDrawer.querySelector('[data-close-console]')
    if (close) close.focus()
  }

  function closeConsole() {
    if (elements.consoleDrawer) elements.consoleDrawer.hidden = true
    document.body.classList.remove('has-drawer')
  }

  // -------------------------------------------------------------------------
  // Account actions
  // -------------------------------------------------------------------------

  function selectAccount(key) {
    if (state.selected === key) return
    state.selected = key
    state.settingsDirty = false
    renderOverview(state.me.accounts || [])
    renderAccounts(state.me.accounts || [])
    renderSelected()
    renderQuickActions()
    if (!elements.consoleDrawer || elements.consoleDrawer.hidden) return
    const account = selectedAccount()
    if (account) renderChat(account)
  }

  async function startAccount(key) {
    const account = (state.me.accounts || []).find((entry) => entry.authKey === key)
    const data = await api(`/api/account/${encodeURIComponent(key)}/start`, { method: 'POST' })
    state.selected = key
    apply(data)
    toast(`Starting ${account ? accountName(account) : 'your account'}...`, 'success')
  }

  async function stopAccount(key) {
    const account = (state.me.accounts || []).find((entry) => entry.authKey === key)
    const data = await api(`/api/account/${encodeURIComponent(key)}/stop`, { method: 'POST' })
    state.selected = key
    apply(data)
    toast(`${account ? accountName(account) : 'Account'} stopped.`, 'success')
  }

  async function readBalance() {
    const account = selectedAccount()
    if (!account) return
    if (!account.online) {
      toast('The account must be online to read a balance.', 'error')
      return
    }
    const data = await api(`/api/account/${encodeURIComponent(account.authKey)}/balance`, { method: 'POST' })
    apply(data)
    toast(`Balance: ${formatMoney(data.balance)}`, 'success')
  }

  async function toggleAccountMacro(key, macroKey, enabled) {
    const account = (state.me.accounts || []).find((entry) => entry.authKey === key)
    const data = await api(`/api/account/${encodeURIComponent(key)}/macro`, {
      method: 'POST',
      body: { key: macroKey, enabled },
    })
    apply(data)
    const label = macroKey === 'autoSell' ? 'Auto sell' : 'Type in Chat'
    toast(
      `${enabled ? 'Enabled' : 'Disabled'} ${label}${account ? ` for ${accountName(account)}` : ''}.`,
      'success'
    )
  }

  function setBusy(button, busy) {
    if (button) button.disabled = busy
  }

  async function saveSettings(event) {
    event.preventDefault()
    const account = selectedAccount()
    if (!account) return
    const form = elements.settingsForm
    const port = Number(form.elements.port.value)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      toast('Port must be between 1 and 65535.', 'error')
      return
    }

    const button = form.querySelector('[data-save-settings]')
    setBusy(button, true)
    if (elements.saveState) {
      elements.saveState.hidden = false
      elements.saveState.textContent = 'Saving...'
    }
    try {
      const data = await api(`/api/account/${encodeURIComponent(account.authKey)}`, {
        method: 'PATCH',
        body: {
          label: form.elements.label.value.trim(),
          server: {
            host: form.elements.host.value.trim(),
            port,
            version: form.elements.version.value.trim(),
            balanceCommand: form.elements.balanceCommand.value.trim(),
            edition: form.elements.edition.value === 'bedrock' ? 'bedrock' : 'java',
            bedrockOffline: form.elements.bedrockOffline.value === 'true',
          },
        },
      })
      state.settingsDirty = false
      apply(data)
      if (elements.saveState) {
        elements.saveState.hidden = false
        elements.saveState.textContent = 'Saved'
      }
      toast(`Settings for ${accountName(account)} were saved.`, 'success')
      window.setTimeout(() => {
        if (!state.settingsDirty && elements.saveState) elements.saveState.hidden = true
      }, 2600)
    } catch (error) {
      if (elements.saveState) elements.saveState.textContent = 'Not saved'
      toast(error.message, 'error')
    } finally {
      setBusy(button, false)
    }
  }

  async function saveAlerts(event) {
    event.preventDefault()
    const form = elements.alertsForm
    if (!form) return
    const webhookUrl = form.elements.webhookUrl.value.trim()
    if (
      webhookUrl &&
      !/^https:\/\/(canary\.|ptb\.)?(discord|discordapp)\.com\/api\/webhooks\//i.test(webhookUrl)
    ) {
      toast('Paste a Discord webhook URL from discord.com.', 'error')
      return
    }

    const button = form.querySelector('[data-save-alerts]')
    setBusy(button, true)
    if (elements.alertsState) {
      elements.alertsState.hidden = false
      elements.alertsState.textContent = 'Saving...'
    }
    try {
      const data = await api('/api/alerts', {
        method: 'POST',
        body: {
          webhookUrl,
          alerts: {
            join: form.elements.join.checked,
            leave: form.elements.leave.checked,
            kick: form.elements.kick.checked,
            death: form.elements.death.checked,
          },
        },
      })
      state.alertsDirty = false
      apply(data)
      if (elements.alertsState) {
        elements.alertsState.hidden = false
        elements.alertsState.textContent = 'Saved'
      }
      toast('Discord alerts saved.', 'success')
      window.setTimeout(() => {
        if (!state.alertsDirty && elements.alertsState) elements.alertsState.hidden = true
      }, 2600)
    } catch (error) {
      if (elements.alertsState) elements.alertsState.textContent = 'Not saved'
      toast(error.message, 'error')
    } finally {
      setBusy(button, false)
    }
  }

  async function testAlerts(event) {
    if (event) event.preventDefault()
    const form = elements.alertsForm
    if (!form) return
    const webhookUrl = form.elements.webhookUrl.value.trim()
    if (!webhookUrl) {
      toast('Paste your Discord webhook URL first.', 'error')
      return
    }
    const button = form.querySelector('[data-test-alerts]')
    setBusy(button, true)
    try {
      await api('/api/alerts/test', { method: 'POST', body: { webhookUrl } })
      toast('Test alert sent. Check your Discord channel.', 'success')
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBusy(button, false)
    }
  }

  async function resetSharedSettings() {
    const account = selectedAccount()
    if (!account) return
    try {
      const data = await api(`/api/account/${encodeURIComponent(account.authKey)}`, {
        method: 'PATCH',
        body: { server: null },
      })
      state.settingsDirty = false
      apply(data)
      toast(`${accountName(account)} now uses your shared server settings.`, 'success')
    } catch (error) {
      toast(error.message, 'error')
    }
  }

  async function sendChat(event) {
    event.preventDefault()
    const account = selectedAccount()
    if (!account) return
    const form = elements.chatForm
    const input = form.elements.message
    const message = input.value.trim()
    if (!message) return
    const button = form.querySelector('button[type="submit"]')
    setBusy(button, true)
    try {
      await api(`/api/account/${encodeURIComponent(account.authKey)}/chat`, {
        method: 'POST',
        body: { message },
      })
      input.value = ''
      loadConsole()
      toast(`Sent to ${accountName(account)} in game.`, 'success')
      input.focus()
    } catch (error) {
      toast(error.message, 'error')
    } finally {
      setBusy(button, false)
    }
  }

  function askUnlink() {
    const account = selectedAccount()
    if (!account) return {
    openConfirm({
      title: `Unlink ${accountName(account)}?`,
      copy: account.bedrockChildKey
        ? 'This stops the session and removes the account, its Bedrock sub-account, their tokens and macro settings from your dashboard.'
        : 'This stops the session and removes the account, its tokens and its macro settings from your dashboard.',
      okLabel: 'Unlink account',
      onOk: async () => {
        const data = await api(`/api/account/${encodeURIComponent(account.authKey)}`, { method: 'DELETE' })
        state.selected = null
        state.settingsDirty = false
        apply(data)
        toast(`${accountName(account)} was unlinked.`, 'success')
      },
    })
  }

  function handleAction(button) {
    const action = button.dataset.action
    const key = button.dataset.key || state.selected
    if (!key) return
    if (action === 'settings') {
      focusSettings(key)
      return
    }
    if (action === 'start' || action === 'stop' || action === 'balance') selectAccount(key)

    const run = async () => {
      if (action === 'start') return startAccount(key)
      if (action === 'stop') return stopAccount(key)
      if (action === 'balance') return readBalance()
    }

    setBusy(button, true)
    run()
      .catch((error) => toast(error.message, 'error'))
      .finally(() => {
        if (button.isConnected) button.disabled = false
      })
  }

  function focusSettings(key) {
    if (isOverview()) {
      try {
        sessionStorage.setItem('helix-focus-settings', '1')
        if (key) sessionStorage.setItem('helix-focus-account', key)
      } catch (_) {
        /* private mode */
      }
      window.location.href = '/accounts'
      return
    }
    if (key && state.selected !== key) selectAccount(key)
    const panel = $('.settings-panel')
    if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function openAlerts() {
    if (isOverview()) {
      try {
        sessionStorage.setItem('helix-open-alerts', '1')
      } catch (_) {
        /* private mode */
      }
      window.location.href = '/accounts'
      return
    }
    if (elements.alertsCard) elements.alertsCard.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // -------------------------------------------------------------------------
  // Modals
  // -------------------------------------------------------------------------

  function openLinkModal() {
    elements.linkModal.hidden = false
    elements.linkCode.textContent = 'Preparing your code...'
    elements.linkStatus.textContent = 'Requesting a Microsoft sign-in code...'
    elements.linkUrl.hidden = true
    elements.linkError.hidden = true
    elements.linkError.textContent = ''
  }

  function setLinkCode(code) {
    if (!code || !code.userCode) return
    elements.linkCode.textContent = code.userCode
    if (code.verificationUri) {
      const separator = String(code.verificationUri).includes('?') ? '&' : '?'
      elements.linkUrl.href = `${code.verificationUri}${separator}otc=${encodeURIComponent(code.userCode)}`
      elements.linkUrl.hidden = false
    }
  }

  function closeLinkModal(options = {}) {
    elements.linkModal.hidden = true
    // Ignore any "connect" request that is still on the wire: its job would
    // otherwise take over the modal after the user closed it.
    state.link.seq += 1
    if (state.link.timer) window.clearInterval(state.link.timer)
    const id = state.link.id
    state.link.timer = null
    state.link.id = null
    // Tell the server to forget a code the user walked away from, so the next
    // "Connect account" always starts a brand new Microsoft sign-in.
    if (id && !options.keepJob) {
      api(`/api/account/link/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
    }
  }

  async function startLink() {
    if (!state.me || !state.me.access || !state.me.access.ok) {
      toast('Your license is not active, so an account cannot be linked yet.', 'error')
      return
    }
    openLinkModal()
    const seq = ++state.link.seq
    try {
      const data = await api('/api/account/link', { method: 'POST' })
      // A second click (or a closed modal) owns the sign-in now; throw this
      // job away instead of letting two device codes fight over the modal.
      if (seq !== state.link.seq) {
        if (data && data.id) {
          api(`/api/account/link/${encodeURIComponent(data.id)}`, { method: 'DELETE' }).catch(() => {})
        }
        return
      }
      state.link.id = data.id
      if (data.code) setLinkCode(data.code)
      elements.linkStatus.textContent = data.code
        ? 'Waiting for Microsoft. Keep this window open.'
        : 'Checking the sign-in...'
      pollLink()
    } catch (error) {
      if (seq !== state.link.seq) return
      elements.linkStatus.textContent = 'The sign-in could not start.'
      elements.linkError.textContent = error.message
      elements.linkError.hidden = false
    }
  }

  function pollLink() {
    if (!state.link.id) return
    if (state.link.timer) window.clearInterval(state.link.timer)
    state.link.timer = window.setInterval(async () => {
      if (!state.link.id) return
      try {
        const data = await api(`/api/account/link/${encodeURIComponent(state.link.id)}`)
        if (data.code) setLinkCode(data.code)
        if (data.state === 'done') {
          const name = data.account && data.account.username ? data.account.username : 'Account'
          const already = data.account && data.account.added === false
          closeLinkModal({ keepJob: true })
          toast(
            already
              ? `${name} was already linked - Helix refreshed its sign-in.`
              : `${name} connected.`,
            'success'
          )
          await load()
          return
        }
        if (data.state === 'error') {
          elements.linkStatus.textContent = 'The sign-in did not finish.'
          elements.linkError.textContent = data.error || 'Try again.'
          elements.linkError.hidden = false
          if (state.link.timer) window.clearInterval(state.link.timer)
          state.link.timer = null
        }
      } catch (error) {
        elements.linkStatus.textContent = 'The sign-in could not finish.'
        elements.linkError.textContent = error.message
        elements.linkError.hidden = false
        if (state.link.timer) window.clearInterval(state.link.timer)
        state.link.timer = null
      }
    }, 1800)
  }

  function openConfirm(options) {
    state.confirm = options
    elements.confirmTitle.textContent = options.title
    elements.confirmCopy.textContent = options.copy
    elements.confirmOk.textContent = options.okLabel || 'Confirm'
    elements.confirmModal.hidden = false
  }

  function closeConfirm() {
    state.confirm = null
    elements.confirmModal.hidden = true
    elements.confirmOk.disabled = false
  }

  function openLicense() {
    const me = state.me || {}
    const access = me.access || {}
    const key = me.key || {}
    const device = me.device || {}
    const whitelist = access.whitelist || null
    const grants = whitelist && Array.isArray(whitelist.grants) ? whitelist.grants : []
    const keyed = grants.filter((grant) => grant.code)
    if (elements.licenseKey) {
      elements.licenseKey.textContent =
        keyed.length > 1
          ? `${keyed.length} keys`
          : key.masked || key.code || (keyed[0] && keyed[0].masked) || 'No key'
    }
    if (elements.licensePlan) {
      elements.licensePlan.textContent =
        access.reason === 'owner'
          ? 'Owner - full access'
          : access.plan
            ? `${access.plan.label}${access.plan.legacy ? ' - full access' : ''}`
            : key.planLabel || '--'
    }
    if (elements.licenseStatus) {
      elements.licenseStatus.textContent = !access.ok
        ? access.blacklist
          ? 'Blocked'
          : 'Inactive'
        : access.reason === 'owner'
          ? 'Owner access'
          : keyed.length > 1
            ? `Active \u00b7 ${keyed.length} keys`
            : 'Active'
    }
    if (elements.licenseExpiry) {
      const expires = whitelist && whitelist.expiresAt
      elements.licenseExpiry.textContent = access.reason === 'owner'
        ? 'Owner access'
        : expires
          ? formatDate(expires)
          : 'No expiry'
    }
    if (elements.licenseAccounts) {
      elements.licenseAccounts.textContent =
        access.reason === 'owner'
          ? 'Unlimited'
          : whitelist
            ? count(whitelist.accounts || access.allowed || 0)
            : '--'
    }
    if (elements.licenseKeys) {
      elements.licenseKeys.innerHTML = keyed
        .map((grant) => {
          const expired = grant.active === false
          const expiry = grant.expiresAt ? formatDate(grant.expiresAt) : 'No expiry'
          return `
            <li class="license-key${expired ? ' is-off' : ''}">
              <span class="license-key-code">${esc(grant.masked || grant.code)}</span>
              <span class="license-key-meta">${esc(grant.planLabel || 'Full access')} &middot; ${esc(
                count(grant.accounts || 0)
              )} accounts &middot; ${expired ? 'Expired' : esc(expiry)}</span>
            </li>`
        })
        .join('')
      elements.licenseKeys.hidden = keyed.length < 2
    }
    if (elements.licenseDevice) {
      elements.licenseDevice.textContent = device.remembered
        ? `${device.fingerprint || 'remembered'} \u00b7 ${device.ip || 'this browser'}`
        : 'Not remembered'
    }
    elements.licenseModal.hidden = false
  }

  function closeLicense() {
    elements.licenseModal.hidden = true
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  document.addEventListener('pointerdown', startProxyDrag)

  document.addEventListener('click', async (event) => {
    if (state.suppressClickUntil && Date.now() < state.suppressClickUntil) {
      state.suppressClickUntil = 0
      return
    }

    if (event.target.closest('[data-close-link]')) {
      closeLinkModal()
      return
    }
    if (event.target.closest('[data-confirm-cancel]')) {
      closeConfirm()
      return
    }
    if (event.target.closest('[data-close-console]')) {
      closeConsole()
      return
    }
    if (event.target.closest('[data-license-close]')) {
      closeLicense()
      return
    }
    if (event.target.closest('[data-open-license]')) {
      openLicense()
      return
    }

    const themeButton = event.target.closest('[data-theme-toggle]')
    if (themeButton) return // theme.js owns the toggle

    if (!event.target.closest('.row-menu') && !event.target.closest('[data-row-menu]')) {
      $$('[data-row-menu-panel]').forEach((panel) => {
        panel.hidden = true
      })
      $$('[data-row-menu]').forEach((button) => button.setAttribute('aria-expanded', 'false'))
    }

    if (event.target.closest('[data-link-account]')) {
      startLink()
      return
    }

    if (event.target.closest('[data-open-console]')) {
      openConsole(state.selected)
      return
    }
    if (event.target.closest('[data-open-alerts]')) {
      openAlerts()
      return
    }
    if (event.target.closest('[data-focus-settings]')) {
      focusSettings()
      return
    }

    if (event.target.closest('[data-logout]')) {
      try {
        await api('/api/logout', { method: 'POST' })
      } catch (_) {
        /* go to the login page even if the session was already gone */
      }
      window.location.replace('/login')
      return
    }

    if (event.target.closest('[data-start-all]')) {
      const button = event.target.closest('[data-start-all]')
      setBusy(button, true)
      try {
        const data = await api('/api/start-all', { method: 'POST' })
        apply(data)
        toast('Starting every account your license allows.', 'success')
      } catch (error) {
        toast(error.message, 'error')
      } finally {
        setBusy(button, false)
      }
      return
    }

    if (event.target.closest('[data-stop-all]')) {
      const button = event.target.closest('[data-stop-all]')
      setBusy(button, true)
      try {
        const data = await api('/api/stop-all', { method: 'POST' })
        apply(data)
        toast('Every account was stopped.', 'success')
      } catch (error) {
        toast(error.message, 'error')
      } finally {
        setBusy(button, false)
      }
      return
    }

    if (event.target.closest('[data-unlink]')) {
      askUnlink()
      return
    }

    if (event.target.closest('[data-reset-settings]')) {
      resetSharedSettings()
      return
    }

    if (event.target.closest('[data-balance]')) {
      const button = event.target.closest('[data-balance]')
      setBusy(button, true)
      readBalance()
        .catch((error) => toast(error.message, 'error'))
        .finally(() => {
          if (button.isConnected) button.disabled = false
        })
      return
    }

    const macroQuick = event.target.closest('[data-macro-quick]')
    if (macroQuick) {
      const key = macroQuick.dataset.key
      const macroKey = macroQuick.dataset.macroQuick
      const account = (state.me.accounts || []).find((entry) => entry.authKey === key)
      const enabled = !(account && account.macros && account.macros[macroKey])
      setBusy(macroQuick, true)
      toggleAccountMacro(key, macroKey, enabled)
        .catch((error) => toast(error.message, 'error'))
        .finally(() => {
          if (macroQuick.isConnected) macroQuick.disabled = false
        })
      return
    }

    const rowMenuButton = event.target.closest('[data-row-menu]')
    if (rowMenuButton) {
      const card = rowMenuButton.closest('.account-card')
      const panel = card && card.querySelector('[data-row-menu-panel]')
      if (panel) {
        const open = !panel.hidden
        $$('[data-row-menu-panel]').forEach((other) => {
          other.hidden = true
          other.classList.remove('is-up')
        })
        panel.hidden = open
        // Near the bottom of the viewport the menu would open off-screen, so
        // hang it above the row instead.
        if (!panel.hidden && panel.getBoundingClientRect().bottom > window.innerHeight - 8) {
          panel.classList.add('is-up')
        }
        rowMenuButton.setAttribute('aria-expanded', open ? 'false' : 'true')
      }
      return
    }

    const rowSettings = event.target.closest('[data-row-settings]')
    if (rowSettings) {
      focusSettings(rowSettings.dataset.rowSettings)
      return
    }

    const rowConsole = event.target.closest('[data-row-console]')
    if (rowConsole) {
      openConsole(rowConsole.dataset.rowConsole)
      return
    }

    const rowUnlink = event.target.closest('[data-row-unlink]')
    if (rowUnlink) {
      selectAccount(rowUnlink.dataset.rowUnlink)
      askUnlink()
      return
    }

    const filterButton = event.target.closest('[data-account-filter]')
    if (filterButton) {
      state.accountFilter = filterButton.dataset.accountFilter
      renderAccounts((state.me && state.me.accounts) || [])
      return
    }

    const generateButton = event.target.closest('[data-proxy-generate]')
    if (generateButton) {
      generateProxy(generateButton).catch((error) => toast(error.message, 'error'))
      return
    }

    const proxyTestButton = event.target.closest('[data-proxy-test]')
    if (proxyTestButton) {
      testPoolProxy(Number(proxyTestButton.dataset.proxyTest), proxyTestButton).catch((error) =>
        toast(error.message, 'error')
      )
      return
    }

    const rowTest = event.target.closest('[data-proxy-row-test]')
    if (rowTest) {
      testPoolProxy(Number(rowTest.dataset.proxyRowTest), rowTest).catch((error) =>
        toast(error.message, 'error')
      )
      return
    }

    const lastCheckAgain = event.target.closest('[data-last-check-again]')
    if (lastCheckAgain) {
      if (state.checkIndex === null) return
      testPoolProxy(state.checkIndex, lastCheckAgain).catch((error) => toast(error.message, 'error'))
      return
    }

    const bannerButton = event.target.closest('[data-proxy-banner-button]')
    if (bannerButton) {
      if (state.untestedIndex === null) return
      testPoolProxy(state.untestedIndex, bannerButton).catch((error) => toast(error.message, 'error'))
      return
    }

    const assignCancel = event.target.closest('[data-proxy-assign-cancel]')
    if (assignCancel) {
      state.assignTarget = null
      renderProxyPage()
      return
    }

    const assignButton = event.target.closest('[data-proxy-assign]')
    if (assignButton) {
      const raw = assignButton.dataset.proxyAssign
      state.assignTarget = state.assignTarget === raw ? null : raw
      renderProxyPage()
      return
    }

    const assignAccount = event.target.closest('[data-proxy-assign-account]')
    if (assignAccount) {
      const target = targetFromRaw(state.assignTarget)
      assignAccount.disabled = true
      connectAccountProxy(assignAccount.dataset.proxyAssignAccount, target)
        .catch((error) => toast(error.message, 'error'))
        .finally(() => {
          if (assignAccount.isConnected) assignAccount.disabled = false
        })
      return
    }

    const proxyTargetButton = event.target.closest('[data-proxy-target]')
    if (proxyTargetButton) {
      const raw = proxyTargetButton.dataset.proxyTarget
      const current = state.proxyTarget
      const same =
        current &&
        ((raw === 'direct' && current.kind === 'direct') ||
          (raw !== 'direct' && current.kind === 'proxy' && current.index === Number(raw)))
      state.proxyTarget = same ? null : targetFromRaw(raw)
      renderProxyGraph((state.me && state.me.accounts) || [])
      return
    }

    const graphAccount = event.target.closest('[data-proxy-account]')
    if (graphAccount) {
      const key = graphAccount.dataset.proxyAccount
      if (state.proxyTarget) {
        try {
          await connectAccountProxy(key)
        } catch (error) {
          toast(error.message, 'error')
        }
      } else {
        selectAccount(key)
      }
      return
    }

    const actionButton = event.target.closest('[data-action]')
    if (actionButton) {
      handleAction(actionButton)
      return
    }

    const card = event.target.closest('.account-card')
    if (card && !event.target.closest('button')) {
      selectAccount(card.dataset.account)
    }
  })

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      $$('[data-row-menu-panel]').forEach((panel) => {
        panel.hidden = true
      })
      if (elements.linkModal && !elements.linkModal.hidden) closeLinkModal()
      else if (elements.confirmModal && !elements.confirmModal.hidden) closeConfirm()
      else if (elements.licenseModal && !elements.licenseModal.hidden) closeLicense()
      else if (elements.consoleDrawer && !elements.consoleDrawer.hidden) closeConsole()
      else if (state.proxyTarget) {
        state.proxyTarget = null
        renderProxyGraph((state.me && state.me.accounts) || [])
      } else if (state.assignTarget) {
        state.assignTarget = null
        renderProxyPage()
      }
    }
    const card = event.target.closest && event.target.closest('.account-card')
    if (card && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      selectAccount(card.dataset.account)
    }
  })

  window.addEventListener('resize', scheduleProxyLines)
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(scheduleProxyLines).catch(() => {})
  }

  if (elements.settingsForm) {
    elements.settingsForm.addEventListener('input', () => {
      state.settingsDirty = true
      if (elements.saveState) {
        elements.saveState.hidden = false
        elements.saveState.textContent = 'Unsaved changes'
      }
      updateLabelCount()
    })
    elements.settingsForm.addEventListener('submit', saveSettings)
    const edition = elements.settingsForm.elements.edition
    if (edition) {
      edition.addEventListener('change', () => {
        syncEditionPort()
        toggleEditionFields()
        state.settingsDirty = true
        if (elements.saveState) {
          elements.saveState.hidden = false
          elements.saveState.textContent = 'Unsaved changes'
        }
      })
    }
  }

  if (elements.alertsForm) {
    elements.alertsForm.addEventListener('input', () => {
      state.alertsDirty = true
      if (elements.alertsState) {
        elements.alertsState.hidden = false
        elements.alertsState.textContent = 'Unsaved changes'
      }
    })
    elements.alertsForm.addEventListener('submit', saveAlerts)
  }
  const testAlertsButton = $('[data-test-alerts]')
  if (testAlertsButton) testAlertsButton.addEventListener('click', testAlerts)

  if (elements.chatForm) elements.chatForm.addEventListener('submit', sendChat)

  document.addEventListener('change', (event) => {
    if (event.target === elements.quickAutosell) {
      const account = selectedAccount()
      if (!account) return
      const enabled = event.target.checked
      event.target.disabled = true
      toggleAccountMacro(account.authKey, 'autoSell', enabled)
        .catch((error) => {
          event.target.checked = !enabled
          toast(error.message, 'error')
        })
        .finally(() => {
          event.target.disabled = false
        })
      return
    }

    if (event.target === elements.activityRange) {
      state.activityRange = event.target.value
      // The old copy said "the last 30 days" until the request came back (and
      // stayed wrong when it failed). Update it with the picker.
      setText(elements.activityCopy, activityCopyText())
      loadActivity()
      return
    }

    const activityFilter = event.target.closest('[data-activity-filter]')
    if (activityFilter) {
      const kind = activityFilter.dataset.activityFilter
      state.activityFilters[kind] = activityFilter.checked
      renderActivity()
      return
    }

    const picker = event.target.closest('[data-macro-account], [data-chat-account-pick]')
    if (picker) {
      if (picker.value) {
        selectAccount(picker.value)
        if (picker.matches('[data-chat-account-pick]')) {
          const account = selectedAccount()
          if (account) renderChat(account)
        }
      }
      return
    }

    const input = event.target.closest('[data-macro]')
    if (!input) return
    const key = input.dataset.key
    const enabled = input.checked
    input.disabled = true
    toggleAccountMacro(key, input.dataset.macro, enabled)
      .catch((error) => {
        input.checked = !enabled
        input.disabled = false
        toast(error.message, 'error')
      })
  })

  const filtersToggle = $('[data-filters-toggle]')
  if (filtersToggle) {
    filtersToggle.addEventListener('click', () => {
      const open = elements.activityGrid.classList.toggle('show-filters')
      filtersToggle.setAttribute('aria-expanded', open ? 'true' : 'false')
    })
  }

  if (elements.confirmOk) {
    elements.confirmOk.addEventListener('click', async () => {
      if (!state.confirm) return
      const action = state.confirm.onOk
      elements.confirmOk.disabled = true
      try {
        await action()
        closeConfirm()
      } catch (error) {
        toast(error.message, 'error')
        elements.confirmOk.disabled = false
      }
    })
  }

  // Keep the dashboard alive without a manual reload. Quiet refreshes never
  // overwrite a settings form that the customer is editing.
  window.setInterval(() => {
    if (document.hidden || state.refreshing || !state.me) return
    if (!elements.linkModal.hidden || !elements.confirmModal.hidden) return
    state.refreshing = true
    api('/api/me')
      .then((data) => apply(data))
      .catch(() => {})
      .finally(() => {
        state.refreshing = false
      })
  }, 20_000)

  // The console polls only while the drawer and the tab are visible.
  window.setInterval(() => {
    if (document.hidden || !state.me) return
    if (!elements.app || elements.app.hidden) return
    if (!elements.consoleDrawer || elements.consoleDrawer.hidden) return
    loadConsole()
  }, CONSOLE_POLL_MS)

  // The activity feed is cheap and only polls while its view is open.
  window.setInterval(() => {
    if (document.hidden || !state.me || VIEW !== 'activity') return
    loadActivity()
  }, 30_000)

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.me) {
      api('/api/me')
        .then((data) => apply(data))
        .catch(() => {})
      if (elements.consoleDrawer && !elements.consoleDrawer.hidden) loadConsole()
      if (VIEW === 'activity') loadActivity()
    }
  })

  // The dashboard is blank until a key is redeemed. This form is the only
  // thing the locked view shows.
  function formatKey(raw) {
    const clean = String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 16)
    return clean.replace(/(.{4})/g, '$1-').replace(/-$/, '')
  }

  function setRedeemError(message) {
    if (!elements.redeemError) return
    elements.redeemError.textContent = message || ''
    elements.redeemError.hidden = !message
  }

  function setExtraRedeemError(message) {
    if (!elements.redeemExtraError) return
    elements.redeemExtraError.textContent = message || ''
    elements.redeemExtraError.hidden = !message
  }

  function bindKeyInput(input, clearError) {
    if (!input) return
    input.addEventListener('input', () => {
      const typed = input.value.slice(
        0,
        input.selectionStart === null ? input.value.length : input.selectionStart
      )
      const alnumBefore = typed.replace(/[^A-Z0-9]/gi, '').length
      const formatted = formatKey(input.value)
      input.value = formatted

      let seen = 0
      let caret = 0
      while (caret < formatted.length && seen < alnumBefore) {
        if (/[A-Z0-9]/.test(formatted[caret])) seen++
        caret++
      }
      if (seen === alnumBefore && formatted[caret] === '-') caret++
      input.setSelectionRange(caret, caret)
      clearError()
    })
  }

  bindKeyInput(elements.redeemInput, () => setRedeemError(''))
  bindKeyInput(elements.redeemExtraInput, () => setExtraRedeemError(''))

  if (elements.redeemForm) {
    elements.redeemForm.addEventListener('submit', async (event) => {
      event.preventDefault()
      setRedeemError('')

      const code = elements.redeemInput ? elements.redeemInput.value.trim() : ''
      if (!code) {
        setRedeemError('Enter your license key.')
        if (elements.redeemInput) elements.redeemInput.focus()
        return
      }

      if (elements.redeemSubmit) {
        elements.redeemSubmit.classList.add('is-loading')
        elements.redeemSubmit.disabled = true
      }
      if (elements.redeemInput) elements.redeemInput.disabled = true

      try {
        const data = await api('/api/redeem', { method: 'POST', body: { key: code } })
        apply(data)
        toast('License key redeemed. Your dashboard is unlocked.', 'success')
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } catch (error) {
        setRedeemError(error.message)
      } finally {
        if (elements.redeemSubmit) {
          elements.redeemSubmit.classList.remove('is-loading')
          elements.redeemSubmit.disabled = false
        }
        if (elements.redeemInput) elements.redeemInput.disabled = false
      }
    })
  }

  // Already active? A second key stacks more accounts onto the same account
  // instead of replacing the first one.
  if (elements.redeemExtraForm) {
    elements.redeemExtraForm.addEventListener('submit', async (event) => {
      event.preventDefault()
      setExtraRedeemError('')

      const code = elements.redeemExtraInput ? elements.redeemExtraInput.value.trim() : ''
      if (!code) {
        setExtraRedeemError('Enter your license key.')
        if (elements.redeemExtraInput) elements.redeemExtraInput.focus()
        return
      }

      const before =
        (state.me && state.me.access && state.me.access.whitelist
          ? Number(state.me.access.whitelist.accounts) || 0
          : 0) || 0

      if (elements.redeemExtraSubmit) {
        elements.redeemExtraSubmit.classList.add('is-loading')
        elements.redeemExtraSubmit.disabled = true
      }
      if (elements.redeemExtraInput) elements.redeemExtraInput.disabled = true

      try {
        const data = await api('/api/redeem', { method: 'POST', body: { key: code } })
        apply(data)
        openLicense()
        const after =
          data && data.access && data.access.whitelist
            ? Number(data.access.whitelist.accounts) || 0
            : 0
        const added = Math.max(0, after - before)
        toast(
          added
            ? `Key added. ${count(added)} more ${added === 1 ? 'account' : 'accounts'} unlocked.`
            : 'License key added.',
          'success'
        )
        if (elements.redeemExtraInput) elements.redeemExtraInput.value = ''
      } catch (error) {
        setExtraRedeemError(error.message)
      } finally {
        if (elements.redeemExtraSubmit) {
          elements.redeemExtraSubmit.classList.remove('is-loading')
          elements.redeemExtraSubmit.disabled = false
        }
        if (elements.redeemExtraInput) elements.redeemExtraInput.disabled = false
      }
    })
  }

  /** Carry a row's chosen account across the /accounts navigation. */
  function restorePendingAccount() {
    let key = null
    try {
      key = sessionStorage.getItem('helix-focus-account')
      if (key) sessionStorage.removeItem('helix-focus-account')
    } catch (_) {
      return
    }
    if (!key) return
    const accounts = (state.me && state.me.accounts) || []
    if (accounts.some((account) => account.authKey === key)) selectAccount(key)
  }

  function restorePendingFocus() {
    let settings = false
    let alerts = false
    try {
      settings = sessionStorage.getItem('helix-focus-settings') === '1'
      alerts = sessionStorage.getItem('helix-open-alerts') === '1'
      if (settings) sessionStorage.removeItem('helix-focus-settings')
      if (alerts) sessionStorage.removeItem('helix-open-alerts')
    } catch (_) {
      return
    }
    if (!isOverview()) {
      if (settings) focusSettings()
      if (alerts) openAlerts()
    }
  }

  const macroFrame = $('[data-macro-frame]')
  if (macroFrame) {
    // A lazy iframe inside a panel that starts hidden can stay about:blank
    // forever. The Macros view is a full page load, so make sure the studio
    // really started even when an older cached page still says loading="lazy".
    if (VIEW === 'macros') {
      try {
        const doc = macroFrame.contentDocument
        const blank = !doc || !doc.body || (doc.location && doc.location.href === 'about:blank')
        const src = macroFrame.getAttribute('src')
        if (blank && src) macroFrame.src = src
      } catch (_) {
        /* cross-origin frame: the browser already loaded it */
      }
    }
    const applyMacroHeight = (height) => {
      if (!Number.isFinite(height) || height <= 0) return
      macroFrame.style.height = `${Math.min(Math.max(Math.round(height), 640), 6000)}px`
    }
    const setMacroStat = (key, value) => {
      const target = document.querySelector(`[data-macro-stat="${key}"]`)
      if (!target) return
      const number = Number(value)
      if (!Number.isFinite(number)) return
      const rounded = Math.max(0, Math.round(number))
      target.textContent = rounded >= 1000
        ? rounded.toLocaleString()
        : count(rounded)
    }
    const applyMacroStats = (stats) => {
      if (!stats || typeof stats !== 'object') return
      for (const key of ['macros', 'assigned', 'triggers', 'actions', 'daily']) {
        if (stats[key] !== undefined) setMacroStat(key, stats[key])
      }
    }
    // Keep the same-origin studio in step with the dashboard theme. The frame
    // repeats this on boot so dark mode never flashes a cream page.
    const syncMacroTheme = () => {
      try {
        const doc = macroFrame.contentDocument
        if (!doc || !doc.documentElement) return
        if (document.documentElement.getAttribute('data-theme') === 'dark') {
          doc.documentElement.setAttribute('data-theme', 'dark')
        } else {
          doc.documentElement.removeAttribute('data-theme')
        }
      } catch (_) {
        /* cross-origin frame: leave it as it is */
      }
    }
    // Same-origin frame: measuring directly is immune to the iframe posting its
    // first height before this script finished booting.
    const measureMacroFrame = () => {
      try {
        const doc = macroFrame.contentDocument
        if (!doc || !doc.body) return
        applyMacroHeight(doc.body.scrollHeight)
      } catch (_) {
        /* fall back to the postMessage height below */
      }
    }
    macroFrame.addEventListener('load', () => {
      syncMacroTheme()
      measureMacroFrame()
      window.setTimeout(measureMacroFrame, 300)
      window.setTimeout(measureMacroFrame, 900)
    })
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return
      if (event.source !== macroFrame.contentWindow) return
      const data = event.data
      if (!data) return
      if (data.type === 'helix:macro-height') {
        applyMacroHeight(Number(data.height))
        return
      }
      if (data.type === 'helix:macro-stats') {
        applyMacroStats(data.stats)
      }
      if (data.type === 'helix:macro-scroll') {
        const header = document.querySelector('.dash-page .app-header')
        const reserve = header ? header.getBoundingClientRect().height + 34 : 100
        const offset = Number(data.top)
        if (!Number.isFinite(offset)) return
        const frameTop = macroFrame.getBoundingClientRect().top + window.scrollY
        window.scrollTo({ top: Math.max(0, frameTop + offset - reserve), behavior: 'smooth' })
      }
    })
    const macroNew = $('[data-macro-new]')
    if (macroNew) {
      macroNew.addEventListener('click', () => {
        try {
          macroFrame.contentWindow.postMessage(
            { type: 'helix:macro-new' },
            window.location.origin
          )
        } catch (_) {
          /* the frame is not ready yet; the studio still has its own New button */
        }
        macroFrame.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }
    if ('MutationObserver' in window) {
      new MutationObserver(() => {
        syncMacroTheme()
        window.setTimeout(measureMacroFrame, 60)
      }).observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      })
    }
  }

  renderNav()
  load()
})()
