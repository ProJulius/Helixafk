/*
 * Dashboard view bootstrap.
 *
 * One dashboard.html serves the clean dashboard URLs. This runs synchronously
 * in <head> so the matching view, the nav pill and the page title are set
 * before the first paint - no "all views flash at once" moment, and no inline
 * script.
 *
 * Keep the path list tolerant: a trailing slash, a stale cached copy of this
 * file or a future alias must not silently drop the visitor on Overview.
 */
(function () {
  var path = window.location.pathname.replace(/\/+$/, "") || "/";
  var routes = {
    "/accounts": "accounts",
    "/proxies": "proxies",
    "/activity": "activity",
    "/dashboard/macros": "macros",
  };
  var view = routes[path];
  if (!view && path.indexOf("/dashboard/macros/") === 0) view = "macros";

  var titles = {
    overview: "Dashboard - Helix AFK",
    accounts: "Accounts - Helix AFK",
    proxies: "Proxies - Helix AFK",
    activity: "Activity - Helix AFK",
    macros: "Macros - Helix AFK",
  };

  document.documentElement.setAttribute("data-view", view || "overview");
  document.title = titles[view] || titles.overview;
})();
