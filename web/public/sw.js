/*
 * Keeps the public pages instant in a new tab.
 *
 * The origin is one Node process that also drives every Minecraft connection,
 * so it stalls for seconds while it parses a burst of packets. The HTML is
 * served `no-cache`, which means each new tab waits for that process. This
 * worker asks the network first and falls back to the last good copy when the
 * origin is slow, so a stall costs a couple of seconds instead of fifteen.
 *
 * Only public pages are involved. The dashboard, login flow, macros and the API
 * are always passed straight through: they carry session state and must never
 * be served from a cache.
 */

// v2: scripts and styles are network-first. v1 served them cache-first, which
// kept a broken /assets/dashboard.js in browsers until a hard refresh.
const VERSION = 'v2'
const SHELL = 'helix-shell-' + VERSION
const PAGES = 'helix-pages-' + VERSION
const ASSETS = 'helix-assets-' + VERSION

/* How long a navigation may wait for the origin before the cached copy wins. */
const NAV_TIMEOUT_MS = 2500

/* Stable URLs only. Astro's hashed CSS is picked up by the runtime cache. */
const PRECACHE = [
  '/',
  '/scripts/theme.js',
  '/scripts/site.js',
  '/brand/helix-32.png',
  '/brand/helix-180.png',
  '/site.webmanifest',
]

/* Never cached: session-bearing pages and endpoints. */
const PRIVATE = ['/api', '/auth', '/ws', '/dashboard', '/login', '/dev', '/macros']

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL)
      // One missing file must not block the whole install.
      await Promise.all(PRECACHE.map((url) => cache.add(url).catch(() => {})))
      await self.skipWaiting()
    })()
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL, PAGES, ASSETS])
      const names = await caches.keys()
      await Promise.all(names.map((name) => (keep.has(name) ? null : caches.delete(name))))
      await self.clients.claim()
    })()
  )
})

function isPrivate(pathname) {
  return PRIVATE.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'))
}

function withTimeout(ms) {
  let timer
  const promise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('origin timeout')), ms)
  })
  return { promise, cancel: () => clearTimeout(timer) }
}

/**
 * Network first, cached copy on a slow or failed origin.
 *
 * The network request is not aborted when the timer wins: it keeps running and
 * refreshes the cache, so the next visit is current even though this one came
 * from the cache.
 */
async function handleNavigation(event) {
  const request = event.request
  const cache = await caches.open(PAGES)
  const network = fetch(request).then((response) => {
    if (response && response.ok && response.type === 'basic') {
      cache.put(request, response.clone()).catch(() => {})
    }
    return response
  })
  // The race may settle without this promise; keep its rejection handled.
  network.catch(() => {})

  const timer = withTimeout(NAV_TIMEOUT_MS)
  try {
    return await Promise.race([network, timer.promise])
  } catch (_) {
    // Only this exact page may answer: every marketing route is its own file,
    // so a generic homepage fallback would show the wrong content.
    const cached = (await cache.match(request)) || (await caches.match(request))
    if (cached) return cached
    // Nothing cached yet (first visit): wait for the real answer.
    return network
  } finally {
    timer.cancel()
  }
}

/**
 * Network first for files that keep their URL across deploys.
 *
 * Scripts and styles outside `/_astro/` are edited in place, so a cached copy
 * may be out of date. The cached copy is only a fallback when the origin is
 * slow or down.
 */
async function handleMutableAsset(request) {
  const cache = await caches.open(ASSETS)
  // `no-cache` makes the browser revalidate with the server (a bodyless 304
  // when unchanged) instead of trusting its own HTTP cache.
  const network = fetch(request, { cache: 'no-cache' }).then((response) => {
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {})
    return response
  })
  network.catch(() => {})

  const timer = withTimeout(NAV_TIMEOUT_MS)
  try {
    return await Promise.race([network, timer.promise])
  } catch (_) {
    const cached = await cache.match(request)
    if (cached) return cached
    return network
  } finally {
    timer.cancel()
  }
}

/** Cache first, refresh in the background: for content-addressed files. */
async function handleAsset(request) {
  const cache = await caches.open(ASSETS)
  const cached = await cache.match(request)
  const network = fetch(request).then((response) => {
    if (response && response.ok) cache.put(request, response.clone()).catch(() => {})
    return response
  })
  network.catch(() => {})
  return cached || network
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (isPrivate(url.pathname)) return

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(event))
    return
  }

  const destination = request.destination
  const hashed = url.pathname.startsWith('/_astro/')
  if (!hashed && (destination === 'script' || destination === 'style' || destination === 'manifest')) {
    event.respondWith(handleMutableAsset(request))
    return
  }
  if (
    destination === 'image' ||
    destination === 'style' ||
    destination === 'script' ||
    destination === 'font' ||
    destination === 'manifest'
  ) {
    event.respondWith(handleAsset(request))
  }
})
