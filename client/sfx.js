// Sound effects, synthesized with the Web Audio API (no audio files): short
// retro blips and noise bursts that fit the pixel-art style and play with
// no loading or decoding delay.
//
// Browsers only allow audio after a user gesture, so the AudioContext is
// created on the first key press / touch. Mute is remembered per browser.

const MUTE_KEY = "fight.muted";

export function createSfx() {
  let ctx = null;
  let master = null;
  let noiseBuffer = null;
  let muted = false;
  try {
    muted = localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    // storage blocked (private mode): just not remembered
  }
  const listeners = [];

  function unlock() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC({ latencyHint: "interactive" });
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  for (const ev of ["keydown", "pointerdown", "touchstart"]) {
    window.addEventListener(ev, unlock, { capture: true, passive: true });
  }

  const ready = () => ctx && ctx.state === "running" && !muted;
  // small random pitch change so repeated sounds do not get tiring
  const vary = (f, amount = 0.06) => f * (1 + (Math.random() - 0.5) * 2 * amount);

  function output(pan, at) {
    if (!pan || !ctx.createStereoPanner) return master;
    const p = ctx.createStereoPanner();
    p.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)) * 0.7, at);
    p.connect(master);
    return p;
  }

  // oscillator with a pitch sweep and a fast attack / exponential decay
  function tone({ type = "square", f0, f1 = f0, dur, vol = 0.3, delay = 0, pan = 0 }) {
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain).connect(output(pan, t));
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // filtered white noise burst (shots, impacts, dust)
  function noise({ dur, vol = 0.3, filter = "lowpass", freq = 1000, freq1 = freq, delay = 0, pan = 0 }) {
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(1, freq1), t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(gain).connect(output(pan, t));
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  const sounds = {
    shot(pan) {
      noise({ dur: 0.09, vol: 0.45, filter: "highpass", freq: 1800, freq1: 600, pan });
      tone({ type: "square", f0: vary(950), f1: 140, dur: 0.08, vol: 0.18, pan });
    },
    // someone got hit (neutral)
    hit(pan) {
      tone({ type: "triangle", f0: vary(220), f1: 55, dur: 0.16, vol: 0.55, pan });
      noise({ dur: 0.1, vol: 0.35, freq: 2500, freq1: 300, pan });
    },
    // your bullet hit the opponent: brighter, satisfying "tick" on top
    hitConfirm(pan) {
      sounds.hit(pan);
      tone({ type: "square", f0: vary(1400, 0.03), f1: 1800, dur: 0.06, vol: 0.12, delay: 0.01, pan });
    },
    // you got hit: heavier and lower
    hurt(pan) {
      tone({ type: "sawtooth", f0: vary(160), f1: 40, dur: 0.22, vol: 0.45, pan });
      noise({ dur: 0.16, vol: 0.45, freq: 1200, freq1: 150, pan });
    },
    jump(pan) {
      tone({ type: "square", f0: vary(260), f1: 560, dur: 0.11, vol: 0.12, pan });
    },
    doubleJump(pan) {
      tone({ type: "square", f0: vary(420), f1: 940, dur: 0.12, vol: 0.12, pan });
      tone({ type: "triangle", f0: 840, f1: 1300, dur: 0.1, vol: 0.08, delay: 0.03, pan });
    },
    land(pan, strength = 0.5) {
      noise({ dur: 0.07 + 0.06 * strength, vol: 0.12 + 0.3 * strength, freq: 500, freq1: 120, pan });
    },
    death(pan) {
      tone({ type: "sawtooth", f0: 520, f1: 45, dur: 0.6, vol: 0.32, pan });
      noise({ dur: 0.5, vol: 0.4, freq: 1500, freq1: 80, pan });
    },
    respawn(pan) {
      [523, 659, 784].forEach((f, i) => tone({ type: "triangle", f0: f, dur: 0.12, vol: 0.14, delay: i * 0.06, pan }));
    },
    win() {
      [523, 659, 784, 1047].forEach((f, i) =>
        tone({ type: "square", f0: f, dur: i === 3 ? 0.45 : 0.14, vol: 0.13, delay: i * 0.12 })
      );
    },
    lose() {
      [392, 330, 262].forEach((f, i) =>
        tone({ type: "triangle", f0: f, f1: f * 0.97, dur: i === 2 ? 0.5 : 0.2, vol: 0.18, delay: i * 0.2 })
      );
    },
  };

  const api = {
    get muted() {
      return muted;
    },
    setMuted(value) {
      muted = value;
      try {
        localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
      } catch {
        // ignore
      }
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.5, ctx.currentTime, 0.02);
      listeners.forEach((fn) => fn(muted));
    },
    onMuteChange(fn) {
      listeners.push(fn);
    },
  };
  for (const [name, play] of Object.entries(sounds)) {
    api[name] = (...args) => {
      if (ready()) play(...args);
    };
  }
  return api;
}
