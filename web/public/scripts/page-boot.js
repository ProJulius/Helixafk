/*
 * Runs synchronously in the head of pages that do not use the dashboard shell.
 * Adds the `js` class before first paint, marks embedded pages so the
 * stylesheet can drop the standalone header, and copies the dashboard theme so
 * an embedded page never flashes the wrong palette.
 */
(function () {
  document.documentElement.classList.add('js')
  try {
    if (new URLSearchParams(window.location.search).get('embed') === '1') {
      document.documentElement.classList.add('embed')

      // Same-origin embed: match the parent's light/dark choice. Reading a
      // cross-origin parent throws, which just leaves the page light.
      if (window.parent !== window) {
        var theme = window.parent.document.documentElement.getAttribute('data-theme')
        if (theme === 'dark') document.documentElement.setAttribute('data-theme', 'dark')
      }
    }
  } catch (_) {
    /* older browsers and cross-origin parents keep the standalone look */
  }
})()
