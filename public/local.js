(() => {
  const $ = (s) => document.querySelector(s);
  const FILES = "abcdefgh";
  const PIECE_NAMES = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  const GLYPH = { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚" };
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let chess, flipped = false, selected = null, legal = [], opts = {}, clocks = { w: 0, b: 0 }, inc = 0;
  let cpu = null, human = "w", engine = null, engineBusy = false;
  let timer = null, lastTick = 0, over = false, lastMove = null, started = false, busy = false;

  const squareEls = new Map();
  const bySquare = (name) => squareEls.get(name);

  function buildBoard() {
    const board = $("#lp-board");
    board.replaceChildren();
    squareEls.clear();
    for (let dr = 0; dr < 8; dr += 1) for (let dc = 0; dc < 8; dc += 1) {
      const r = flipped ? 7 - dr : dr, c = flipped ? 7 - dc : dc;
      const name = FILES[c] + (8 - r);
      const sq = document.createElement("button");
      sq.type = "button";
      sq.className = `lp-sq ${(r + c) % 2 ? "dark" : "light"}`;
      sq.dataset.sq = name;
      sq.setAttribute("aria-label", name);
      if (dc === 0) { const e = document.createElement("i"); e.className = "co r"; e.textContent = String(8 - r); sq.append(e); }
      if (dr === 7) { const e = document.createElement("i"); e.className = "co f"; e.textContent = FILES[c]; sq.append(e); }
      sq.addEventListener("click", () => onSquare(name));
      board.append(sq);
      squareEls.set(name, sq);
    }
    paint();
  }

  function paint() {
    const king = chess.in_check() ? findKing(chess.turn()) : null;
    squareEls.forEach((sq, name) => {
      sq.classList.toggle("last", !!lastMove && (lastMove.from === name || lastMove.to === name));
      sq.classList.toggle("sel", selected === name);
      sq.classList.toggle("chk", king === name);
      sq.querySelectorAll(".lp-piece,.dot").forEach((n) => n.remove());
      const piece = chess.get(name);
      if (piece) {
        const el = document.createElement("span");
        el.className = `lp-piece ${piece.color}`;
        el.style.backgroundImage = `url("/skins/neo/${piece.color}${piece.type}.png")`;
        sq.append(el);
      }
      const move = legal.find((m) => m.to === name);
      if (move) { const d = document.createElement("span"); d.className = `dot${piece || move.flags.includes("e") ? " cap" : ""}`; sq.append(d); }
    });
    const turn = chess.turn();
    $("#lp-strip-w").classList.toggle("active", !over && turn === "w");
    $("#lp-strip-b").classList.toggle("active", !over && turn === "b");
    renderClocks(); renderMoves(); renderCaptured();
    $("#lp-undo").disabled = !chess.history().length || busy;
  }
  function findKing(color) {
    for (const [name] of squareEls) { const p = chess.get(name); if (p && p.type === "k" && p.color === color) return name; }
    return null;
  }

  function sfx(kind) { if (opts.sound && window.ChessSfx) window.ChessSfx.play(kind); }

  function onSquare(name) {
    if (over || busy || !started) return;
    if (cpu && chess.turn() !== human) return;
    const piece = chess.get(name);
    if (selected) {
      const moves = legal.filter((m) => m.to === name);
      if (moves.length) { void play(selected, name, moves); return; }
    }
    if (piece && piece.color === chess.turn() && selected !== name) {
      selected = name; legal = chess.moves({ square: name, verbose: true }); sfx("select");
    } else { selected = null; legal = []; }
    paint();
  }

  function choosePromotion(color) {
    return new Promise((resolve) => {
      const row = $("#lp-promo-row"); row.replaceChildren();
      ["q", "r", "b", "n"].forEach((t) => {
        const b = document.createElement("span"); b.className = `lp-piece ${color}`;
        b.style.backgroundImage = `url("/skins/neo/${color}${t}.png")`;
        b.addEventListener("click", () => { $("#lp-promo").hidden = true; resolve(t); });
        row.append(b);
      });
      $("#lp-promo").hidden = false;
    });
  }

  async function play(from, to, moves) {
    let promotion;
    if (moves.some((m) => m.promotion)) promotion = await choosePromotion(chess.turn());
    const mover = chess.turn();
    const fromRect = bySquare(from).getBoundingClientRect();
    const result = chess.move({ from, to, promotion });
    if (!result) return;
    lastMove = { from, to }; selected = null; legal = [];
    if (started && inc && clocks.running) clocks[mover] += inc * 1000;
    clocks.running = true; lastTick = performance.now();
    sfx(window.ChessSfx ? window.ChessSfx.forSan(result.san) : "move");
    if (opts.flip) flipped = chess.turn() === "b";
    if (opts.flip) buildBoard(); else paint();
    slide(to, fromRect);
    if (chess.game_over()) { await finish(result, mover); return; }
    if (cpu && chess.turn() !== human) void cpuMove();
  }

  function engineWorker() {
    if (engine) return engine;
    engine = new Worker("/engine/stockfish-19-lite-single.js");
    engine.postMessage("uci");
    return engine;
  }
  function cpuMove() {
    if (engineBusy || over) return Promise.resolve();
    engineBusy = true; busy = true;
    const w = engineWorker();
    const skill = cpu.skill, fen = chess.fen();
    const time = Math.round(60 + skill * 45);
    return new Promise((resolve) => {
      const done = (uci) => {
        w.removeEventListener("message", onMsg);
        resolve(uci);
      };
      const onMsg = (event) => {
        const m = String(event.data).match(/^bestmove\s+([a-h][1-8][a-h][1-8][qrbn]?)/);
        if (m) done(m[1]);
      };
      w.addEventListener("message", onMsg);
      w.postMessage(`setoption name Skill Level value ${skill}`);
      w.postMessage(`position fen ${fen}`);
      w.postMessage(`go movetime ${time}`);
    }).then(async (uci) => {
      engineBusy = false; busy = false;
      if (over || !started || chess.fen() !== fen) return;
      const from = uci.slice(0, 2), to = uci.slice(2, 4), promotion = uci[4];
      await new Promise((r) => setTimeout(r, 250));
      const mover = chess.turn();
      const fromRect = bySquare(from).getBoundingClientRect();
      const result = chess.move({ from, to, promotion });
      if (!result) return;
      lastMove = { from, to };
      if (inc && clocks.running) clocks[mover] += inc * 1000;
      lastTick = performance.now();
      sfx(window.ChessSfx ? window.ChessSfx.forSan(result.san) : "move");
      paint(); slide(to, fromRect);
      if (chess.game_over()) await finish(result, mover);
    });
  }

  function slide(to, fromRect) {
    const el = bySquare(to)?.querySelector(".lp-piece");
    if (!el || !el.animate) return;
    const b = bySquare(to).getBoundingClientRect();
    const dx = fromRect.left - b.left, dy = fromRect.top - b.top;
    const dist = Math.hypot(dx, dy) / b.width;
    const ms = Math.round(Math.min(280, 110 + dist * 24));
    el.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(1.06)` },
      { transform: "translate(0,0) scale(1.03)", offset: 0.82 },
      { transform: "translate(0,0) scale(1)" },
    ], { duration: ms, easing: "cubic-bezier(.22,.85,.3,1)" });
    bySquare(to).animate([{ boxShadow: "inset 0 0 0 60px rgba(255,238,120,.6)" }, { boxShadow: "inset 0 0 0 60px rgba(255,238,120,0)" }], { duration: 520, delay: ms * 0.7, fill: "backwards" });
  }

  async function finish(result, mover) {
    over = true; stopClock(); paint();
    let title, text;
    if (chess.in_checkmate()) {
      title = `${mover === "w" ? "White" : "Black"} wins`; text = "Checkmate";
      await mateEffect(mover);
    } else if (chess.in_stalemate()) { title = "Draw"; text = "Stalemate"; }
    else if (chess.insufficient_material()) { title = "Draw"; text = "Insufficient material"; }
    else if (chess.in_threefold_repetition()) { title = "Draw"; text = "Threefold repetition"; }
    else { title = "Draw"; text = "Fifty-move rule"; }
    showOver(title, text);
  }
  async function mateEffect(winner) {
    try {
      const prefs = JSON.parse(localStorage.getItem("chessBoardSettings") || "{}");
      const style = prefs.mateEffect || "edit";
      if (style === "off" || !window.ChessMate) return;
      const kingSq = bySquare(findKing(winner === "w" ? "b" : "w"));
      const moverSq = bySquare(lastMove.to);
      const col = FILES.indexOf(findKing(winner === "w" ? "b" : "w")[0]);
      await window.ChessMate.play({ style, sound: opts.sound, winner: winner === "w" ? "White" : "Black", kingSquareEl: kingSq, moverSquareEl: moverSq, kingCol: flipped ? 7 - col : col, boardFrame: $("#lp-frame") });
    } catch (_e) { /* the effect is a bonus */ }
  }
  function showOver(title, text) { $("#lp-over-title").textContent = title; $("#lp-over-text").textContent = text; $("#lp-over").hidden = false; sfx("end"); }

  // ---- clocks ----
  const fmt = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  function renderClocks() {
    const timed = clocks.total > 0;
    ["w", "b"].forEach((c) => {
      $(`#lp-clock-${c}`).textContent = timed ? fmt(clocks[c]) : "—";
      $(`#lp-strip-${c}`).classList.toggle("low", timed && clocks[c] > 0 && clocks[c] < 20000 && !over);
    });
  }
  function startClock() {
    stopClock();
    if (!clocks.total) return;
    lastTick = performance.now();
    timer = setInterval(() => {
      if (over || !clocks.running) return;
      const now = performance.now(), dt = now - lastTick; lastTick = now;
      const turn = chess.turn();
      clocks[turn] -= dt;
      if (clocks[turn] <= 0) { clocks[turn] = 0; over = true; stopClock(); paint(); showOver(`${turn === "w" ? "Black" : "White"} wins`, "On time"); return; }
      renderClocks();
    }, 100);
  }
  function stopClock() { if (timer) clearInterval(timer); timer = null; }

  function renderMoves() {
    const h = chess.history(); let out = "";
    h.forEach((san, i) => { out += `${i % 2 === 0 ? `${i / 2 + 1}. ` : ""}${san} `; });
    const el = $("#lp-moves"); el.textContent = out || "Moves will appear here.";
    el.scrollTop = el.scrollHeight;
  }
  function renderCaptured() {
    const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const have = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const [name] of squareEls) { const p = chess.get(name); if (p && have[p.color][p.type] !== undefined) have[p.color][p.type] += 1; }
    ["w", "b"].forEach((c) => {
      const enemy = c === "w" ? "b" : "w"; let s = "", score = 0;
      for (const t of ["q", "r", "b", "n", "p"]) { const lost = Math.max(0, start[t] - have[enemy][t]); s += GLYPH[t].repeat(lost); score += lost * VALUE[t]; }
      $(`#lp-cap-${c}`).textContent = s;
    });
  }

  // ---- buttons ----
  function confirmBox(title, text) {
    return new Promise((resolve) => {
      $("#lp-confirm-title").textContent = title; $("#lp-confirm-text").textContent = text; $("#lp-confirm").hidden = false;
      const done = (v) => { $("#lp-confirm").hidden = true; $("#lp-confirm-yes").onclick = null; $("#lp-confirm-no").onclick = null; resolve(v); };
      $("#lp-confirm-yes").onclick = () => done(true); $("#lp-confirm-no").onclick = () => done(false);
    });
  }
  $("#lp-undo").addEventListener("click", () => {
    if (over) return;
    if (cpu && engineBusy) return;
    if (!chess.undo()) return;
    if (cpu && chess.turn() !== human) chess.undo();
    const h = chess.history({ verbose: true }); lastMove = h.length ? h[h.length - 1] : null;
    selected = null; legal = [];
    if (opts.flip) { flipped = chess.turn() === "b"; buildBoard(); } else paint();
  });
  $("#lp-draw").addEventListener("click", async () => {
    if (over) return;
    if (await confirmBox("Draw?", "Both players agree to a draw.")) { over = true; stopClock(); paint(); showOver("Draw", "Agreed"); }
  });
  $("#lp-resign").addEventListener("click", async () => {
    if (over) return;
    const who = chess.turn() === "w" ? "White" : "Black";
    if (await confirmBox(`${who} resigns?`, `${who} concedes the game.`)) { over = true; stopClock(); paint(); showOver(`${who === "White" ? "Black" : "White"} wins`, `${who} resigned`); }
  });
  $("#lp-flipnow").addEventListener("click", () => { flipped = !flipped; buildBoard(); });
  $("#lp-new").addEventListener("click", async () => {
    if (!over && chess.history().length && !(await confirmBox("New game?", "The current game will be lost."))) return;
    stopClock(); $("#lp-game").hidden = true; $("#lp-setup").hidden = false; $("#lp-over").hidden = true;
  });
  $("#lp-over-close").addEventListener("click", () => { $("#lp-over").hidden = true; });
  $("#lp-over-new").addEventListener("click", () => { $("#lp-over").hidden = true; start(); });

  function start() {
    opts = { flip: $("#lp-flip").checked, face: $("#lp-face").checked, sound: $("#lp-sound").checked };
    try { localStorage.setItem("lpOpts", JSON.stringify({ time: $("#lp-time").value, ...opts })); } catch (_e) { /* ignore */ }
    const [base, add] = $("#lp-time").value.split("+").map(Number);
    inc = add || 0;
    clocks = { total: base || 0, w: (base || 0) * 1000, b: (base || 0) * 1000, running: false };
    cpu = $("#lp-mode").value === "cpu" ? { skill: Number($("#lp-elo").value) } : null;
    const sidePick = $("#lp-side").value;
    human = sidePick === "r" ? (Math.random() < 0.5 ? "w" : "b") : sidePick;
    chess = new window.Chess(); over = false; engineBusy = false; busy = false; selected = null; legal = []; lastMove = null; flipped = false; started = true;
    $("#lp-setup").hidden = true; $("#lp-game").hidden = false;
    $("#lp-game").classList.toggle("lp-face", opts.face);
    $("#lp-game").classList.toggle("lp-rot", opts.face);
    $("#lp-game").className = `${opts.face ? "lp-face lp-rot" : ""}`;
    if (cpu) { opts.flip = false; opts.face = false; flipped = human === "b"; $("#lp-game").className = ""; }
    $("#lp-name-w")?.replaceChildren(); 
    document.querySelector("#lp-strip-w .lp-name").textContent = cpu ? (human === "w" ? "You" : "Computer") : "White";
    document.querySelector("#lp-strip-b .lp-name").textContent = cpu ? (human === "b" ? "You" : "Computer") : "Black";
    buildBoard(); startClock();
    if (cpu && chess.turn() !== human) { clocks.running = true; void cpuMove(); }
  }
  $("#lp-mode").addEventListener("change", () => { const c = $("#lp-mode").value === "cpu"; $("#lp-cpu-opts").hidden = !c; $("#lp-flip").closest("label").hidden = c; $("#lp-face").closest("label").hidden = c; });
  if (new URLSearchParams(location.search).get("mode") === "cpu") { $("#lp-mode").value = "cpu"; $("#lp-mode").dispatchEvent(new Event("change")); }
  $("#lp-start").addEventListener("click", start);
  try {
    const saved = JSON.parse(localStorage.getItem("lpOpts") || "{}");
    if (saved.time) $("#lp-time").value = saved.time;
    if (saved.time === undefined) { /* first visit */ }
    if (saved.flip !== undefined) $("#lp-flip").checked = saved.flip;
    if (saved.face !== undefined) $("#lp-face").checked = saved.face;
    if (saved.sound !== undefined) $("#lp-sound").checked = saved.sound;
  } catch (_e) { /* ignore */ }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  window.addEventListener("load", () => { if (!navigator.onLine) $("#lp-off").hidden = false; });
})();
