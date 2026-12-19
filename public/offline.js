/* Shows an "offline" banner with things you can still do, on every page. */
(function () {
  var bar;
  function show() {
    if (bar || /^\/(local|offline\.html|download)/.test(location.pathname)) return;
    bar = document.createElement("div");
    bar.id = "offline-bar";
    bar.innerHTML = '<span>● You\'re offline — online games, ratings and chat are paused.</span>' +
      '<a href="/local">Play in person</a><a href="/local?mode=cpu">Play the computer</a>';
    var st = document.createElement("style");
    st.textContent = "#offline-bar{position:fixed;left:0;right:0;bottom:0;z-index:99999;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;padding:10px 14px calc(10px + env(safe-area-inset-bottom));background:#2b2926;color:#f1efe9;font:600 14px system-ui,sans-serif;box-shadow:0 -4px 18px rgba(0,0,0,.35)}#offline-bar span{flex:1 1 220px}#offline-bar a{padding:8px 14px;border-radius:9px;background:#6f9f4c;color:#fff;text-decoration:none;font-weight:800}#offline-bar a+a{background:#4a4743}";
    document.head.appendChild(st);
    document.body.appendChild(bar);
  }
  function hide() { if (bar) { bar.remove(); bar = null; } }
  function check() { (navigator.onLine === false) ? show() : hide(); }
  addEventListener("offline", show);
  addEventListener("online", hide);
  // some networks report "online" with no internet, so also notice failed requests
  var realFetch = window.fetch;
  window.fetch = function () {
    return realFetch.apply(this, arguments).then(function (r) { if (navigator.onLine !== false) hide(); return r; },
      function (e) { if (navigator.onLine === false) show(); throw e; });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", check); else check();
})();
