/* Auto cashout page: one form, one poll, no farm-table code. */

;(function () {
  'use strict'

  var POLL_MS = 1500
  var state = null
  var timer = null
  var busy = false

  var $ = function (id) {
    return document.getElementById(id)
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

  function fmtInt(value) {
    return Math.round(Number(value) || 0).toLocaleString('en-US')
  }

  function showGate(message) {
    $('app').hidden = true
    $('gate').hidden = false
    $('gate-copy').textContent = 'Your dev sign-in is shared with the farm dashboard. Open the farm dashboard, then use the Auto cashout button.'
    $('gate-error').textContent = message || ''
    $('gate-link').hidden = false
  }

  function showApp() {
    $('gate').hidden = true
    $('app').hidden = false
  }

  function phaseLabel(phase) {
    var labels = {
      queued: 'Queued',
      starting: 'Starting',
      spawning: 'Leaving AFK',
      shopping: 'Shopping',
      buying: 'Buying',
      tpa: 'Sending TPA',
      'waiting-tpa': 'Waiting for TPA slot',
      'waiting-main': 'Waiting for main',
      'waiting-death': 'Waiting for death',
      respawning: 'Respawned',
      resuming: 'Waiting for you',
      done: 'Back in AFK',
      error: 'Error',
      skipped: 'Skipped',
    }
    return labels[phase] || phase || '—'
  }

  function renderStatus() {
    if (!state) return
    var summary = state.summary || {}
    var total = Number(summary.total) || 0
    var done = Number(summary.done) || 0
    var errors = Number(summary.errors) || 0
    var scope = state.scope === 'single' ? 'Single account · ' : ''
    if (state.running) {
      $('cashout-status').textContent =
        scope + 'Running · ' + fmtInt(done) + ' / ' + fmtInt(total) + ' back in AFK' + (errors ? ' · ' + errors + ' error(s)' : '')
    } else if (state.finishedAt) {
      $('cashout-status').textContent = scope + 'Last run finished · ' + new Date(state.finishedAt).toLocaleTimeString()
    } else {
      $('cashout-status').textContent = 'Ready.'
    }
    $('cashout-sub').textContent = state.running
      ? fmtInt(summary.purchases) + ' skellies bought · ' + fmtInt(summary.waiting) + ' waiting at main'
      : total
        ? 'Last run: ' + fmtInt(summary.purchases) + ' skellies bought.' + (state.scope === 'single' ? ' Session counters kept.' : '')
        : 'No cashout running.'
  }

  function renderRows() {
    var rows = $('cashout-rows')
    var accounts = state && Array.isArray(state.accounts) ? state.accounts : []
    rows.textContent = ''
    $('cashout-empty').hidden = accounts.length > 0
    accounts.forEach(function (account) {
      var tr = el('tr')
      tr.appendChild(el('td', '', account.username || account.authKey || 'account'))
      var status = el('td')
      status.appendChild(el('span', 'phase phase-' + (account.phase || 'queued'), phaseLabel(account.phase)))
      tr.appendChild(status)
      tr.appendChild(el('td', 'num', fmtInt(account.purchases)))
      tr.appendChild(el('td', 'num', fmtInt(account.starsSpent)))
      tr.appendChild(el('td', 'detail', account.message || '—'))
      rows.appendChild(tr)
    })
  }

  function render() {
    if (!state) return
    var summary = state.summary || {}
    $('sum-accounts').textContent = fmtInt(summary.total)
    $('sum-purchases').textContent = fmtInt(summary.purchases)
    $('sum-waiting').textContent = fmtInt(summary.waiting)
    $('sum-done').textContent = fmtInt(summary.done)
    var input = $('main-username')
    if (document.activeElement !== input) input.value = state.mainUsername || ''
    var tpa = $('tpa-limit')
    if (document.activeElement !== tpa && !tpaDirty && state.tpaLimit) tpa.value = String(state.tpaLimit)
    tpa.disabled = busy
    var hasMain = String(input.value || state.mainUsername || '').trim().length > 0
    $('start-cashout').disabled = busy || state.running || !hasMain
    $('save-main').disabled = busy
    $('stop-cashout').disabled = busy || !state.running
    renderStatus()
    renderRows()
  }

  function refresh() {
    return api('/api/dev/cashout')
      .then(function (body) {
        state = body
        showApp()
        $('cashout-note').textContent = ''
        render()
        return body
      })
      .catch(function (err) {
        if (err.status === 401 || err.status === 403) {
          showGate(err.status === 403 ? err.message : '')
          return null
        }
        if (!state) showGate('Could not reach the server. Try again in a moment.')
        else $('cashout-note').textContent = err.message
        return null
      })
  }

  function poll() {
    if (timer) return
    timer = setInterval(function () {
      refresh().catch(function () {})
    }, POLL_MS)
  }

  // a pick the user has not saved yet must survive the 2-second refresh
  var tpaDirty = false

  function tpaLimit() {
    return Number($('tpa-limit').value) || 3
  }

  function saveMain() {
    var value = String($('main-username').value || '').trim()
    if (!value) {
      $('cashout-note').textContent = 'Enter your main account username first.'
      return Promise.resolve(null)
    }
    busy = true
    render()
    return api('/api/dev/cashout/main', {
      method: 'POST',
      body: JSON.stringify({ mainUsername: value, tpaLimit: tpaLimit() }),
    })
      .then(function (body) {
        tpaDirty = false
        state = body
        $('cashout-note').textContent = ''
        render()
        return body
      })
      .catch(function (err) {
        $('cashout-note').textContent = err.message
        return null
      })
      .finally(function () {
        busy = false
        render()
      })
  }

  function startCashout() {
    if (!state || state.running) return
    var value = String($('main-username').value || '').trim()
    if (!value) {
      $('cashout-note').textContent = 'Enter your main account username first.'
      return
    }
    busy = true
    $('cashout-note').textContent = ''
    render()
    api('/api/dev/cashout/start', {
      method: 'POST',
      body: JSON.stringify({ mainUsername: value, tpaLimit: tpaLimit() }),
    })
      .then(function (body) {
        tpaDirty = false
        state = body
        render()
      })
      .catch(function (err) {
        $('cashout-note').textContent = err.message
      })
      .finally(function () {
        busy = false
        render()
      })
  }

  function stopCashout() {
    if (!state || !state.running) return
    busy = true
    render()
    api('/api/dev/cashout/stop', { method: 'POST', body: '{}' })
      .then(function (body) {
        state = body
        $('cashout-note').textContent = 'Stopped. Online accounts are back in AFK.'
        render()
      })
      .catch(function (err) {
        $('cashout-note').textContent = err.message
      })
      .finally(function () {
        busy = false
        render()
      })
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('signout').addEventListener('click', function () {
      api('/api/dev/logout', { method: 'POST', body: '{}' })
        .catch(function () {})
        .then(function () {
          state = null
          if (timer) clearInterval(timer)
          timer = null
          showGate('')
        })
    })

    $('main-form').addEventListener('submit', function (event) {
      event.preventDefault()
      saveMain()
    })

    $('main-username').addEventListener('input', function () {
      if (!state) return
      var hasMain = String($('main-username').value || '').trim().length > 0
      $('start-cashout').disabled = busy || state.running || !hasMain
    })

    $('tpa-limit').addEventListener('change', function () {
      tpaDirty = true
    })

    $('start-cashout').addEventListener('click', startCashout)
    $('stop-cashout').addEventListener('click', stopCashout)

    refresh().then(function (body) {
      if (body) poll()
    })
  })
})()
