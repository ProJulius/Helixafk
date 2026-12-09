/*
 * Theme bootstrap.
 * Loaded synchronously in <head> so the saved theme is applied before the
 * first paint (no flash) and the CSP can stay at `script-src 'self'`.
 * Light is the default; only an explicit choice is stored.
 */
(function () {
  var root = document.documentElement;
  var storageKey = "helix-theme";
  var metaColour = { light: "#FFF9F6", dark: "#1A0F14" };

  root.classList.add("js");

  function saved() {
    try {
      var value = localStorage.getItem(storageKey);
      return value === "dark" || value === "light" ? value : null;
    } catch (error) {
      return null;
    }
  }

  function current() {
    return root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function paint(theme) {
    if (theme === "dark") {
      root.setAttribute("data-theme", "dark");
    } else {
      root.removeAttribute("data-theme");
    }

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", metaColour[theme]);
  }

  function sync() {
    var theme = current();
    var label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
    var buttons = document.querySelectorAll("[data-theme-toggle]");

    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute("aria-pressed", String(theme === "dark"));
      buttons[i].setAttribute("aria-label", label);
      buttons[i].setAttribute("title", label);
    }
  }

  function toggle() {
    var next = current() === "dark" ? "light" : "dark";
    paint(next);

    try {
      localStorage.setItem(storageKey, next);
    } catch (error) {
      /* Private mode: the choice simply does not persist. */
    }

    sync();
  }

  paint(saved() || "light");

  document.addEventListener("click", function (event) {
    var button = event.target.closest("[data-theme-toggle]");
    if (button) toggle();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", sync);
  } else {
    sync();
  }
})();
