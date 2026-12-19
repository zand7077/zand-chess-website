(() => {
  const $ = (s) => document.querySelector(s);
  let signedIn = false, polling = null, finding = null;
  const api = async (path, options = {}) => {
    const response = await fetch(path, { credentials: "same-origin", headers: { "Content-Type": "application/json" }, ...options });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Something went wrong.");
    return data;
  };
  const clock = (s) => {
    s = Math.max(0, s);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return d ? `${d}d ${h}h` : `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  };
  function face(player) {
    const el = document.createElement("span");
    el.className = "tn-face";
    if (player.avatarUrl) el.style.backgroundImage = `url("${player.avatarUrl}")`; else el.textContent = (player.username[0] || "?").toUpperCase();
    const dot = document.createElement("i"); dot.className = `tn-dot${player.online ? " on" : ""}`; el.append(dot);
    return el;
  }
  function card(t, me) {
    const box = document.createElement("section");
    box.className = `tn-card ${t.kind}`;
    const ends = t.endsAt;
    box.innerHTML = `<div class="tn-head"><div><span class="tn-tag">${t.kind.toUpperCase()}</span><h2></h2><div class="tn-meta"></div></div><span class="tn-time" data-ends="${ends}"></span></div>`;
    box.querySelector("h2").textContent = t.name;
    box.querySelector(".tn-meta").textContent = `${t.timeLabel} · ${t.players} player${t.players === 1 ? "" : "s"}`;
    if (t.mine) {
      const mine = document.createElement("div"); mine.className = "tn-mine";
      mine.textContent = `You: rank #${t.mine.rank} · ${t.mine.score} pts · ${t.mine.games} game${t.mine.games === 1 ? "" : "s"}`;
      box.append(mine);
    }
    const button = document.createElement("button"); button.type = "button"; button.className = "tn-btn"; button.dataset.id = t.id;
    button.textContent = !signedIn ? "Sign in to play" : finding === t.id ? "Searching… tap to cancel" : t.mine ? "Find game" : "Join and find game";
    if (finding === t.id) button.classList.add("wait");
    button.addEventListener("click", () => (signedIn ? toggleFind(t.id) : (window.location.href = "/")));
    box.append(button);
    const table = document.createElement("table"); table.className = "tn-table";
    if (!t.standings.length) { const p = document.createElement("p"); p.className = "tn-muted"; p.textContent = "No players yet. Be the first!"; box.append(p); }
    t.standings.forEach((row) => {
      const tr = document.createElement("tr"); if (me && row.username === me) tr.className = "me";
      const rank = document.createElement("td"); rank.textContent = row.rank;
      const who = document.createElement("td"); who.append(face(row)); who.append(document.createTextNode(row.username)); { const f = row.country && window.Flag?.img(row.country); if (f) who.append(f); }
      const games = document.createElement("td"); games.textContent = `${row.games}g`;
      const pts = document.createElement("td"); pts.textContent = row.score;
      tr.append(rank, who, games, pts); table.append(tr);
    });
    if (t.standings.length) box.append(table);
    return box;
  }
  let me = null;
  async function load() {
    const data = await api("/api/tournaments");
    signedIn = data.signedIn;
    const list = $("#tn-list"); list.replaceChildren();
    data.tournaments.forEach((t) => list.append(card(t, me)));
    const past = $("#tn-past"); past.replaceChildren();
    if (!data.past.length) { past.textContent = "No finished tournaments yet."; past.className = "tn-card tn-muted"; }
    else {
      past.className = "tn-card tn-past";
      data.past.forEach((p) => {
        const row = document.createElement("div");
        const day = new Date((p.endedAt - 1) * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const winner = p.podium[0] ? `${p.podium[0].username} (${p.podium[0].score})` : "no players";
        row.innerHTML = `<span></span><b></b>`; row.firstChild.textContent = `${p.kind} · ${p.timeLabel} · ${day}`; row.lastChild.textContent = `🏆 ${winner}`;
        past.append(row);
      });
    }
    tick();
  }
  function tick() {
    const now = Math.floor(Date.now() / 1000);
    document.querySelectorAll(".tn-time").forEach((el) => { el.textContent = clock(Number(el.dataset.ends) - now); });
  }
  async function toggleFind(id) {
    if (finding === id) { await api(`/api/tournaments/${id}/cancel`, { method: "POST", body: "{}" }).catch(() => {}); finding = null; clearInterval(polling); return load(); }
    try {
      await api(`/api/tournaments/${id}/join`, { method: "POST", body: "{}" });
      const first = await api(`/api/tournaments/${id}/find`, { method: "POST", body: "{}" });
      if (first.status === "matched") return go(first.roomCode);
      finding = id; await load();
      clearInterval(polling);
      polling = setInterval(async () => {
        try {
          const s = await api(`/api/tournaments/${id}/status`);
          if (s.status === "matched") go(s.roomCode);
          else if (s.status === "idle") { finding = null; clearInterval(polling); load(); }
        } catch (_e) { /* keep trying */ }
      }, 2000);
    } catch (error) { alert(error.message); }
  }
  const go = (code) => { window.location.href = `/play?room=${encodeURIComponent(code)}`; };
  api("/api/session").then((s) => { me = s.user?.username || null; }).catch(() => {}).then(async () => {
    await load();
    setInterval(tick, 1000); setInterval(() => { if (!finding) load(); }, 20000);
    if (new URLSearchParams(location.search).get("auto") && signedIn) { const first = document.querySelector(".tn-btn"); first?.click(); }
  });
})();
