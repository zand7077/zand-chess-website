// Checkmate finishers: a short cinematic when the game ends in mate.
// Styles: "shatter" (king breaks into shards), "fall" (king topples over),
// "glitch" (RGB-split glitch-out). Everything is drawn in a temporary overlay,
// so the real board is never modified.
(function () {
  const STYLES = ["edit", "shatter", "fall", "glitch", "malevolent", "hollow", "hollow-fired", "titan", "slayer", "revenant"];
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
    if (style === "titan") { titanSound(ctx, now); return; }
    if (style === "slayer") { slayerSound(ctx, now); return; }
    if (style === "revenant") { revenantSound(ctx, now); return; }
    if (style === "hollow" || style === "hollow-fired") { hollowSound(ctx, now, style === "hollow-fired"); return; }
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

  // Phones and low-core devices get a lighter version: fewer streaks, no noise field,
  // and no blur / blend / drop-shadow filters (those are what make mobile GPUs stutter).
  // Only real phones/tablets get the light version. Laptops and desktops (even touch ones,
  // or ones with few cores or a small window) always get the full effect.
  const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|CriOS|FxiOS/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const LITE = MOBILE_UA;

  // Scale particle counts down on phones.
  const LITE_N = (n) => (LITE ? Math.max(4, Math.ceil(n * 0.55)) : n);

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
    word.textContent = style === "malevolent" ? "MALEVOLENT MATE" : style === "hollow" || style === "hollow-fired" ? "HOLLOW MATE" : style === "titan" ? "TITAN MATE" : style === "slayer" ? "SLAYER MATE" : style === "revenant" ? "REVENANT MATE" : "CHECKMATE";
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
          [{ filter: "brightness(1)" }, { filter: `brightness(${1.5 + i * 0.12})` }, { filter: "brightness(1)" }],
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
  const MAL = { shrine: 250, cutsStart: 1150, cuts: 24, cutGap: 42, end: 2250 };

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

  // Stylised shrine: three curved roofs hung with bone teeth, a skull gate,
  // and a mound of skulls at its feet. Pure SVG so there are no assets.
  const teeth = (x0, x1, y, n, h) => {
    let d = "";
    const w = (x1 - x0) / n;
    for (let i = 0; i < n; i += 1) d += `M${x0 + i * w} ${y}l${w / 2} ${h}l${w / 2} ${-h}z`;
    return d;
  };
  const SHRINE_SVG = `<svg viewBox="0 0 400 440" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="mShrine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a080b"/><stop offset="1" stop-color="#060102"/></linearGradient>
      <radialGradient id="mGate" cx="50%" cy="55%" r="60%"><stop offset="0" stop-color="#ff5a3a"/><stop offset=".6" stop-color="#c3141c"/><stop offset="1" stop-color="#4a0508"/></radialGradient>
    </defs>
    <g fill="url(#mShrine)" stroke="#ff3a2a" stroke-width="2.5" stroke-linejoin="round">
      <path d="M200 2C182 34 140 52 62 58c38 6 84 12 94 34h88c10-22 56-28 94-34C260 52 218 34 200 2z"/>
      <path d="M40 110c60 4 112 10 134 34h52c22-24 74-30 134-34-52-8-100-22-160-22S92 102 40 110z"/>
      <path d="M14 196c80 4 144 14 166 40h40c22-26 86-36 166-40-70-14-120-38-186-38S84 182 14 196z"/>
      <rect x="56" y="236" width="288" height="20"/>
      <rect x="76" y="256" width="24" height="132"/><rect x="300" y="256" width="24" height="132"/>
      <rect x="140" y="256" width="16" height="132"/><rect x="244" y="256" width="16" height="132"/>
      <rect x="40" y="388" width="320" height="14"/>
    </g>
    <g fill="#e9dfc9" stroke="#2a0709" stroke-width="1.5">
      <path d="${teeth(66, 334, 92, 14, 16)}"/><path d="${teeth(30, 370, 144, 17, 14)}"/><path d="${teeth(24, 376, 236, 20, 12)}"/>
    </g>
    <g>
      <path fill="url(#mGate)" d="M200 258c-26 0-44 20-44 44 0 14 8 25 18 32v54h52v-54c10-7 18-18 18-32 0-24-18-44-44-44z"/>
      <circle cx="184" cy="304" r="11" fill="#060102"/><circle cx="216" cy="304" r="11" fill="#060102"/>
      <path d="M200 314l-6 16h12z" fill="#060102"/>
      <path d="M180 346v14M190 346v14M200 346v14M210 346v14M220 346v14" stroke="#060102" stroke-width="3"/>
    </g>
    <g fill="#e9dfc9" stroke="#2a0709" stroke-width="2">
      ${[[70,414,16],[110,418,13],[150,412,17],[200,416,18],[250,412,17],[290,418,13],[330,414,16],[30,420,11],[370,420,11]].map(([x, y, r]) => `<g><ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 0.9}"/><circle cx="${x - r * 0.35}" cy="${y - 1}" r="${r * 0.24}" fill="#2a0709" stroke="none"/><circle cx="${x + r * 0.35}" cy="${y - 1}" r="${r * 0.24}" fill="#2a0709" stroke="none"/></g>`).join("")}
    </g></svg>`;

  function malevolent(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const cx = kingRect.left + kingRect.width / 2;
    const cy = kingRect.top + kingRect.height / 2;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const reach = Math.max(vw, vh) * 1.2;

    // The world drains to black and blood red; a huge red sun hangs behind it all.
    const dark = el("div", "mal-dark", layer);
    dark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "forwards" });
    const sunSize = Math.min(vw, vh) * 1.1;
    const sun = el("div", "mal-sun", layer);
    Object.assign(sun.style, { left: `${cx - sunSize / 2}px`, top: `${cy - sunSize * 0.62}px`, width: `${sunSize}px`, height: `${sunSize}px` });
    sun.animate([{ opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "scale(1)" }], { duration: 900, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
    const rays = el("div", "mal-rays", layer);
    Object.assign(rays.style, { left: `${cx - reach / 2}px`, top: `${cy - sunSize * 0.62 + sunSize / 2 - reach / 2}px`, width: `${reach}px`, height: `${reach}px` });
    rays.animate([{ opacity: 0, transform: "rotate(0deg)" }, { opacity: 0.55, offset: 0.2 }, { opacity: 0.55, transform: "rotate(40deg)" }], { duration: 3000, fill: "forwards" });

    // Domain expansion: red shockwave rings and the kanji slammed on screen.
    [0, 140].forEach((delay) => {
      const ring = el("div", "mal-expand", layer);
      Object.assign(ring.style, { left: `${cx}px`, top: `${cy}px` });
      ring.animate(
        [{ transform: "translate(-50%,-50%) scale(0)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
        { duration: 750, delay, easing: "cubic-bezier(.2,.8,.2,1)", fill: "both" },
      );
    });
    const kanjiL = el("div", "mal-kanji", layer);
    kanjiL.textContent = "領域展開";
    kanjiL.animate(
      [{ opacity: 0, transform: "translate(-50%,-50%) scale(2.4)" }, { opacity: 1, transform: "translate(-50%,-50%) scale(1)", offset: 0.14 },
       { opacity: 1, transform: "translate(-50%,-50%) scale(1.06)", offset: 0.7 }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.2)" }],
      { duration: 1000, delay: 60, easing: "cubic-bezier(.2,.9,.2,1)", fill: "both" },
    );
    const kanjiR = el("div", "mal-kanji-v", layer);
    kanjiR.textContent = "伏魔御廚子";
    kanjiR.animate([{ opacity: 0, transform: "translateY(-30px)" }, { opacity: 0.9, transform: "translateY(0)", offset: 0.25 }, { opacity: 0.9, offset: 0.85 }, { opacity: 0 }],
      { duration: 1800, delay: 900, fill: "both" });
    window.setTimeout(() => shake(boardFrame, 12, 450), MAL.shrine);

    // Shrine rises from the ground, with a pool of glowing mist at its base.
    const shrineSize = Math.min(vw, vh) * 1.0;
    const shrine = el("div", "mal-shrine", layer);
    Object.assign(shrine.style, { left: `${cx - shrineSize / 2}px`, top: `${cy - shrineSize * 0.66}px`, width: `${shrineSize}px`, height: `${shrineSize}px` });
    shrine.innerHTML = SHRINE_SVG;
    shrine.animate(
      [{ clipPath: "inset(100% 0 0 0)", transform: "translateY(14%) scale(.9)", opacity: 0.3 },
       { clipPath: "inset(0 0 0 0)", transform: "translateY(0) scale(1)", opacity: 1, offset: 0.55 },
       { clipPath: "inset(0 0 0 0)", transform: "translateY(0) scale(1.04)", opacity: 1 }],
      { duration: MAL.cutsStart + MAL.cuts * MAL.cutGap, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
    );
    const groundY = cy - shrineSize * 0.66 + shrineSize * 0.98;
    const mist = el("div", "mal-mist", layer);
    Object.assign(mist.style, { left: "0", width: `${vw}px`, top: `${groundY - shrineSize * 0.12}px`, height: `${shrineSize * 0.4}px` });
    mist.animate([{ opacity: 0 }, { opacity: 1, offset: 0.4 }, { opacity: 1 }], { duration: 1400, fill: "forwards" });
    // Blood ripples on the ground.
    for (let i = 0; i < 4; i += 1) {
      const ripple = el("div", "mal-ripple", layer);
      Object.assign(ripple.style, { left: `${cx}px`, top: `${groundY - shrineSize * 0.02}px` });
      ripple.animate(
        [{ transform: "translate(-50%,-50%) scale(.1)", opacity: 0.9 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
        { duration: 1400, delay: 300 + i * 420, easing: "ease-out", iterations: 2, fill: "both" },
      );
    }
    // Bone spikes thrust up from the bottom edge like a jaw.
    const spikeCount = Math.ceil(vw / 46);
    for (let i = 0; i < spikeCount; i += 1) {
      const spike = el("div", "mal-spike", layer);
      const h = 60 + Math.random() * 150;
      Object.assign(spike.style, { left: `${(i / spikeCount) * vw}px`, width: `${vw / spikeCount + 4}px`, height: `${h}px` });
      spike.animate(
        [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }],
        { duration: 380, delay: 350 + Math.abs(i - spikeCount / 2) * 18 + Math.random() * 120, easing: "cubic-bezier(.2,.9,.3,1.2)", fill: "both" },
      );
      window.setTimeout(() => spike.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" }), MAL.cutsStart + MAL.cuts * MAL.cutGap + 450);
    }
    // Embers and falling ash.
    for (let i = 0; i < 44; i += 1) {
      const ember = el("div", "mal-ember", layer);
      const size = 2 + Math.random() * 6;
      Object.assign(ember.style, { left: `${Math.random() * vw}px`, top: `${vh * (0.45 + Math.random() * 0.55)}px`, width: `${size}px`, height: `${size}px` });
      ember.animate(
        [{ transform: "translate(0,0)", opacity: 0 }, { opacity: 0.95, offset: 0.3 }, { transform: `translate(${(Math.random() - 0.5) * 120}px, ${-vh * (0.35 + Math.random() * 0.5)}px)`, opacity: 0 }],
        { duration: 1600 + Math.random() * 1200, delay: Math.random() * 900, fill: "forwards" },
      );
    }

    // The king trembles, held in place, red-lit from below.
    const king = cloneOf(kingEl, kingRect, layer, "mate-piece mal-king");
    king.animate(
      [{ transform: "translate(0,0)" }, { transform: "translate(-2px,1px)" }, { transform: "translate(2px,-1px)" }, { transform: "translate(0,0)" }],
      { duration: 100, iterations: 40, easing: "steps(2)" },
    );

    // Rain of cuts: crisp slashes at random angles, each leaving a glowing
    // gash on the king and a spark burst, with the screen jolting.
    for (let i = 0; i < MAL.cuts; i += 1) {
      window.setTimeout(() => {
        const cut = el("div", "mal-cut", layer);
        const angle = (i % 2 ? 1 : -1) * (10 + Math.random() * 75);
        const ox = (Math.random() - 0.5) * kingRect.width * 0.9;
        const oy = (Math.random() - 0.5) * kingRect.height * 0.9;
        const thick = 2 + Math.random() * 4;
        Object.assign(cut.style, { left: `${cx + ox - reach / 2}px`, top: `${cy + oy}px`, width: `${reach}px`, height: `${thick}px` });
        if (i % 3 === 0) cut.classList.add("mal-cut-red");
        cut.animate(
          [{ opacity: 1, transform: `rotate(${angle}deg) scaleX(0)` }, { opacity: 1, transform: `rotate(${angle}deg) scaleX(1)`, offset: 0.2 }, { opacity: 0, transform: `rotate(${angle}deg) scaleX(1)` }],
          { duration: 260, easing: "ease-out", fill: "forwards" },
        );
        const hit = el("div", "mal-spark", layer);
        Object.assign(hit.style, { left: `${cx + ox}px`, top: `${cy + oy}px` });
        hit.animate([{ transform: "translate(-50%,-50%) scale(.2)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1.8)", opacity: 0 }], { duration: 240, fill: "forwards" });
        if (i % 4 === 3) {
          const tint = el("div", "mate-flash", layer);
          tint.style.background = "#ff2a2a";
          tint.animate([{ opacity: 0.28 }, { opacity: 0 }], { duration: 120, fill: "forwards" });
          window.setTimeout(() => tint.remove(), 140);
        }
        shake(boardFrame, 3 + i * 0.4, 110);
        window.setTimeout(() => { cut.remove(); hit.remove(); }, 300);
      }, MAL.cutsStart + i * MAL.cutGap);
    }

    // Then the king splits into slices along the cuts.
    const splitAt = MAL.cutsStart + MAL.cuts * MAL.cutGap + 80;
    return new Promise((resolve) => {
      window.setTimeout(() => {
        king.remove();
        flash(layer, "#ff2a2a", 300);
        window.setTimeout(() => flash(layer, "#fff", 180), 70);
        shake(boardFrame, 18, 600);
        const slices = [
          ["polygon(0 0, 100% 0, 100% 30%, 0 48%)", -1, -1],
          ["polygon(0 48%, 100% 30%, 100% 62%, 0 78%)", 1, -0.2],
          ["polygon(0 78%, 100% 62%, 100% 100%, 0 100%)", -0.6, 1],
        ];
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
        const cleave = el("div", "mal-cut mal-cleave", layer);
        Object.assign(cleave.style, { left: `${cx - reach / 2}px`, top: `${cy}px`, width: `${reach}px` });
        cleave.animate(
          [{ opacity: 1, transform: "rotate(-22deg) scaleX(0)" }, { opacity: 1, transform: "rotate(-22deg) scaleX(1)", offset: 0.15 }, { opacity: 0, transform: "rotate(-22deg) scaleX(1.05)" }],
          { duration: 600, easing: "ease-out", fill: "forwards" },
        );
        shrine.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 800, fill: "forwards" });
        [sun, rays, mist].forEach((node) => node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 800, fill: "forwards" }));
        resolve();
      }, splitAt);
    });
  }


  // "Hollow Mate": the honored-one moment. A calm blue cosmos, the line
  // spoken over it, a blue and a red orb drawn toward each other, merging
  // into a purple sphere that fires a beam through the king and erases it.
  // INTRO is the opening: white flash, ink burst, purple speed-line tunnel.
  const INTRO = 3000;
  const HOL = { orbs: INTRO + 300, merge: INTRO + 2700, fire: INTRO + 3150, end: INTRO + 4000 };

  function hollowSound(ctx, now, fired) {
    const master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);
    // Two tones, one for each orb, gliding toward each other until they meet.
    [[220, 330], [330, 330]].forEach(([from, to], idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx ? "sawtooth" : "sine";
      osc.frequency.setValueAtTime(from * (idx ? 1.5 : 1), now + HOL.orbs / 1000);
      osc.frequency.exponentialRampToValueAtTime(to, now + HOL.merge / 1000);
      gain.gain.setValueAtTime(0.0001, now + HOL.orbs / 1000);
      gain.gain.exponentialRampToValueAtTime(0.16, now + HOL.merge / 1000);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + HOL.fire / 1000);
      osc.connect(gain).connect(master);
      osc.start(now + HOL.orbs / 1000);
      osc.stop(now + HOL.fire / 1000 + 0.1);
    });
    // Energy crackle as the two orbs spiral around each other.
    const crackle = noise(ctx, (HOL.merge - HOL.orbs) / 1000);
    const crackleFilter = ctx.createBiquadFilter();
    const crackleGain = ctx.createGain();
    crackleFilter.type = "highpass";
    crackleFilter.frequency.value = 4500;
    crackleGain.gain.setValueAtTime(0.0001, now + HOL.orbs / 1000);
    crackleGain.gain.exponentialRampToValueAtTime(0.35, now + HOL.merge / 1000);
    crackle.connect(crackleFilter).connect(crackleGain).connect(master);
    crackle.start(now + HOL.orbs / 1000);
    // Merge: a deep thump and rising whine while the purple charges.
    const merge = HOL.merge / 1000;
    const thump = ctx.createOscillator();
    const thumpGain = ctx.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(100, now + merge);
    thump.frequency.exponentialRampToValueAtTime(40, now + merge + 0.5);
    thumpGain.gain.setValueAtTime(0.0001, now + merge);
    thumpGain.gain.exponentialRampToValueAtTime(0.9, now + merge + 0.02);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + merge + 0.7);
    thump.connect(thumpGain).connect(master);
    thump.start(now + merge);
    thump.stop(now + merge + 0.8);
    const whine = ctx.createOscillator();
    const whineGain = ctx.createGain();
    whine.type = "triangle";
    whine.frequency.setValueAtTime(300, now + merge);
    whine.frequency.exponentialRampToValueAtTime(2400, now + HOL.fire / 1000);
    whineGain.gain.setValueAtTime(0.0001, now + merge);
    whineGain.gain.exponentialRampToValueAtTime(0.14, now + HOL.fire / 1000 - 0.02);
    whineGain.gain.exponentialRampToValueAtTime(0.0001, now + HOL.fire / 1000);
    whine.connect(whineGain).connect(master);
    whine.start(now + merge);
    whine.stop(now + HOL.fire / 1000 + 0.05);
    // Fire: a huge low boom plus a long rushing roar.
    const fire = HOL.fire / 1000 + (fired ? 0.24 : 0);
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(90, now + fire);
    boom.frequency.exponentialRampToValueAtTime(24, now + fire + 1.2);
    boomGain.gain.setValueAtTime(0.0001, now + fire);
    boomGain.gain.exponentialRampToValueAtTime(1, now + fire + 0.02);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + fire + 1.5);
    boom.connect(boomGain).connect(master);
    boom.start(now + fire);
    boom.stop(now + fire + 1.6);
    const roar = noise(ctx, 1.4);
    const roarFilter = ctx.createBiquadFilter();
    const roarGain = ctx.createGain();
    roarFilter.type = "bandpass";
    roarFilter.frequency.setValueAtTime(3000, now + fire);
    roarFilter.frequency.exponentialRampToValueAtTime(300, now + fire + 1.2);
    roarGain.gain.setValueAtTime(0.0001, now + fire);
    roarGain.gain.exponentialRampToValueAtTime(0.9, now + fire + 0.03);
    roarGain.gain.exponentialRampToValueAtTime(0.0001, now + fire + 1.3);
    roar.connect(roarFilter).connect(roarGain).connect(master);
    roar.start(now + fire);
  }

  // Organic ink-splat silhouette: a wobbly blob with a few flicked edges.
  function inkBlobSvg(color, spikes = 30) {
    const n = Math.max(60, spikes * 3);
    const waves = Array.from({ length: 6 }, (_, k) => ({ k: k + 3, a: (0.1 / (1 + k * 0.35)) * (0.6 + Math.random()), p: Math.random() * 6.28 }));
    let pts = "";
    for (let i = 0; i < n; i += 1) {
      const ang = (i / n) * Math.PI * 2;
      let r = 0.62;
      waves.forEach((w) => { r += w.a * Math.sin(w.k * ang + w.p); });
      if (Math.random() < 0.09) r += 0.16 + Math.random() * 0.14; // flicked drip
      r = Math.min(r, 0.98);
      pts += `${(50 + 50 * r * Math.cos(ang)).toFixed(1)},${(50 + 50 * r * Math.sin(ang)).toFixed(1)} `;
    }
    return `<svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true"><polygon points="${pts}" fill="${color}" stroke="${color}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  }

  // A single, continuous tunnel of speed lines: every line streams outward
  // forever on its own clock, so nothing ever "pops" in as a new frame.
  function streamLines(container, cx, cy, sq, reach, count, palette) {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.random() * 360).toFixed(1);
      const len = reach * (0.25 + Math.random() * 0.5);
      const line = el("div", "hol-streak", container);
      const color = palette[Math.floor(Math.random() * palette.length)];
      Object.assign(line.style, { left: `${cx}px`, top: `${cy}px`, width: `${len}px`, height: `${(0.8 + Math.random() * 2.8).toFixed(1)}px`, background: `linear-gradient(90deg, #0000, ${color} 70%, #fff)`, boxShadow: `0 0 8px ${color}` });
      line.animate(
        [{ transform: `rotate(${ang}deg) translateX(${sq * 0.7}px) scaleX(.15)`, opacity: 0 },
         { transform: `rotate(${ang}deg) translateX(${reach * 0.3}px) scaleX(.7)`, opacity: 1, offset: 0.35 },
         { transform: `rotate(${ang}deg) translateX(${reach}px) scaleX(1)`, opacity: 0.9 }],
        { duration: 520 + Math.random() * 520, delay: -Math.random() * 1000, iterations: Infinity, easing: "cubic-bezier(.45,0,.9,.6)" },
      );
    }
  }

  // Hand sign in three stop-motion poses (fingers apart, together, crossed), drawn in
  // white line art with cel shading. Every finger is built from a centre curve with a
  // tapering width, so it gets real joints, a nail and a rounded tip.
  const INK = "#0b0910";
  function bezier(c, t) {
    const u = 1 - t;
    return [0, 1].map((k) => u * u * u * c[0][k] + 3 * u * u * t * c[1][k] + 3 * u * t * t * c[2][k] + t * t * t * c[3][k]);
  }
  function fingerParts(ctrl, w0, w1, steps = 22) {
    const pts = [];
    const normals = [];
    const widths = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const [x, y] = bezier(ctrl, t);
      const [x2, y2] = bezier(ctrl, Math.min(1, t + 0.01));
      const [x1, y1] = bezier(ctrl, Math.max(0, t - 0.01));
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      pts.push([x, y]);
      normals.push([-(y2 - y1) / len, (x2 - x1) / len]);
      // Slightly swollen at the knuckles, narrowing to the tip.
      widths.push((w0 + (w1 - w0) * t) * (1 + 0.06 * Math.sin(t * Math.PI * 3)));
    }
    return { pts, normals, widths };
  }
  const fmt = (p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  function finger(ctrl, w0, w1, { nail = true, creases = [0.38, 0.66], shade = true } = {}) {
    const { pts, normals, widths } = fingerParts(ctrl, w0, w1);
    const side = (sign) => pts.map((p, i) => [p[0] + normals[i][0] * widths[i] / 2 * sign, p[1] + normals[i][1] * widths[i] / 2 * sign]);
    const left = side(1);
    const right = side(-1);
    const last = pts.length - 1;
    const tip = [];
    const dir = [pts[last][0] - pts[last - 1][0], pts[last][1] - pts[last - 1][1]];
    const dl = Math.hypot(dir[0], dir[1]) || 1;
    for (let k = 1; k < 6; k += 1) {
      const a = (k / 6) * Math.PI;
      const r = widths[last] / 2;
      const nx = normals[last][0];
      const ny = normals[last][1];
      tip.push([pts[last][0] + nx * Math.cos(a) * r + (dir[0] / dl) * Math.sin(a) * r, pts[last][1] + ny * Math.cos(a) * r + (dir[1] / dl) * Math.sin(a) * r]);
    }
    const outline = [...left, ...tip, ...right.slice().reverse()];
    const d = `M${outline.map(fmt).join("L")}Z`;
    let out = `<path d="${d}" fill="#fff" stroke="${INK}" stroke-width="3.2" stroke-linejoin="round"/>`;
    if (shade) {
      // Cel shadow along one side of the finger.
      const inner = pts.map((p, i) => [p[0] - normals[i][0] * widths[i] * 0.06, p[1] - normals[i][1] * widths[i] * 0.06]);
      const shadow = [...right.slice(0, last + 1), ...tip.slice(3), ...inner.slice().reverse()];
      out += `<path d="M${shadow.map(fmt).join("L")}Z" fill="#c9cde2" opacity=".9"/>`;
    }
    out += `<path d="${d}" fill="none" stroke="${INK}" stroke-width="3.2" stroke-linejoin="round"/>`;
    creases.forEach((t) => {
      const i = Math.round(t * last);
      const w = widths[i] * 0.34;
      const p = pts[i];
      const n = normals[i];
      out += `<path d="M${fmt([p[0] - n[0] * w, p[1] - n[1] * w])}Q${fmt([p[0] + (dir[0] / dl) * 1.5, p[1] + (dir[1] / dl) * 1.5])} ${fmt([p[0] + n[0] * w, p[1] + n[1] * w])}" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`;
    });
    if (nail) {
      const n0 = Math.round(last * 0.8);
      const n1 = last;
      const nailPts = [];
      for (let i = n0; i <= n1; i += 1) nailPts.push([pts[i][0] + normals[i][0] * widths[i] * 0.3, pts[i][1] + normals[i][1] * widths[i] * 0.3]);
      for (let i = n1; i >= n0; i -= 1) nailPts.push([pts[i][0] - normals[i][0] * widths[i] * 0.3, pts[i][1] - normals[i][1] * widths[i] * 0.3]);
      out += `<path d="M${nailPts.map(fmt).join("L")}Z" fill="#f4f5fb" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`;
    }
    return out;
  }
  // Key poses for index and middle (apart, together, crossed); the frames in between
  // are interpolated so the fingers glide into the cross instead of jumping.
  const KEYS = [
    { index: [[104, 190], [100, 140], [92, 88], [80, 34]], middle: [[130, 184], [132, 132], [140, 70], [154, 12]], thumb: [[80, 276], [74, 250], [96, 232], [128, 236]] },
    { index: [[104, 190], [104, 140], [106, 90], [107, 40]], middle: [[130, 184], [126, 132], [116, 72], [108, 24]], thumb: [[84, 272], [80, 246], [102, 226], [136, 228]] },
    { index: [[104, 190], [106, 142], [122, 96], [136, 48]], middle: [[130, 184], [126, 138], [104, 94], [92, 38]], thumb: [[88, 270], [84, 244], [104, 222], [142, 218]] },
  ];
  const lerpCurve = (a, b, t) => a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t]);
  const HAND_FRAMES = 14;
  function poseAt(t) {
    // Slow start, quicker cross, soft landing.
    const e = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
    const seg = e * 2;
    const [from, to, k] = seg < 1 ? [KEYS[0], KEYS[1], seg] : [KEYS[1], KEYS[2], seg - 1];
    const curl = Math.sin(e * Math.PI) * 5; // fingers flex a little as they pass each other
    const lift = (c) => c.map((p, i) => (i === 3 ? [p[0], p[1] + curl] : p));
    return {
      index: lift(lerpCurve(from.index, to.index, k)),
      middle: lift(lerpCurve(from.middle, to.middle, k)),
      thumb: lerpCurve(from.thumb, to.thumb, k),
    };
  }
  function buildHandSvg() {
    const base = `<path d="M98 346C96 316 90 292 82 268C72 240 68 216 76 200C82 190 92 186 104 184L160 184C178 190 186 208 183 232C180 258 168 284 160 310L156 346Z" fill="#fff" stroke="${INK}" stroke-width="3.2" stroke-linejoin="round"/>
      <path d="M150 190C172 200 178 232 170 262L164 300L162 344L172 344L180 270C186 236 184 206 168 188Z" fill="#c9cde2" opacity=".9"/>
      <path d="M96 300C100 280 98 262 92 246M110 316C114 296 112 276 108 258M128 322L128 288" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round" opacity=".55"/>`;
    const knuckles = `<path d="M110 196q8 -6 16 0M134 192q8 -6 16 0" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`;
    const frames = [];
    for (let n = 0; n < HAND_FRAMES; n += 1) {
      const pose = poseAt(n / (HAND_FRAMES - 1));
      frames.push(`<g class="hol-pose" style="opacity:0">${finger(pose.index, 32, 22)}${finger(pose.middle, 33, 22)}${knuckles}`
        + finger([[158, 188], [178, 180], [190, 200], [176, 218]], 24, 20, { creases: [0.35, 0.65], nail: false })
        + finger(pose.thumb, 29, 21, { creases: [0.5], nail: true }) + "</g>");
    }
    return `<svg viewBox="0 0 220 350" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${base}${frames.join("")}</svg>`;
  }
  const HAND_SVG = buildHandSvg();

  // Phones: the boiling ink is painted once into a small canvas (cheap value noise,
  // thresholded like the SVG turbulence version), then only moved by the compositor.
  function inkCanvas(w, h, seed, white, cutoff) {
    const cw = Math.max(40, Math.round(w / 2));
    const ch = Math.max(40, Math.round(h / 2));
    const canvas = document.createElement("canvas");
    canvas.width = cw; canvas.height = ch;
    const g = canvas.getContext("2d");
    const img = g.createImageData(cw, ch);
    const hash = (x, y) => {
      let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
      n = (n ^ (n >>> 13)) * 1274126177;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const smooth = (t) => t * t * (3 - 2 * t);
    const noise = (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      const fx = smooth(x - xi), fy = smooth(y - yi);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
    };
    const v = white ? 255 : 0;
    for (let y = 0; y < ch; y += 1) {
      for (let x = 0; x < cw; x += 1) {
        const n = (noise(x / 15, y / 12) * 0.5 + noise(x / 7.5, y / 6) * 0.32 + noise(x / 3.8, y / 3) * 0.18);
        const a = Math.max(0, Math.min(1, (n - cutoff) * 11));
        const i = (y * cw + x) * 4;
        img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = Math.round(a * 255);
      }
    }
    g.putImageData(img, 0, 0);
    return canvas;
  }

  function hollow(ctx, fired = false) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const cx = kingRect.left + kingRect.width / 2;
    const cy = kingRect.top + kingRect.height / 2;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sq = kingRect.width;

    // The void: pitch black, a swirling blue vortex around a black hole at the
    // king, white ink splashing in from the edges, black ink splatted on the vortex.
    // Opening, as in the domain-expansion cut: a white flash, black ink erupting
    // behind the king, then a purple speed-line tunnel ending in a white-out.
    const T0 = INTRO;
    const intro = el("div", "hol-intro", layer);
    const BURST = 1200; // the white-out explodes into the speed lines here
    const whiteSheet = el("div", "hol-sheet", intro);
    const SHEET = BURST + 150;
    // Black stage for the hand, then a white-out that explodes into the speed lines.
    whiteSheet.animate([{ backgroundColor: "#06030c" }, { backgroundColor: "#06030c", offset: (BURST - 420) / SHEET },
      { backgroundColor: "#ffffff", offset: (BURST - 150) / SHEET }, { backgroundColor: "#ffffff" }], { duration: SHEET, fill: "forwards" });
    whiteSheet.animate([{ opacity: 1 }, { opacity: 1, offset: BURST / SHEET }, { opacity: 0 }], { duration: SHEET, fill: "forwards" });
    const handSize = Math.min(vh * 0.86, sq * 11);
    const hand = el("div", "hol-hand", intro);
    Object.assign(hand.style, { width: `${handSize * 0.63}px`, height: `${handSize}px`, left: `${vw / 2 - handSize * 0.315}px`, top: `${vh / 2 - handSize * 0.5}px` });
    hand.innerHTML = HAND_SVG;
    // The whole hand moves too: it rises in tilted, sways as the fingers cross, then settles.
    hand.animate([
      { opacity: 0, transform: "translate(-18px, 46px) rotate(-9deg) scale(.92)" },
      { opacity: 1, transform: "translate(-8px, 20px) rotate(-6deg) scale(.96)", offset: 0.12 },
      { opacity: 1, transform: "translate(4px, 4px) rotate(-1deg) scale(1)", offset: 0.4 },
      { opacity: 1, transform: "translate(8px, -6px) rotate(4deg) scale(1.03)", offset: 0.62 },
      { opacity: 1, transform: "translate(2px, -10px) rotate(1deg) scale(1.08)", offset: 0.88 },
      { opacity: 0, transform: "translate(0, -14px) rotate(0deg) scale(1.2)" },
    ], { duration: BURST - 20, delay: 60, easing: "cubic-bezier(.3,.1,.3,1)", fill: "both" });
    // Frame-by-frame fingers (14 drawn frames at ~70ms each), then the last frame is held.
    const poses = hand.querySelectorAll(".hol-pose");
    const FRAME_MS = 70;
    poses.forEach((pose, n) => {
      const last = n === poses.length - 1;
      pose.animate([{ opacity: 1 }, { opacity: 1 }], { duration: last ? BURST : FRAME_MS, delay: 160 + n * FRAME_MS, fill: "none" });
    });
    // White-out explodes outward into a dense, bright tunnel of speed lines.
    const tunnel = el("div", "hol-tunnel", intro);
    tunnel.animate([{ opacity: 0 }, { opacity: 0, offset: BURST / T0 }, { opacity: 0.55, offset: (BURST + 220) / T0 }, { opacity: 1, offset: (BURST + 700) / T0 }, { opacity: 1, offset: 0.94 }, { opacity: 0 }], { duration: T0, fill: "forwards" });
    streamLines(tunnel, cx, cy, sq, Math.max(vw, vh) * 0.8, LITE ? 80 : 340, ["#ffffff", "#f0d4ff", "#c77dff", "#a24dff", "#ff4fa8", "#ff5a5a", "#7aa8ff"]);
    const burst = el("div", "hol-burst", intro);
    Object.assign(burst.style, { left: `${cx}px`, top: `${cy}px`, opacity: "0" });
    burst.animate([{ transform: "translate(-50%,-50%) scale(.05)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
      { duration: 520, delay: BURST - 40, easing: "cubic-bezier(.1,.8,.2,1)", fill: "forwards" });
    window.setTimeout(() => shake(boardFrame, 12, 350), BURST);
    window.setTimeout(() => { flash(layer, "#ffffff", 380); shake(boardFrame, 10, 300); }, T0 - 120);
    window.setTimeout(() => intro.remove(), T0 + 40);

    const sky = el("div", "hol-sky", layer);
    sky.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: T0 - 120, fill: "both" });
    // Pale mist streaming across the void, like the band beside the black hole.
    for (let i = 0; i < 2; i += 1) {
      const mist = el("div", "hol-fog", layer);
      Object.assign(mist.style, { top: `${cy - sq * (1.4 - i * 1.1)}px`, height: `${sq * 2.2}px` });
      mist.animate([{ opacity: 0, transform: `translateX(${i ? 12 : -12}%)` }, { opacity: 0.8, offset: 0.2 }, { opacity: 0.8, transform: `translateX(${i ? -8 : 8}%)` }],
        { duration: 3400, delay: T0 - 100, fill: "both" });
    }
    const vortexSize = sq * 7.5;
    const vortex = el("div", "hol-vortex-wrap", layer);
    Object.assign(vortex.style, { width: `${vortexSize}px`, height: `${vortexSize}px`, left: `${cx - vortexSize / 2}px`, top: `${cy - vortexSize / 2}px` });
    vortex.innerHTML = '<div class="hol-vortex hol-vortex-a"></div><div class="hol-vortex hol-vortex-b"></div><div class="hol-vortex hol-vortex-c"></div><div class="hol-hole"></div>';
    vortex.animate([{ opacity: 0, transform: "scale(.3) rotate(-40deg)" }, { opacity: 1, transform: "scale(1) rotate(0deg)", offset: 0.3 }, { opacity: 1, transform: "scale(1.06) rotate(20deg)" }],
      { duration: HOL.merge - T0, delay: T0 - 60, easing: "cubic-bezier(.2,.8,.2,1)", fill: "both" });
    vortex.querySelector(".hol-vortex-a").animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 2600, iterations: 4 });
    vortex.querySelector(".hol-vortex-b").animate([{ transform: "rotate(0)" }, { transform: "rotate(-360deg)" }], { duration: 1800, iterations: 6 });
    // The inner world: boiling ink. Two noise fields, thresholded into white
    // and black splotches over the blue mist, that bloom, drift and dissolve
    // continuously. They keep clear of the black hole in the middle.
    const inkId = `holInk${Math.floor(Math.random() * 1e6)}`;
    const half = 2; // render at half resolution and scale up: much cheaper
    const mk = (id, seed, freq, color, cutoff, dur) => `
      <filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="3" seed="${seed}" result="n"/>
        <feColorMatrix in="n" type="matrix" values="0 0 0 0 ${color} 0 0 0 0 ${color} 0 0 0 0 ${color} 24 0 0 0 ${-cutoff}"/>
      </filter>`;
    const inkLayer = el("div", "hol-inkfield", layer);
    Object.assign(inkLayer.style, {
      width: `${vw / half}px`, height: `${vh / half}px`, transform: `scale(${half})`,
      WebkitMaskImage: `radial-gradient(circle at ${cx / half}px ${cy / half}px, #0000 ${vortexSize * 0.62 / half}px, #000 ${vortexSize * 1.05 / half}px)`,
      maskImage: `radial-gradient(circle at ${cx / half}px ${cy / half}px, #0000 ${vortexSize * 0.62 / half}px, #000 ${vortexSize * 1.05 / half}px)`,
    });
    // Each noise field is rasterised once and then only moved by the compositor
    // (drifting, turning and breathing), which keeps the boil smooth.
    const fw = Math.round((vw / half) * 1.35);
    const fh = Math.round((vh / half) * 1.35);
    ([["w", 11, "0.0125 0.017", 1, 14.1, 1], ["b", 29, "0.015 0.011", 0, 14.6, -1]]).forEach(([tag, seed, freq, color, cutoff, dir]) => {
      const holder = el("div", "hol-inkfield-layer", inkLayer);
      Object.assign(holder.style, { width: `${fw}px`, height: `${fh}px`, left: `${-(fw - vw / half) / 2}px`, top: `${-(fh - vh / half) / 2}px` });
      if (LITE) {
        // One merged layer on phones: white and black blobs share a single canvas.
        if (tag === "b") { holder.remove(); return; }
        const cv = inkCanvas(fw, fh, 11, true, 14.1 / 24 - 0.005);
        cv.getContext("2d").drawImage(inkCanvas(fw, fh, 29, false, 14.6 / 24 - 0.005), 0, 0);
        cv.style.cssText = "width:100%;height:100%;display:block";
        holder.append(cv);
      } else holder.innerHTML = `<svg width="${fw}" height="${fh}" aria-hidden="true"><defs>${mk(inkId + tag, seed, freq, color, cutoff, 0)}</defs><rect width="100%" height="100%" filter="url(#${inkId + tag})"/></svg>`;
      holder.animate([
        { transform: `translate(${-4 * dir}%, ${3 * dir}%) rotate(${-3 * dir}deg) scale(1)` },
        { transform: `translate(${4 * dir}%, ${-3 * dir}%) rotate(${3 * dir}deg) scale(1.12)`, offset: 0.5 },
        { transform: `translate(${-4 * dir}%, ${3 * dir}%) rotate(${-3 * dir}deg) scale(1)` },
      ], { duration: 3600 + dir * 600, iterations: Infinity, easing: "ease-in-out" });
    });
    inkLayer.animate([{ opacity: 0 }, { opacity: 0.8, offset: 0.35 }, { opacity: 0.8 }], { duration: 1600, delay: T0 + 150, fill: "both" });
    // Debris orbiting the hole.
    for (let i = 0; i < LITE_N(40); i += 1) {
      const speck = el("div", "hol-speck", layer);
      const size = 2 + Math.random() * 4;
      const r = vortexSize * (0.3 + Math.random() * 0.2);
      Object.assign(speck.style, { left: `${cx}px`, top: `${cy}px`, width: `${size}px`, height: `${size}px` });
      const start = Math.random() * 360;
      speck.animate([{ transform: `rotate(${start}deg) translateX(${r}px)`, opacity: 0 }, { opacity: 0.9, offset: 0.15 }, { transform: `rotate(${start + 360}deg) translateX(${r * 0.9}px)`, opacity: 0.9 }],
        { duration: 2400 + Math.random() * 2000, delay: T0 + Math.random() * 500, iterations: Infinity });
    }
    // Everything ambient clears just before the purple is fired.
    window.setTimeout(() => {
      [inkLayer].forEach((node) => node.animate([{ opacity: 0.8 }, { opacity: 0 }], { duration: 350, fill: "forwards" }));
      // On phones, drop every ambient layer before the explosion so it has the GPU to itself.
      if (LITE) window.setTimeout(() => layer.querySelectorAll(".hol-inkfield,.hol-fog,.hol-speck,.hol-star").forEach((n) => n.remove()), 380);
    }, HOL.fire - 150);
    // Floating motes.
    for (let i = 0; i < LITE_N(40); i += 1) {
      const star = el("div", "hol-star", layer);
      const size = 1 + Math.random() * 2.5;
      Object.assign(star.style, { left: `${Math.random() * vw}px`, top: `${Math.random() * vh}px`, width: `${size}px`, height: `${size}px` });
      star.animate([{ opacity: 0 }, { opacity: 0.4 + Math.random() * 0.6 }, { opacity: 0.2 }],
        { duration: 700 + Math.random() * 900, delay: T0 + Math.random() * 600, fill: "both", iterations: 3, direction: "alternate" });
    }

    // The spoken line, in two beats.
    const line1 = el("div", "hol-line", layer);
    line1.textContent = "Throughout Heaven and Earth,";
    line1.style.top = `${Math.min(vh * 0.8, cy + sq * 2.2)}px`;
    const line2 = el("div", "hol-line hol-line-big", layer);
    line2.textContent = "I alone am the honored one.";
    line2.style.top = `${Math.min(vh * 0.8, cy + sq * 2.2) + 46}px`;
    line1.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "translateY(0)", offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }],
      { duration: 2500, delay: T0 + 150, fill: "both" });
    line2.animate([{ opacity: 0, transform: "translateY(10px) scale(.96)" }, { opacity: 1, transform: "translateY(0) scale(1)", offset: 0.15 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }],
      { duration: 2700, delay: T0 + 800, fill: "both" });

    // Where the two orbs meet. In the nuke version that is the king itself; in
    // the fired version it is out to the side, and the purple is launched at the king.
    const side = cx > vw / 2 ? -1 : 1;
    const px = fired ? Math.min(vw - sq, Math.max(sq, cx + side * sq * 5.5)) : cx;
    const py = fired ? Math.max(sq, cy - sq * 1.6) : cy;
    const aim = Math.atan2(cy - py, cx - px);
    const range = Math.hypot(cx - px, cy - py);

    // The king stands still, lit from the sides.
    const king = cloneOf(kingEl, kingRect, layer, "mate-piece hol-king");
    king.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 1150, fill: "both" });

    // Blue (left) and red (right) orbs drift in, then spiral around each other
    // faster and tighter, crackling, until they overlap and fuse.
    const orbSize = sq * 1.5;
    const mkOrb = (cls) => {
      const node = el("div", `hol-orb ${cls}`, layer);
      Object.assign(node.style, { width: `${orbSize}px`, height: `${orbSize}px`, left: `${px - orbSize / 2}px`, top: `${py - orbSize / 2}px` });
      return node;
    };
    const blue = mkOrb("hol-blue");
    const red = mkOrb("hol-red");
    const arc = el("div", "hol-arc", layer);
    Object.assign(arc.style, { left: `${px}px`, top: `${py}px` });
    const orbitMs = HOL.merge - HOL.orbs;
    const orbitStart = performance.now() + HOL.orbs;
    const place = (node, base, t) => {
      const r = sq * 4.4 * Math.pow(1 - t, 1.5) + sq * 0.28 * t;
      const th = base + 0.5 * Math.PI * t + 5.5 * Math.PI * Math.pow(t, 2.3);
      const x = r * Math.cos(th);
      const y = r * Math.sin(th) * 0.85;
      const sc = 0.5 + 0.95 * t + (t > 0.9 ? (t - 0.9) * 4 : 0);
      node.style.transform = `translate(${x}px, ${y}px) scale(${sc})`;
      node.style.opacity = String(Math.min(1, t * 6));
      return { x, y };
    };
    const tick = (now) => {
      if (!layer.isConnected) return;
      const t = Math.min(1, Math.max(0, (now - orbitStart) / orbitMs));
      if (now >= orbitStart + orbitMs) { blue.remove(); red.remove(); arc.remove(); return; }
      const a1 = place(blue, Math.PI, t);
      const a2 = place(red, 0, t);
      if (t > 0.45) {
        const dx = a2.x - a1.x;
        const dy = a2.y - a1.y;
        arc.style.width = `${Math.hypot(dx, dy)}px`;
        arc.style.transform = `translate(${a1.x}px, ${a1.y}px) rotate(${Math.atan2(dy, dx)}rad)`;
        arc.style.opacity = String((0.35 + Math.random() * 0.65) * Math.min(1, (t - 0.45) * 4));
        arc.style.height = `${2 + Math.random() * 4 * t}px`;
      } else {
        arc.style.opacity = "0";
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    // Pulses and rising tremors as they get closer.
    [0.5, 0.68, 0.82, 0.93].forEach((frac, i) => {
      window.setTimeout(() => {
        const pulse = el("div", "hol-pulse", layer);
        Object.assign(pulse.style, { left: `${px}px`, top: `${py}px` });
        pulse.animate([{ transform: "translate(-50%,-50%) scale(.2)", opacity: 0.9 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
          { duration: 700, easing: "ease-out", fill: "forwards" });
        window.setTimeout(() => pulse.remove(), 720);
        shake(boardFrame, 2 + i * 2.5, 240);
      }, HOL.orbs + orbitMs * frac);
    });

    return new Promise((resolve) => {
      // Merge: the purple sphere ignites and grows, then holds and charges.
      window.setTimeout(() => {
        flash(layer, "#ffffff", 220);
        shake(boardFrame, 8, 300);
        const ring = el("div", "hol-ring", layer);
        Object.assign(ring.style, { left: `${px}px`, top: `${py}px` });
        ring.animate([{ transform: "translate(-50%,-50%) scale(0)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
          { duration: 650, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
        const big = sq * (fired ? 2.4 : 3.6);
        const purple = el("div", "hol-purple", layer);
        Object.assign(purple.style, { width: `${big}px`, height: `${big}px`, left: `${px - big / 2}px`, top: `${py - big / 2}px` });
        purple.animate(
          [{ transform: "scale(.2)", opacity: 0 }, { transform: "scale(1)", opacity: 1, offset: 0.2 },
           { transform: "scale(1.08)", opacity: 1, offset: 0.7 }, { transform: `scale(${fired ? 1.2 : 1.5})`, opacity: 1 }],
          { duration: HOL.fire - HOL.merge, easing: "ease-out", fill: "forwards" },
        );
        // Orbiting debris being pulled in.
        for (let i = 0; i < LITE_N(14); i += 1) {
          const bit = el("div", "hol-bit", layer);
          const a = (i / 14) * Math.PI * 2;
          const r = sq * (2 + Math.random() * 1.6);
          Object.assign(bit.style, { left: `${px}px`, top: `${py}px` });
          bit.animate(
            [{ transform: `translate(${Math.cos(a) * r}px, ${Math.sin(a) * r}px) scale(1)`, opacity: 0.9 },
             { transform: `translate(${Math.cos(a + 1.6) * r * 0.5}px, ${Math.sin(a + 1.6) * r * 0.5}px) scale(.6)`, opacity: 0.9, offset: 0.6 },
             { transform: "translate(0,0) scale(.1)", opacity: 0 }],
            { duration: HOL.fire - HOL.merge, delay: Math.random() * 150, easing: "ease-in", fill: "both" },
          );
        }
        king.animate(
          [{ transform: "translate(0,0)" }, { transform: "translate(-1px,1px)" }, { transform: "translate(1px,-1px)" }, { transform: "translate(0,0)" }],
          { duration: 70, iterations: 8, easing: "steps(2)" },
        );

        // Fire: a beam through the king, the king is erased into particles.
        window.setTimeout(() => {
          const launch = fired ? 240 : 0;
          if (fired) {
            // The sphere is hurled at the king, trailing a streak of purple light.
            const trail = el("div", "hol-trail", layer);
            Object.assign(trail.style, { left: `${px}px`, top: `${py - sq * 0.4}px`, width: `${range}px`, height: `${sq * 0.8}px`, transformOrigin: "0 50%" });
            trail.animate(
              [{ transform: `rotate(${aim}rad) scaleX(0)`, opacity: 1 }, { transform: `rotate(${aim}rad) scaleX(1)`, opacity: 1, offset: 0.8 }, { transform: `rotate(${aim}rad) scaleX(1)`, opacity: 0 }],
              { duration: launch + 200, easing: "ease-in", fill: "forwards" },
            );
            purple.animate(
              [{ transform: "scale(1.2)" }, { transform: `translate(${Math.cos(aim) * -sq * 0.3}px, ${Math.sin(aim) * -sq * 0.3}px) scale(1.05)`, offset: 0.12 },
               { transform: `translate(${cx - px}px, ${cy - py}px) scale(.9)` }],
              { duration: launch, easing: "cubic-bezier(.5,0,1,.6)", fill: "forwards" },
            );
          }
          window.setTimeout(() => {
          king.remove();
          purple.remove();
          flash(layer, "#e6d0ff", 320);
          shake(boardFrame, 20, 700);
          const thick = sq * 1.7;
          const ang = fired ? (aim * 180) / Math.PI : 0;
          const beam = el("div", "hol-beam", layer);
          Object.assign(beam.style, { left: "-60%", width: "220%", height: `${thick}px`, top: `${cy - thick / 2}px`, transformOrigin: `${cx + vw * 0.6}px 50%` });
          beam.animate(
            [{ transform: `rotate(${ang}deg) scaleY(.05)`, opacity: 1 },
             { transform: `rotate(${ang}deg) scaleY(1.15)`, opacity: 1, offset: 0.12 },
             { transform: `rotate(${ang}deg) scaleY(1)`, opacity: 1, offset: 0.55 },
             { transform: `rotate(${ang}deg) scaleY(.05)`, opacity: 0 }],
            { duration: 900, easing: "ease-out", fill: "forwards" },
          );
          const core = el("div", "hol-beam-core", layer);
          Object.assign(core.style, { left: "-60%", width: "220%", height: `${thick * 0.45}px`, top: `${cy - thick * 0.225}px`, transformOrigin: `${cx + vw * 0.6}px 50%` });
          core.animate([{ transform: `rotate(${ang}deg) scaleY(.05)`, opacity: 1 }, { transform: `rotate(${ang}deg) scaleY(1)`, opacity: 1, offset: 0.12 }, { transform: `rotate(${ang}deg) scaleY(.05)`, opacity: 0 }],
            { duration: 850, easing: "ease-out", fill: "forwards" });
          // Disintegrate the king into columns that blow away along the beam.
          const cols = LITE ? 5 : 10;
          const rows = LITE ? 6 : 12;
          for (let r = 0; r < rows; r += 1) {
            for (let c = 0; c < cols; c += 1) {
              const bit = cloneOf(kingEl, kingRect, layer, "mate-piece hol-dust");
              bit.style.clipPath = `inset(${(r / rows) * 100}% ${100 - ((c + 1) / cols) * 100}% ${100 - ((r + 1) / rows) * 100}% ${(c / cols) * 100}%)`;
              const dir = fired ? Math.sign(Math.cos(aim)) || 1 : c < cols / 2 ? -1 : 1;
              const dist = (200 + Math.random() * 700) * dir;
              bit.animate(
                [{ transform: "translate(0,0)", opacity: 1 }, { transform: `translate(${dist * 0.4}px, ${(Math.random() - 0.5) * 60}px) scale(.9)`, opacity: 1, offset: 0.35 },
                 { transform: `translate(${dist}px, ${(Math.random() - 0.5) * 140}px) scale(.3)`, opacity: 0 }],
                { duration: 700 + Math.random() * 500, delay: Math.random() * 120, easing: "cubic-bezier(.3,.1,.5,1)", fill: "both" },
              );
            }
          }
          sky.animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: 900, fill: "forwards" });
          vortex.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" });
          if (fired) {
            // Impact blast: a purple sphere of erasure swells out from the king.
            const blast = el("div", "hol-blast", layer);
            Object.assign(blast.style, { left: `${cx}px`, top: `${cy}px` });
            blast.animate([{ transform: "translate(-50%,-50%) scale(0)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }],
              { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
          }
          resolve();
          }, launch);
        }, HOL.fire - HOL.merge);
      }, HOL.merge);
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
        for (let i = 0; i < LITE_N(14); i += 1) {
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
    for (let i = 0; i < LITE_N(14); i += 1) {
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

  // "Titan Mate": a heartbeat, golden transformation lightning and a burst of steam turn
  // the king into a titan, then two thunder spears cut in from both sides and blow it apart.
  const TIT = { beat1: 450, beat2: 1050, beat3: 1550, beat4: 1950, bolt: 2450, grow: 2550, spears: 3450, hit: 3900 };
  const TIT_FLICKERS = [1250, 1750, 2150, 2330];

  function titanSound(ctx, now) {
    const master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    const thump = (at, peak) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(90, now + at);
      osc.frequency.exponentialRampToValueAtTime(38, now + at + 0.22);
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(peak, now + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.3);
      osc.connect(gain).connect(master);
      osc.start(now + at);
      osc.stop(now + at + 0.35);
    };
    thump(TIT.beat1 / 1000, 0.9);
    thump(TIT.beat1 / 1000 + 0.16, 0.6);
    thump(TIT.beat2 / 1000, 1);
    thump(TIT.beat2 / 1000 + 0.16, 0.7);
    thump(TIT.beat3 / 1000, 1);
    thump(TIT.beat3 / 1000 + 0.14, 0.75);
    thump(TIT.beat4 / 1000, 1.1);
    thump(TIT.beat4 / 1000 + 0.12, 0.85);
    // Rising storm rumble and distant cracks while the tension builds.
    const rise = noise(ctx, TIT.bolt / 1000 - 0.6);
    const riseFilter = ctx.createBiquadFilter();
    const riseGain = ctx.createGain();
    riseFilter.type = "lowpass";
    riseFilter.frequency.setValueAtTime(120, now + 0.6);
    riseFilter.frequency.exponentialRampToValueAtTime(700, now + TIT.bolt / 1000);
    riseGain.gain.setValueAtTime(0.0001, now + 0.6);
    riseGain.gain.exponentialRampToValueAtTime(0.7, now + TIT.bolt / 1000 - 0.05);
    riseGain.gain.exponentialRampToValueAtTime(0.0001, now + TIT.bolt / 1000);
    rise.connect(riseFilter).connect(riseGain).connect(master);
    rise.start(now + 0.6);
    const burst = (at, length, type, freq, peak, q = 0.7) => {
      const src = noise(ctx, length);
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(peak, now + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length);
      src.connect(filter).connect(gain).connect(master);
      src.start(now + at);
    };
    TIT_FLICKERS.forEach((t) => burst(t / 1000, 0.18, "highpass", 2600, 0.22));
    // Lightning crack, then rumble and the hiss of steam.
    burst(TIT.bolt / 1000, 0.35, "highpass", 3200, 0.9);
    burst(TIT.bolt / 1000, 1.6, "lowpass", 380, 0.9);
    burst(TIT.grow / 1000, 1.5, "bandpass", 3600, 0.35, 0.5);
    // A low growl as the king grows.
    const growl = ctx.createOscillator();
    const growlGain = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    growl.type = "sawtooth";
    growl.frequency.setValueAtTime(70, now + TIT.grow / 1000);
    growl.frequency.exponentialRampToValueAtTime(38, now + TIT.spears / 1000);
    lp.type = "lowpass";
    lp.frequency.value = 260;
    growlGain.gain.setValueAtTime(0.0001, now + TIT.grow / 1000);
    growlGain.gain.exponentialRampToValueAtTime(0.5, now + TIT.grow / 1000 + 0.3);
    growlGain.gain.exponentialRampToValueAtTime(0.0001, now + TIT.spears / 1000 + 0.2);
    growl.connect(lp).connect(growlGain).connect(master);
    growl.start(now + TIT.grow / 1000);
    growl.stop(now + TIT.spears / 1000 + 0.3);
    // Spears whoosh in, then the blast.
    burst(TIT.spears / 1000, 0.45, "bandpass", 1800, 0.5, 1.2);
    burst(TIT.hit / 1000, 0.5, "highpass", 1500, 0.9);
    burst(TIT.hit / 1000, 1.4, "lowpass", 300, 1);
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(120, now + TIT.hit / 1000);
    boom.frequency.exponentialRampToValueAtTime(30, now + TIT.hit / 1000 + 1.1);
    boomGain.gain.setValueAtTime(0.0001, now + TIT.hit / 1000);
    boomGain.gain.exponentialRampToValueAtTime(1, now + TIT.hit / 1000 + 0.03);
    boomGain.gain.exponentialRampToValueAtTime(0.0001, now + TIT.hit / 1000 + 1.3);
    boom.connect(boomGain).connect(master);
    boom.start(now + TIT.hit / 1000);
    boom.stop(now + TIT.hit / 1000 + 1.4);
  }

  function lightningPath(x0, y0, x1, y1, jitter) {
    const steps = 9;
    let d = `M${x0},${y0}`;
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      d += ` L${x0 + (x1 - x0) * t + (Math.random() - 0.5) * jitter},${y0 + (y1 - y0) * t}`;
    }
    return `${d} L${x1},${y1}`;
  }

  function titan(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const cx = kingRect.left + kingRect.width / 2;
    const cy = kingRect.top + kingRect.height / 2;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const timers = [];
    const at = (ms, fn) => timers.push(window.setTimeout(fn, ms));

    // The world goes dim and sepia, the king shakes with each heartbeat.
    const dark = el("div", "tit-dark", layer);
    dark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, fill: "forwards" });
    const king = cloneOf(kingEl, kingRect, layer, "mate-piece tit-king");
    king.animate(
      [{ transform: "translate(0,0)" }, { transform: "translate(-1.5px,1px)" }, { transform: "translate(1.5px,-1px)" }, { transform: "translate(0,0)" }],
      { duration: 90, iterations: 30, easing: "steps(2)" },
    );
    [TIT.beat1, TIT.beat2, TIT.beat3, TIT.beat4].forEach((t, i) => {
      at(t, () => {
        shake(boardFrame, 3 + i * 2.5, 200);
        const pulse = el("div", "mate-flash", layer);
        pulse.style.background = "radial-gradient(circle at 50% 50%, #ff8a1f55, #0000 65%)";
        pulse.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" });
        at(t + 320, () => pulse.remove());
      });
    });

    // Tension: an orange glow swells around the king and the sky flickers before the strike.
    const charge = el("div", "tit-halo", layer);
    const chargeSize = kingRect.width * 3.4;
    Object.assign(charge.style, { left: `${cx - chargeSize / 2}px`, top: `${cy - chargeSize / 2}px`, width: `${chargeSize}px`, height: `${chargeSize}px` });
    charge.animate([{ opacity: 0, transform: "scale(.3)" }, { opacity: 0.55, transform: "scale(.8)", offset: 0.7 }, { opacity: 0.9, transform: "scale(1.1)" }], { duration: TIT.bolt - 500, delay: 500, easing: "ease-in", fill: "both" });
    at(TIT.bolt + 80, () => charge.remove());
    TIT_FLICKERS.forEach((t) => at(t, () => {
      const f = el("div", "mate-flash", layer);
      f.style.background = "#ffe9b0";
      f.animate([{ opacity: 0.35 }, { opacity: 0 }], { duration: 160, fill: "forwards" });
      at(t + 180, () => f.remove());
      shake(boardFrame, 2, 120);
    }));

    // Golden transformation lightning from the sky onto the king.
    at(TIT.bolt, () => {
      flash(layer, "#fff6c8", 260);
      shake(boardFrame, 16, 520);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "tit-bolts");
      svg.setAttribute("viewBox", `0 0 ${vw} ${vh}`);
      for (let i = 0; i < (LITE ? 3 : 5); i += 1) {
        const startX = cx + (Math.random() - 0.5) * vw * 0.5;
        const d = lightningPath(startX, -20, cx + (Math.random() - 0.5) * 24, cy, 90);
        ["tit-bolt-glow", "tit-bolt-core"].forEach((cls) => {
          const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
          path.setAttribute("d", d);
          path.setAttribute("class", cls);
          svg.append(path);
        });
      }
      layer.append(svg);
      svg.animate([{ opacity: 1 }, { opacity: 1, offset: 0.35 }, { opacity: 0.2, offset: 0.5 }, { opacity: 0.9, offset: 0.62 }, { opacity: 0 }], { duration: 520, fill: "forwards" });
      at(560, () => svg.remove());
      const halo = el("div", "tit-halo", layer);
      const size = kingRect.width * 4.2;
      Object.assign(halo.style, { left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, width: `${size}px`, height: `${size}px` });
      halo.animate([{ opacity: 0, transform: "scale(.3)" }, { opacity: 1, transform: "scale(1)", offset: 0.25 }, { opacity: 0, transform: "scale(1.5)" }], { duration: 1200, fill: "forwards" });
      at(1250, () => halo.remove());
      const ring = el("div", "tit-ring", layer);
      Object.assign(ring.style, { left: `${cx}px`, top: `${cy}px` });
      ring.animate([{ transform: "translate(-50%,-50%) scale(0)", opacity: 1 }, { transform: "translate(-50%,-50%) scale(1)", opacity: 0 }], { duration: 800, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
      at(850, () => ring.remove());
    });

    // Steam bursts out and the king swells into the titan.
    at(TIT.grow, () => {
      const kanji = el("div", "tit-kanji", layer);
      kanji.textContent = "進撃";
      kanji.animate(
        [{ opacity: 0, transform: "translate(-50%,-50%) scale(2.2)" }, { opacity: 1, transform: "translate(-50%,-50%) scale(1)", offset: 0.15 },
         { opacity: 1, transform: "translate(-50%,-50%) scale(1.05)", offset: 0.75 }, { opacity: 0, transform: "translate(-50%,-50%) scale(1.15)" }],
        { duration: 1100, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" },
      );
      at(1150, () => kanji.remove());
      king.classList.add("tit-king-hot");
      king.animate(
        [{ transform: "translate(0,0) scale(1)" }, { transform: `translate(0,${-kingRect.height * 0.35}px) scale(2.4)` }],
        { duration: TIT.spears - TIT.grow, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" },
      );
      const puffs = LITE ? 9 : 16;
      for (let i = 0; i < puffs; i += 1) {
        const puff = el("div", "tit-steam", layer);
        const size = kingRect.width * (1.6 + Math.random() * 2.2);
        const angle = (i / puffs) * Math.PI * 2 + Math.random();
        const dist = kingRect.width * (0.8 + Math.random() * 1.8);
        Object.assign(puff.style, { left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, width: `${size}px`, height: `${size}px` });
        puff.animate(
          [{ transform: "translate(0,0) scale(.2)", opacity: 0 },
           { transform: `translate(${Math.cos(angle) * dist * 0.6}px, ${Math.sin(angle) * dist * 0.5}px) scale(.8)`, opacity: 0.95, offset: 0.25 },
           { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist * 0.6 - kingRect.height}px) scale(1.5)`, opacity: 0 }],
          { duration: 1100 + Math.random() * 600, delay: Math.random() * 250, easing: "ease-out", fill: "both" },
        );
        at(2100, () => puff.remove());
      }
    });

    // Two thunder spears streak in from both sides.
    [-1, 1].forEach((side) => {
      at(TIT.spears, () => {
        const spear = el("div", "tit-spear", layer);
        const len = Math.min(vw, 600) * 0.5;
        Object.assign(spear.style, { left: `${cx - len / 2}px`, top: `${cy - 6}px`, width: `${len}px` });
        const from = side * (vw * 0.65);
        spear.style.transformOrigin = "50% 50%";
        spear.animate(
          [{ transform: `translateX(${from}px) rotate(${side > 0 ? 180 : 0}deg) scaleX(1.3)`, opacity: 0 },
           { opacity: 1, offset: 0.2 },
           { transform: `translateX(${side * kingRect.width * 0.4}px) rotate(${side > 0 ? 180 : 0}deg) scaleX(1)`, opacity: 1 }],
          { duration: TIT.hit - TIT.spears, easing: "cubic-bezier(.5,0,.9,.6)", fill: "forwards" },
        );
        at(TIT.hit - TIT.spears + 40, () => spear.remove());
      });
    });

    return new Promise((resolve) => {
      at(TIT.hit, () => {
        king.remove();
        flash(layer, "#ffffff", 220);
        at(60, () => flash(layer, "#ff9a2e", 420));
        shake(boardFrame, 24, 700);
        const blast = el("div", "tit-blast", layer);
        const size = Math.max(vw, vh) * 0.9;
        Object.assign(blast.style, { left: `${cx - size / 2}px`, top: `${cy - size / 2}px`, width: `${size}px`, height: `${size}px` });
        blast.animate([{ transform: "scale(.1)", opacity: 1 }, { transform: "scale(1)", opacity: 0 }], { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
        at(750, () => blast.remove());
        const pieces = LITE ? 8 : 14;
        for (let i = 0; i < pieces; i += 1) {
          const chip = el("div", "tit-debris", layer);
          const size2 = 5 + Math.random() * 9;
          Object.assign(chip.style, { left: `${cx}px`, top: `${cy}px`, width: `${size2}px`, height: `${size2}px` });
          const a = Math.random() * Math.PI * 2;
          const d = 80 + Math.random() * 260;
          chip.animate(
            [{ transform: "translate(0,0)", opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 60}px) rotate(${Math.random() * 360}deg)`, opacity: 0 }],
            { duration: 700 + Math.random() * 500, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" },
          );
          at(1300, () => chip.remove());
        }
        dark.animate([{ opacity: 1 }, { opacity: 0.55 }], { duration: 600, fill: "forwards" });
        resolve();
      });
    });
  }

  // "Slayer Mate": a storyboard in the style of Tanjiro's Hinokami Kagura fight, with the piece
  // that delivered mate as the swordsman. Hard cuts between shots: pink flame silhouette, the hero
  // in a wall of fire, a night-sky wide with a glowing blade, a fireball and ribbon, the king as
  // the "eye", the dash and cut, and a final close-up under a rain of sparks.
  const SVGNS = "http://www.w3.org/2000/svg";

  // Real-time shader fire (fbm noise, hot core to red edge). Returns a canvas, or null when
  // WebGL is missing or the device is in lite mode. mode 0 = bank across the width, 1 = column.
  function glFire(parent, rect, mode = 0, level = 1) {
    if (LITE) return null;
    const cv = document.createElement("canvas");
    const sc = 0.5;
    cv.width = Math.max(16, Math.round(rect.width * sc));
    cv.height = Math.max(16, Math.round(rect.height * sc));
    Object.assign(cv.style, { position: "absolute", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, pointerEvents: "none" });
    const gl = cv.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl) return null;
    const vs = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
    const fs = `precision mediump float;
uniform float t;uniform vec2 res;uniform float mode;uniform float lvl;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=p*2.03+vec2(1.7,9.2);a*=.5;}return v;}
void main(){
  vec2 uv=gl_FragCoord.xy/res;float asp=res.x/res.y;
  vec2 p=vec2(uv.x*asp*2.6,uv.y*2.6);
  float w=fbm(p*1.3+vec2(0.,-t*.9));
  vec2 q=p+vec2((w-.5)*.9,-t*1.5);
  float f=fbm(q)*.75+fbm(q*2.1+vec2(3.,-t*2.4))*.35;
  float edge=clamp(1.-uv.y/lvl,0.,1.);
  if(mode>.5){edge*=pow(clamp(1.-abs(uv.x-.5)*2.,0.,1.),.7);}
  float v=f*1.25*edge+edge*.55-.32;
  vec3 c=vec3(.35,0.,0.);
  c=mix(c,vec3(.95,.2,0.),smoothstep(.0,.3,v));
  c=mix(c,vec3(1.,.62,.05),smoothstep(.25,.55,v));
  c=mix(c,vec3(1.,.93,.5),smoothstep(.55,.85,v));
  c=mix(c,vec3(1.,1.,.9),smoothstep(.85,1.1,v));
  float a=smoothstep(.04,.3,v);
  gl_FragColor=vec4(c*a,a);
}`;
    const mk = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const pr = gl.createProgram();
    gl.attachShader(pr, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
    gl.useProgram(pr);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(pr, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, cv.width, cv.height);
    gl.uniform2f(gl.getUniformLocation(pr, "res"), cv.width, cv.height);
    gl.uniform1f(gl.getUniformLocation(pr, "mode"), mode);
    const uT = gl.getUniformLocation(pr, "t");
    const uL = gl.getUniformLocation(pr, "lvl");
    const api = { canvas: cv, level, stop: false };
    const t0 = performance.now();
    const frame = () => {
      if (api.stop || !cv.isConnected) { const e = gl.getExtension("WEBGL_lose_context"); if (e) e.loseContext(); return; }
      gl.uniform1f(uT, (performance.now() - t0) / 1000);
      gl.uniform1f(uL, Math.max(0.05, api.level));
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      requestAnimationFrame(frame);
    };
    parent.append(cv);
    requestAnimationFrame(frame);
    return api;
  }

  const SLY = { A: 0, B: 560, C: 1960, D: 2620, E: 3060, F: 3520, G: 5260, END: 6000 };

  function slayerSound(ctx, now) {
    const master = ctx.createGain();
    master.gain.value = 0.7;
    master.connect(ctx.destination);
    const S = (ms) => ms / 1000;
    const drum = (at, peak, freq = 88, len = 0.55) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq * 1.6, now + at);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + at + len * 0.55);
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(peak, now + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + len);
      osc.connect(gain).connect(master);
      osc.start(now + at);
      osc.stop(now + at + len + 0.05);
    };
    const swish = (at, length, from, to, peak, q = 2) => {
      const src = noise(ctx, length);
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      filter.type = "bandpass";
      filter.Q.value = q;
      filter.frequency.setValueAtTime(from, now + at);
      filter.frequency.exponentialRampToValueAtTime(to, now + at + length);
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(peak, now + at + length * 0.3);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length);
      src.connect(filter).connect(gain).connect(master);
      src.start(now + at);
    };
    const ting = (at, freq, peak, len = 0.7) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + at);
      gain.gain.exponentialRampToValueAtTime(peak, now + at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + at + len);
      osc.connect(gain).connect(master);
      osc.start(now + at);
      osc.stop(now + at + len + 0.05);
    };
    const burst = (at, len, freq, peak) => {
      const src = noise(ctx, len);
      const lp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      lp.type = "lowpass";
      lp.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(peak, now + at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + len);
      src.connect(lp).connect(g).connect(master);
      src.start(now + at);
    };
    // A: low drone swelling under the pink flame.
    const drone = ctx.createOscillator();
    const dg = ctx.createGain();
    drone.type = "sawtooth";
    drone.frequency.setValueAtTime(48, now);
    drone.frequency.exponentialRampToValueAtTime(110, now + S(SLY.B));
    dg.gain.setValueAtTime(0.0001, now);
    dg.gain.exponentialRampToValueAtTime(0.16, now + S(SLY.B) - 0.05);
    dg.gain.exponentialRampToValueAtTime(0.0001, now + S(SLY.B) + 0.2);
    const dl = ctx.createBiquadFilter();
    dl.type = "lowpass";
    dl.frequency.value = 400;
    drone.connect(dl).connect(dg).connect(master);
    drone.start(now);
    drone.stop(now + S(SLY.B) + 0.3);
    swish(0.05, S(SLY.B) - 0.1, 400, 3800, 0.5, 1.2);
    // B: taiko hit and a wall of fire.
    drum(S(SLY.B), 1, 70, 0.7);
    burst(S(SLY.B), 0.9, 2600, 0.55);
    drum(S(SLY.B) + 0.45, 0.7, 82);
    // C: wind and a drawn blade.
    burst(S(SLY.C), 0.6, 500, 0.18);
    ting(S(SLY.C) + 0.1, 2600, 0.16, 0.9);
    ting(S(SLY.C) + 0.12, 3900, 0.08, 0.7);
    // D: the fireball rushes.
    swish(S(SLY.D), 0.55, 500, 5200, 0.9, 1.4);
    drum(S(SLY.D) + 0.05, 0.6, 62, 0.8);
    // E: two heartbeats as the king fills the frame.
    drum(S(SLY.E), 0.9, 58, 0.5);
    drum(S(SLY.E) + 0.26, 0.75, 58, 0.5);
    swish(S(SLY.F) - 0.2, 0.2, 6000, 800, 0.8, 1.6);
    // F: the horizon line, the dash, the cut.
    ting(S(SLY.F), 3200, 0.22, 0.5);
    swish(S(SLY.F) + 0.04, 0.26, 7000, 700, 1, 1.4);
    swish(S(SLY.F) + 0.2, 0.3, 5200, 500, 1, 1.4);
    drum(S(SLY.F) + 0.24, 1.2, 52, 0.9);
    burst(S(SLY.F) + 0.24, 0.8, 1800, 0.95);
    ting(S(SLY.F) + 0.28, 2100, 0.3, 0.9);
    swish(S(SLY.F) + 0.42, 0.3, 4600, 600, 0.8, 1.6);
    drum(S(SLY.F) + 0.5, 0.9, 64, 0.7);
    // Embers crackling through the second half.
    for (let i = 0; i < 18; i += 1) {
      const src = noise(ctx, 0.05);
      const f = ctx.createBiquadFilter();
      const g = ctx.createGain();
      f.type = "highpass";
      f.frequency.value = 3000 + Math.random() * 3500;
      const at = S(SLY.B) + Math.random() * (S(SLY.END) - S(SLY.B));
      g.gain.setValueAtTime(0.16, now + at);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.05);
      src.connect(f).connect(g).connect(master);
      src.start(now + at);
    }
    // G: sparks, then the finisher.
    ting(S(SLY.G), 2400, 0.1, 1.2);
    drum(S(SLY.END) - 0.1, 1.2, 50, 1);
    burst(S(SLY.END) - 0.1, 1.2, 1100, 0.9);
  }

  // A torn-edged flame ribbon: hot core, then yellow, orange, and a pink-red rim with ragged
  // black shards - the shape of the sweeping flame arcs in the fight.
  function flameRibbon(length, thickness, tint = "fire") {
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 400 100");
    svg.setAttribute("class", `sly-slash-svg sly-fire-svg${LITE ? " lite" : ""}`);
    svg.style.width = `${length}px`;
    svg.style.height = `${thickness}px`;
    svg.setAttribute("preserveAspectRatio", "none");
    const bz = (P, t) => {
      const u = 1 - t;
      return [u * u * u * P[0][0] + 3 * u * u * t * P[1][0] + 3 * u * t * t * P[2][0] + t * t * t * P[3][0],
        u * u * u * P[0][1] + 3 * u * u * t * P[1][1] + 3 * u * t * t * P[2][1] + t * t * t * P[3][1]];
    };
    const UP = [[0, 88], [100, -8], [300, -14], [400, 46]];
    const LO = [[400, 46], [300, 66], [120, 76], [0, 88]];
    const ribbon = (grow, jag, fill, strokeW) => {
      const pts = [];
      const N = 22;
      for (let k = 0; k <= N; k += 1) {
        const [x, y] = bz(UP, k / N);
        const j = k === 0 || k === N ? 0 : (k % 2 ? 1 : 0.25) * jag * (0.5 + Math.random() * 0.8);
        pts.push([x + (k % 2 ? 6 : -2), y - grow - j]);
      }
      for (let k = 0; k <= N; k += 1) {
        const [x, y] = bz(LO, k / N);
        const j = k === 0 || k === N ? 0 : (k % 2 ? 0.2 : 1) * jag * 0.8 * (0.5 + Math.random() * 0.8);
        pts.push([x - (k % 2 ? 4 : 0), y + grow * 0.7 + j]);
      }
      return `<polygon points="${pts.map((q) => q.map((n) => n.toFixed(1)).join(",")).join(" ")}" fill="${fill}" stroke="#12020a" stroke-width="${strokeW}" stroke-linejoin="miter" vector-effect="non-scaling-stroke"/>`;
    };
    let shards = "";
    for (let i = 0; i < 9; i += 1) {
      const [x, y] = bz(UP, 0.1 + Math.random() * 0.8);
      const w = 8 + Math.random() * 18;
      shards += `<polygon points="${x},${y - 10 - Math.random() * 24} ${x + w},${y - 4 - Math.random() * 10} ${x + w * 0.3},${y - 22 - Math.random() * 20}" fill="#12020a"/>`;
    }
    const rim = tint === "pink" ? ["#ff7ad0", "#c4167a", "#4a0634"] : ["#ff3a7a", "#e01238", "#5a0618"];
    svg.innerHTML = `<defs>
      <linearGradient id="slo" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rim[0]}"/><stop offset=".5" stop-color="${rim[1]}"/><stop offset="1" stop-color="${rim[2]}"/></linearGradient>
      <linearGradient id="slm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb42e"/><stop offset=".6" stop-color="#ff5a0a"/><stop offset="1" stop-color="#b3101e"/></linearGradient>
      <linearGradient id="sli" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffd34a"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#ffe9a0"/></linearGradient></defs>
      <g class="sly-flick">${shards}
      ${ribbon(10, 26, "url(#slo)", 4)}
      <g class="sly-flick sly-flick2">${ribbon(2, 16, "url(#slm)", 0)}
      <g class="sly-flick sly-flick3">${ribbon(-12, 8, "#ffd34a", 0)}</g></g>
      <path d="M20,80 C130,30 290,22 380,45" fill="none" stroke="url(#sli)" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"/></g>`;
    return svg;
  }

  // A katana seen from the side: wrapped grip, gold guard, curved blade with a bright edge, wavy
  // temper line and pink flame licking off the spine.
  function katanaSVG(width, steel = false) {
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 600 71");
    svg.setAttribute("class", "sly-katana-svg");
    let wisps = "";
    for (let i = 0; i < 7; i += 1) {
      const x = 190 + i * 58;
      const y = 28 - (i * 3.6);
      const h = 16 + (i % 3) * 7;
      wisps += `<path d="M${x},${y + 2} C${x - 4},${y - h * 0.5} ${x + 4},${y - h * 0.7} ${x + 6},${y - h} C${x + 12},${y - h * 0.5} ${x + 16},${y - h * 0.2} ${x + 16},${y + 2} Z" fill="${steel ? "#ff7a12" : "#ff3a9a"}" stroke="#12020a" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
    }
    svg.innerHTML = `<defs>
      <linearGradient id="slk" x1="0" y1="0" x2="0" y2="1">${steel ? '<stop offset="0" stop-color="#e8edf6"/><stop offset=".5" stop-color="#8f9bb0"/><stop offset="1" stop-color="#fff"/>' : '<stop offset="0" stop-color="#ffd8ee"/><stop offset=".5" stop-color="#ff5aaa"/><stop offset="1" stop-color="#fff"/>'}</linearGradient></defs>
      <g class="sly-flick">${wisps}</g>
      <rect x="4" y="25" width="132" height="23" rx="8" fill="#1a1624" stroke="#06040a" stroke-width="3" vector-effect="non-scaling-stroke"/>
      ${[0, 1, 2, 3, 4, 5].map((i) => `<path d="M${14 + i * 21},36.5 l10,-10 l10,10 l-10,10 z" fill="none" stroke="#d8cfc0" stroke-opacity=".6" stroke-width="2" vector-effect="non-scaling-stroke"/>`).join("")}
      <circle cx="6" cy="36.5" r="9" fill="#d8b050" stroke="#06040a" stroke-width="3" vector-effect="non-scaling-stroke"/>
      <ellipse cx="144" cy="36.5" rx="8" ry="25" fill="#d8b050" stroke="#06040a" stroke-width="3" vector-effect="non-scaling-stroke"/>
      <rect x="150" y="29" width="18" height="15" fill="#e8c860" stroke="#06040a" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
      <path d="M168,30 C330,24 500,10 596,2 C520,26 340,42 168,45 Z" fill="url(#slk)" stroke="#06040a" stroke-width="3" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <path d="M176,40 C240,34 300,36 360,30 S470,24 540,16" fill="none" stroke="#fff" stroke-width="2.4" stroke-dasharray="26 8 40 8" stroke-linecap="round" vector-effect="non-scaling-stroke" opacity=".85"/>
      <path d="M172,44 C340,40 520,22 590,6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
    return svg;
  }

  function slayer(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const moverEl = ctx.moverEl || kingEl;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const vmin = Math.min(vw, vh);
    const timers = [];
    const at = (ms, fn) => timers.push(window.setTimeout(fn, ms));
    const stage = el("div", "sly-stage", layer);
    if (!LITE) {
      // Animated turbulence makes the flame shapes ripple and lick like real fire.
      stage.insertAdjacentHTML("beforeend", `<svg class="sly-defs" width="0" height="0" aria-hidden="true"><defs>
        <filter id="slyBurn" x="-15%" y="-40%" width="130%" height="180%"><feTurbulence type="fractalNoise" baseFrequency="0.014 0.03" numOctaves="1" seed="4" result="n"><animate attributeName="baseFrequency" dur="0.7s" values="0.014 0.03;0.02 0.05;0.012 0.036;0.014 0.03" repeatCount="indefinite"/></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="26" xChannelSelector="R" yChannelSelector="G"/></filter>
        <filter id="slyBurnWall" x="0" y="-5%" width="100%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.006 0.02" numOctaves="1" seed="9" result="n"><animate attributeName="baseFrequency" dur="0.8s" values="0.006 0.02;0.01 0.034;0.007 0.024;0.006 0.02" repeatCount="indefinite"/></feTurbulence><feDisplacementMap in="SourceGraphic" in2="n" scale="46" xChannelSelector="R" yChannelSelector="G"/></filter>
      </defs></svg>`);
    }
    // Adaptive quality: if the device can't keep up with the ripple filters, drop to the cheap look.
    let alive = true;
    const probe = () => {
      if (LITE || layer.classList.contains("lite")) return;
      let n = 0;
      let first = 0;
      const tick = (t) => {
        if (!alive) return;
        n += 1;
        if (n === 1) first = t;
        if (n >= 4 && (n === 14 || t - first >= 350)) {
          if ((t - first) / (n - 1) > 24) layer.classList.add("lite");
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    probe();
    at(SLY.B + 120, probe);
    // Rising flame puffs: soft hot blobs that float up, shrink and die, so fire keeps burning.
    const emitters = [];
    const fire = (parent, pos, o = {}) => {
      const { size = vmin * 0.18, rise = vmin * 0.35, ms = 50, pink = false, spread = 0, life = 900, maxMs = Infinity } = o;
      const t0 = performance.now();
      const id = window.setInterval(() => {
        if (performance.now() - t0 > maxMs) { window.clearInterval(id); return; }
        const p = pos();
        const sz = size * (0.5 + Math.random() * 0.8);
        const puff = el("div", `sly-puff${pink ? " sly-puff-pink" : ""}`, parent);
        puff.style.borderRadius = `${40 + Math.random() * 20}% ${40 + Math.random() * 20}% ${30 + Math.random() * 20}% ${30 + Math.random() * 20}% / ${60 + Math.random() * 20}% ${60 + Math.random() * 20}% ${25 + Math.random() * 15}% ${25 + Math.random() * 15}%`;
        Object.assign(puff.style, { left: `${p.x + (Math.random() - 0.5) * spread - sz * 0.4}px`, top: `${p.y - sz / 2}px`, width: `${sz * 0.55}px`, height: `${sz * 1.2}px`, transform: `skewX(${(Math.random() - 0.5) * 24}deg)` });
        const anim = puff.animate([{ transform: "translate(0,0) scale(1)", opacity: 0.95 }, { transform: `translate(${(Math.random() - 0.5) * sz}px, ${-rise * (0.6 + Math.random() * 0.6)}px) scale(.2)`, opacity: 0 }],
          { duration: life * (0.7 + Math.random() * 0.6), easing: "ease-out", fill: "forwards" });
        anim.onfinish = () => puff.remove();
      }, LITE ? ms * 2 : ms);
      emitters.push(id);
    };
    const stopFire = () => emitters.splice(0).forEach((id) => window.clearInterval(id));

    const box = (src, size, x, y, cls = "") => {
      const b = cloneOf(src, { left: x - size / 2, top: y - size / 2, width: size, height: size }, current || stage, `mate-piece sly-actor ${cls}`);
      return b;
    };
    // A new shot goes on top of the old one, then the old one is dropped: a hard anime cut.
    let current = null;
    const cut = (bg, cls = "") => {
      const prev = current;
      stopFire();
      current = el("div", `sly-scene ${cls}`, stage);
      current.style.background = bg;
      if (prev) at(40, () => prev.remove());
      return current;
    };
    const orbs = (parent, x, y, n, spread, dur, size = 16, rise = -60) => {
      for (let i = 0; i < LITE_N(n); i += 1) {
        const o = el("div", "sly-orb", parent);
        const s = size * (0.5 + Math.random());
        Object.assign(o.style, { left: `${x + (Math.random() - 0.5) * spread}px`, top: `${y + (Math.random() - 0.5) * spread * 0.6}px`, width: `${s}px`, height: `${s}px`, margin: `${-s / 2}px 0 0 ${-s / 2}px` });
        o.animate([{ transform: "translate(0,0) scale(.4)", opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: `translate(${(Math.random() - 0.5) * spread * 0.8}px, ${rise - Math.random() * 120}px) scale(1.1)`, opacity: 0 }],
          { duration: dur * (0.6 + Math.random() * 0.8), delay: Math.random() * dur * 0.3, easing: "ease-out", fill: "both" });
      }
    };
    const swoosh = (parent, cx, cy, angle, length, thick, ms = 520, tint = "fire") => {
      const holder = el("div", "sly-slash-holder", parent);
      Object.assign(holder.style, { left: `${cx - length / 2}px`, top: `${cy - thick / 2}px`, width: `${length}px`, height: `${thick}px`, transform: `rotate(${angle}deg)` });
      const svg = flameRibbon(length, thick, tint);
      svg.classList.add("lite");
      holder.append(svg);
      svg.style.transformOrigin = "0% 50%";
      svg.animate([{ transform: "scaleX(0)", opacity: 1 }, { transform: "scaleX(1)", opacity: 1, offset: 0.2 }, { transform: "scaleX(1) scaleY(1)", opacity: 1, offset: 0.65 }, { transform: "scaleX(1) scaleY(.4)", opacity: 0 }],
        { duration: ms, easing: "cubic-bezier(.1,.8,.2,1)", fill: "forwards" });
      at(ms + 40, () => holder.remove());
    };
    const night = () => {
      const s = cut("linear-gradient(#060a1c 0%, #0e1830 55%, #05060c 100%)");
      const far = el("div", "sly-ridge sly-ridge-far", s);
      const near = el("div", "sly-ridge sly-ridge-near", s);
      el("div", "sly-fog", s);
      return s;
    };
    const hero = (size, x, y, cls = "") => box(moverEl, size, x, y, `sly-hero ${cls}`);

    // ---- A: a katana slides out of the dark and catches fire (0 - B) ----
    const a = cut("radial-gradient(circle at 50% 55%, #2a0a06 0, #0a0406 55%, #030203 100%)");
    const bw = vw * (vw > vh ? 1.05 : 1.7);
    const bk = katanaSVG(bw, true);
    bk.classList.add("sly-open-katana");
    bk.style.cssText = `width:${bw}px;height:${bw * 0.118}px;left:${vw / 2 - bw / 2}px;top:${vh * 0.5 - bw * 0.059}px;`;
    a.append(bk);
    bk.animate([{ transform: `translateX(${-vw * 0.35}px) rotate(-14deg)`, opacity: 0 }, { transform: "translateX(0) rotate(-14deg)", opacity: 1, offset: 0.55 }, { transform: `translateX(${vw * 0.02}px) rotate(-14deg)`, opacity: 1 }], { duration: SLY.B, easing: "cubic-bezier(.15,.8,.2,1)", fill: "forwards" });
    const glint = el("div", "sly-glint", a);
    glint.animate([{ transform: "translateX(-60vw) skewX(-20deg)", opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: "translateX(60vw) skewX(-20deg)", opacity: 0 }], { duration: 420, delay: 260, easing: "ease-in-out", fill: "both" });
    // flame catches along the blade
    const ang = (-14 * Math.PI) / 180;
    fire(a, () => { const t = (Math.random() - 0.5) * bw * 0.6; return { x: vw / 2 + Math.cos(ang) * t, y: vh * 0.5 + Math.sin(ang) * t }; }, { size: vmin * 0.16, rise: vmin * 0.4, spread: 10, ms: 26, life: 800 });
    orbs(a, vw / 2, vh * 0.5, 14, vw * 0.8, 700, 10, -120);

    // ---- B: the hero in a wall of fire (B - C) ----
    at(SLY.B, () => {
      flash(layer, "#ffd0ea", 160);
      const s = cut("#2a0508", "sly-wallscene");
      const bars = LITE ? 16 : 30;
      const wallBars = el("div", "sly-wallbars", s);
      for (let k = 0; k < bars; k += 1) {
        const bar = el("div", "sly-wall-bar", wallBars);
        const inner = el("i", "sly-bar-in", bar);
        inner.style.animationDuration = `${0.22 + Math.random() * 0.3}s`;
        inner.style.animationDelay = `-${Math.random()}s`;
        Object.assign(bar.style, { left: `${(k / bars) * 100 + (Math.random() - 0.5) * 2}%`, width: `${1.4 + Math.random() * 5}%` });
        bar.animate([{ transform: "scaleY(0)", opacity: 1 }, { transform: "scaleY(1)", opacity: 1, offset: 0.2 }, { transform: "scaleY(.92)", opacity: 1, offset: 0.6 }, { transform: "scaleY(1)", opacity: 1 }],
          { duration: 700 + Math.random() * 500, delay: Math.random() * 90, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
      }
      const gfB = glFire(s, { left: 0, top: vh * 0.25, width: vw, height: vh * 0.75 }, 0, 0.9);
      if (gfB) gfB.canvas.style.zIndex = "1"; else fire(s, () => ({ x: vw / 2, y: vh * 0.98 }), { size: vmin * 0.34, rise: vmin * 0.6, spread: vw, ms: 28, life: 800 });
      const size = vmin * 0.82;
      const h = hero(size, vw / 2, vh * 0.43, "sly-hero-hot");
      fire(s, () => ({ x: vw / 2, y: vh * 0.82 }), { size: vmin * 0.2, rise: vmin * 0.55, spread: vmin * 0.8, ms: 32 });
      // the flame-pattern mark that rides the forehead
      const mark = document.createElementNS(SVGNS, "svg");
      mark.setAttribute("viewBox", "0 0 100 40");
      mark.setAttribute("class", "sly-mark");
      mark.innerHTML = `<path d="M50,36 C40,22 52,16 46,6 C60,14 68,26 58,36 Z M30,30 C18,26 22,12 34,10 C28,18 36,22 40,24 Z M70,30 C82,26 78,12 66,10 C72,18 64,22 60,24 Z" fill="#e0143a" stroke="#12020a" stroke-width="2"/>`;
      h.append(mark);
      h.animate([{ transform: "scale(.9) translateY(4%)" }, { transform: "scale(1.22) translateY(0)" }], { duration: SLY.C - SLY.B, easing: "cubic-bezier(.2,.6,.3,1)", fill: "forwards" });
      const cap = el("div", "sly-caption", stage);
      const slam = (html) => {
        cap.innerHTML = html;
        cap.animate([{ transform: "scale(1.7) skewX(-8deg)", opacity: 0 }, { transform: "scale(1) skewX(-8deg)", opacity: 1, offset: 0.35 }, { transform: "scale(1) skewX(-8deg)", opacity: 1 }], { duration: 380, easing: "cubic-bezier(.1,.9,.2,1)", fill: "forwards" });
      };
      slam("<small>Sun Breathing</small>Hinokami Kagura");
      at(820, () => slam("<small>Thirteenth Form</small>Dragon Sun Halo Dance"));
      const kv = el("div", "sly-kanji-v", stage);
      kv.textContent = "ヒノカミ神楽";
      kv.animate([{ opacity: 0, transform: "translateY(-14%)" }, { opacity: 1, transform: "none" }], { duration: 380, easing: "cubic-bezier(.1,.9,.2,1)", fill: "forwards" });
      // the subtitle and kanji stay up through the slash, then fade
      at(SLY.F - SLY.B + 900, () => {
        [cap, kv].forEach((n) => n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" }));
        at(420, () => { cap.remove(); kv.remove(); });
      });
    });

    // ---- C: night wide, the katana is drawn (C - D) ----
    const portrait = vh > vw;
    const mx = vw * (portrait ? 0.26 : 0.27);
    const my = vh * (portrait ? 0.52 : 0.62);
    const msize = portrait ? vw * 0.46 : vmin * 0.42;
    const kx = vw * (portrait ? 0.76 : 0.74);
    const blade = portrait ? 1.3 : 1.9;
    let heroBox = null;
    let kingBox = null;
    let katana = null;
    at(SLY.C, () => {
      flash(layer, "#ffffff", 90);
      night();
      heroBox = hero(msize, mx, my);
      kingBox = box(kingEl, msize, kx, my, "sly-king-night");
      kingBox.animate([{ opacity: 0, transform: "scale(.9)" }, { opacity: 1, transform: "scale(1)" }], { duration: 400, fill: "forwards" });
      katana = katanaSVG(msize * blade);
      katana.classList.add("sly-katana");
      katana.style.cssText = `width:${msize * blade}px;height:${msize * blade * 0.118}px;left:${msize * 0.62}px;top:${msize * 0.34}px;`;
      heroBox.append(katana);
      katana.animate([{ transform: "rotate(-96deg)", opacity: 0 }, { transform: "rotate(-34deg)", opacity: 1, offset: 0.6 }, { transform: "rotate(-34deg)", opacity: 1 }], { duration: 620, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
      heroBox.animate([{ transform: "translateY(0)" }, { transform: "translateY(-1.5%)" }, { transform: "translateY(0)" }], { duration: 600, iterations: 2 });
      orbs(current, mx + msize, my - msize * 0.6, 8, vw * 0.3, 900, 8, -90);
      fire(current, () => ({ x: mx + (Math.random() - 0.5) * msize * 0.4, y: my + msize * 0.3 }), { size: vmin * 0.1, rise: vmin * 0.3, pink: true, spread: msize * 0.5, ms: 70 });
    });

    // ---- D: the piece draws back for the dash (D - F) ----
    at(SLY.D, () => {
      stopFire();
      const pull = vw * 0.07;
      heroBox.animate([{ transform: "translate(0,0) rotate(0) scale(1)" }, { transform: `translate(${-pull}px, ${msize * 0.04}px) rotate(-11deg) scale(1.04, .94)` }], { duration: SLY.F - SLY.D - 40, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" });
      katana.animate([{ transform: "rotate(-34deg)" }, { transform: "rotate(-48deg)", offset: 0.15 }, { transform: "rotate(-172deg)" }], { duration: SLY.F - SLY.D - 40, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" });
      // power gathers: streaks rush in toward the piece and flame builds at its feet
      for (let i = 0; i < LITE_N(24); i += 1) {
        const line = el("div", "sly-charge", current);
        const ang = Math.random() * 360;
        const R = vmin * (0.5 + Math.random() * 0.4);
        Object.assign(line.style, { left: `${mx - pull}px`, top: `${my}px`, width: `${vmin * (0.12 + Math.random() * 0.12)}px` });
        line.animate([{ transform: `rotate(${ang}deg) translateX(${R}px)`, opacity: 0 }, { opacity: 1, offset: 0.45 }, { transform: `rotate(${ang}deg) translateX(${R * 0.18}px)`, opacity: 0 }],
          { duration: 420 + Math.random() * 260, delay: Math.random() * 520, easing: "cubic-bezier(.4,0,.9,.6)", fill: "both" });
      }
      fire(current, () => ({ x: mx - pull + (Math.random() - 0.5) * msize * 0.5, y: my + msize * 0.3 }), { size: vmin * 0.16, rise: vmin * 0.45, pink: true, spread: msize * 0.4, ms: 30, life: 800 });
      fire(current, () => ({ x: mx - pull + msize * 0.1, y: my - msize * 0.1 }), { size: vmin * 0.07, rise: vmin * 0.25, spread: msize * 0.7, ms: 55 });
      kingBox.animate([{ transform: "translate(0,0)" }, { transform: "translate(-3px,1px)" }, { transform: "translate(3px,-1px)" }, { transform: "translate(0,0)" }], { duration: 100, iterations: 6, easing: "steps(2)" });
    });

    // ---- F: the dash and the cut (F - G) ----
    at(SLY.F, () => {
      stopFire();
      const h = heroBox;
      const k = kingBox;
      const pull = vw * 0.07;
      const line = el("div", "sly-hline", current);
      line.style.top = `${my - 2}px`;
      line.animate([{ transform: "scaleX(0)", opacity: 1 }, { transform: "scaleX(1)", opacity: 1, offset: 0.2 }, { transform: "scaleX(1)", opacity: 0.0 }], { duration: 520, easing: "cubic-bezier(.1,.9,.2,1)", fill: "forwards" });
      katana.animate([{ transform: "rotate(-172deg)" }, { transform: "rotate(-2deg)" }], { duration: 110, easing: "cubic-bezier(.5,0,.9,.3)", fill: "forwards" });
      const dist = kx - mx + pull + msize * 0.5;
      h.animate([{ transform: `translate(${-pull}px, ${msize * 0.04}px) rotate(-11deg) scale(1.04, .94)` }, { transform: `translate(${dist - pull}px, 0) rotate(0) scale(1.05, .96)` }], { duration: 120, easing: "cubic-bezier(.4,0,.8,.5)", fill: "forwards" });
      for (let g = 1; g <= 4; g += 1) {
        at(g * 24, () => {
          const ghost = hero(msize, mx - pull + (dist * g) / 5, my, "sly-ghost");
          ghost.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 320, fill: "forwards" });
          at(340, () => ghost.remove());
        });
      }
      // the cut lands
      at(105, () => {
        flash(layer, "#ffffff", 120);
        shake(stage, 10, 260);
        const cutLine = el("div", "sly-cutline", current);
        Object.assign(cutLine.style, { left: `${kx - vmin * 0.28}px`, top: `${my}px`, width: `${vmin * 0.56}px` });
        cutLine.animate([{ transform: "rotate(-36deg) scaleX(0)", opacity: 1 }, { transform: "rotate(-36deg) scaleX(1)", opacity: 1, offset: 0.2 }, { transform: "rotate(-36deg) scaleX(1)", opacity: 0 }], { duration: 560, easing: "ease-out", fill: "forwards" });
        k.remove();
        [["polygon(0 0, 100% 0, 100% 30%, 0 70%)", -1, -1], ["polygon(0 70%, 100% 30%, 100% 100%, 0 100%)", 1, 1]].forEach(([clip, dx, dy]) => {
          const half = cloneOf(kingEl, { left: kx - msize / 2, top: my - msize / 2, width: msize, height: msize }, current, "mate-piece sly-actor sly-half");
          half.style.clipPath = clip;
          half.animate([{ transform: "translate(0,0) rotate(0)", opacity: 1, filter: "brightness(3) sepia(1) saturate(4)" },
            { transform: `translate(${dx * 26}px, ${dy * 14}px) rotate(${dx * 3}deg)`, opacity: 1, filter: "brightness(1.6) sepia(1) saturate(5) hue-rotate(-12deg)", offset: 0.12 },
            { transform: `translate(${dx * 46}px, ${dy * 22 + 20}px) rotate(${dx * 6}deg)`, opacity: 1, filter: "brightness(.55) sepia(1) saturate(3)", offset: 0.6 },
            { transform: `translate(${dx * 90}px, ${dy * 40 + 150}px) rotate(${dx * 16}deg)`, opacity: 0, filter: "brightness(.2)" }],
            { duration: 1500, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" });
          // the halves burn as they fall apart
          const hx = kx + dx * msize * 0.18;
          fire(current, () => ({ x: hx + (Math.random() - 0.5) * msize * 0.5, y: my + (Math.random() - 0.2) * msize * 0.5 }), { size: vmin * 0.2, rise: vmin * 0.5, spread: msize * 0.3, ms: 34, life: 1000, maxMs: 1300 });
          at(1560, () => half.remove());
        });
        // debris and the big sweeping flame arcs around the impact
        for (let i = 0; i < LITE_N(8); i += 1) {
          const shard = el("div", "sly-shard", current);
          const sz = 6 + Math.random() * 16;
          const ang = Math.random() * Math.PI * 2;
          const d = vmin * (0.2 + Math.random() * 0.5);
          Object.assign(shard.style, { left: `${kx}px`, top: `${my}px`, width: `${sz}px`, height: `${sz * 0.6}px` });
          shard.animate([{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: `translate(${Math.cos(ang) * d}px, ${Math.sin(ang) * d + 40}px) rotate(${Math.random() * 540}deg)`, opacity: 0 }], { duration: 600 + Math.random() * 500, easing: "cubic-bezier(.2,.8,.3,1)", fill: "forwards" });
        }
        swoosh(current, kx, my, -28, vw * 0.8, vmin * 0.55, 620);
        at(90, () => swoosh(current, kx, my, 22, vw * 0.7, vmin * 0.5, 620));
        at(260, () => swoosh(current, kx, my, 8, vw * 0.95, vmin * 0.4, 600));
        orbs(current, kx, my, 14, vmin * 0.9, 900, 22, -80);
        const gfK = glFire(current, { left: kx - msize * 1.1, top: my - msize * 1.5, width: msize * 2.2, height: msize * 2.4 }, 1, 0.1);
        if (gfK) {
          gfK.canvas.style.zIndex = "1";
          const t1 = performance.now();
          const grow = () => { const e = performance.now() - t1; gfK.level = e < 250 ? 0.1 + (e / 250) * 0.7 : Math.max(0.2, 0.8 - (e - 900) / 700); if (e < 1700 && !gfK.stop) requestAnimationFrame(grow); else gfK.stop = true; };
          grow();
        } else fire(current, () => ({ x: kx, y: my + msize * 0.2 }), { size: vmin * 0.3, rise: vmin * 0.6, spread: msize * 1.2, ms: 30, life: 1100, maxMs: 1500 });
        fire(current, () => ({ x: mx + (kx - mx) * Math.random(), y: my + msize * 0.3 }), { size: vmin * 0.12, rise: vmin * 0.3, spread: 20, ms: 90, maxMs: 800 });
      });
    });

    // ---- G: close-up under a rain of sparks, then out (G - END) ----
    return new Promise((resolve) => {
      at(SLY.G, () => {
        cut("radial-gradient(circle at 50% 55%, #7a1a0a 0, #2a0610 50%, #08030a 100%)");
        const h = hero(vmin * 0.8, vw / 2, vh * 0.56, "sly-hero-hot");
        h.animate([{ transform: "scale(.95)" }, { transform: "scale(1.12)" }], { duration: SLY.END - SLY.G, easing: "cubic-bezier(.2,.6,.3,1)", fill: "forwards" });
        const gfG = glFire(current, { left: 0, top: vh * 0.3, width: vw, height: vh * 0.7 }, 0, 1);
        if (!gfG) fire(current, () => ({ x: vw / 2, y: vh * 0.9 }), { size: vmin * 0.4, rise: vmin * 0.8, spread: vw * 0.9, ms: 26, life: 950 });
        fire(current, () => ({ x: vw / 2, y: vh * 0.78 }), { size: vmin * 0.22, rise: vmin * 0.6, spread: vmin * 0.7, ms: 34 });
        orbs(current, vw / 2, vh * 0.6, 28, vw * 0.9, 900, 34, -160);
        orbs(current, vw / 2, vh * 0.6, 16, vw * 0.9, 700, 12, -100);
        at(150, () => swoosh(current, vw * 0.5, vh * 0.6, -14, vw * 1.3, vmin * 0.5, 560, "pink"));
      });
      at(SLY.END - 160, () => flash(layer, "#ffffff", 300));
      at(SLY.END, () => {
        alive = false;
        stopFire();
        stage.remove();
        boardFrame.style.filter = "";
        resolve();
      });
    });
  }


  // "Revenant Mate": an original summoning sequence. The mating piece calls a colossal stone
  // hand up through the cracked floor and it closes on the king.
  const WD = { A: 0, B: 1400, C: 2600, S: 3600, D: 7600, E: 8500, END: 11500 };

  function revenantSound(ctx, now) {
    const master = ctx.createGain();
    master.gain.value = 0.75;
    master.connect(ctx.destination);
    const S = (ms) => ms / 1000;
    const env = (g, at, peak, atk, len) => {
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(peak, now + at + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + len);
    };
    // deep drone that swells the whole way in
    [55, 55.7, 82.4].forEach((f, i) => {
      const o = ctx.createOscillator(); const lp = ctx.createBiquadFilter(); const g = ctx.createGain();
      o.type = "sawtooth"; o.frequency.value = f;
      lp.type = "lowpass"; lp.frequency.setValueAtTime(120, now); lp.frequency.exponentialRampToValueAtTime(700, now + S(WD.E));
      g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(0.2 - i * 0.04, now + S(WD.D)); g.gain.exponentialRampToValueAtTime(0.0001, now + S(WD.END));
      o.connect(lp).connect(g).connect(master); o.start(now); o.stop(now + S(WD.END) + 0.1);
    });
    // a hollow choir: stacked saws through vowel-ish bandpasses
    [[220, 600], [277.2, 900], [330, 1200], [440, 800]].forEach(([f, fc], i) => {
      const o = ctx.createOscillator(); const bp = ctx.createBiquadFilter(); const g = ctx.createGain(); const lfo = ctx.createOscillator(); const lg = ctx.createGain();
      o.type = "sawtooth"; o.frequency.value = f;
      lfo.frequency.value = 4.5 + i * 0.4; lg.gain.value = 3; lfo.connect(lg).connect(o.frequency); lfo.start(now);
      bp.type = "bandpass"; bp.frequency.value = fc; bp.Q.value = 6;
      g.gain.setValueAtTime(0.0001, now + S(WD.B)); g.gain.exponentialRampToValueAtTime(0.05, now + S(WD.D)); g.gain.exponentialRampToValueAtTime(0.0001, now + S(WD.E) + 0.3);
      o.connect(bp).connect(g).connect(master); o.start(now + S(WD.B)); o.stop(now + S(WD.E) + 0.4); lfo.stop(now + S(WD.E) + 0.4);
    });
    const thump = (at, peak, f = 70, len = 0.6) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(f * 1.8, now + at); o.frequency.exponentialRampToValueAtTime(f * 0.5, now + at + len * 0.6);
      env(g, at, peak, 0.01, len); o.connect(g).connect(master); o.start(now + at); o.stop(now + at + len + 0.05);
    };
    const burst = (at, len, from, to, peak, type = "bandpass") => {
      const src = noise(ctx, len + 0.1); const f = ctx.createBiquadFilter(); const g = ctx.createGain();
      f.type = type; f.frequency.setValueAtTime(from, now + at); f.frequency.exponentialRampToValueAtTime(to, now + at + len); f.Q.value = 1.2;
      env(g, at, peak, Math.min(0.05, len / 3), len); src.connect(f).connect(g).connect(master); src.start(now + at);
    };
    // slow heartbeat, then ground cracks, then the rise and the crush
    { let t = 0.2; let gap = 0.9; let k = 0; while (t < S(WD.D)) { thump(t, Math.min(0.9, 0.35 + k * 0.025), 60, 0.35); thump(t + 0.22, 0.25, 55, 0.3); t += gap; gap = Math.max(0.3, gap * 0.92); k += 1; } }
    // the summoning rite: a rising shimmer and two arrival hits
    burst(S(WD.S), S(WD.D - WD.S), 400, 4200, 0.22);
    thump(S(WD.S) + 2.0, 0.7, 55, 0.8); thump(S(WD.S) + 2.4, 0.7, 55, 0.8);
    for (let i = 0; i < 9; i += 1) burst(S(WD.C) + i * 0.1 + Math.random() * 0.05, 0.08, 3000, 700, 0.16, "highpass");
    burst(S(WD.C) + 0.3, S(WD.S - WD.C), 80, 380, 0.5, "lowpass");
    thump(S(WD.D), 0.9, 50, 1);
    burst(S(WD.D), 0.9, 900, 90, 0.5);
    // the squeeze: a groan that climbs, then the detonation
    burst(S(WD.E) + 0.45, 1.1, 90, 900, 0.45, "bandpass");
    { const o = ctx.createOscillator(); const g = ctx.createGain(); o.type = "sawtooth"; o.frequency.setValueAtTime(40, now + S(WD.E) + 0.4); o.frequency.exponentialRampToValueAtTime(220, now + S(WD.E) + 1.55); env(g, S(WD.E) + 0.4, 0.22, 1.1, 1.2); o.connect(g).connect(master); o.start(now + S(WD.E) + 0.4); o.stop(now + S(WD.E) + 1.7); }
    thump(S(WD.E) + 1.55, 1.1, 46, 1.2);
    burst(S(WD.E) + 1.55, 0.8, 5000, 200, 0.75);
    burst(S(WD.E) + 1.6, 1.6, 600, 60, 0.45, "lowpass");
  }

  function revenantHand() {
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 240 330");
    svg.setAttribute("class", "wd-hand");
    const fingers = [[74, 105, -8], [102, 128, -2], [130, 120, 3], [158, 92, 9]];
    let f = "";
    fingers.forEach(([cx, len, rot], i) => {
      f += `<g class="wd-fing wd-fing${i}" style="transform-origin:${cx}px 175px"><rect x="${cx - 13}" y="${175 - len}" width="26" height="${len + 8}" rx="13" fill="url(#wdg)" stroke="#12151c" stroke-width="3.5" transform="rotate(${rot} ${cx} 175)"/><path d="M${cx - 9},${175 - len * 0.45} h18 M${cx - 9},${175 - len * 0.78} h18" stroke="#12151c" stroke-width="2.4" stroke-linecap="round" opacity=".7"/></g>`;
    });
    svg.innerHTML = `<defs><linearGradient id="wdg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fbf6e4"/><stop offset=".6" stop-color="#e2dac0"/><stop offset="1" stop-color="#b9b196"/></linearGradient></defs>
      <rect x="84" y="240" width="76" height="120" rx="14" fill="url(#wdg)" stroke="#12151c" stroke-width="3.5"/>
      <g class="wd-thumb" style="transform-origin:62px 215px"><rect x="30" y="150" width="30" height="86" rx="15" fill="url(#wdg)" stroke="#12151c" stroke-width="3.5" transform="rotate(-24 45 236)"/></g>
      ${f}
      <rect x="60" y="162" width="120" height="96" rx="40" fill="url(#wdg)" stroke="#12151c" stroke-width="3.5"/>
      <path d="M92,190 l14,16 l-6,20 M150,178 l-10,22 l12,14 M118,236 l8,-14" fill="none" stroke="#12151c" stroke-width="2.4" stroke-linecap="round" opacity=".65"/>`;
    return svg;
  }

  function revenant(ctx) {
    const { layer, kingRect, kingEl, boardFrame } = ctx;
    const moverEl = ctx.moverEl || kingEl;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const vmin = Math.min(vw, vh);
    const portrait = vh > vw;
    const timers = [];
    const at = (ms, fn) => timers.push(window.setTimeout(fn, ms));
    const stage = el("div", "wd-stage", layer);
    // adaptive quality: if frames run long, strip the filters for the rest of the sequence
    let wdAlive = true;
    const wdProbe = () => {
      if (LITE || stage.classList.contains("wd-lite")) return;
      let n = 0; let first = 0;
      const tick = (t) => {
        if (!wdAlive) return;
        n += 1; if (n === 1) first = t;
        if (n >= 5 && (n === 16 || t - first >= 400)) { if ((t - first) / (n - 1) > 26) stage.classList.add("wd-lite"); return; }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    [WD.B + 200, WD.C + 100, WD.S + 600, WD.S + 2400, WD.D + 150, WD.E + 200].forEach((ms) => window.setTimeout(wdProbe, ms));
    let current = null;
    const cut = (bg) => {
      const prev = current;
      current = el("div", "wd-scene", stage);
      current.style.background = bg;
      if (prev) at(40, () => prev.remove());
      return current;
    };
    const actor = (src, size, x, y, cls = "") => cloneOf(src, { left: x - size / 2, top: y - size / 2, width: size, height: size }, current || stage, `mate-piece wd-actor ${cls}`);
    const kx = kingRect.left + kingRect.width / 2;
    const ky = kingRect.top + kingRect.height / 2;
    // cinematic bars and film grain stay up for the whole sequence
    const barH = vh * (portrait ? 0.2 : 0.11);
    const top = el("div", "wd-bar", stage); top.style.cssText = `top:0;height:${barH}px`;
    const bot = el("div", "wd-bar", stage); bot.style.cssText = `bottom:0;height:${barH}px`;
    const sub = el("div", "wd-sub", stage);
    // the incantation: shown as subtitles and, where the browser has a voice, muttered low
    const chant = (html) => {
      say(html);
      if (!ctx.sound || !window.speechSynthesis) return;
      try {
        const u = new SpeechSynthesisUtterance(html.replace(/<[^>]+>/g, "").replace(/—/g, ","));
        u.pitch = 0.05; u.rate = 0.62; u.volume = 0.9; u.lang = "en-GB";
        window.speechSynthesis.speak(u);
      } catch (e) { /* no voice available */ }
    };
    const say = (html) => { sub.innerHTML = html; sub.animate([{ opacity: 0, letterSpacing: ".3em" }, { opacity: 1, letterSpacing: ".12em" }], { duration: 700, easing: "ease-out", fill: "forwards" }); };
    const dust = (parent, x, y, n, spread, dur) => {
      for (let i = 0; i < LITE_N(n); i += 1) {
        const d = el("div", "wd-dust", parent);
        const s = 3 + Math.random() * 7;
        Object.assign(d.style, { left: `${x + (Math.random() - 0.5) * spread}px`, top: `${y + (Math.random() - 0.5) * 30}px`, width: `${s}px`, height: `${s}px` });
        d.animate([{ transform: "translate(0,0)", opacity: 0 }, { opacity: 0.9, offset: 0.2 }, { transform: `translate(${(Math.random() - 0.5) * spread * 0.6}px, ${-vmin * (0.1 + Math.random() * 0.4)}px)`, opacity: 0 }], { duration: dur * (0.6 + Math.random() * 0.8), easing: "ease-out", fill: "forwards" });
      }
    };

    // ---- A: a cold light on the piece, alone (0 - B) ----
    const a = cut("radial-gradient(ellipse at 50% 38%, #1d2a3a 0, #0a0f18 55%, #020306 100%)");
    const cone = el("div", "wd-cone", a);
    cone.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, fill: "forwards" });
    const h1 = actor(moverEl, vmin * (portrait ? 0.7 : 0.5), vw / 2, vh * 0.52, "wd-cold");
    h1.animate([{ transform: "scale(.94)", opacity: 0 }, { opacity: 1, offset: 0.35 }, { transform: "scale(1.1)", opacity: 1 }], { duration: WD.B, easing: "ease-out", fill: "forwards" });
    chant("Bone of the board, ash of the crown —");

    // ---- B: extreme close-up (B - C) ----
    at(WD.B, () => {
      const b = cut("radial-gradient(ellipse at 50% 30%, #2c4a66 0, #0c1520 60%, #020305 100%)");
      const h = actor(moverEl, vmin * (portrait ? 1.6 : 1.5), vw / 2, vh * 0.78, "wd-cold wd-rim");
      h.animate([{ transform: "scale(1)" }, { transform: "scale(1.14)" }], { duration: WD.C - WD.B, easing: "linear", fill: "forwards" });
      dust(b, vw / 2, vh * 0.8, 14, vw * 0.7, 1400);
      chant("By the sixty-four graves beneath my feet,");
    });

    // ---- C: wide empty floor, the ground cracks (C - D) ----
    at(WD.C, () => {
      const c = cut("linear-gradient(#05080e 0, #0b121c 48%, #0f1824 100%)");
      const floor = el("div", "wd-floor", c);
      const hz = vh * 0.46;
      floor.style.top = `${hz}px`;
      const px = vw / 2;
      const py = vh * (portrait ? 0.7 : 0.74);
      const tiny = actor(moverEl, vmin * 0.16, px - vw * 0.2, py - vmin * 0.02, "wd-cold");
      const svg = document.createElementNS(SVGNS, "svg");
      svg.setAttribute("class", "wd-cracks");
      svg.setAttribute("width", vw); svg.setAttribute("height", vh);
      let lines = "";
      for (let i = 0; i < (LITE ? 8 : 10); i += 1) {
        const ang = (i / 10) * Math.PI * 2 + Math.random() * 0.2;
        const len = vmin * (0.5 + Math.random() * 0.9);
        const mx = px + Math.cos(ang) * len * 0.5 + (Math.random() - 0.5) * 20;
        const my = py + Math.sin(ang) * len * 0.25 + (Math.random() - 0.5) * 12;
        lines += `<polyline class="wd-crack" points="${px},${py} ${mx},${my} ${px + Math.cos(ang) * len},${py + Math.sin(ang) * len * 0.5}" style="animation-delay:${Math.random() * 500}ms"/>`;
      }
      svg.innerHTML = lines + `<circle cx="${px}" cy="${py}" r="${vmin * 0.012}" fill="#fff"/>`;
      c.append(svg);
      
      // anime speed lines rushing in on the point: tapered, transform/opacity only
      for (let i = 0; i < LITE_N(18); i += 1) {
        const L = vmin * (0.5 + Math.random() * 0.7);
        const l = el("div", "wd-speed2", c);
        Object.assign(l.style, { left: `${px}px`, top: `${py}px`, width: `${L}px`, height: `${2 + Math.random() * 4}px`, transform: `rotate(${(i / 18) * 360 + Math.random() * 14}deg)` });
        const inner = el("i", "", l);
        inner.animate([{ transform: `translateX(${L * 1.5}px)`, opacity: 0 }, { transform: `translateX(${L * 0.7}px)`, opacity: 0.95, offset: 0.35 }, { transform: `translateX(${L * 0.12}px)`, opacity: 0 }], { duration: 360 + Math.random() * 240, delay: Math.random() * 700, iterations: 2, easing: "cubic-bezier(.3,0,.9,.6)", fill: "both" });
      }
      shake(stage, 4, 700);
      chant("By every piece that fell for me —");
    });

    // ---- S: the rite. A glowing ring is drawn, two shades answer the call (S - D) ----
    at(WD.S, () => {
      const r = cut("radial-gradient(ellipse at 50% 62%, #17283d 0, #070b12 60%, #020306 100%)");
      const floor = el("div", "wd-floor", r);
      floor.style.top = `${vh * 0.46}px`;
      const cx = vw / 2;
      const cy = vh * (portrait ? 0.66 : 0.68);
      const rx = vw * (portrait ? 0.42 : 0.26);
      const ry = rx * 0.32;
      const ring = document.createElementNS(SVGNS, "svg");
      ring.setAttribute("class", "wd-ring");
      ring.setAttribute("width", vw); ring.setAttribute("height", vh);
      let marks = "";
      for (let i = 0; i < 24; i += 1) {
        const an = (i / 24) * Math.PI * 2;
        const x1 = cx + Math.cos(an) * rx * 0.86; const y1 = cy + Math.sin(an) * ry * 0.86;
        const x2 = cx + Math.cos(an) * rx * 1.12; const y2 = cy + Math.sin(an) * ry * 1.12;
        marks += `<line class="wd-rune" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" style="animation-delay:${600 + i * 38}ms"/>`;
      }
      ring.innerHTML = `<ellipse class="wd-ringl" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/><ellipse class="wd-ringl wd-ring2" cx="${cx}" cy="${cy}" rx="${rx * 0.66}" ry="${ry * 0.66}"/>${marks}`;
      r.append(ring);
      // the summoner stands at the rim
      actor(moverEl, vmin * 0.2, cx - rx * 1.25, cy - vmin * 0.02, "wd-cold");
      // two shades rise out of the ring, flicker and trail wisps, then rush together at the centre
      [-1, 1].forEach((d, i) => {
        const sx = cx + d * rx * 0.5;
        const sy = cy - vmin * 0.05;
        const ssize = vmin * (portrait ? 0.34 : 0.3);
        const sh = actor(moverEl, ssize, sx, sy, "wd-shade");
        const rise = 2000 + i * 400;
        // materialise bottom-up out of a pillar of light that only lives for the summon
        sh.animate([{ transform: "translateY(25%) scale(.8)", opacity: 0, clipPath: "inset(100% 0 0 0)" }, { transform: "translateY(10%) scale(.92)", opacity: 1, clipPath: "inset(45% 0 0 0)", offset: 0.4 }, { transform: "translateY(0) scale(1)", opacity: 1, clipPath: "inset(0 0 0 0)", offset: 0.75 }, { transform: "translateY(-3%) scale(1.04)", opacity: 0.9, clipPath: "inset(0 0 0 0)" }], { duration: 1300, delay: rise, easing: "cubic-bezier(.25,.8,.3,1)", fill: "both" });
        const beam = el("div", "wd-beam", r);
        beam.style.cssText = `left:${sx - vmin * 0.06}px;top:${cy - vh * 0.55}px;width:${vmin * 0.12}px;height:${vh * 0.55}px;transform-origin:50% 100%`;
        beam.animate([{ opacity: 0, transform: "scaleY(0) scaleX(.4)" }, { opacity: 1, transform: "scaleY(1) scaleX(1)", offset: 0.22 }, { opacity: 0.85, transform: "scaleY(1) scaleX(1)", offset: 0.6 }, { opacity: 0, transform: "scaleY(1) scaleX(.5)" }], { duration: 1500, delay: rise - 150, easing: "ease-out", fill: "both" });
        // a ground flare where it forms
        const flare = el("div", "wd-flare", r);
        flare.style.cssText = `left:${sx - ssize * 0.6}px;top:${sy + ssize * 0.25}px;width:${ssize * 1.2}px;height:${ssize * 0.3}px`;
        flare.animate([{ opacity: 0, transform: "scale(.3)" }, { opacity: 1, transform: "scale(1)", offset: 0.3 }, { opacity: 0.35, transform: "scale(1.1)" }], { duration: 1500, delay: rise - 100, fill: "both" });
        // wisps streaming up off the shade
        for (let k = 0; k < LITE_N(7); k += 1) {
          const w = el("div", "wd-wisp", r);
          Object.assign(w.style, { left: `${sx + (Math.random() - 0.5) * ssize * 0.7}px`, top: `${sy}px`, height: `${vmin * (0.1 + Math.random() * 0.14)}px` });
          w.animate([{ transform: "translateY(0)", opacity: 0 }, { opacity: 0.8, offset: 0.25 }, { transform: `translateY(${-vmin * 0.4}px)`, opacity: 0 }], { duration: 900 + Math.random() * 500, delay: rise + 500 + Math.random() * 600, iterations: 2, fill: "both", easing: "ease-out" });
        }
        // at the end of the rite they dash together, leaving afterimages
        const go = WD.D - WD.S - 650;
        at(go, () => {
          for (let k = 0; k < (LITE ? 3 : 6); k += 1) {
            at(k * 60, () => {
              const t = k / 6;
              const gh = actor(moverEl, ssize, sx - d * rx * 0.5 * t * 1.2, sy, "wd-shade");
              gh.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 320, fill: "forwards" });
              at(340, () => gh.remove());
            });
          }
          sh.animate([{ transform: "translateY(-3%) scale(1.04)", opacity: 0.9 }, { transform: `translate(${-d * rx * 0.5}px, 0) scale(1.15)`, opacity: 1, offset: 0.85 }, { transform: `translate(${-d * rx * 0.5}px, 0) scale(.4)`, opacity: 0 }], { duration: 450, easing: "cubic-bezier(.6,0,.9,.4)", fill: "forwards" });
        });
      });
      at(WD.D - WD.S - 200, () => { flash(layer, "#e8f1ff", 160); shake(stage, 12, 260); });
      // motes streaming into the circle
      for (let i = 0; i < LITE_N(34); i += 1) {
        const m = el("div", "wd-dust", r);
        const an = Math.random() * Math.PI * 2;
        const dist = vmin * (0.5 + Math.random() * 0.6);
        const s0 = 3 + Math.random() * 5;
        Object.assign(m.style, { left: `${cx}px`, top: `${cy}px`, width: `${s0}px`, height: `${s0}px`, background: "#bcd8ff" });
        m.animate([{ transform: `translate(${Math.cos(an) * dist}px, ${Math.sin(an) * dist * 0.5}px)`, opacity: 0 }, { opacity: 1, offset: 0.4 }, { transform: "translate(0,0)", opacity: 0 }], { duration: 900 + Math.random() * 700, delay: Math.random() * (WD.D - WD.S - 900), iterations: 1, easing: "ease-in", fill: "both" });
      }
      r.animate([{ transform: "scale(1)" }, { transform: "scale(1.12)" }], { duration: WD.D - WD.S, easing: "ease-in", fill: "forwards" });
      shake(stage, 5, 600);
      chant("I open the door that was never meant to open.");
      at(1900, () => chant("Rise from the hollow. Hear the crown."));
      at(3000, () => { flash(layer, "#bcd8ff", 140); chant("<b>Answer — IVORY REVENANT.</b>"); });
    });

    // the Ivory Revenant itself: a colossal, stone-white version of the mating piece with hollow eyes
    const colossus = (parent, startAt, rise = true) => {
      const size = vmin * (portrait ? 1.5 : 1.35);
      const c = actor(moverEl, size, vw / 2, vh * 0.36, "wd-colossus");
      parent.append(c);
      const eyes = el("div", "wd-eyes", c);
      eyes.innerHTML = "<i></i><i></i>";
      if (rise) c.animate([{ transform: "translateY(35%) scale(.9)", opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: "translateY(0) scale(1)", opacity: 1 }], { duration: WD.E - WD.D, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" });
      return c;
    };

    // ---- D: the stone hand rises toward the camera (D - E) ----
    at(WD.D, () => {
      const d = cut("radial-gradient(ellipse at 50% 70%, #3a4658 0, #0b1018 62%, #020306 100%)");
      colossus(d, 0);
      const hand = revenantHand();
      const hh = vh * (portrait ? 0.95 : 1.15);
      hand.style.cssText = `position:absolute;left:${vw / 2 - hh * 0.36}px;top:${vh - hh * 0.2}px;height:${hh}px;width:${hh * 0.727}px;z-index:2;overflow:visible`;
      d.append(hand);
      hand.animate([{ transform: "translateY(60%) scale(.5)" }, { transform: `translateY(${-vh * 0.62}px) scale(1.1)` }], { duration: WD.E - WD.D, easing: "cubic-bezier(.15,.85,.2,1)", fill: "forwards" });
      const fs = hand.querySelectorAll(".wd-fing");
      fs.forEach((f, i) => f.animate([{ transform: "rotate(0deg)" }, { transform: `rotate(${(i - 1.5) * 9}deg)` }], { duration: WD.E - WD.D, fill: "forwards" }));
      dust(d, vw / 2, vh * 0.95, 40, vw * 0.9, 1200);
      shake(stage, 12, 500);
      flash(layer, "#dfe9ff", 120);
      say("<b>THE IVORY REVENANT</b>");
      sub.classList.add("wd-big");
    });

    // ---- E: the hand closes on the king (E - END) ----
    return new Promise((resolve) => {
      at(WD.E, () => {
        const e = cut("radial-gradient(circle at 50% 50%, #4a5a70 0, #0c121b 65%, #020306 100%)");
        const ksize = vmin * (portrait ? 0.62 : 0.52);
        const giant = colossus(e, 0, false);
        giant.style.zIndex = "1";
        giant.animate([{ transform: "scale(1)" }, { transform: "scale(1.08) translateY(3%)" }], { duration: WD.END - WD.E, easing: "ease-in", fill: "forwards" });
        const king = actor(kingEl, ksize, vw / 2, vh * 0.54, "wd-king");
        king.style.zIndex = "4";
        const hand = revenantHand();
        const hh = vmin * 1.5;
        hand.style.cssText = `position:absolute;left:${vw / 2 - hh * 0.36}px;top:${vh * 0.54 + ksize * 0.3 - hh * (175 / 330)}px;height:${hh}px;width:${hh * 0.727}px;z-index:3;overflow:visible`;
        e.append(hand);
        hand.animate([{ transform: "translateY(45%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1, offset: 0.4 }, { transform: "translateY(0)", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" });
        hand.querySelectorAll(".wd-fing").forEach((f, i) => f.animate([{ transform: `rotate(${(i - 1.5) * 9}deg) scaleY(1)` }, { transform: `rotate(${(1.5 - i) * 20}deg) scaleY(.82)` }], { duration: 800, delay: 450, easing: "cubic-bezier(.5,0,.8,.4)", fill: "forwards" }));
        hand.querySelector(".wd-thumb").animate([{ transform: "rotate(0)" }, { transform: "rotate(26deg)" }], { duration: 800, delay: 450, fill: "forwards" });
        // the squeeze: the fist closes slowly, light leaks through, the king shudders...
        const fistGlow = el("div", "wd-fistglow", e);
        fistGlow.style.cssText = `left:${vw / 2 - ksize * 0.7}px;top:${vh * 0.54 - ksize * 0.7}px;width:${ksize * 1.4}px;height:${ksize * 1.4}px`;
        fistGlow.animate([{ opacity: 0, transform: "scale(.6)" }, { opacity: 1, transform: "scale(1.1)" }], { duration: 900, delay: 700, easing: "ease-in", fill: "both" });
        at(700, () => {
          giant.querySelector(".wd-eyes").classList.add("wd-flare");
          const cr = document.createElementNS(SVGNS, "svg");
          cr.setAttribute("viewBox", "0 0 100 100");
          cr.style.cssText = `position:absolute;left:${vw / 2 - ksize * 0.5}px;top:${vh * 0.54 - ksize * 0.5}px;width:${ksize}px;height:${ksize}px;z-index:6`;
          cr.innerHTML = '<g fill="none" stroke="#fff" stroke-linecap="round"><path class="wd-lk" d="M50,6 L46,28 L56,42 L44,58 L54,74 L48,96" stroke-width="2.6"/><path class="wd-lk" d="M46,28 L28,36 L18,54 M56,42 L74,46 L84,64 M44,58 L26,72 M54,74 L72,84" stroke-width="1.8" style="animation-delay:.25s"/></g>';
          e.append(cr);
          for (let k = 0; k < 7; k += 1) at(k * 110, () => shake(stage, 3 + k * 2, 120));
          king.animate([{ transform: "scale(1)" }, { transform: "scale(.97) translateX(-3px)" }, { transform: "scale(.93) translateX(3px)" }, { transform: "scale(.88) translateX(-3px)" }, { transform: "scale(.82) translateX(3px)" }], { duration: 800, fill: "forwards" });
        });
        // ...then it detonates
        at(1550, () => {
          flash(layer, "#ffffff", 240);
          shake(stage, 22, 650);
          king.remove();
          [["polygon(0 0, 100% 0, 100% 34%, 0 66%)", -1, -1], ["polygon(0 66%, 100% 34%, 100% 100%, 0 100%)", 1, 1]].forEach(([clip, dx, dy]) => {
            const half = cloneOf(kingEl, { left: vw / 2 - ksize * 0.41, top: vh * 0.54 - ksize * 0.41, width: ksize * 0.82, height: ksize * 0.82 }, e, "mate-piece wd-actor wd-king");
            half.style.clipPath = clip; half.style.zIndex = "5";
            half.animate([{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: `translate(${dx * vmin * 0.5}px, ${dy * vmin * 0.2 + vmin * 0.5}px) rotate(${dx * 40}deg)`, opacity: 0 }], { duration: 900, easing: "cubic-bezier(.1,.7,.3,1)", fill: "forwards" });
            at(940, () => half.remove());
          });
          [0, 140].forEach((dl) => { const ring = el("div", "wd-shock", e); ring.style.cssText = `left:${vw / 2}px;top:${vh * 0.54}px`; ring.animate([{ transform: "translate(-50%,-50%) scale(.1)", opacity: 1 }, { transform: `translate(-50%,-50%) scale(${vmin / 60})`, opacity: 0 }], { duration: 700, delay: dl, easing: "cubic-bezier(.1,.8,.3,1)", fill: "both" }); });
          // the fist clenches tighter on the blast and holds, shuddering
          hand.querySelectorAll(".wd-fing").forEach((f, i) => f.animate([{ transform: `rotate(${(1.5 - i) * 20}deg) scaleY(.82)` }, { transform: `rotate(${(1.5 - i) * 32}deg) scaleY(.66)` }], { duration: 200, easing: "cubic-bezier(.1,.9,.2,1)", fill: "forwards" }));
          hand.animate([{ transform: "scale(1)" }, { transform: "scale(.93)" }, { transform: "scale(.95) translateX(2px)" }, { transform: "scale(.95) translateX(-2px)" }, { transform: "scale(.95)" }], { duration: 700, fill: "forwards" });
          fistGlow.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" });
          giant.animate([{ transform: "scale(1.04)" }, { transform: "scale(1.1) translateY(-2%)" }], { duration: 500, easing: "ease-out", fill: "forwards" });
          for (let i = 0; i < LITE_N(34); i += 1) {
            const sh = el("div", "wd-shard", e);
            const sz = 6 + Math.random() * 20;
            const ang = Math.random() * Math.PI * 2;
            const dd = vmin * (0.25 + Math.random() * 0.8);
            Object.assign(sh.style, { left: `${vw / 2}px`, top: `${vh * 0.54}px`, width: `${sz}px`, height: `${sz * 0.6}px` });
            sh.animate([{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: `translate(${Math.cos(ang) * dd}px, ${Math.sin(ang) * dd + 80}px) rotate(${Math.random() * 720}deg)`, opacity: 0 }], { duration: 800 + Math.random() * 700, easing: "cubic-bezier(.15,.8,.3,1)", fill: "forwards" });
            at(1600, () => sh.remove());
          }
          dust(e, vw / 2, vh * 0.58, 36, vw * 0.8, 1300);
        });
        sub.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" });
      });
      at(WD.END - 200, () => flash(layer, "#ffffff", 260));
      at(WD.END, () => { try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) { /* ignore */ } wdAlive = false; stage.remove(); boardFrame.style.filter = ""; resolve(); });
    });
  }

  const RUNNERS = { edit, shatter, fall, glitch, malevolent, hollow, titan, slayer, revenant, "hollow-fired": (ctx) => hollow(ctx, true) };

  // options: {style, sound, winner, kingSquareEl, moverSquareEl, boardFrame}
  // Resolves when the finisher is done so the caller can show the result.
  function play(options) {
    const style = STYLES.includes(options.style) ? options.style : "edit";
    const kingPiece = options.kingSquareEl?.querySelector(".piece");
    if (reduced() || !kingPiece || !document.body.animate) return Promise.resolve();

    // A king low on the board can sit under the fold (or behind the effects), so bring it
    // to the middle of the screen before measuring anything.
    const preRect = options.kingSquareEl.getBoundingClientRect();
    const wanted = window.innerHeight * 0.46;
    const offBy = preRect.top + preRect.height / 2 - wanted;
    if (Math.abs(offBy) > window.innerHeight * 0.08) {
      const behavior = document.documentElement.style.scrollBehavior;
      document.documentElement.style.scrollBehavior = "auto";
      window.scrollBy(0, offBy);
      document.documentElement.style.scrollBehavior = behavior;
    }
    const kingRect = options.kingSquareEl.getBoundingClientRect();
    const frameRect = options.boardFrame.getBoundingClientRect();
    const layer = el("div", `mate-layer mate-${style}${LITE ? " lite" : ""}`, document.body);
    const vignette = el("div", "mate-vignette", layer);
    vignette.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 450, fill: "forwards", easing: "ease-out" });

    // Slow push-in on the mated king.
    const originX = kingRect.left + kingRect.width / 2 - frameRect.left;
    const originY = kingRect.top + kingRect.height / 2 - frameRect.top;
    options.boardFrame.style.transformOrigin = `${originX}px ${originY}px`;
    const isHol = style === "hollow" || style === "hollow-fired";
    const ZOOM = isHol ? 1.08 : 1.45; // Hollow Mate barely pushes in; the big zoom felt too much at the end
    const zoomIn = options.boardFrame.animate(
      [{ transform: "scale(1)" }, { transform: `scale(${ZOOM})` }],
      { duration: 560, easing: "cubic-bezier(.3,.1,.2,1)", fill: "forwards" },
    );

    // Hide the real king while its copy performs.
    kingPiece.style.visibility = "hidden";
    if (options.sound) playMateSound(style, options.customSound);

    const col = options.kingCol ?? 4;
    const moverPiece = options.moverSquareEl?.querySelector(".piece") || null;
    const ctx = { layer, kingRect, kingEl: kingPiece, moverEl: moverPiece, boardFrame: options.boardFrame, kingCol: col, sound: !!options.sound };
    const impact = RUNNERS[style](ctx);

    return impact.then(() => new Promise((resolve) => {
      const bannerEl = banner(layer, options.winner, style);
      bannerEl.animate(
        [{ opacity: 0, transform: `scale(2.6)` }, { opacity: 1, transform: "scale(1)", offset: 0.18 },
         { opacity: 1, transform: "scale(1.04)", offset: 0.9 }, { opacity: 0, transform: "scale(1.1)" }],
        { duration: 1900, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" },
      );
      window.setTimeout(() => {
        const zoomOut = options.boardFrame.animate(
          [{ transform: `scale(${ZOOM})` }, { transform: "scale(1)" }],
          { duration: 500, easing: "ease-in-out", fill: "forwards" },
        );
        zoomOut.finished.then(() => { zoomOut.cancel(); zoomIn.cancel(); }).catch(() => {});
        vignette.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" });
      }, 1500);
      window.setTimeout(() => {
        kingPiece.style.visibility = "";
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

  window.ChessMate = { play, brilliant, slash, STYLES, handSvg: HAND_SVG };
})();
