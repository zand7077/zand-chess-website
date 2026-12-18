(() => {
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const PALETTES = [
    ["#81b64c", "#4f7a2a"], ["#5b8bb0", "#2f5a80"], ["#a06bd1", "#6a3a98"], ["#e8a82c", "#a8741a"],
    ["#e0604a", "#a03a28"], ["#3fb8a8", "#1f7f72"], ["#d1639a", "#98386a"], ["#7a8aa0", "#4a5870"],
    ["#c9a05c", "#8a6a30"], ["#6a7bd1", "#3a4a98"], ["#8bc34a", "#558b2f"], ["#ef8a3c", "#b0561a"],
  ];
  const ICONS = { rapid: "⏱️", blitz: "⚡", bullet: "🚀" };
  const LABELS = { rapid: "Rapid", blitz: "Blitz", bullet: "Bullet" };
  const username = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() || "");
  let data = null;
  let filter = "all";
  let shown = 20;
  let chartMode = "rapid";

  function node(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function avatar(name, style, size = "", url = null) {
    const [a, b] = PALETTES[style % PALETTES.length];
    const el = node("div", `pf-avatar ${size}`.trim(), url ? "" : (name[0] || "?").toUpperCase());
    el.style.background = url ? `center / cover url("${url}")` : `linear-gradient(145deg, ${a}, ${b})`;
    return el;
  }
  function flag(code) {
    return code && code.length === 2 && code !== "--" ? code : "";
  }
  function fmtDate(value) {
    const d = new Date(String(value).replace(" ", "T") + (String(value).includes("Z") || String(value).includes("+") ? "" : "Z"));
    return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" }).format(d);
  }
  function ago(seconds) {
    if (seconds < 90) return "just now";
    const m = Math.round(seconds / 60);
    if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
    const mo = Math.round(d / 30);
    return mo < 12 ? `${mo} month${mo === 1 ? "" : "s"} ago` : `${Math.round(mo / 12)} year(s) ago`;
  }
  const isOnline = () => data.isSelf || data.online || (data.lastSeen && data.serverNow - data.lastSeen < 300);

  async function api(path, options) {
    const res = await fetch(path, options);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "Something went wrong.");
    return body;
  }

  function renderHead() {
    const p = data;
    document.title = `${p.username} | Chess`;
    $("#pf-name").textContent = p.username;
    $("#pf-flag").replaceChildren(...[window.Flag?.img(flag(p.country))].filter(Boolean));
    $("#pf-flag").title = p.countryName || "";
    $("#pf-bio").textContent = p.bio;
    $("#pf-joined").textContent = fmtDate(p.joinedAt);
    $("#pf-seen").textContent = isOnline() ? "Online now" : p.lastSeen ? ago(p.serverNow - p.lastSeen) : "A while ago";
    $("#pf-friend-count").textContent = String(p.friends.length);
    $("#pf-country-item").classList.toggle("hidden", !p.countryName);
    $("#pf-country").textContent = p.countryName || "";
    const av = avatar(p.username, p.avatarStyle, "", p.avatarUrl);
    av.append(node("span", `pf-dot${isOnline() ? " on" : ""}`));
    $("#pf-avatar").replaceWith(av);
    av.id = "pf-avatar";
    $("#pf-edit").classList.toggle("hidden", !p.isSelf);
    const friend = $("#pf-friend");
    friend.classList.toggle("hidden", p.isSelf);
    if (!p.isSelf) {
      friend.disabled = p.relation === "friends" || p.relation === "requested";
      friend.textContent = p.relation === "friends" ? "Friends ✓" : p.relation === "requested" ? "Request sent" : "Add friend";
    }
  }

  function wdlBar(s) {
    const total = s.wins + s.draws + s.losses || 1;
    const wrap = node("div");
    const bar = node("div", "pf-bar");
    [["w", s.wins], ["d", s.draws], ["l", s.losses]].forEach(([c, n]) => {
      const i = node("i", c);
      i.style.width = `${(n / total) * 100}%`;
      bar.append(i);
    });
    const wdl = node("div", "pf-wdl");
    [["Win", s.wins], ["Draw", s.draws], ["Loss", s.losses]].forEach(([l, n]) => {
      const sp = node("span");
      sp.append(node("b", "", String(n)), document.createTextNode(` ${l}`));
      wdl.append(sp);
    });
    wrap.append(bar, wdl);
    return wrap;
  }

  function renderModes() {
    const host = $("#pf-modes");
    host.replaceChildren();
    for (const mode of ["rapid", "blitz", "bullet"]) {
      const s = data.stats[mode];
      const card = node("div", "pf-mode");
      card.append(node("span", "ico", ICONS[mode]), node("span", "lbl", LABELS[mode]), node("b", "", String(s.rating)),
        node("small", "", `${s.games} game${s.games === 1 ? "" : "s"}`));
      host.append(card);
    }
    const pz = node("div", "pf-mode");
    pz.append(node("span", "ico", "🧩"), node("span", "lbl", "Puzzles"), node("b", "", String(data.puzzles.rating)),
      node("small", "", `${data.puzzles.solved} solved`));
    host.append(pz);
  }

  function chart(host, mode) {
    host.replaceChildren();
    host.className = "pf-chart";
    const tabs = node("div", "pf-chips pf-chart-tabs");
    for (const m of ["rapid", "blitz", "bullet"]) {
      const b = node("button", m === mode ? "on" : "", LABELS[m]);
      b.type = "button";
      b.addEventListener("click", () => { chartMode = m; renderCharts(); });
      tabs.append(b);
    }
    host.append(tabs);
    const s = data.stats[mode];
    const points = [{ rating: 800 }, ...s.history].map((h) => h.rating);
    if (s.history.length === 0) {
      host.append(node("p", "pf-empty", `No rated ${LABELS[mode].toLowerCase()} games yet. Play one to start your graph.`));
      return;
    }
    const W = 640, H = 220, padL = 40, padR = 12, padT = 14, padB = 22;
    const lo = Math.min(...points), hi = Math.max(...points);
    const span = Math.max(40, hi - lo);
    const min = lo - span * 0.15, max = hi + span * 0.15;
    const x = (i) => padL + (i / Math.max(1, points.length - 1)) * (W - padL - padR);
    const y = (v) => padT + (1 - (v - min) / (max - min)) * (H - padT - padB);
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    let grid = "";
    for (let i = 0; i <= 4; i += 1) {
      const v = min + ((max - min) * i) / 4;
      grid += `<line x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}" stroke="#3d3a37" stroke-width="1"/><text x="${padL - 6}" y="${y(v) + 4}" fill="#a7a6a2" font-size="11" text-anchor="end">${Math.round(v)}</text>`;
    }
    const line = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
    const area = `${line} L${x(points.length - 1)} ${H - padB} L${x(0)} ${H - padB} Z`;
    const last = points.length - 1;
    svg.innerHTML = `${grid}<defs><linearGradient id="pfg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#81b64c" stop-opacity=".35"/><stop offset="1" stop-color="#81b64c" stop-opacity="0"/></linearGradient></defs>
      <path d="${area}" fill="url(#pfg)"/><path d="${line}" fill="none" stroke="#81b64c" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="${x(last)}" cy="${y(points[last])}" r="5" fill="#81b64c" stroke="#262421" stroke-width="2"/>`;
    host.append(svg);
    const foot = node("div", "pf-wdl");
    foot.append(node("span", "", `Current ${s.rating}`), node("span", "", `Highest ${s.best}`));
    host.append(foot);
  }
  function renderCharts() { chart($("#pf-chart-overview"), chartMode); }

  function gameRow(g) {
    const row = node("a", "pf-game");
    row.href = `/play?room=${encodeURIComponent(g.code)}`;
    const res = node("span", `pf-res ${g.outcome}`, g.outcome === "win" ? "+" : g.outcome === "loss" ? "−" : "=");
    const pls = node("div", "pf-players");
    const me = node("div", "pf-pl");
    me.append(node("i", g.side === "white" ? "w" : "b"), node("span", "", data.username));
    const opp = node("div", "pf-pl");
    opp.append(node("i", g.side === "white" ? "b" : "w"), node("span", "", g.opponent));
    if (g.opponentIsBot) opp.append(node("small", "", "bot"));
    pls.append(me, opp);
    const meta = node("div", "pf-gmeta");
    meta.append(node("span", "", `${g.timeControl} · ${g.moves} moves`), node("span", "", fmtDate(g.playedAt)));
    const delta = node("span", "pf-delta none", "—");
    if (g.ratingChange !== null && g.ratingChange !== undefined) {
      delta.textContent = `${g.ratingChange >= 0 ? "+" : ""}${g.ratingChange}`;
      delta.className = `pf-delta ${g.ratingChange >= 0 ? "up" : "down"}`;
    }
    row.append(res, pls, meta, delta);
    return row;
  }
  function fillGames(host, list, empty) {
    host.replaceChildren();
    if (!list.length) host.append(node("p", "pf-empty", empty));
    list.forEach((g) => host.append(gameRow(g)));
  }
  function renderGames() {
    const list = data.games.filter((g) => filter === "all" || g.pool === filter);
    fillGames($("#pf-all-games"), list.slice(0, shown), "No games here yet.");
    $("#pf-more").classList.toggle("hidden", list.length <= shown);
  }

  function renderStatsTab() {
    const host = $("#pf-stats-cards");
    host.replaceChildren();
    for (const mode of ["rapid", "blitz", "bullet"]) {
      const s = data.stats[mode];
      const card = node("div", "pf-card pf-mode-card");
      const head = node("div", "pf-row-head");
      head.append(node("h2", "", `${ICONS[mode]} ${LABELS[mode]}`), node("span", "pf-big", String(s.rating)));
      const pct = s.games ? Math.round((s.wins / s.games) * 100) : 0;
      const cols = node("div", "pf-stat-cols");
      [["Highest", s.best], ["Games", s.games], ["Win rate", `${pct}%`], ["Draws", s.draws]].forEach(([l, v]) => {
        const d = node("div"); d.append(node("b", "", String(v)), node("span", "", l)); cols.append(d);
      });
      card.append(head, cols, wdlBar(s));
      host.append(card);
    }
  }

  function renderSide() {
    const r = data.record;
    const overall = $("#pf-overall");
    overall.replaceChildren();
    const pct = r.games ? Math.round((r.wins / r.games) * 100) : 0;
    const top = node("div", "pf-wdl");
    top.append(node("span", "", `${r.games} games`), node("span", "", `${pct}% wins`));
    overall.append(top, wdlBar(r));
    const pz = $("#pf-puzzles");
    pz.replaceChildren();
    [["Rating", data.puzzles.rating], ["Solved", data.puzzles.solved], ["Daily streak", data.puzzles.dailyStreak]].forEach(([l, v]) => {
      const d = node("div"); d.append(node("b", "", String(v)), node("span", "", l)); pz.append(d);
    });
    $("#pf-side-count").textContent = `(${data.friends.length})`;
    friendList($("#pf-friends-side"), data.friends.slice(0, 6));
    friendList($("#pf-friends-full"), data.friends);
  }
  function friendList(host, list) {
    host.replaceChildren();
    if (!list.length) host.append(node("p", "pf-empty", "No friends yet."));
    list.forEach((f) => {
      const a = node("a", "pf-friend");
      a.href = `/member/${encodeURIComponent(f.username)}`;
      const info = node("span");
      { const b = node("b", "", f.username); const fl = window.Flag?.img(flag(f.country)); if (fl) b.append(fl); info.append(b); } info.append(node("small", "", `${f.rating} rating`));
      const face = avatar(f.username, f.avatarStyle, "xs", f.avatarUrl);
      face.append(node("span", `pf-dot${f.online ? " on" : ""}`));
      a.append(face, info);
      host.append(a);
    });
  }

  function showTab(name) {
    $$("#pf-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
    $$("[data-panel]").forEach((p) => p.classList.toggle("hidden", p.dataset.panel !== name));
    history.replaceState(null, "", `#${name}`);
  }

  function renderAll() {
    renderHead(); renderModes(); renderCharts();
    fillGames($("#pf-recent"), data.games.slice(0, 5), "No completed games yet.");
    renderGames(); renderStatsTab(); renderSide();
  }

  // ---- edit profile ----
  let editStyle = 0;
  async function openEdit() {
    editStyle = data.avatarStyle;
    $("#pf-bio-input").value = data.bio;
    $("#pf-bio-count").textContent = `${data.bio.length}/160`;
    $("#pf-edit-error").textContent = "";
    const select = $("#pf-country-input");
    if (select.options.length < 2) {
      const { countries } = await api("/api/countries");
      Object.entries(countries).sort((a, b) => a[1].localeCompare(b[1])).forEach(([code, name]) => {
        const o = node("option", "", name); o.value = code; select.append(o);
      });
    }
    select.value = data.countryHidden || data.country === "--" ? "" : (data.country || "");
    const grid = $("#pf-avatar-grid");
    const draw = () => {
      grid.replaceChildren();
      PALETTES.forEach((_p, i) => {
        const b = node("button", i === editStyle ? "on" : "");
        b.type = "button";
        b.append(avatar(data.username, i));
        b.addEventListener("click", () => { editStyle = i; draw(); });
        grid.append(b);
      });
    };
    draw();
    $("#pf-photo-remove").classList.toggle("hidden", !data.avatarUrl);
    $("#pf-edit-modal").classList.remove("hidden");
  }
  // pick a photo, crop it square and shrink it in the browser before it is uploaded
  $("#pf-photo-input").addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const bitmap = await createImageBitmap(file);
      const side = Math.min(bitmap.width, bitmap.height);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256;
      canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
      const image = canvas.toDataURL("image/jpeg", 0.86);
      await api("/api/profile/picture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image }) });
      $("#pf-edit-modal").classList.add("hidden");
      await load();
    } catch (error) { $("#pf-edit-error").textContent = error.message || "That picture could not be used."; }
  });
  $("#pf-photo-remove").addEventListener("click", async () => {
    try {
      await api("/api/profile/picture", { method: "DELETE" });
      $("#pf-edit-modal").classList.add("hidden");
      await load();
    } catch (error) { $("#pf-edit-error").textContent = error.message; }
  });
  $("#pf-edit").addEventListener("click", () => openEdit().catch((e) => alert(e.message)));
  $("#pf-edit-cancel").addEventListener("click", () => $("#pf-edit-modal").classList.add("hidden"));
  $("#pf-edit-modal").addEventListener("click", (e) => { if (e.target.id === "pf-edit-modal") e.target.classList.add("hidden"); });
  $("#pf-bio-input").addEventListener("input", (e) => { $("#pf-bio-count").textContent = `${e.target.value.length}/160`; });
  $("#pf-edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bio: $("#pf-bio-input").value, country: $("#pf-country-input").value || "", avatarStyle: editStyle }) });
      $("#pf-edit-modal").classList.add("hidden");
      await load();
    } catch (error) { $("#pf-edit-error").textContent = error.message; }
  });
  $("#pf-friend").addEventListener("click", async () => {
    try {
      await api("/api/friends/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: data.id }) });
      await load();
    } catch (error) { alert(error.message); }
  });
  $$("#pf-tabs button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.go)));
  $$("#pf-filters button").forEach((b) => b.addEventListener("click", () => {
    filter = b.dataset.filter; shown = 20;
    $$("#pf-filters button").forEach((x) => x.classList.toggle("on", x === b));
    renderGames();
  }));
  $("#pf-more").addEventListener("click", () => { shown += 20; renderGames(); });

  fetch("/api/session").catch(() => {});

  async function load() {
    try {
      data = (await api(`/api/members/${encodeURIComponent(username)}`)).profile;
    } catch (error) {
      $("#pf-loading").textContent = error.message;
      return;
    }
    $("#pf-loading").classList.add("hidden");
    ["#pf-card", "#pf-tabs", "#pf-body"].forEach((s) => $(s).classList.remove("hidden"));
    renderAll();
    const tab = location.hash.slice(1);
    showTab(["overview", "games", "stats", "friends"].includes(tab) ? tab : "overview");
  }
  load();
})();
