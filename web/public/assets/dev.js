/* ---------------------------------------------------------------------------
   Dev dashboard front end.

   One screen, one poll: `/api/dev/state` is the whole ledger. Everything else
   is formatting. The page also runs without a server (`?preview=1`, or when
   the API is unreachable) so the layout can be reviewed offline.
   --------------------------------------------------------------------------- */

;(function () {
  'use strict'

  var POLL_MS = 2000
  var state = null
  var demo = false
  var demoTimer = null
  var uptimeTimer = null
  var busy = new Set()
  var bulkBusy = null
  var query = ''
  var donutMode = false
  /** skellies (the normal view) vs raw stars, chosen with the Skellies toggle. */
  var skellyMode = true
  // 2,500 stars = 1 skelly = 29,500,000 in-game; 1M in-game = 3M donut; $0.06/M.
  var DONUT_PER_STAR = 35400
  var DONUT_PER_ACCOUNT_DAY = 50976000
  var USD_PER_STAR = 0.000708

  var $ = function (id) {
    return document.getElementById(id)
  }

  /**
   * Attach a listener only when the element exists.
   *
   * The HTML and this script are cached separately, so a stale copy of one must
   * never blank the page: a missing button is skipped instead of throwing.
   */
  function on(id, event, handler) {
    var node = $(id)
    if (node) node.addEventListener(event, handler)
    return node
  }

  // ---------------------------------------------------------------- helpers --

  function fmtUsd(value, digits) {
    var n = Number(value) || 0
    var places = digits === undefined ? 2 : digits
    return '$' + n.toLocaleString('en-US', { minimumFractionDigits: places, maximumFractionDigits: places })
  }

  /** Compact Donut amount with at most one decimal: 26.5M, no D$ prefix. */
  function fmtDonut(value) {
    var n = Math.max(0, Number(value) || 0)
    if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
    if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'
    return String(Math.round(n))
  }

  function fmtInt(value) {
    return Math.round(Number(value) || 0).toLocaleString('en-US')
  }

  /**
   * Skellies from stars (2,500 stars = 1 skelly). One decimal once a whole
   * skelly exists; two below one so a normal session does not read as 0.0.
   */
  function fmtSkellies(value) {
    var n = Math.max(0, Number(value) || 0)
    if (!n) return '0.0'
    if (n < 1) return n.toFixed(2)
    return n.toFixed(1)
  }

  function fmtCompact(value) {
    var n = Number(value) || 0
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + 'B'
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M'
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K'
    return fmtInt(n)
  }

  function fmtUptime(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0))
    var h = Math.floor(total / 3600)
    var m = Math.floor((total % 3600) / 60)
    var s = total % 60
    var pad = function (v) {
      return v < 10 ? '0' + v : String(v)
    }
    if (h >= 24) {
      var d = Math.floor(h / 24)
      return d + 'd ' + pad(h % 24) + 'h'
    }
    return pad(h) + ':' + pad(m) + ':' + pad(s)
  }

  /** "just now", "12s ago", "3m ago" for the last payout line. */
  function fmtAgo(ms) {
    var seconds = Math.max(0, Math.round((Number(ms) || 0) / 1000))
    if (seconds < 2) return 'just now'
    if (seconds < 60) return seconds + 's ago'
    var minutes = Math.floor(seconds / 60)
    if (minutes < 60) return minutes + 'm ago'
    return Math.floor(minutes / 60) + 'h ago'
  }

  function fmtClock(ms) {
    var date = new Date(Number(ms) || Date.now())
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
  }

  function shortDay(day) {
    var parts = String(day || '').split('-')
    if (parts.length !== 3) return day
    var date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
    return date.toLocaleDateString('en-US', { weekday: 'short' })
  }

  function el(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined && text !== null) node.textContent = String(text)
    return node
  }

  function api(path, options) {
    var opts = options || {}
    return fetch(path, {
      credentials: 'same-origin',
      ...opts,
      // The dev dashboard has its own session cookie. This header tells the
      // server that a shared account route (`/api/account/...`) should act on
      // the dev identity, even when the customer dashboard is open in another
      // tab of the same browser.
      headers: {
        'Content-Type': 'application/json',
        'X-Helix-Dev': '1',
        ...(opts.headers || {}),
      },
    }).then(function (res) {
      return res
        .json()
        .catch(function () {
          return {}
        })
        .then(function (body) {
          if (!res.ok || body.ok === false) {
            var err = new Error(body.error || 'Request failed (' + res.status + ')')
            err.status = res.status
            throw err
          }
          return body
        })
    })
  }

  // ------------------------------------------------------------------- demo --

  function demoState() {
    var names = [
      'ENanjaran8002',
      'hugo_farm_01',
      'hugo_farm_02',
      'hugo_farm_03',
      'hugo_farm_04',
      'hugo_farm_05',
      'hugo_farm_06',
      'hugo_farm_07',
      'hugo_farm_08',
      'nightshift_a',
      'nightshift_b',
      'nightshift_c',
    ]
    var now = Date.now()
    var accounts = names.map(function (name, index) {
      var online = index < 9
      var stars = online ? 820 - index * 47 + (index % 3) * 11 : index === 10 ? 640 : 0
      return {
        authKey: 'demo-' + index,
        username: name,
        label: name,
        edition: index === 4 ? 'bedrock' : 'java',
        parentAuthKey: index === 4 ? 'demo-3' : null,
        bedrockChildKey: index === 3 ? 'demo-4' : null,
        server: { host: 'hugosmp.net', port: 25565, version: '1.21.11' },
        online: online,
        state: online ? 'online' : index === 11 ? 'queued' : 'offline',
        desired: online || index === 11,
        since: online ? now - (index + 1) * 3470000 : null,
        lastKick: null,
        autostart: true,
        proxy: {
          enabled: index !== 9,
          index: index === 9 ? null : index,
          label: index === 9 ? null : 'Proxy ' + (index + 1),
          port: index === 9 ? null : 1080 + index,
          ip: index === 9 ? null : '104.28.' + (18 + index) + '.' + (40 + index * 3),
        },
        starsToday: stars,
        usdToday: stars * USD_PER_STAR,
        skelliesToday: stars / 2500,
        usdPerDay: index !== 9 ? USD_PER_STAR * 1440 : 0,
      }
    })

    var starsToday = accounts.reduce(function (sum, a) {
      return sum + a.starsToday
    }, 0)
    var starsTotal = 486312
    var paying = accounts.filter(function (a) {
      return a.online && a.proxy.enabled
    }).length

    var history = [
      ['Mon', 9120],
      ['Tue', 10040],
      ['Wed', 8840],
      ['Thu', 11200],
      ['Fri', 10760],
      ['Sat', 12320],
      ['Sun', starsToday],
    ].map(function (pair, i) {
      var day = new Date(now - (6 - i) * 86400000).toISOString().slice(0, 10)
      return { day: day, stars: pair[1] }
    })

    return {
      ok: true,
      demo: true,
      user: { id: 'dev-1', name: 'Dev 1' },
      day: new Date(now).toISOString().slice(0, 10),
      economics: {
        starsPerMinute: 1,
        starsPerSkelly: 2500,
        ingamePerSkelly: 29500000,
        usdPerMillion: 0.06,
        ingamePerStar: 11800,
        usdPerStar: USD_PER_STAR,
        donutPerHugo: 3,
        donutPerStar: DONUT_PER_STAR,
        donutPerSkelly: DONUT_PER_STAR * 2500,
        usdPerAccountDay: USD_PER_STAR * 1440,
        donutPerAccountDay: DONUT_PER_ACCOUNT_DAY,
        minutesPerDay: 1440,
      },
      server: { host: 'hugosmp.net', port: 25565, version: '1.21.11' },
      history: history,
      limits: { accounts: 50, slotsInUse: 10, maxSlots: 40 },
      session: {
        startedAt: now - 3 * 60 * 60 * 1000,
        active: true,
        lastLine: { at: now - 37000, text: '[HugoSMP] You received a Star' },
        recent: [],
      },
      accounts: accounts,
      totals: {
        accounts: accounts.length,
        online: accounts.filter(function (a) {
          return a.online
        }).length,
        proxied: accounts.filter(function (a) {
          return a.proxy.enabled
        }).length,
        earning: paying,
        starsToday: starsToday,
        starsTotal: starsTotal,
        skelliesToday: starsToday / 2500,
        skelliesTotal: starsTotal / 2500,
        ingameToday: starsToday * 11800,
        ingameTotal: starsTotal * 11800,
        usdToday: starsToday * USD_PER_STAR,
        usdTotal: starsTotal * USD_PER_STAR,
        donutToday: Math.round(starsToday * DONUT_PER_STAR),
        donutTotal: Math.round(starsTotal * DONUT_PER_STAR),
        usdPerDay: paying * USD_PER_STAR * 1440,
        donutPerDay: paying * DONUT_PER_ACCOUNT_DAY,
        starsPerMinute: paying,
      },
    }
  }

  function startDemo() {
    demo = true
    state = demoState()
    showApp()
    render()
    if (demoTimer) clearInterval(demoTimer)
    demoTimer = setInterval(function () {
      var paying = state.totals.earning
      state.accounts.forEach(function (account) {
        if (account.online && account.proxy.enabled) {
          account.starsToday += 1
          account.usdToday = account.starsToday * USD_PER_STAR
          account.skelliesToday = account.starsToday / 2500
        }
      })
      state.totals.starsToday += paying
      state.totals.starsTotal += paying
      state.totals.usdToday = state.totals.starsToday * USD_PER_STAR
      state.totals.usdTotal = state.totals.starsTotal * USD_PER_STAR
      state.totals.donutToday = Math.round(state.totals.starsToday * DONUT_PER_STAR)
      state.totals.donutTotal = Math.round(state.totals.starsTotal * DONUT_PER_STAR)
      state.totals.ingameToday = state.totals.starsToday * 11800
      state.totals.skelliesToday = state.totals.starsToday / 2500
      if (state.history.length) state.history[state.history.length - 1].stars = state.totals.starsToday
      render()
    }, 60000)
  }

  // ------------------------------------------------------------------ views --

  function showGate(message) {
    $('app').hidden = true
    $('gate').hidden = false
    $('gate-error').textContent = message || ''
    var key = $('gate-key')
    if (key) key.focus()
  }

  function showApp() {
    $('gate').hidden = true
    $('app').hidden = false
    document.title = 'Hugo MM Method'
  }

  /** Switch only the payout card between USD and Donut SMP currency. */
  function setDonutMode(on, persist) {
    donutMode = !!on
    document.body.classList.toggle('donut-mode', donutMode)
    var toggle = $('donut-toggle')
    if (toggle) toggle.setAttribute('aria-checked', donutMode ? 'true' : 'false')
    if (persist) {
      try {
        localStorage.setItem('helix-dev-donut', donutMode ? '1' : '0')
      } catch (_) {
        /* private mode or file:// - the toggle still works for this page */
      }
    }
    if (state) render()
  }

  /**
   * Skellies toggle: on = the normal dashboard (skellies), off = the same
   * numbers in stars. It only changes the units shown, never the values.
   */
  function setSkellyMode(on, persist) {
    skellyMode = !!on
    document.body.classList.toggle('stars-mode', !skellyMode)
    var toggle = $('units-toggle')
    if (toggle) toggle.setAttribute('aria-checked', skellyMode ? 'true' : 'false')
    var label = $('units-toggle-label')
    if (label) label.textContent = skellyMode ? 'Skellies' : 'Stars'
    if (persist) {
      try {
        localStorage.setItem('helix-dev-units', skellyMode ? 'skellies' : 'stars')
      } catch (_) {
        /* private mode or file:// - the toggle still works for this page */
      }
    }
    if (state) render()
  }

  function render() {
    if (!state) return
    var totals = state.totals || {}
    var economics = state.economics || {}
    var accounts = state.accounts || []
    var starsToday = Number(totals.starsToday) || 0
    var donutPerStar = Number(economics.donutPerStar) || DONUT_PER_STAR
    var donutPerAccountDay = Number(economics.donutPerAccountDay) || DONUT_PER_ACCOUNT_DAY
    var donutToday = totals.donutToday
    if (donutToday === undefined || donutToday === null) donutToday = starsToday * donutPerStar
    var donutPerDay = totals.donutPerDay
    if (donutPerDay === undefined || donutPerDay === null) donutPerDay = (Number(totals.earning) || 0) * donutPerAccountDay

    // summary. Donut mode only changes this card; stars, history and account
    // rows keep their normal units.
    $('payout-label').textContent = donutMode ? 'Payout this session · Donut SMP' : 'Payout this session'
    $('usd-today').textContent = donutMode ? fmtDonut(donutToday) : fmtUsd(totals.usdToday)
    $('usd-today').title = donutMode
      ? fmtDonut(donutToday) + ' in Donut SMP currency'
      : fmtUsd(totals.usdToday, 4) + ' USD'
    $('skellies-today').textContent = skellyMode
      ? fmtSkellies(totals.skelliesToday)
      : fmtInt(starsToday)
    $('skellies-label').textContent = skellyMode ? 'Skellies this session' : 'Stars this session'
    $('skellies-column').textContent = skellyMode ? 'Skellies' : 'Stars'
    $('stars-today').textContent = fmtInt(starsToday)
    $('ingame-today').textContent = fmtCompact(totals.ingameToday)
    $('usd-per-day').textContent = donutMode ? fmtDonut(donutPerDay) : fmtUsd(totals.usdPerDay)
    $('usd-per-day').title = donutMode
      ? fmtDonut(donutPerDay) + ' per day in Donut SMP currency'
      : fmtUsd(totals.usdPerDay, 4) + ' per day'
    var session = state.session || {}
    var lastAt = session.lastLine && Number(session.lastLine.at)
    $('last-payout').textContent = lastAt ? fmtAgo(Date.now() - lastAt) : '—'
    $('session-started').textContent = session.startedAt
      ? 'session started ' + fmtClock(session.startedAt)
      : 'session not started'
    $('earning').textContent = fmtInt(totals.earning) + ' / ' + fmtInt(totals.accounts)

    // totals
    $('kpi-usd-total').textContent = fmtUsd(totals.usdTotal)
    $('kpi-stars-total').textContent = fmtInt(totals.starsTotal) + ' stars'
    $('kpi-online').innerHTML =
      fmtInt(totals.online) + '<small>/ ' + fmtInt(totals.accounts) + '</small>'
    $('kpi-online-note').textContent =
      totals.online === 0 ? 'no accounts running' : fmtInt(totals.earning) + ' earning right now'
    $('kpi-proxied').innerHTML =
      fmtInt(totals.proxied) + '<small>/ ' + fmtInt(totals.accounts) + '</small>'
    $('kpi-proxied-note').textContent =
      totals.proxied === totals.accounts
        ? 'all routed'
        : fmtInt(totals.accounts - totals.proxied) + ' still need an exit'
    $('kpi-per-account').textContent = fmtUsd(economics.usdPerAccountDay, 3)

    $('server-note').textContent = 'Hugo MM Method'

    renderChart()
    renderRows()
    renderBulk()
  }

  function renderChart() {
    var host = $('chart')
    host.textContent = ''
    var history = (state && state.history) || []
    var max = 0
    history.forEach(function (entry) {
      max = Math.max(max, Number(entry.stars) || 0)
    })
    if (!max) max = 1
    var today = state && state.day
    var sum = 0

    history.forEach(function (entry, index) {
      var stars = Number(entry.stars) || 0
      sum += stars
      var col = el('div', 'bar-col' + (entry.day === today ? ' is-today' : ''))
      var track = el('div', 'bar-track')
      var bar = el('div', 'bar' + (stars ? '' : ' is-empty'))
      bar.style.height = Math.max(2, Math.round((stars / max) * 100)) + '%'
      bar.title = fmtInt(stars) + (stars === 1 ? ' star' : ' stars')
      track.appendChild(bar)
      col.appendChild(track)
      col.appendChild(el('div', 'bar-label', entry.day === today ? 'Today' : shortDay(entry.day)))
      col.style.animationDelay = index * 20 + 'ms'
      host.appendChild(col)
    })

    $('chart-meta').textContent =
      fmtInt(sum) + (sum === 1 ? ' star' : ' stars') + ' · ' + fmtUsd(sum * (Number((state && state.economics && state.economics.usdPerStar) || USD_PER_STAR)), 2) + ' this week'
  }

  function rowFor(account) {
    var tr = el('tr')
    tr.dataset.key = account.authKey

    // account
    var nameCell = el('td')
    var text = el('div', 'acct-name')
    var display = account.label || account.username || account.authKey
    text.appendChild(el('b', '', display))
    var subText = ''
    if (account.needsAuth) {
      subText = account.reason
        ? String(account.reason).slice(0, 90)
        : 'Microsoft sign-in expired'
    } else if (account.username && account.username !== display) subText = account.username
    else if (account.parentAuthKey) subText = 'Bedrock · shared sign-in'
    else if (account.edition === 'bedrock') subText = 'Bedrock Edition'
    else subText = 'Java Edition'
    text.appendChild(el('span', '', subText))
    nameCell.appendChild(text)
    tr.appendChild(nameCell)

    // status
    var statusCell = el('td')
    var status = el('span', 'status ' + (account.state || 'offline'))
    status.appendChild(el('i'))
    status.appendChild(document.createTextNode(account.state || 'offline'))
    statusCell.appendChild(status)
    tr.appendChild(statusCell)

    // exit
    var exitCell = el('td')
    if (account.proxy && account.proxy.enabled) {
      exitCell.appendChild(el('span', 'tag', account.proxy.label || 'Proxy'))
      exitCell.appendChild(el('div', 'mono', account.proxy.ip || 'port ' + account.proxy.port))
    } else {
      exitCell.appendChild(el('span', 'tag is-muted', 'Not routed'))
    }
    tr.appendChild(exitCell)

    // stars + money
    tr.appendChild(
      el('td', 'num strong', skellyMode ? fmtSkellies(account.skelliesToday) : fmtInt(account.starsToday))
    )
    tr.appendChild(el('td', 'num', fmtUsd(account.usdToday, 4)))

    // uptime
    var uptimeCell = el('td', 'num mono')
    uptimeCell.dataset.since = account.online && account.since ? String(account.since) : ''
    uptimeCell.textContent = account.online && account.since ? fmtUptime((Date.now() - account.since) / 1000) : '—'
    tr.appendChild(uptimeCell)

    // actions
    var actions = el('td')
    var box = el('div', 'row-actions')
    var key = account.authKey
    var working = busy.has(key)

    var cashoutBusy = !!(state && state.cashout && state.cashout.running)
    if (account.needsAuth) {
      box.appendChild(actionButton('Sign in again', 'btn btn-sm btn-dark', 'reauth', key, working))
    } else if (account.online || account.state === 'queued' || account.state === 'connecting') {
      box.appendChild(actionButton('Stop', 'btn btn-sm', 'stop', key, working))
    } else {
      box.appendChild(actionButton('Start', 'btn btn-sm btn-dark', 'start', key, working))
    }
    if (account.edition === 'java' && !account.parentAuthKey && !account.needsAuth) {
      box.appendChild(actionButton('Verify', 'btn btn-sm btn-ghost', 'verify', key, working, 'Send a command to this account'))
    }
    if (account.edition === 'java' && !account.parentAuthKey && !account.isMain && !account.needsAuth) {
      box.appendChild(actionButton('Cash out', 'btn btn-sm btn-primary', 'cashout', key, working || cashoutBusy))
    }
    if (account.edition === 'java' && !account.parentAuthKey && !account.bedrockChildKey) {
      box.appendChild(actionButton('+ Bedrock', 'btn btn-sm btn-ghost', 'bedrock', key, working))
    }
    box.appendChild(actionButton('Remove', 'btn btn-sm btn-ghost is-danger', 'remove', key, working, 'Remove this account'))
    actions.appendChild(box)
    tr.appendChild(actions)
    return tr
  }

  function actionButton(label, className, action, key, disabled, title) {
    var button = el('button', className, disabled ? '…' : label)
    button.type = 'button'
    button.disabled = !!disabled
    button.dataset.action = action
    button.dataset.key = key
    if (title) button.title = title
    return button
  }

  function renderRows() {
    var body = $('rows')
    body.textContent = ''
    var accounts = (state && state.accounts) || []
    var needle = query.trim().toLowerCase()
    var shown = accounts.filter(function (account) {
      if (!needle) return true
      return (
        String(account.label || '')
          .toLowerCase()
          .includes(needle) ||
        String(account.username || '')
          .toLowerCase()
          .includes(needle) ||
        String((account.proxy && account.proxy.label) || '')
          .toLowerCase()
          .includes(needle)
      )
    })
    shown.forEach(function (account) {
      body.appendChild(rowFor(account))
    })
    $('empty').hidden = shown.length > 0
    if (!accounts.length) {
      $('empty').hidden = false
    }
  }

  function accountRunning(account) {
    return !!(account.online || account.desired || account.state === 'queued' || account.state === 'connecting')
  }

  function renderBulk() {
    var start = $('start-all')
    var stop = $('stop-all')
    if (!start || !stop) return
    var accounts = (state && state.accounts) || []
    var running = accounts.filter(accountRunning)
    var sessionActive = !!(state && state.session && state.session.active)
    start.disabled = bulkBusy !== null || !accounts.length || running.length === accounts.length
    stop.disabled = bulkBusy !== null || !accounts.length || (!running.length && !sessionActive)
    start.textContent = bulkBusy === 'start' ? 'Starting…' : 'Start all'
    stop.textContent = bulkBusy === 'stop' ? 'Stopping…' : 'Stop all'
  }

  // ----------------------------------------------------------------- actions --

  function setBusy(key, value) {
    if (value) busy.add(key)
    else busy.delete(key)
    renderRows()
  }

  function act(action, key) {
    if (demo) {
      flashModal('Preview mode', 'This is a local preview. Deploy to the Pi to control real accounts.')
      return
    }
    if (action === 'verify') {
      verifyAccount(key)
      return
    }
    if (action === 'reauth') {
      var account = ((state && state.accounts) || []).find(function (entry) {
        return entry.authKey === key
      })
      reAuthAccount(key, account && account.username)
      return
    }
    if (action === 'cashout') {
      cashoutOne(key)
      return
    }
    if (action === 'remove') {
      removeAccount(key)
      return
    }
    setBusy(key, true)
    var path =
      action === 'bedrock'
        ? '/api/account/' + encodeURIComponent(key) + '/bedrock'
        : '/api/account/' + encodeURIComponent(key) + '/' + action
    api(path, { method: 'POST', body: '{}' })
      .then(function (body) {
        if (body && body.ok && body.accounts) {
          // The account routes answer with the normal /api/me payload; refresh
          // through the dev view so stars and exits stay in one shape.
          return refresh()
        }
        return refresh()
      })
      .catch(function (err) {
        flashModal('Could not do that', err.message)
      })
      .finally(function () {
        setBusy(key, false)
      })
  }

  /**
   * Ask, then unlink one account. The server stops its session, removes it
   * (and its Bedrock sub-account) and clears its saved Microsoft sign-in.
   */
  function removeAccount(key) {
    var account = ((state && state.accounts) || []).find(function (entry) {
      return entry.authKey === key
    })
    if (!account) {
      flashModal('Account missing', 'That account is no longer linked.')
      return
    }
    var name = account.label || account.username || key
    var child = ((state && state.accounts) || []).find(function (entry) {
      return entry.parentAuthKey === key
    })
    var copy = child
      ? 'This stops ' + name + ' and removes it and its Bedrock sub-account from Helix, with their saved sign-in. Stars already earned stay in the totals.'
      : 'This stops ' + name + ' and removes it from Helix, with its saved sign-in. Stars already earned stay in the totals.'
    openModal('Remove ' + name + '?', copy)

    var body = $('modal-body')
    var status = el('div', 'command-status')
    status.setAttribute('role', 'status')
    var foot = el('div', 'modal-foot')
    var cancel = el('button', 'btn', 'Cancel')
    cancel.type = 'button'
    var confirm = el('button', 'btn btn-danger', 'Remove account')
    confirm.type = 'button'
    foot.appendChild(cancel)
    foot.appendChild(confirm)
    body.appendChild(status)
    body.appendChild(foot)
    cancel.focus()

    cancel.addEventListener('click', closeModal)
    confirm.addEventListener('click', function () {
      confirm.disabled = true
      cancel.disabled = true
      confirm.textContent = 'Removing…'
      setBusy(key, true)
      api('/api/account/' + encodeURIComponent(key), { method: 'DELETE' })
        .then(function () {
          closeModal()
          return refresh()
        })
        .catch(function (err) {
          status.className = 'command-status is-error'
          status.textContent = err.message
          confirm.disabled = false
          cancel.disabled = false
          confirm.textContent = 'Remove account'
        })
        .finally(function () {
          setBusy(key, false)
        })
    })
  }

  function cashoutOne(key) {
    if (demo) {
      flashModal('Preview mode', 'This is a local preview. Deploy to the Pi to control real accounts.')
      return
    }
    if (bulkBusy) return
    var main = state && state.cashout && state.cashout.mainUsername
    if (!main) {
      flashModal('Main account needed', 'Save your main username on the Auto cashout page first.')
      return
    }
    setBusy(key, true)
    api('/api/dev/cashout/start', { method: 'POST', body: JSON.stringify({ authKey: key }) })
      .then(function (body) {
        if (body && body.ok) window.location.href = '/dev/cashout'
      })
      .catch(function (err) {
        flashModal('Could not start cashout', err.message)
      })
      .finally(function () {
        setBusy(key, false)
      })
  }

  /**
   * Type a server verification command into one account's game chat. The
   * command is deliberately sent unchanged: the website's code must reach
   * Hugo exactly as it was generated, including the leading slash.
   */
  function verifyAccount(key) {
    if (demo) {
      flashModal('Preview mode', 'This is a local preview. Deploy to the Pi to send commands.')
      return
    }
    var account = ((state && state.accounts) || []).find(function (entry) {
      return entry.authKey === key
    })
    var name = (account && (account.label || account.username)) || key
    if (!account) {
      flashModal('Account missing', 'That account is no longer linked.')
      return
    }
    if (!account.online) {
      flashModal('Account offline', 'Start ' + name + ' before sending a verification command.')
      return
    }

    openModal(
      'Verify ' + name,
      'Paste the verification command from the website. It will be sent to ' + name + ' in Hugo SMP chat.'
    )
    var body = $('modal-body')
    body.textContent = ''

    var form = el('form', 'command-form')
    var label = el('label', 'command-label', 'Command')
    label.setAttribute('for', 'command-input')
    var input = el('input', 'command-input')
    input.id = 'command-input'
    input.type = 'text'
    input.maxLength = 256
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = '/verify 123456'
    var help = el('div', 'command-help', 'Include the slash. One command only, up to 256 characters.')
    var status = el('div', 'command-status')
    status.setAttribute('role', 'status')
    var actions = el('div', 'command-actions')
    var send = el('button', 'btn btn-primary', 'Send command')
    send.type = 'submit'
    actions.appendChild(send)

    form.appendChild(label)
    form.appendChild(input)
    form.appendChild(help)
    form.appendChild(status)
    form.appendChild(actions)
    body.appendChild(form)
    input.focus()

    form.addEventListener('submit', function (event) {
      event.preventDefault()
      var text = input.value.trim()
      if (!text) {
        status.className = 'command-status is-error'
        status.textContent = 'Type the command first.'
        input.focus()
        return
      }
      send.disabled = true
      send.textContent = 'Sending…'
      status.className = 'command-status'
      status.textContent = 'Sending to Hugo SMP…'
      api('/api/dev/accounts/' + encodeURIComponent(key) + '/chat', {
        method: 'POST',
        body: JSON.stringify({ text: text }),
      })
        .then(function () {
          status.className = 'command-status is-ok'
          status.textContent = 'Sent to Hugo SMP.'
          send.disabled = false
          send.textContent = 'Send command'
          input.select()
        })
        .catch(function (err) {
          status.className = 'command-status is-error'
          status.textContent = err.message
          send.disabled = false
          send.textContent = 'Send command'
          input.focus()
        })
    })
  }

  function bulkAction(action) {
    if (demo) {
      flashModal('Preview mode', 'This is a local preview. Deploy to the Pi to control real accounts.')
      return
    }
    if (bulkBusy) return
    bulkBusy = action
    renderBulk()
    var path = action === 'start' ? '/api/dev/start-all' : '/api/dev/stop-all'
    api(path, { method: 'POST', body: '{}' })
      .then(function (body) {
        var summary = body && body.bulk
        if (body) {
          state = body
          showApp()
          render()
        }
        if (action === 'start' && summary) {
          var failed = (summary.skipped || []).filter(function (entry) {
            return entry.reason !== 'already running'
          })
          if (failed.length) {
            flashModal(
              'Start all',
              (summary.started.length ? 'Started ' + summary.started.length + '. ' : '') +
                (failed[0].reason || 'Some accounts could not start.')
            )
          }
        }
        return refresh()
      })
      .catch(function (err) {
        flashModal(action === 'start' ? 'Could not start all' : 'Could not stop all', err.message)
      })
      .finally(function () {
        bulkBusy = null
        renderBulk()
      })
  }

  function flashModal(title, message) {
    openModal(title, message)
    var body = $('modal-body')
    body.textContent = ''
    var note = el('div', 'modal-state')
    note.appendChild(el('span', '', message))
    body.appendChild(note)
  }

  // ------------------------------------------------------------------ modal --

  var modalPoll = null

  function openModal(title, copy) {
    $('modal-title').textContent = title
    $('modal-copy').textContent = copy || ''
    $('modal-body').textContent = ''
    $('modal').hidden = false
  }

  function closeModal() {
    $('modal').hidden = true
    if (modalPoll) {
      clearInterval(modalPoll)
      modalPoll = null
    }
  }

  /** Open the Microsoft modal and start a link (or re-auth) job. */
  function startLinkModal(title, copy, payload) {
    if (demo) {
      flashModal('Preview mode', 'Connecting a real account needs the deployed bot.')
      return
    }
    openModal(title, copy)
    var body = $('modal-body')
    body.textContent = ''
    var waiting = el('div', 'modal-state')
    waiting.appendChild(el('div', 'spinner'))
    waiting.appendChild(el('span', '', 'Requesting a Microsoft code…'))
    body.appendChild(waiting)

    api('/api/account/link', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    })
      .then(function (job) {
        if (job.code) showCode(job)
        else pollLink(job.id)
      })
      .catch(function (err) {
        body.textContent = ''
        body.appendChild(el('div', 'gate-error', err.message))
      })
  }

  function connectAccount() {
    startLinkModal(
      'Link account',
      'Sign in with Microsoft. The account is added to Hugo MM Method, given its own exit and started automatically.',
      {}
    )
  }

  function reAuthAccount(key, username) {
    startLinkModal(
      'Sign in again',
      'Sign in with the Microsoft account for ' +
        (username || 'this account') +
        '. The fresh sign-in replaces the expired one, and the account starts again on its own exit.',
      { authKey: key, expected: username || null }
    )
  }

  function showCode(job) {
    var body = $('modal-body')
    body.textContent = ''
    var code = job.code || {}
    var uri = code.verificationUriComplete || code.verificationUri || 'https://www.microsoft.com/link'
    if (!code.verificationUriComplete && code.userCode) {
      uri += (String(uri).includes('?') ? '&' : '?') + 'otc=' + encodeURIComponent(code.userCode)
    }

    // One button, one step: Microsoft opens with the device code already in
    // the URL, so there is nothing to select or copy.
    var box = el('div', 'link-box')
    var go = el('a', 'link-go', 'Link account')
    go.href = uri
    go.target = '_blank'
    go.rel = 'noopener'
    box.appendChild(go)
    if (code.userCode) {
      box.appendChild(el('div', 'link-code', 'Code ' + code.userCode))
    }
    body.appendChild(box)

    var status = el('div', 'modal-state')
    status.appendChild(el('div', 'spinner'))
    status.appendChild(el('span', '', 'Waiting for Microsoft…'))
    body.appendChild(status)
    pollLink(job.id)
  }

  function pollLink(id) {
    if (!id) return
    if (modalPoll) clearInterval(modalPoll)
    modalPoll = setInterval(function () {
      api('/api/account/link/' + encodeURIComponent(id))
        .then(function (job) {
          if (job.state === 'done') {
            clearInterval(modalPoll)
            modalPoll = null
            $('modal-body').textContent = ''
            var ok = el('div', 'modal-state')
            ok.appendChild(el('span', '', 'Connected. Routing it through its own exit…'))
            $('modal-body').appendChild(ok)
            setTimeout(function () {
              closeModal()
              refresh()
            }, 1200)
          } else if (job.state === 'error') {
            clearInterval(modalPoll)
            modalPoll = null
            $('modal-body').textContent = ''
            $('modal-body').appendChild(el('div', 'gate-error', job.error || 'The sign-in failed.'))
          } else if (job.code && !document.querySelector('.link-box')) {
            showCode(job)
          }
        })
        .catch(function () {
          /* a transient poll failure is not fatal */
        })
    }, 2000)
  }

  // ------------------------------------------------------------------- poll --

  var lastStateJson = null

  function refresh() {
    return api('/api/dev/state')
      .then(function (body) {
        var next = JSON.stringify(body)
        state = body
        showApp()
        // The page polls every 2s. Rebuilding the whole table when nothing
        // changed is what made the dashboard feel laggy on the Pi/phone.
        if (next !== lastStateJson) {
          lastStateJson = next
          render()
        }
        return body
      })
      .catch(function (err) {
        if (err.status === 401 || err.status === 403) {
          showGate(err.status === 403 ? err.message : '')
          return null
        }
        // The ledger is real money: never fall back to sample numbers. Keep the
        // last good state if there is one, otherwise ask the user to retry.
        if (!state) showGate('Could not reach the server. Try again in a moment.')
        return null
      })
  }

  function tickUptime() {
    var now = Date.now()
    var cells = document.querySelectorAll('td[data-since]')
    for (var i = 0; i < cells.length; i++) {
      var since = Number(cells[i].dataset.since)
      cells[i].textContent = since ? fmtUptime((now - since) / 1000) : '—'
    }
  }

  // ------------------------------------------------------------------- boot --

  function boot() {
    uptimeTimer = setInterval(tickUptime, 1000)
    var storedDonut = null
    try {
      storedDonut = localStorage.getItem('helix-dev-donut')
    } catch (_) {
      /* storage can be unavailable; default to USD */
    }
    setDonutMode(storedDonut === '1', false)

    var storedUnits = null
    try {
      storedUnits = localStorage.getItem('helix-dev-units')
    } catch (_) {
      /* storage can be unavailable; default to skellies */
    }
    setSkellyMode(storedUnits !== 'stars', false)

    if (/(?:^|[?&])gate=1(?:&|$)/.test(location.search)) {
      showGate('')
      return
    }

    var preview = /(?:^|[?&])preview=1(?:&|$)/.test(location.search)
    if (preview) {
      startDemo()
      return
    }

    refresh().then(function (body) {
      if (body) {
        setInterval(function () { if (!document.hidden) refresh() }, POLL_MS)
      }
    })
  }

  // ---------------------------------------------------------------- handlers --

  document.addEventListener('DOMContentLoaded', function () {
    on('gate-form', 'submit', function (event) {
      event.preventDefault()
      var key = $('gate-key').value.trim()
      if (!key) return
      var submit = $('gate-submit')
      submit.disabled = true
      submit.textContent = 'Checking…'
      $('gate-error').textContent = ''
      api('/api/dev/login', { method: 'POST', body: JSON.stringify({ key: key }) })
        .then(function () {
          return refresh()
        })
        .then(function (body) {
          if (body) {
            $('gate-key').value = ''
            setInterval(refresh, POLL_MS)
          } else {
            showGate('That key does not have dev access.')
          }
        })
        .catch(function (err) {
          showGate(err.message)
        })
        .finally(function () {
          submit.disabled = false
          submit.textContent = 'Continue'
        })
    })

    on('signout', 'click', function () {
      api('/api/dev/logout', { method: 'POST', body: '{}' })
        .catch(function () {})
        .then(function () {
          state = null
          showGate('')
        })
    })

    on('start-all', 'click', function () {
      bulkAction('start')
    })

    on('stop-all', 'click', function () {
      bulkAction('stop')
    })

    on('rows', 'click', function (event) {
      var button = event.target.closest('button[data-action]')
      if (!button || button.disabled) return
      act(button.dataset.action, button.dataset.key)
    })

    on('search', 'input', function (event) {
      query = event.target.value
      renderRows()
    })

    on('units-toggle', 'click', function () {
      setSkellyMode(!skellyMode, true)
    })

    on('donut-toggle', 'click', function () {
      setDonutMode(!donutMode, true)
    })

    on('connect', 'click', connectAccount)
    on('modal-close', 'click', closeModal)
    on('modal', 'click', function (event) {
      // Do not lose a pending Microsoft sign-in because of a stray backdrop
      // click; the Close button is still there when the user means it.
      if (event.target === $('modal') && !modalPoll) closeModal()
    })
    document.addEventListener('keydown', function (event) {
      var modal = $('modal')
      if (event.key === 'Escape' && modal && !modal.hidden) closeModal()
    })

    boot()
  })
})()
