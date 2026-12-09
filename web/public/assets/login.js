'use strict'

;(function () {
  const form = document.querySelector('[data-login-form]')
  const username = document.querySelector('[data-username-input]')
  const password = document.querySelector('[data-password-input]')
  const error = document.querySelector('[data-login-error]')
  const submit = document.querySelector('[data-login-submit]')
  const submitLabel = document.querySelector('[data-submit-label]')
  const passwordHint = document.querySelector('[data-password-hint]')
  const toggle = document.querySelector('[data-mode-toggle]')
  const switchCopy = document.querySelector('[data-switch-copy]')
  const title = document.querySelector('[data-auth-title]')
  const sub = document.querySelector('[data-auth-sub]')

  if (!form || !username || !password || !submit) return

  let mode = 'signin'

  function deviceHeaders() {
    const device = window.helixDevice
    if (!device) return {}
    if (device.headers) return { ...device.headers }
    return device.id ? { [device.header || 'X-Helix-Device']: device.id } : {}
  }

  // A browser that Helix already remembers (this phone's own device id) goes
  // straight back to the dashboard without typing anything.
  function tryRememberedDevice() {
    return fetch('/api/device/restore', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...deviceHeaders() },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data && data.ok) {
          window.location.replace(data.redirect || '/dashboard')
          return true
        }
        return false
      })
      .catch(() => false)
  }

  function showError(message) {
    if (!error) return
    error.textContent = message
    error.hidden = false
  }

  function clearError() {
    if (!error) return
    error.textContent = ''
    error.hidden = true
  }

  function setBusy(busy) {
    submit.classList.toggle('is-loading', busy)
    submit.disabled = busy
    submit.setAttribute('aria-busy', busy ? 'true' : 'false')
    username.disabled = busy
    password.disabled = busy
  }

  function setMode(next) {
    mode = next === 'register' ? 'register' : 'signin'
    const creating = mode === 'register'
    if (title) title.textContent = creating ? 'Create your account.' : 'Welcome back.'
    if (sub) {
      sub.textContent = creating
        ? 'Pick a username and password. You can redeem your license key right after.'
        : 'Sign in with your username and password. Your browser is remembered, so you stay signed in.'
    }
    if (submitLabel) submitLabel.textContent = creating ? 'Create account' : 'Sign in'
    if (switchCopy) switchCopy.textContent = creating ? 'Already have an account?' : 'New here?'
    if (toggle) toggle.textContent = creating ? 'Sign in' : 'Create an account'
    if (passwordHint) passwordHint.hidden = !creating
    password.setAttribute('autocomplete', creating ? 'new-password' : 'current-password')
    form.dataset.mode = mode
    clearError()
  }

  if (toggle) {
    toggle.addEventListener('click', () => {
      setMode(mode === 'register' ? 'signin' : 'register')
      username.focus()
    })
  }

  ;[username, password].forEach((input) => {
    input.addEventListener('input', clearError)
  })

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    clearError()

    const name = username.value.trim()
    const secret = password.value
    if (!name) {
      showError('Enter your username.')
      username.focus()
      return
    }
    if (!secret) {
      showError('Enter your password.')
      password.focus()
      return
    }
    if (mode === 'register' && secret.length < 8) {
      showError('Use at least 8 characters for your password.')
      password.focus()
      return
    }

    setBusy(true)
    try {
      const response = await fetch(mode === 'register' ? '/api/register' : '/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', ...deviceHeaders() },
        body: JSON.stringify({ username: name, password: secret }),
      })

      let data = null
      try {
        data = await response.json()
      } catch (_) {
        data = null
      }

      if (!response.ok) {
        // Registering a name that already exists is not a dead end: switch to
        // sign-in with that name filled in, so nobody has to invent a new
        // account just to get back in.
        if (mode === 'register' && response.status === 409) {
          setMode('signin')
          username.value = name
          showError('Invalid username or password.')
          setBusy(false)
          password.focus()
          return
        }
        showError(
          (data && data.error) ||
            (mode === 'register'
              ? 'That account could not be created. Try again.'
              : 'Invalid username or password.')
        )
        setBusy(false)
        password.focus()
        return
      }

      try {
        localStorage.setItem('helix:username', name)
      } catch (_) {
        /* private mode: the username simply is not remembered */
      }
      window.location.replace((data && data.redirect) || '/dashboard')
    } catch (_) {
      showError('Could not reach Helix. Check your connection and try again.')
      setBusy(false)
    }
  })

  setMode('signin')
  try {
    const saved = localStorage.getItem('helix:username')
    if (saved && !username.value) username.value = saved
  } catch (_) {
    /* private mode: nothing to prefill */
  }
  if (username.value) password.focus()
  else username.focus()
  tryRememberedDevice()
})()
