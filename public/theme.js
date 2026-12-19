// Applies the saved Light/Dark choice to every page before it paints. Each page has a
// "native" theme (the one its base CSS was written for); the generated theme-*.css files
// restyle the page when the saved choice is the other one.
(function () {
  var root = document.documentElement;
  var native = root.getAttribute("data-native-theme") || "light";
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem("chessBoardSettings") || "{}").theme; } catch (_error) { /* ignore */ }
  function apply(theme) {
    var t = theme === "dark" || theme === "light" ? theme : "light";
    root.setAttribute("data-theme", t);
    root.style.colorScheme = t;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "dark" ? "#262522" : "#e8e5de");
    if (document.body) document.body.classList.toggle("dark-mode", t === "dark");
    return t;
  }
  window.ChessTheme = {
    apply: apply,
    current: function () { return root.getAttribute("data-theme") || native; },
  };
  apply(saved);
  document.addEventListener("DOMContentLoaded", function () {
    document.body.classList.toggle("dark-mode", root.getAttribute("data-theme") === "dark");
  });
})();

// offline support (PWA + Android app share this)
if ("serviceWorker" in navigator) addEventListener("load", function () { navigator.serviceWorker.register("/sw.js").catch(function () {}); });
// flags + offline banner on every page
(function () { ["/flags.js?v=1", "/offline.js?v=1"].forEach(function (src) { var s = document.createElement("script"); s.src = src; s.defer = true; document.head.appendChild(s); }); })();
