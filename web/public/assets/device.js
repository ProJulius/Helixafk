'use strict'

/**
 * A stable, private id for this browser.
 *
 * Helix uses it to remember a browser, so a customer does not have to enter
 * their license key on every visit. It replaces the old hardware fingerprint
 * approach: two identical phones on the same Wi-Fi report the same browser,
 * platform, language, screen and canvas data, so a device fingerprint could not
 * tell them apart. A random id that each browser keeps for itself can.
 *
 * The value is created once, stored in this browser's own local storage and
 * never shared between devices. It is not a tracker: it never leaves Helix's
 * own requests, and it is only compared to the id saved for this browser. The
 * IP address is not part of it, so moving between Wi-Fi and mobile data does
 * not sign anybody out.
 */
;(function () {
  const STORAGE_KEY = 'helix-device-id'

  function randomId() {
    try {
      const bytes = new Uint8Array(16)
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        window.crypto.getRandomValues(bytes)
      } else {
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
      }
      let out = ''
      for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0')
      return out
    } catch (_) {
      return ''
    }
  }

  function readId() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY)
      if (/^[a-f0-9]{32,64}$/.test(String(saved || ''))) return saved
    } catch (_) {
      // No usable storage. Do not invent an id: a new one on every page load
      // would look like a different browser each time and force a new sign-in.
      return ''
    }

    const created = randomId()
    if (!created) return ''
    try {
      localStorage.setItem(STORAGE_KEY, created)
      return created
    } catch (_) {
      return ''
    }
  }

  const id = readId()

  window.helixDevice = {
    id,
    header: 'X-Helix-Device',
    headers: id ? { 'X-Helix-Device': id } : {},
  }
})()
