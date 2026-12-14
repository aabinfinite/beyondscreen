// Small synthesized sound kit (no audio files). Starts on first user gesture.
let ctx = null, master = null, muted = false, servoOsc = null, servoGain = null;

function ac() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, t0, dur, { type = 'sine', gain = 0.15, attack = 0.008 } = {}) {
  const c = ac(); if (!c) return;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(master);
  o.start(t0); o.stop(t0 + dur + 0.05);
}

function noiseBurst(t0, dur, gain, freq) {
  const c = ac(); if (!c) return;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.9;
  const g = c.createGain(); g.gain.value = gain;
  src.connect(f).connect(g).connect(master);
  src.start(t0);
}

export const sfx = {
  init() { ac(); },
  get muted() { return muted; },
  setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.55; },
  chime() {
    const c = ac(); if (!c || muted) return; const t = c.currentTime + 0.02;
    [659.25, 830.6, 987.77, 1318.5].forEach((f, i) => tone(f, t + i * 0.13, 1.8, { gain: 0.07 }));
  },
  pop() {
    const c = ac(); if (!c || muted) return; const t = c.currentTime + 0.02;
    tone(523.25, t, 0.35, { type: 'triangle', gain: 0.1 });
    tone(783.99, t + 0.09, 0.6, { gain: 0.09 });
    tone(1046.5, t + 0.18, 0.8, { gain: 0.06 });
  },
  tick() {
    const c = ac(); if (!c || muted) return;
    tone(1400, c.currentTime, 0.06, { type: 'triangle', gain: 0.025, attack: 0.002 });
  },
  clink() {
    const c = ac(); if (!c || muted) return; const t = c.currentTime + 0.02;
    for (const dt of [0, 0.16, 0.27]) {
      [2489, 3322, 4435, 5274].forEach((f, i) => tone(f * (1 + (Math.random() - 0.5) * 0.02), t + dt + i * 0.002, 1.1 - i * 0.15, { gain: 0.035 / (i + 1), attack: 0.001 }));
    }
  },
  applause(dur = 2.2) {
    const c = ac(); if (!c || muted) return; const t = c.currentTime;
    for (let i = 0; i < dur * 22; i++) noiseBurst(t + Math.random() * dur, 0.05, 0.06 + Math.random() * 0.06, 1200 + Math.random() * 1800);
  },
  blow() {
    const c = ac(); if (!c || muted) return; const t = c.currentTime;
    for (let i = 0; i < 6; i++) noiseBurst(t + i * 0.06, 0.35, 0.05, 500 + i * 60);
  },
  servo(level) {
    const c = ctx; if (!c || muted) { if (servoGain) servoGain.gain.value = 0; return; }
    if (!servoOsc) {
      servoOsc = c.createOscillator(); servoOsc.type = 'sawtooth'; servoOsc.frequency.value = 140;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
      servoGain = c.createGain(); servoGain.gain.value = 0;
      servoOsc.connect(f).connect(servoGain).connect(master); servoOsc.start();
    }
    const l = Math.min(1, level);
    servoGain.gain.setTargetAtTime(l * 0.012, c.currentTime, 0.05);
    servoOsc.frequency.setTargetAtTime(120 + l * 90, c.currentTime, 0.05);
  },
};
