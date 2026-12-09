'use strict'

;(function () {
  const toggle = document.querySelector('[data-nav-toggle]')
  const menu = document.querySelector('[data-mobile-nav]')

  if (toggle && menu) {
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true'
      toggle.setAttribute('aria-expanded', open ? 'false' : 'true')
      menu.hidden = open
    })
    menu.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        toggle.setAttribute('aria-expanded', 'false')
        menu.hidden = true
      })
    })
  }

  document.querySelectorAll('[data-year]').forEach((node) => {
    node.textContent = String(new Date().getFullYear())
  })

  const discordUrl = window.HELIX && window.HELIX.discordUrl
  if (discordUrl) {
    document.querySelectorAll('[data-discord-link]').forEach((link) => {
      link.href = discordUrl
    })
  }

  // Page entrance: slide up + fade in the page's content blocks when the page
  // loads (including after navigating to another page, since that is a fresh
  // load). Blocks stagger slightly so the page feels layered.
  function revealPage() {
    const reveals = document.querySelectorAll('.reveal')
    reveals.forEach((el, index) => {
      el.classList.add('reveal-animate')
      el.style.animationDelay = `${index * 80}ms`
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', revealPage)
  } else {
    revealPage()
  }
})()
