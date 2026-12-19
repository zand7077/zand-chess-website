/* Country flags (bundled SVGs, so they show on every device) + one-time country detection. */
(function () {
  function img(code, extra) {
    if (!code || code === "--" || !/^[a-zA-Z]{2}$/.test(code)) return null;
    var el = document.createElement("img");
    el.className = "flag" + (extra ? " " + extra : "");
    el.src = "/flags/" + code.toLowerCase() + ".svg";
    el.alt = code.toUpperCase();
    el.title = code.toUpperCase();
    el.loading = "lazy";
    el.addEventListener("error", function () { el.remove(); });
    return el;
  }
  // Puts a flag in front of `target` (an element holding a name). Passing no code removes it.
  function attach(target, code) {
    if (!target) return;
    var old = target.parentNode && target.parentNode.querySelector(":scope > .flag[data-for='" + (target.id || "") + "']");
    if (old) old.remove();
    var f = img(code);
    if (!f) return;
    if (target.id) f.dataset.for = target.id;
    target.after(f);
  }
  function guess() {
    return fetch("/tz-country.json").then(function (r) { return r.json(); }).then(function (map) {
      var tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
      if (map[tz]) return map[tz];
      var lang = (navigator.languages && navigator.languages[0]) || navigator.language || "";
      var m = lang.match(/[-_]([A-Za-z]{2})$/);
      return m ? m[1].toUpperCase() : null;
    }).catch(function () { return null; });
  }
  function detect() {
    try { if (sessionStorage.getItem("country-detected")) return; } catch (e) {}
    guess().then(function (code) {
      if (!code) return;
      try { sessionStorage.setItem("country-detected", "1"); } catch (e) {}
      fetch("/api/profile/detect-country", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ country: code }) }).catch(function () {});
    });
  }
  window.Flag = { img: img, attach: attach, detect: detect };
  var st = document.createElement("style");
  st.textContent = ".flag{width:1.25em;height:.94em;object-fit:cover;border-radius:2px;vertical-align:-.1em;margin:0 .35em;box-shadow:0 0 0 1px rgba(0,0,0,.25)}";
  document.head.appendChild(st);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", detect); else detect();
})();
