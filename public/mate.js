// Checkmate finishers: a short cinematic when the game ends in mate.
// Styles: "shatter" (king breaks into shards), "fall" (king topples over),
// "glitch" (RGB-split glitch-out). Everything is drawn in a temporary overlay,
// so the real board is never modified.
(function () {
  const STYLES = ["edit", "shatter", "fall", "glitch", "malevolent"];
  const reduced = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let audio = null;
  function audioContext() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
      return audio;
    } catch (_error) {
      return null;
    }
  }

  function noise(ctx, seconds) {
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    return source;
  }

  // Synthesised so no audio files are needed: a riser, a bass drop and a burst.
  function playSound(style) {
    const ctx = audioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // The drop lands after the three beat hits in the edit style.
    if (style === "malevolent") { malevolentSound(ctx, now); return; }
    const t = now + (style === "edit" ? 1.09 : 0);
    if (style === "edit") {
      // Three punchy hits on the beat, then the drop.
      for (let i = 0; i < 3; i += 1) {
        const hit = ctx.createOscillator();
        const hitGain = ctx.createGain();
        hit.type = "square";
        hit.frequency.value = 220 * Math.pow(1.26, i);
        const at = now + 0.56 + i * 0.36;
        hitGain.gain.setValueAtTime(0.0001, at);
        hitGain.gain.exponentialRampToValueAtTime(0.18, at + 0.01);
        hitGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
        hit.connect(hitGain).connect(ctx.destination);
        hit.start(at);
        hit.stop(at + 0.2);
      }
    }
    const master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);

    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(130, t + 0.55);
    boom.frequency.exponentialRampToValueAtTime(34, t + 1.4);
    boomGain.gain.setValueAtTime(0.0001, t + 0.55);
    boomGain.gain.exponentialRampToValueAtTime(1, t + 0.58);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    boom.connect(boomGain).connect(master);
    boom.start(t + 0.55);
    boom.stop(t + 1.7);

    const burst = noise(ctx, 0.9);
    const filter = ctx.createBiquadFilter();
    const burstGain = ctx.createGain();
    filter.type = style === "shatter" ? "highpass" : "lowpass";
    filter.frequency.value = style === "shatter" ? 2500 : 900;
    burstGain.gain.setValueAtTime(0.0001, t + 0.55);
    burstGain.gain.exponentialRampToValueAtTime(style === "glitch" ? 0.5 : 0.8, t + 0.57);
    burstGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    burst.connect(filter).connect(burstGain).connect(master);
    burst.start(t + 0.55);

    const riser = ctx.createOscillator();
    const riserGain = ctx.createGain();
    riser.type = "sawtooth";
    riser.frequency.setValueAtTime(90, t);
    riser.frequency.exponentialRampToValueAtTime(600, t + 0.55);
    riserGain.gain.setValueAtTime(0.0001, t);
    riserGain.gain.exponentialRampToValueAtTime(0.12, t + 0.5);
    riserGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.56);
    riser.connect(riserGain).connect(master);
    riser.start(t);
    riser.stop(t + 0.6);
  }

  // A custom track dropped at public/sounds/checkmate.mp3 plays instead of the
  // built-in synth when the "Custom file" option is chosen.
  let customAudioPromise = null;
  function loadCustomAudio() {
    customAudioPromise = customAudioPromise || fetch("/sounds/checkmate.mp3", { method: "HEAD" })
      .then((response) => (response.ok && /audio|mpeg|octet/i.test(response.headers.get("content-type") || "")
        ? new Audio("/sounds/checkmate.mp3") : null))
      .catch(() => null);
    return customAudioPromise;
  }

  function playMateSound(style, custom) {
    if (!custom) return playSound(style);
    loadCustomAudio().then((audioEl) => {
      if (!audioEl) { playSound(style); return; }
      audioEl.currentTime = 0;
      audioEl.volume = 0.9;
      audioEl.play().catch(() => playSound(style));
    });
  }

  function el(tag, className, parent) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (parent) parent.append(node);
    return node;
  }

  function placed(rect, className, parent) {
    const box = el("div", className, parent);
    Object.assign(box.style, {
      left: `${rect.left}px`, top: `${rect.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`,
    });
    return box;
  }

  function cloneOf(pieceEl, rect, parent, className = "mate-piece") {
    const box = placed(rect, className, parent);
    const copy = pieceEl.cloneNode(true);
    copy.style.visibility = "visible"; // the original is hidden while its copy performs
    box.append(copy);
    return box;
  }

  function banner(layer, winner, style) {
    const wrap = el("div", `mate-banner mate-banner-${style}`, layer);
    const word = el("div", "mate-word", wrap);
    word.textContent = style === "malevolent" ? "MALEVOLENT MATE" : "CHECKMATE";
    word.dataset.text = word.textContent;
    const sub = el("div", "mate-sub", wrap);
    sub.textContent = `${winner} wins`;
    return wrap;
  }

  function shake(target, strength, ms) {
    if (!target.animate) return;
    const frames = [];
    for (let i = 0; i <= 12; i += 1) {
      const decay = 1 - i / 12;
      frames.push({
        transform: i === 12 ? "translate(0,0)"
          : `translate(${(Math.random() * 2 - 1) * strength * decay}px, ${(Math.random() * 2 - 1) * strength * decay}px)`,
      });
    }
    target.animate(frames, { duration: ms, easing: "linear" });
  }

  function flash(layer, color, ms) {
    const node = el("div", "mate-flash", layer);
    node.style.background = color;
    node.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: ms, easing: "ease-out", fill: "forwards" });
  }

  // ---- styles -------------------------------------------------------------

  function shatter(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const king = cloneOf(kingEl, kingRect, layer);
    king.animate(
      [{ transform: "translate(0,0)" }, { transform: "translate(-2px,1px)" },
       { transform: "translate(2px,-1px)" }, { transform: "translate(-3px,2px)" },
       { transform: "translate(3px,-2px)" }, { transform: "translate(0,0) scale(1.08)" }],
      { duration: ctx.windup ?? 560, easing: "linear", fill: "forwards" },
    );
    const crack = placed(kingRect, "mate-crack", layer);
    crack.animate([{ opacity: 0 }, { opacity: 0 }, { opacity: 1 }], { duration: ctx.windup ?? 560, fill: "forwards" });
    return new Promise((resolve) => {
      window.setTimeout(() => {
        king.remove();
        crack.remove();
        flash(layer, "#fff", 260);
        shake(boardFrame, 14, 520);
        const cols = 4;
        const rows = 5;
        const cx = kingRect.left + kingRect.width / 2;
        const cy = kingRect.top + kingRect.height / 2;
        for (let r = 0; r < rows; r += 1) {
          for (let c = 0; c < cols; c += 1) {
            const shard = cloneOf(kingEl, kingRect, layer, "mate-piece mate-shard");
            const x0 = (c / cols) * 100;
            const x1 = ((c + 1) / cols) * 100;
            const y0 = (r / rows) * 100;
            const y1 = ((r + 1) / rows) * 100;
            const jitter = () => (Math.random() - 0.5) * 18;
            shard.style.clipPath = `polygon(${x0 + jitter()}% ${y0 + jitter()}%, ${x1 + jitter()}% ${y0 + jitter()}%, ${x1 + jitter()}% ${y1 + jitter()}%, ${x0 + jitter()}% ${y1 + jitter()}%)`;
            const px = kingRect.left + ((x0 + x1) / 200) * kingRect.width;
            const py = kingRect.top + ((y0 + y1) / 200) * kingRect.height;
            const dx = (px - cx) * (3 + Math.random() * 4) + (Math.random() - 0.5) * 80;
            const dy = (py - cy) * (3 + Math.random() * 3) - 60 - Math.random() * 120;
            const spin = (Math.random() - 0.5) * 720;
            shard.animate(
              [{ transform: "translate(0,0) rotate(0)", opacity: 1 },
               { transform: `translate(${dx}px, ${dy}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.45 },
               { transform: `translate(${dx * 1.25}px, ${dy + 420}px) rotate(${spin}deg)`, opacity: 0 }],
              { duration: 1300 + Math.random() * 500, easing: "cubic-bezier(.2,.7,.4,1)", fill: "forwards" },
            );
          }
        }
        resolve();
      }, ctx.windup ?? 560);
    });
  }

  // "Edit" finisher: freeze, three beat-synced zoom punches with colour flashes,
  // then the king shatters on the drop. BPM is set by EDIT_BEAT_MS.
  const EDIT_BEAT_MS = 360;
  function edit(ctx) {
    const { layer, boardFrame } = ctx;
    const colors = ["#ffffff", "#ff2a4d", "#1de9ff"];
    const hold = cloneOf(ctx.kingEl, ctx.kingRect, layer); // keeps the king on screen during the punches
    for (let i = 0; i < 3; i += 1) {
      window.setTimeout(() => {
        flash(layer, colors[i], 220);
        boardFrame.animate(
          [{ transform: "scale(1.45)" }, { transform: `scale(${1.62 + i * 0.1})` }, { transform: "scale(1.45)" }],
          { duration: EDIT_BEAT_MS - 40, easing: "cubic-bezier(.2,.9,.3,1)" },
        );
        shake(boardFrame, 6 + i * 4, 200);
        const ring = placed(ctx.kingRect, "mate-ring", layer);
        ring.animate(
          [{ transform: "scale(.6)", opacity: 0.9 }, { transform: "scale(3.2)", opacity: 0 }],
          { duration: 420, easing: "ease-out", fill: "forwards" },
        );
      }, 560 + i * EDIT_BEAT_MS);
    }
    const dropAt = 560 + 3 * EDIT_BEAT_MS;
    return new Promise((resolve) => {
      window.setTimeout(() => {
        ctx.windup = 220;
        hold.remove();
        shatter(ctx).then(resolve);
      }, dropAt - 220);
    });
  }


  // "Malevolent Mate": a domain-expansion finish. The world goes black and
  // blood red, a shrine rises behind the king, hundreds of cuts rain down
  // (the timing below is shared with malevolentSound), then the king falls
  // apart along the cuts.
  const MAL = { shrine: 250, cutsStart: 1050, cuts: 14, cutGap: 62, end: 2050 };

  function malevolentSound(ctx, now) {
    const master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);
    // Low ominous drone that swells until the end.
    const drone = ctx.createOscillator();
    const droneGain = ctx.createGain();
    drone.type = "sawtooth";
    drone.frequency.setValueAtTime(55, now);
    drone.frequency.exponentialRampToValueAtTime(70, now + 1.1);
    droneGain.gain.setValueAtTime(0.0001, now);
    droneGain.gain.exponentialRampToValueAtTime(0.22, now + 1.0);
    droneGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 260;
    drone.connect(lp).connect(droneGain).connect(master);
    drone.start(now);
    drone.stop(now + 2.3);
    // Shrine rising: a sub boom.
    const rise = ctx.createOscillator();
    const riseGain = ctx.createGain();
    rise.type = "sine";
    rise.frequency.setValueAtTime(90, now + MAL.shrine / 1000);
    rise.frequency.exponentialRampToValueAtTime(30, now + 1.0);
    riseGain.gain.setValueAtTime(0.0001, now + MAL.shrine / 1000);
    riseGain.gain.exponentialRampToValueAtTime(0.9, now + 0.3);
    riseGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.1);
    rise.connect(riseGain).connect(master);
    rise.start(now + MAL.shrine / 1000);
    rise.stop(now + 1.2);
    // Rapid-fire cuts, each a short bright noise tick that rises in pitch.
    for (let i = 0; i < MAL.cuts; i += 1) {
      const at = now + (MAL.cutsStart + i * MAL.cutGap) / 1000;
      const tick = noise(ctx, 0.12);
      const hp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      hp.type = "highpass";
      hp.frequency.value = 3000 + i * 350;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.55, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.1);
      tick.connect(hp).connect(g).connect(master);
      tick.start(at);
    }
    // Final impact when the king splits.
    const hit = (MAL.cutsStart + MAL.cuts * MAL.cutGap + 80) / 1000;
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(110, now + hit);
    boom.frequency.exponentialRampToValueAtTime(28, now + hit + 0.9);
    boomGain.gain.setValueAtTime(0.0001, now + hit);
    boomGain.gain.exponentialRampToValueAtTime(1, now + hit + 0.02);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + hit + 1.2);
    boom.connect(boomGain).connect(master);
    boom.start(now + hit);
    boom.stop(now + hit + 1.3);
    const crack = noise(ctx, 0.8);
    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.0001, now + hit);
    crackGain.gain.exponentialRampToValueAtTime(0.7, now + hit + 0.01);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, now + hit + 0.7);
    crack.connect(crackGain).connect(master);
    crack.start(now + hit);
  }

  // Stylised shrine silhouette: stacked curved roofs on pillars, skull-like
  // gate in the middle. Pure SVG so there are no assets.
  const SHRINE_SVG = `<svg viewBox="0 0 400 420" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs><linearGradient id="mShrine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2a0709"/><stop offset="1" stop-color="#050102"/></linearGradient></defs>
    <g fill="url(#mShrine)" stroke="#ff2a2a" stroke-width="2.5" stroke-linejoin="round">
      <path d="M200 8 C170 50 90 62 20 70 C70 76 120 82 150 100 L250 100 C280 82 330 76 380 70 C310 62 230 50 200 8Z"/>
      <path d="M60 118 C110 126 150 134 170 150 L230 150 C250 134 290 126 340 118 C290 110 250 100 200 100 C150 100 110 110 60 118Z"/>
      <path d="M30 190 C100 196 160 206 180 226 L220 226 C240 206 300 196 370 190 C300 176 250 160 200 160 C150 160 100 176 30 190Z"/>
      <rect x="62" y="226" width="276" height="22"/>
      <rect x="82" y="248" width="26" height="150"/><rect x="292" y="248" width="26" height="150"/>
      <rect x="150" y="248" width="18" height="150"/><rect x="232" y="248" width="18" height="150"/>
      <rect x="40" y="398" width="320" height="16"/>
    </g>
    <g fill="#ff2a2a" opacity=".85">
      <path d="M200 262c-18 0-30 14-30 30 0 10 5 17 11 22v14h38v-14c6-5 11-12 11-22 0-16-12-30-30-30z"/>
      <circle cx="188" cy="292" r="7" fill="#050102"/><circle cx="212" cy="292" r="7" fill="#050102"/>
      <path d="M200 302l-4 10h8z" fill="#050102"/>
    </g></svg>`;

  // Little bone props that pop out of the squares: skull, femur, rib cage.
  const BONES = [
    `<svg viewBox="0 0 100 100"><path fill="#e9dfc9" stroke="#2a0709" stroke-width="4" d="M50 8C26 8 14 26 14 44c0 12 6 20 14 25v15h44V69c8-5 14-13 14-25C86 26 74 8 50 8z"/><circle cx="36" cy="46" r="10" fill="#2a0709"/><circle cx="64" cy="46" r="10" fill="#2a0709"/><path d="M50 56l-6 14h12z" fill="#2a0709"/><path d="M38 84v-10M50 84v-10M62 84v-10" stroke="#2a0709" stroke-width="4"/></svg>`,
    `<svg viewBox="0 0 100 100"><g fill="#e9dfc9" stroke="#2a0709" stroke-width="4" stroke-linejoin="round"><path d="M18 24a9 9 0 1 1 8-12l58 58a9 9 0 1 1 8 12 9 9 0 1 1-12-8L14 28a9 9 0 0 1 4-4z"/><path d="M82 24a9 9 0 1 0-8-12L16 70a9 9 0 1 0-8 12 9 9 0 1 0 12-8l62-46a9 9 0 0 0 0-4z"/></g></svg>`,
    `<svg viewBox="0 0 100 100"><g fill="none" stroke="#e9dfc9" stroke-width="7" stroke-linecap="round"><path d="M50 8v84"/><path d="M50 22C28 22 16 34 14 52M50 22c22 0 34 12 36 30M50 44C32 44 22 54 20 68M50 44c18 0 28 10 30 24M50 66c-12 0-18 6-20 16M50 66c12 0 18 6 20 16"/></g></svg>`,
  ];

  function malevolent(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const cx = kingRect.left + kingRect.width / 2;
    const cy = kingRect.top + kingRect.height / 2;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // The world drains to black and blood red.
    const dark = el("div", "mal-dark", layer);
    dark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, fill: "forwards" });
    const ring = el("div", "mal-expand", layer);
    Object.assign(ring.style, { left: `${cx}px`, top: `${cy}px` });
    ring.animate(
      [{ transform: "translate(-50%,-50%) scale(0)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
      { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
    );
    window.setTimeout(() => shake(boardFrame, 10, 400), MAL.shrine);

    // The shrine rises out of the board right behind the piece that gave mate.
    const matingEl = ctx.matingSquareEl;
    const matingRect = matingEl ? matingEl.getBoundingClientRect() : kingRect;
    const matingPiece = matingEl?.querySelector(".piece");
    const sq = kingRect.width;
    const shrineW = sq * 6.2;
    const mx = matingRect.left + matingRect.width / 2;
    const base = matingRect.top + matingRect.height * 0.92;
    const shrine = el("div", "mal-shrine", layer);
    Object.assign(shrine.style, { left: `${mx - shrineW / 2}px`, top: `${base - shrineW * 0.98}px`, width: `${shrineW}px`, height: `${shrineW}px` });
    shrine.innerHTML = SHRINE_SVG;
    shrine.animate(
      [{ clipPath: "inset(100% 0 0 0)", transform: "translateY(10%)", opacity: 0.4 },
       { clipPath: "inset(0 0 0 0)", transform: "translateY(0)", opacity: 1, offset: 0.55 },
       { clipPath: "inset(0 0 0 0)", transform: "translateY(0) scale(1.02)", opacity: 1 }],
      { duration: MAL.cutsStart + MAL.cuts * MAL.cutGap, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
    );
    // The mating piece stands in front of the shrine.
    let attacker = null;
    if (matingPiece && matingEl !== ctx.kingSquareEl) {
      attacker = cloneOf(matingPiece, matingRect, layer, "mate-piece mal-king");
      matingPiece.style.visibility = "hidden";
      ctx.restore = () => { matingPiece.style.visibility = ""; };
    }

    // Bones erupt out of the board, spreading outward from the shrine.
    const squareEls = Array.from(document.querySelectorAll(".board .square, .board-frame .square"));
    const picks = squareEls
      .map((node) => ({ node, r: node.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.top > -1 && r.bottom < vh + 1)
      .map((item) => ({ ...item, d: Math.hypot(item.r.left + item.r.width / 2 - mx, item.r.top + item.r.height / 2 - base) }))
      .sort(() => Math.random() - 0.5)
      .slice(0, 30)
      .sort((x, y) => x.d - y.d);
    const maxD = Math.max(...picks.map((x) => x.d), 1);
    picks.forEach((pick, idx) => {
      const kind = BONES[idx % BONES.length];
      const bone = el("div", "mal-bone", layer);
      const size = pick.r.width * (0.7 + Math.random() * 0.5);
      Object.assign(bone.style, {
        left: `${pick.r.left + pick.r.width / 2 - size / 2}px`,
        top: `${pick.r.top + pick.r.height / 2 - size / 2}px`,
        width: `${size}px`, height: `${size}px`,
      });
      bone.innerHTML = kind;
      const rot = (Math.random() - 0.5) * 80;
      bone.animate(
        [{ transform: `translateY(40%) rotate(${rot - 30}deg) scale(0)`, opacity: 0 },
         { transform: `translateY(-14%) rotate(${rot}deg) scale(1.15)`, opacity: 1, offset: 0.35 },
         { transform: `translateY(0) rotate(${rot}deg) scale(1)`, opacity: 1 }],
        { duration: 420, delay: 420 + (pick.d / maxD) * 650, easing: "cubic-bezier(.2,.9,.3,1)", fill: "both" },
      );
      window.setTimeout(() => bone.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" }),
        MAL.cutsStart + MAL.cuts * MAL.cutGap + 450);
    });
    // Drifting embers.
    for (let i = 0; i < 26; i += 1) {
      const ember = el("div", "mal-ember", layer);
      const size = 3 + Math.random() * 6;
      Object.assign(ember.style, { left: `${Math.random() * vw}px`, top: `${vh * (0.5 + Math.random() * 0.5)}px`, width: `${size}px`, height: `${size}px` });
      ember.animate(
        [{ transform: "translateY(0)", opacity: 0 }, { opacity: 0.9, offset: 0.3 }, { transform: `translateY(${-vh * (0.3 + Math.random() * 0.4)}px)`, opacity: 0 }],
        { duration: 1600 + Math.random() * 900, delay: Math.random() * 700, fill: "forwards" },
      );
    }

    // The king trembles, held in place.
    const king = cloneOf(kingEl, kingRect, layer, "mate-piece mal-king");
    king.animate(
      [{ transform: "translate(0,0)" }, { transform: "translate(-2px,1px)" }, { transform: "translate(2px,-1px)" }, { transform: "translate(0,0)" }],
      { duration: 120, iterations: 30, easing: "steps(2)" },
    );

    // Rain of cuts: thin white/red slashes of random angle, centred on the king.
    const reach = Math.max(vw, vh) * 1.2;
    for (let i = 0; i < MAL.cuts; i += 1) {
      window.setTimeout(() => {
        const cut = el("div", "mal-cut", layer);
        const angle = (i % 2 ? 1 : -1) * (12 + Math.random() * 70) + (i === MAL.cuts - 1 ? 0 : 0);
        const ox = (Math.random() - 0.5) * kingRect.width * 0.8;
        const oy = (Math.random() - 0.5) * kingRect.height * 0.8;
        Object.assign(cut.style, { left: `${cx + ox - reach / 2}px`, top: `${cy + oy}px`, width: `${reach}px` });
        cut.style.setProperty("--a", `${angle}deg`);
        if (i % 3 === 0) cut.classList.add("mal-cut-red");
        cut.animate(
          [{ opacity: 1, transform: `rotate(${angle}deg) scaleX(0)` }, { opacity: 1, transform: `rotate(${angle}deg) scaleX(1)`, offset: 0.25 }, { opacity: 0, transform: `rotate(${angle}deg) scaleX(1)` }],
          { duration: 300, easing: "ease-out", fill: "forwards" },
        );
        const hit = el("div", "mal-spark", layer);
        Object.assign(hit.style, { left: `${cx + ox}px`, top: `${cy + oy}px` });
        hit.animate([{ transform: "translate(-50%,-50%) scale(.2)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1.6)", opacity: 0 }], { duration: 260, fill: "forwards" });
        shake(boardFrame, 3 + i * 0.5, 120);
        window.setTimeout(() => cut.remove(), 320);
      }, MAL.cutsStart + i * MAL.cutGap);
    }

    // Then the king splits into slices along the cuts.
    const splitAt = MAL.cutsStart + MAL.cuts * MAL.cutGap + 80;
    return new Promise((resolve) => {
      window.setTimeout(() => {
        king.remove();
        attacker?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: 400, fill: "forwards" });
        flash(layer, "#ff2a2a", 260);
        window.setTimeout(() => flash(layer, "#fff", 160), 70);
        shake(boardFrame, 16, 560);
        const slices = [
          ["polygon(0 0, 100% 0, 100% 30%, 0 48%)", -1, -1],
          ["polygon(0 48%, 100% 30%, 100% 62%, 0 78%)", 1, -0.2],
          ["polygon(0 78%, 100% 62%, 100% 100%, 0 100%)", -0.6, 1],
          ["polygon(0 0, 100% 0, 100% 100%, 0 100%)", 0, 0],
        ].slice(0, 3);
        slices.forEach(([clip, dirX, dirY], idx) => {
          const part = cloneOf(kingEl, kingRect, layer, "mate-piece mal-king");
          part.style.clipPath = clip;
          part.animate(
            [{ transform: "translate(0,0) rotate(0)", opacity: 1 },
             { transform: `translate(${dirX * 40}px, ${dirY * 26}px) rotate(${dirX * 7}deg)`, opacity: 1, offset: 0.35 },
             { transform: `translate(${dirX * 90}px, ${dirY * 70 + 120}px) rotate(${dirX * 16}deg)`, opacity: 0 }],
            { duration: 1300 + idx * 150, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" },
          );
        });
        // A big diagonal cleave line across the whole screen on impact.
        const cleave = el("div", "mal-cut mal-cleave", layer);
        Object.assign(cleave.style, { left: `${cx - reach / 2}px`, top: `${cy}px`, width: `${reach}px` });
        cleave.animate(
          [{ opacity: 1, transform: "rotate(-22deg) scaleX(1)" }, { opacity: 0, transform: "rotate(-22deg) scaleX(1.05)" }],
          { duration: 520, easing: "ease-out", fill: "forwards" },
        );
        shrine.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, fill: "forwards" });
        resolve();
      }, splitAt);
    });
  }

  function fall(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const king = cloneOf(kingEl, kingRect, layer);
    king.style.transformOrigin = "50% 92%";
    const side = ctx.kingCol > 3 ? -1 : 1;
    king.animate(
      [{ transform: "rotate(0)" },
       { transform: `rotate(${-6 * side}deg)`, offset: 0.35 },
       { transform: `rotate(${95 * side}deg) translateY(4%)`, offset: 0.62, easing: "cubic-bezier(.5,0,1,.6)" },
       { transform: `rotate(${80 * side}deg) translateY(4%)`, offset: 0.72 },
       { transform: `rotate(${90 * side}deg) translateY(4%)`, offset: 0.8 },
       { transform: `rotate(${90 * side}deg) translateY(4%)`, opacity: 1, offset: 1 }],
      { duration: 1500, fill: "forwards" },
    );
    return new Promise((resolve) => {
      window.setTimeout(() => {
        shake(boardFrame, 10, 420);
        flash(layer, "#ffffff", 180);
        for (let i = 0; i < 14; i += 1) {
          const dust = el("div", "mate-dust", layer);
          const size = 8 + Math.random() * 16;
          dust.style.cssText += `width:${size}px;height:${size}px;left:${kingRect.left + kingRect.width * (0.2 + Math.random() * 0.6)}px;top:${kingRect.top + kingRect.height * 0.9}px;`;
          dust.animate(
            [{ transform: "translate(0,0) scale(.4)", opacity: 0.8 },
             { transform: `translate(${(Math.random() - 0.5) * 140}px, ${-20 - Math.random() * 50}px) scale(1.6)`, opacity: 0 }],
            { duration: 800 + Math.random() * 400, easing: "ease-out", fill: "forwards" },
          );
        }
        resolve();
      }, 1000);
    });
  }

  function glitch(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const red = cloneOf(kingEl, kingRect, layer, "mate-piece mate-ghost-red");
    const cyan = cloneOf(kingEl, kingRect, layer, "mate-piece mate-ghost-cyan");
    const base = cloneOf(kingEl, kingRect, layer);
    const frames = [];
    for (let i = 0; i < 14; i += 1) {
      frames.push({
        transform: `translate(${(Math.random() - 0.5) * 18}px, ${(Math.random() - 0.5) * 6}px) skewX(${(Math.random() - 0.5) * 20}deg)`,
        clipPath: `inset(${Math.random() * 40}% 0 ${Math.random() * 40}% 0)`,
      });
    }
    for (const node of [red, cyan, base]) {
      node.animate(frames, { duration: 700, easing: "steps(1)", fill: "forwards" });
    }
    boardFrame.animate(
      [{ filter: "none" }, { filter: "hue-rotate(90deg) saturate(2) contrast(1.4)" },
       { filter: "invert(1)" }, { filter: "none" },
       { filter: "hue-rotate(-60deg) contrast(1.5)" }, { filter: "none" }],
      { duration: 700, easing: "steps(1)" },
    );
    const scan = el("div", "mate-scanlines", layer);
    scan.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 1 }, { opacity: 0 }], { duration: 1800, fill: "forwards" });
    return new Promise((resolve) => {
      window.setTimeout(() => {
        for (const node of [red, cyan, base]) {
          node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: "forwards" });
        }
        shake(boardFrame, 12, 360);
        resolve();
      }, 700);
    });
  }

  const RUNNERS = { edit, shatter, fall, glitch, malevolent };

  // options: {style, sound, winner, kingSquareEl, moverSquareEl, boardFrame}
  // Resolves when the finisher is done so the caller can show the result.
  function play(options) {
    const style = STYLES.includes(options.style) ? options.style : "edit";
    const kingPiece = options.kingSquareEl?.querySelector(".piece");
    if (reduced() || !kingPiece || !document.body.animate) return Promise.resolve();

    const kingRect = options.kingSquareEl.getBoundingClientRect();
    const frameRect = options.boardFrame.getBoundingClientRect();
    const layer = el("div", `mate-layer mate-${style}`, document.body);
    const vignette = el("div", "mate-vignette", layer);
    vignette.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, fill: "forwards", easing: "ease-out" });

    // Slow push-in on the mated king.
    const originX = kingRect.left + kingRect.width / 2 - frameRect.left;
    const originY = kingRect.top + kingRect.height / 2 - frameRect.top;
    options.boardFrame.style.transformOrigin = `${originX}px ${originY}px`;
    const zoomIn = options.boardFrame.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.45)" }],
      { duration: 560, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" },
    );

    // Hide the real king while its copy performs.
    kingPiece.style.visibility = "hidden";
    if (options.sound) playMateSound(style, options.customSound);

    const col = options.kingCol ?? 4;
    const ctx = { layer, kingRect, kingEl: kingPiece, boardFrame: options.boardFrame, kingCol: col, matingSquareEl: options.matingSquareEl, kingSquareEl: options.kingSquareEl };
    const impact = RUNNERS[style](ctx);

    return impact.then(() => new Promise((resolve) => {
      const bannerEl = banner(layer, options.winner, style);
      bannerEl.animate(
        [{ opacity: 0, transform: "scale(2.6)" }, { opacity: 1, transform: "scale(1)", offset: 0.18 },
         { opacity: 1, transform: "scale(1.04)", offset: 0.9 }, { opacity: 0, transform: "scale(1.1)" }],
        { duration: 1900, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" },
      );
      window.setTimeout(() => {
        const zoomOut = options.boardFrame.animate(
          [{ transform: "scale(1.45)" }, { transform: "scale(1)" }],
          { duration: 500, easing: "ease-in-out", fill: "forwards" },
        );
        zoomOut.finished.then(() => { zoomOut.cancel(); zoomIn.cancel(); }).catch(() => {});
        vignette.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" });
      }, 1500);
      window.setTimeout(() => {
        kingPiece.style.visibility = "";
        ctx.restore?.();
        layer.remove();
        options.boardFrame.style.transformOrigin = "";
        resolve();
      }, 2050);
    }));
  }

  // Brilliant-move moment, modelled on the "alight motion" chess edits:
  // dark desaturated board tilted toward the action, coloured glow squares,
  // an arrow for the move, the piece tumbling across, a white flash on landing,
  // then a giant close-up of the piece with a teal "!!" badge.
  // options: {sound, fromEl, squareEl, kingEl, boardFrame, san}
  function brilliantSound() {
    const ctx = audioContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = 0.4;
    master.connect(ctx.destination);
    const tone = (type, freq, at, length, peak) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(peak, t + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + length);
      osc.connect(gain).connect(master);
      osc.start(t + at);
      osc.stop(t + at + length + 0.05);
    };
    // Ticks on the beat (about 180 BPM), a whoosh into the landing, a boom, then the chime.
    [0.1, 0.43, 0.76].forEach((at) => tone("square", 880, at, 0.07, 0.25));
    const whoosh = noise(ctx, 0.6);
    const filter = ctx.createBiquadFilter();
    const whooshGain = ctx.createGain();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(400, t + 0.9);
    filter.frequency.exponentialRampToValueAtTime(4000, t + 1.4);
    whooshGain.gain.setValueAtTime(0.0001, t + 0.9);
    whooshGain.gain.exponentialRampToValueAtTime(0.7, t + 1.35);
    whooshGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.45);
    whoosh.connect(filter).connect(whooshGain).connect(master);
    whoosh.start(t + 0.9);
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(120, t + 1.38);
    boom.frequency.exponentialRampToValueAtTime(40, t + 2.0);
    boomGain.gain.setValueAtTime(0.0001, t + 1.38);
    boomGain.gain.exponentialRampToValueAtTime(1, t + 1.4);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, t + 2.1);
    boom.connect(boomGain).connect(master);
    boom.start(t + 1.38);
    boom.stop(t + 2.2);
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((freq, i) =>
      tone("triangle", freq, 2.35 + i * 0.06, i === 4 ? 1.1 : 0.25, 0.6));
    tone("square", 330, 2.15, 0.12, 0.3);
    tone("square", 660, 2.3, 0.1, 0.3);
  }

  function glowSquare(parent, rect, color) {
    const box = placed(rect, "brilliant-glow", parent);
    box.style.background = color;
    box.style.boxShadow = `0 0 ${rect.width * 0.5}px ${rect.width * 0.25}px ${color}`;
    return box;
  }

  function badge(parent, rect, text, color) {
    const size = rect.width * 0.46;
    const node = el("div", "brilliant-badge", parent);
    Object.assign(node.style, {
      width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.6}px`,
      left: `${rect.left + rect.width - size * 0.62}px`, top: `${rect.top - size * 0.38}px`,
      background: color,
    });
    node.textContent = text;
    return node;
  }

  // The follow-up to a brilliant move: when the piece takes something, the
  // captured piece is sliced in two by the piece that took it.
  function slash(options) {
    if (reduced() || !options.attackerEl || !options.capturedEl || !document.body.animate) return Promise.resolve();
    if (options.sound) slashSound();
      const layer = el("div", "mate-layer mate-slash", document.body);
      const frame = options.boardFrame;
      const big = el("div", "brilliant-closeup brilliant-closeup-dark", layer);
      const vmin = Math.min(window.innerWidth, window.innerHeight);
      const bigSize = vmin * 0.72;
      const victimRect = { left: window.innerWidth * 0.5 - bigSize * 0.62, top: window.innerHeight * 0.5 - bigSize * 0.5, width: bigSize, height: bigSize };
      const halves = [
        ["polygon(0 0, 100% 0, 100% 34%, 0 66%)", "translate(-3vmin, -9vmin) rotate(-5deg)"],
        ["polygon(0 66%, 100% 34%, 100% 100%, 0 100%)", "translate(3vmin, 9vmin) rotate(4deg)"],
      ].map(([clip, away]) => {
        const half = cloneOf(options.capturedEl, victimRect, big, "mate-piece brilliant-victim");
        half.style.clipPath = clip;
        half.animate(
          [{ transform: "translate(0,0) rotate(0)", opacity: 1, offset: 0 },
           { transform: "translate(0,0) rotate(0)", opacity: 1, offset: 0.33 },
           { transform: away, opacity: 1, offset: 0.62 },
           { transform: `${away} translateY(6vmin)`, opacity: 0, offset: 1 }],
          { duration: 1250, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" },
        );
        return half;
      });
      const attackSize = vmin * 0.5;
      const attacker = cloneOf(options.attackerEl, { left: window.innerWidth * 0.5 + bigSize * 0.1, top: window.innerHeight * 0.5 - attackSize * 0.42, width: attackSize, height: attackSize }, big, "mate-piece brilliant-hero");
      attacker.animate(
        [{ transform: "translate(40vmin, 14vmin) rotate(25deg) scale(.7)", opacity: 0, offset: 0 },
         { transform: "translate(12vmin, 5vmin) rotate(12deg) scale(1)", opacity: 1, offset: 0.14 },
         { transform: "translate(-24vmin, -9vmin) rotate(-8deg) scale(1.08)", opacity: 1, offset: 0.34, easing: "cubic-bezier(.1,.9,.2,1)" },
         { transform: "translate(-22vmin, -8vmin) rotate(-6deg) scale(1.05)", opacity: 1, offset: 0.8 },
         { transform: "translate(-22vmin, -8vmin) rotate(-6deg) scale(1.05)", opacity: 0, offset: 1 }],
        { duration: 1250, fill: "forwards" },
      );
      const beam = el("div", "brilliant-slash", big);
      beam.animate(
        [{ opacity: 0, transform: "rotate(-16.7deg) scaleX(.1)" },
         { opacity: 0, transform: "rotate(-16.7deg) scaleX(.1)", offset: 0.26 },
         { opacity: 1, transform: "rotate(-16.7deg) scaleX(1)", offset: 0.34 },
         { opacity: 0.9, transform: "rotate(-16.7deg) scaleX(1.05)", offset: 0.5 },
         { opacity: 0, transform: "rotate(-16.7deg) scaleX(1.1)" }],
        { duration: 1250, easing: "ease-out", fill: "forwards" },
      );
      big.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }],
        { duration: 1250, fill: "forwards" });
      window.setTimeout(() => { flash(layer, "#ffffff", 220); shake(frame, 8, 260); }, 1250 * 0.34);
      return new Promise((resolve) => window.setTimeout(() => { layer.remove(); resolve(); }, 1320));
  }

  function slashSound() {
    const ctx = audioContext();
    if (!ctx) return;
    const t = ctx.currentTime + 0.35;
    const cut = noise(ctx, 0.4);
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    filter.type = "highpass";
    filter.frequency.setValueAtTime(2000, t);
    filter.frequency.exponentialRampToValueAtTime(9000, t + 0.2);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.8, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    cut.connect(filter).connect(gain).connect(ctx.destination);
    cut.start(t);
  }

  function brilliant(options) {
    const pieceEl = options.squareEl?.querySelector(".piece");
    if (reduced() || !pieceEl || !options.fromEl || !document.body.animate) return Promise.resolve();
    const to = options.squareEl.getBoundingClientRect();
    const from = options.fromEl.getBoundingClientRect();
    const targets = (options.targetEls || []).map((node) => node.getBoundingClientRect());
    const cx = to.left + to.width / 2;
    const cy = to.top + to.height / 2;
    const frame = options.boardFrame;
    const DURATION = 3500;
    const layer = el("div", "mate-layer mate-brilliant", document.body);
    const dim = el("div", "brilliant-dim", layer);
    dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, fill: "forwards" });
    const stage = el("div", "brilliant-stage", layer);
    stage.style.transformOrigin = `${cx}px ${cy}px`;
    frame.style.transformOrigin = `${cx - frame.getBoundingClientRect().left}px ${cy - frame.getBoundingClientRect().top}px`;

    // The board and every overlay share one camera so they stay aligned.
    const at = (ms) => ms / DURATION;
    const camera = [
      { offset: 0, transform: "scale(1) rotate(0deg)", filter: "none" },
      { offset: at(350), transform: "scale(1.22) rotate(-6deg)", filter: "grayscale(1) brightness(.62)" },
      { offset: at(1330), transform: "scale(1.3) rotate(-7deg)", filter: "grayscale(1) brightness(.62)" },
      { offset: at(1370), transform: "scale(1.62) rotate(-3deg)", filter: "grayscale(1) brightness(1.4)" },
      { offset: at(1750), transform: "scale(1.16) rotate(-5deg)", filter: "grayscale(1) brightness(.62)" },
      { offset: at(2900), transform: "scale(1.1) rotate(-4deg)", filter: "grayscale(1) brightness(.62)" },
      { offset: 1, transform: "scale(1) rotate(0deg)", filter: "none" },
    ];
    const timing = { duration: DURATION, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" };
    const cameraFrame = frame.animate(camera, timing);
    const cameraStage = stage.animate(camera.map(({ filter, ...rest }) => rest), timing);

    pieceEl.style.visibility = "hidden";
    const originGlow = glowSquare(stage, from, "#2fbf4a");
    originGlow.animate([{ opacity: 0 }, { opacity: 0.9 }, { opacity: 0.9 }, { opacity: 0 }],
      { duration: 1400, fill: "forwards" });
    // Whatever the move achieves (a fork, a check, a threat) glows red with a
    // curved arrow from the landing square, revealed after the piece lands.
    const reveal = [{ opacity: 0 }, { opacity: 0, offset: at(1450) }, { opacity: 0.95, offset: at(1650) }, { opacity: 0.95 }];
    targets.forEach((rect) => {
      glowSquare(stage, rect, "#ff2a2a").animate(reveal, { duration: DURATION, fill: "forwards" });
    });
    const curves = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    curves.setAttribute("class", "brilliant-arrow brilliant-curves");
    curves.setAttribute("width", String(window.innerWidth));
    curves.setAttribute("height", String(window.innerHeight));
    targets.forEach((rect) => {
      const tx = rect.left + rect.width / 2;
      const ty = rect.top + rect.height / 2;
      const mx = (cx + tx) / 2;
      const my = (cy + ty) / 2;
      const length = Math.hypot(tx - cx, ty - cy) || 1;
      const bend = Math.min(90, length * 0.35);
      const qx = mx + ((cy - ty) / length) * bend;
      const qy = my - ((cx - tx) / length) * bend - bend * 0.4;
      const angle = Math.atan2(ty - qy, tx - qx);
      const endX = tx - Math.cos(angle) * rect.width * 0.36;
      const endY = ty - Math.sin(angle) * rect.width * 0.36;
      const startX = cx + ((qx - cx) / (Math.hypot(qx - cx, qy - cy) || 1)) * to.width * 0.3;
      const startY = cy + ((qy - cy) / (Math.hypot(qx - cx, qy - cy) || 1)) * to.width * 0.3;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", `M ${startX} ${startY} Q ${qx} ${qy} ${endX - Math.cos(angle) * 16} ${endY - Math.sin(angle) * 16}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "#ff1f1f");
      path.setAttribute("stroke-width", String(to.width * 0.13));
      path.setAttribute("stroke-linecap", "round");
      const hw2 = to.width * 0.24;
      const tri = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
      tri.setAttribute("fill", "#ff1f1f");
      tri.setAttribute("points", `${endX},${endY} ${endX - Math.cos(angle) * 34 - Math.sin(angle) * hw2},${endY - Math.sin(angle) * 34 + Math.cos(angle) * hw2} ${endX - Math.cos(angle) * 34 + Math.sin(angle) * hw2},${endY - Math.sin(angle) * 34 - Math.cos(angle) * hw2}`);
      curves.append(path, tri);
    });
    stage.append(curves);
    curves.animate(reveal, { duration: DURATION, fill: "forwards" });

    // Move arrow draws from the origin square to the destination.
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "brilliant-arrow");
    svg.setAttribute("width", String(window.innerWidth));
    svg.setAttribute("height", String(window.innerHeight));
    const x1 = from.left + from.width / 2;
    const y1 = from.top + from.height / 2;
    const dx = cx - x1;
    const dy = cy - y1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const tipX = cx - ux * to.width * 0.3;
    const tipY = cy - uy * to.width * 0.3;
    const shaft = document.createElementNS("http://www.w3.org/2000/svg", "line");
    for (const [k, v] of Object.entries({ x1, y1, x2: tipX - ux * 22, y2: tipY - uy * 22, "stroke-width": to.width * 0.16, "stroke-linecap": "butt" })) {
      shaft.setAttribute(k, String(v));
    }
    const head = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    const nx = -uy;
    const ny = ux;
    const hw = to.width * 0.3;
    head.setAttribute("points", `${tipX},${tipY} ${tipX - ux * 40 + nx * hw},${tipY - uy * 40 + ny * hw} ${tipX - ux * 40 - nx * hw},${tipY - uy * 40 - ny * hw}`);
    svg.append(shaft, head);
    stage.append(svg);
    svg.animate([{ opacity: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.16 }, { opacity: 1, offset: 0.42 }, { opacity: 0 }],
      { duration: 1500, fill: "forwards" });

    // The piece tumbles from its origin to the destination.
    const hero = cloneOf(pieceEl, to, stage, "mate-piece brilliant-hero");
    const travelX = x1 - cx;
    const travelY = y1 - cy;
    hero.animate(
      [{ transform: `translate(${travelX}px, ${travelY}px) rotate(0deg) scale(1)`, offset: 0 },
       { transform: `translate(${travelX}px, ${travelY}px) rotate(0deg) scale(1.15)`, offset: at(750) },
       { transform: `translate(${travelX * 0.5}px, ${travelY * 0.5 - 40}px) rotate(300deg) scale(1.5)`, offset: at(1100), easing: "cubic-bezier(.6,0,1,.7)" },
       { transform: "translate(0,0) rotate(720deg) scale(1.2)", offset: at(1350) },
       { transform: "translate(0,0) rotate(720deg) scale(1.05)", offset: at(1500) },
       { transform: "translate(0,0) rotate(720deg) scale(1)", offset: 1 }],
      { duration: DURATION, fill: "forwards" },
    );
    for (let i = 0; i < 5; i += 1) {
      const streak = el("div", "brilliant-streak", stage);
      Object.assign(streak.style, {
        left: `${(x1 + cx) / 2 - 90 + (Math.random() - 0.5) * 80}px`,
        top: `${(y1 + cy) / 2 - 6 + (Math.random() - 0.5) * 70}px`,
        transform: `rotate(${Math.atan2(dy, dx) * 180 / Math.PI}deg)`,
      });
      streak.animate([{ opacity: 0 }, { opacity: 0, offset: at(950) }, { opacity: 0.9, offset: at(1150) }, { opacity: 0 }],
        { duration: 1400, fill: "forwards" });
    }
    if (options.sound) brilliantSound();

    window.setTimeout(() => {
      flash(layer, "#fff", 360);
      shake(frame, 12, 380);
      const land = glowSquare(stage, to, "#18d8e0");
      land.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 0.85 }],
        { duration: 1500, fill: "forwards" });
      const mark = badge(stage, to, "!!", "#18b8b8");
      mark.animate([{ transform: "scale(0)" }, { transform: "scale(1.5)", offset: 0.5 }, { transform: "scale(1)" }],
        { duration: 400, easing: "cubic-bezier(.2,.9,.3,1)", fill: "forwards" });
      for (let i = 0; i < 16; i += 1) {
        const star = el("div", "brilliant-star", stage);
        const size = 8 + Math.random() * 14;
        star.style.cssText += `width:${size}px;height:${size}px;left:${cx}px;top:${cy}px;`;
        const angle = (i / 16) * Math.PI * 2;
        const dist = 60 + Math.random() * 120;
        star.animate(
          [{ transform: "translate(-50%,-50%) scale(.2)", opacity: 1 },
           { transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist}px)) scale(1.2) rotate(180deg)`, opacity: 0 }],
          { duration: 800 + Math.random() * 400, easing: "cubic-bezier(.1,.7,.3,1)", fill: "forwards" },
        );
      }
    }, 1350);

    // Red then white flash on the beat, straight into the close-up.
    window.setTimeout(() => flash(layer, "#e00000", 170), 2150);
    window.setTimeout(() => flash(layer, "#ffffff", 260), 2300);

    // Giant close-up of the piece on a teal flash, like the edit's punch-in.
    window.setTimeout(() => {
      const big = el("div", "brilliant-closeup", layer);
      const size = Math.min(window.innerWidth, window.innerHeight) * 0.95;
      const box = placed({ left: (window.innerWidth - size) / 2, top: (window.innerHeight - size) / 2, width: size, height: size }, "mate-piece brilliant-hero", big);
      const copy = pieceEl.cloneNode(true);
      copy.style.visibility = "visible";
      box.append(copy);
      const mark = el("div", "brilliant-badge brilliant-badge-big", big);
      mark.textContent = "!!";
      big.animate([{ opacity: 0, transform: "scale(1.5)" }, { opacity: 1, transform: "scale(1)", offset: 0.15 }, { opacity: 1, transform: "scale(1.04)", offset: 0.8 }, { opacity: 0, transform: "scale(1.1)" }],
        { duration: 650, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" });
      window.setTimeout(() => big.remove(), 700);
    }, 2350);

    return new Promise((resolve) => {
      window.setTimeout(() => {
        dim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" });
      }, DURATION - 450);
      window.setTimeout(() => {
        cameraFrame.cancel();
        cameraStage.cancel();
        pieceEl.style.visibility = "";
        layer.remove();
        frame.style.transformOrigin = "";
        resolve();
      }, DURATION + 40);
    });
  }

  window.ChessMate = { play, brilliant, slash, STYLES };
})();
