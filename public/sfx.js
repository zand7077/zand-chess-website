"use strict";
/* Small synthesised sound set for piece movement: no audio files needed. */
(function () {
  let ctx = null;
  function audio() {
    if (ctx) return ctx;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try { ctx = new Ctor(); } catch (_error) { return null; }
    return ctx;
  }
  function enabled() {
    try {
      const saved = JSON.parse(localStorage.getItem("chessBoardSettings") || "{}");
      return saved.sound !== false;
    } catch (_error) { return true; }
  }
  const noiseBuffers = new Map();
  function noise(c, seconds) {
    const key = seconds.toFixed(2);
    if (!noiseBuffers.has(key)) {
      const buffer = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * seconds)), c.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      noiseBuffers.set(key, buffer);
    }
    const source = c.createBufferSource();
    source.buffer = noiseBuffers.get(key);
    return source;
  }
  // A wooden "tap": a short band-passed noise click on top of a falling thump.
  function tap(c, at, { volume = 0.5, pitch = 150, bright = 1100, length = 0.09 } = {}) {
    const click = noise(c, length);
    const filter = c.createBiquadFilter();
    const clickGain = c.createGain();
    filter.type = "bandpass";
    filter.frequency.value = bright;
    filter.Q.value = 0.9;
    clickGain.gain.setValueAtTime(volume, at);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    click.connect(filter).connect(clickGain).connect(c.destination);
    click.start(at);
    const thump = c.createOscillator();
    const thumpGain = c.createGain();
    thump.type = "sine";
    thump.frequency.setValueAtTime(pitch, at);
    thump.frequency.exponentialRampToValueAtTime(pitch * 0.55, at + length);
    thumpGain.gain.setValueAtTime(volume * 0.9, at);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, at + length + 0.03);
    thump.connect(thumpGain).connect(c.destination);
    thump.start(at);
    thump.stop(at + length + 0.05);
  }
  function ping(c, at, freq, { volume = 0.18, length = 0.16, type = "sine" } = {}) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(c.destination);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }
  const sounds = {
    move: (c, t) => tap(c, t, { volume: 0.45, pitch: 170, bright: 1300 }),
    capture: (c, t) => {
      tap(c, t, { volume: 0.8, pitch: 120, bright: 800, length: 0.13 });
      tap(c, t + 0.035, { volume: 0.4, pitch: 200, bright: 2200, length: 0.07 });
    },
    check: (c, t) => {
      tap(c, t, { volume: 0.6, pitch: 140, bright: 1000, length: 0.11 });
      ping(c, t + 0.07, 880, { volume: 0.16 });
      ping(c, t + 0.15, 1175, { volume: 0.14 });
    },
    castle: (c, t) => {
      tap(c, t, { volume: 0.5, pitch: 160, bright: 1200 });
      tap(c, t + 0.11, { volume: 0.5, pitch: 130, bright: 1000 });
    },
    promote: (c, t) => {
      tap(c, t, { volume: 0.5, pitch: 170, bright: 1300 });
      [523, 659, 784, 1047].forEach((f, i) => ping(c, t + 0.08 + i * 0.07, f, { volume: 0.14, length: 0.22, type: "triangle" }));
    },
    select: (c, t) => tap(c, t, { volume: 0.16, pitch: 260, bright: 2600, length: 0.035 }),
    wrong: (c, t) => {
      ping(c, t, 160, { volume: 0.22, length: 0.22, type: "sawtooth" });
      ping(c, t + 0.1, 130, { volume: 0.2, length: 0.26, type: "sawtooth" });
    },
    correct: (c, t) => {
      ping(c, t, 660, { volume: 0.15, length: 0.14 });
      ping(c, t + 0.09, 880, { volume: 0.15, length: 0.2 });
    },
    end: (c, t) => [392, 330, 262].forEach((f, i) => ping(c, t + i * 0.17, f, { volume: 0.2, length: 0.4, type: "triangle" })),
    win: (c, t) => [523, 659, 784, 1047].forEach((f, i) => ping(c, t + i * 0.11, f, { volume: 0.18, length: 0.35, type: "triangle" })),
  };
  function play(kind) {
    if (!enabled() || !sounds[kind]) return;
    const c = audio();
    if (!c) return;
    if (c.state === "suspended") void c.resume().catch(() => {});
    sounds[kind](c, c.currentTime + 0.005);
  }
  // Pick the right sound for a SAN string such as "Nxe5+" or "O-O".
  function forSan(san) {
    const text = san || "";
    if (/#/.test(text)) return "capture";
    if (/\+/.test(text)) return "check";
    if (/=/.test(text)) return "promote";
    if (/^O-O/.test(text)) return "castle";
    if (/x/.test(text)) return "capture";
    return "move";
  }
  window.ChessSfx = { play, forSan, enabled };
})();
