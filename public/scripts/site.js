/*
 * Progressive enhancement for the site shell.
 * Loaded as a plain external script so the CSP can stay strict (`script-src 'self'`).
 */
(function () {
  var input = document.querySelector("[data-docs-search]");
  var cards = Array.prototype.slice.call(document.querySelectorAll("[data-doc-card]"));
  if (!input || !cards.length) return;

  cards.forEach(function (card) {
    card.setAttribute("data-doc-text", (card.textContent || "").toLowerCase());
  });

  input.addEventListener("input", function () {
    var query = input.value.trim().toLowerCase();
    cards.forEach(function (card) {
      card.hidden = query !== "" && card.getAttribute("data-doc-text").indexOf(query) === -1;
    });
  });
})();

(function () {
  var header = document.querySelector("[data-site-nav]");
  if (!header) return;

  var toggle = header.querySelector("[data-menu-toggle]");
  var panel = header.querySelector("[data-menu]");
  if (!toggle || !panel) return;

  function isOpen() {
    return toggle.getAttribute("aria-expanded") === "true";
  }

  function setOpen(open, restoreFocus) {
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    panel.hidden = !open;
    document.documentElement.classList.toggle("no-scroll", open);

    if (open) {
      var first = panel.querySelector("a, button");
      if (first) first.focus();
    } else if (restoreFocus !== false) {
      toggle.focus();
    }
  }

  toggle.addEventListener("click", function () {
    setOpen(!isOpen());
  });

  panel.addEventListener("click", function (event) {
    if (event.target.closest("a")) setOpen(false, false);
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && isOpen()) setOpen(false);
  });

  window.addEventListener("resize", function () {
    if (window.innerWidth >= 1024 && isOpen()) setOpen(false, false);
  });
})();
