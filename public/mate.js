// Checkmate finishers: a short cinematic when the game ends in mate.
// Styles: "shatter" (king breaks into shards), "fall" (king topples over),
// "glitch" (RGB-split glitch-out). Everything is drawn in a temporary overlay,
// so the real board is never modified.
(function () {
  const STYLES = ["edit", "shatter", "fall", "glitch"];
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
    word.textContent = "CHECKMATE";
    word.dataset.text = "CHECKMATE";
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

  const RUNNERS = { edit, shatter, fall, glitch };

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
    const ctx = { layer, kingRect, kingEl: kingPiece, boardFrame: options.boardFrame, kingCol: col };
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
        layer.remove();
        options.boardFrame.style.transformOrigin = "";
        resolve();
      }, 2050);
    }));
  }

  // Brilliant-move moment: spotlight the sacrificed piece, push in, sparkle burst,
  // "!!" slam. options: {sound, squareEl, boardFrame, label, san}
  function brilliantSound() {
    const ctx = audioContext();
    if (!ctx) return;
    const t = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.value = 0.35;
    master.connect(ctx.destination);
    // Rising shimmer arpeggio into a bright chime.
    [523.25, 659.25, 783.99, 987.77, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const at = t + i * 0.085;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.7, at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + (i === 4 ? 1.3 : 0.28));
      osc.connect(gain).connect(master);
      osc.start(at);
      osc.stop(at + 1.4);
    });
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(110, t + 0.4);
    sub.frequency.exponentialRampToValueAtTime(45, t + 1.0);
    subGain.gain.setValueAtTime(0.0001, t + 0.4);
    subGain.gain.exponentialRampToValueAtTime(0.9, t + 0.43);
    subGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
    sub.connect(subGain).connect(master);
    sub.start(t + 0.4);
    sub.stop(t + 1.2);
  }

  function brilliant(options) {
    const pieceEl = options.squareEl?.querySelector(".piece");
    if (reduced() || !pieceEl || !document.body.animate) return Promise.resolve();
    const rect = options.squareEl.getBoundingClientRect();
    const frameRect = options.boardFrame.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const layer = el("div", "mate-layer mate-brilliant", document.body);
    const dim = el("div", "mate-vignette", layer);
    dim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "forwards" });
    const spot = el("div", "brilliant-spot", layer);
    spot.style.left = `${cx}px`;
    spot.style.top = `${cy}px`;
    spot.animate(
      [{ transform: "translate(-50%,-50%) scale(.2)", opacity: 0 },
       { transform: "translate(-50%,-50%) scale(1)", opacity: 1, offset: 0.25 },
       { transform: "translate(-50%,-50%) scale(1.1)", opacity: 1, offset: 0.8 },
       { transform: "translate(-50%,-50%) scale(1.3)", opacity: 0 }],
      { duration: 1900, easing: "ease-out", fill: "forwards" },
    );
    options.boardFrame.style.transformOrigin = `${cx - frameRect.left}px ${cy - frameRect.top}px`;
    const zoomIn = options.boardFrame.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.35)" }],
      { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" },
    );
    pieceEl.style.visibility = "hidden";
    const hero = cloneOf(pieceEl, rect, layer, "mate-piece brilliant-hero");
    hero.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.35) translateY(-6%)", offset: 0.3 },
       { transform: "scale(1.2) translateY(-3%)", offset: 0.6 }, { transform: "scale(1)" }],
      { duration: 1700, easing: "ease-out" },
    );
    if (options.sound) brilliantSound();
    window.setTimeout(() => {
      flash(layer, "#bff6ff", 240);
      shake(options.boardFrame, 7, 320);
      for (let i = 0; i < 18; i += 1) {
        const star = el("div", "brilliant-star", layer);
        const size = 8 + Math.random() * 14;
        star.style.cssText += `width:${size}px;height:${size}px;left:${cx}px;top:${cy}px;`;
        const angle = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
        const dist = 70 + Math.random() * 130;
        star.animate(
          [{ transform: "translate(-50%,-50%) scale(.2) rotate(0)", opacity: 1 },
           { transform: `translate(calc(-50% + ${Math.cos(angle) * dist}px), calc(-50% + ${Math.sin(angle) * dist}px)) scale(1.2) rotate(180deg)`, opacity: 0 }],
          { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.1,.7,.3,1)", fill: "forwards" },
        );
      }
      const wrap = el("div", "mate-banner brilliant-banner", layer);
      wrap.style.top = `${Math.max(8, rect.top - rect.height * 2.2)}px`;
      const word = el("div", "mate-word brilliant-word", wrap);
      word.textContent = "!!";
      const sub = el("div", "mate-sub", wrap);
      sub.textContent = `Brilliant${options.san ? " · " + options.san : ""}`;
      wrap.animate(
        [{ opacity: 0, transform: "scale(3)" }, { opacity: 1, transform: "scale(1)", offset: 0.2 },
         { opacity: 1, transform: "scale(1.04)", offset: 0.85 }, { opacity: 0, transform: "scale(1.1)" }],
        { duration: 1500, easing: "cubic-bezier(.2,.9,.2,1)", fill: "forwards" },
      );
    }, 380);
    return new Promise((resolve) => {
      window.setTimeout(() => {
        const zoomOut = options.boardFrame.animate(
          [{ transform: "scale(1.35)" }, { transform: "scale(1)" }],
          { duration: 400, easing: "ease-in-out", fill: "forwards" },
        );
        dim.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: "forwards" });
        zoomOut.finished.then(() => { zoomOut.cancel(); zoomIn.cancel(); }).catch(() => {});
      }, 1700);
      window.setTimeout(() => {
        pieceEl.style.visibility = "";
        layer.remove();
        options.boardFrame.style.transformOrigin = "";
        resolve();
      }, 2150);
    });
  }

  window.ChessMate = { play, brilliant, STYLES };
})();
