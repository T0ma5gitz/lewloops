// LewLoops built-in sound kit.
// Every sound here is synthesised from scratch by this code (no third-party samples),
// rendered once into mono Float32Arrays at 44.1 kHz and cached.

export const SR = 44100;

// Deterministic noise so the same sound renders identically every time (and in export).
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return (s / 4294967296) * 2 - 1;
  };
}

const TAU = Math.PI * 2;
const buf = (sec) => new Float32Array(Math.max(1, Math.round(sec * SR)));
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

// Simple biquad (RBJ cookbook) applied in place.
function biquad(x, type, freq, q = 0.707, gainDb = 0) {
  const w = TAU * Math.min(freq, SR * 0.45) / SR, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else if (type === 'bp') { b0 = a; b1 = 0; b2 = -a; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a; }
  else { // peaking
    const A = 10 ** (gainDb / 40);
    b0 = 1 + a * A; b1 = -2 * c; b2 = 1 - a * A; a0 = 1 + a / A; a1 = -2 * c; a2 = 1 - a / A;
  }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const y = (b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = xi; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

function normalize(x, peak = 0.9) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i] *= g; }
  // 3 ms fade-out so nothing clicks when it ends
  const f = Math.min(x.length, Math.round(SR * 0.003));
  for (let i = 0; i < f; i++) x[x.length - 1 - i] *= i / f;
  return x;
}

// ---------- drums ----------
function kick() {
  const x = buf(0.55); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const f = 48 + 120 * Math.exp(-t * 28);
    ph += TAU * f / SR;
    const env = Math.exp(-t * 6.5);
    x[i] = Math.tanh(Math.sin(ph) * env * 1.8) + (t < 0.004 ? (1 - t / 0.004) * 0.6 : 0);
  }
  return normalize(x, 0.95);
}
function snare() {
  const x = buf(0.32), n = rng(11); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += TAU * (190 - 40 * t) / SR;
    x[i] = Math.sin(ph) * Math.exp(-t * 28) * 0.55 + n() * Math.exp(-t * 15) * 0.8;
  }
  biquad(x, 'hp', 160); biquad(x, 'peak', 3800, 1, 4);
  return normalize(x, 0.85);
}
function clap() {
  const x = buf(0.36), n = rng(23);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    let e = Math.exp(-Math.max(0, t - 0.03) * 16);
    for (const o of [0, 0.011, 0.022]) if (t >= o && t < o + 0.01) e = Math.max(e, Math.exp(-(t - o) * 120));
    x[i] = n() * e;
  }
  biquad(x, 'bp', 1400, 0.9); biquad(x, 'hp', 500);
  return normalize(x, 0.85);
}
function hat(open) {
  const x = buf(open ? 0.5 : 0.08), n = rng(open ? 37 : 31);
  const k = open ? 7 : 60;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    // metallic square cluster + noise
    let m = 0;
    for (const f of [317, 448, 539, 707, 853, 1043]) m += Math.sign(Math.sin(TAU * f * 6.1 * t));
    x[i] = (m / 6 * 0.5 + n() * 0.7) * Math.exp(-t * k);
  }
  biquad(x, 'hp', 7000); biquad(x, 'peak', 10000, 1, 3);
  return normalize(x, open ? 0.6 : 0.65);
}
function tom() {
  const x = buf(0.45); let ph = 0; const n = rng(41);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += TAU * (110 + 70 * Math.exp(-t * 18)) / SR;
    x[i] = Math.sin(ph) * Math.exp(-t * 8) + n() * Math.exp(-t * 60) * 0.15;
  }
  return normalize(x, 0.85);
}
function rim() {
  const x = buf(0.12); const n = rng(53);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    x[i] = (Math.sin(TAU * 1700 * t) * 0.6 + Math.sin(TAU * 820 * t) * 0.5 + n() * 0.2) * Math.exp(-t * 55);
  }
  biquad(x, 'hp', 400);
  return normalize(x, 0.7);
}
function sleigh() {
  const x = buf(0.6); const n = rng(61);
  const shakes = [0, 0.045, 0.1];
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; let e = 0;
    for (const s of shakes) if (t >= s) e += Math.exp(-(t - s) * 14) * (s === 0 ? 1 : 0.6);
    let b = 0;
    for (const f of [2637, 3520, 4186, 5274]) b += Math.sin(TAU * f * t + f);
    x[i] = (b * 0.18 + n() * 0.5) * e;
  }
  biquad(x, 'hp', 2500);
  return normalize(x, 0.55);
}

// ---------- bass ----------
function bassSub(m) {
  const f = mtof(m), x = buf(0.9);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.005) * Math.exp(-t * 2.6);
    x[i] = Math.tanh((Math.sin(TAU * f * t) + 0.25 * Math.sin(TAU * f * 2 * t)) * 1.6) * env;
  }
  return normalize(x, 0.85);
}
function bassRubber(m) {
  const f = mtof(m), x = buf(0.7); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph = (ph + f / SR) % 1;
    const saw = 2 * ph - 1, sq = ph < 0.5 ? 1 : -1;
    x[i] = (saw * 0.6 + sq * 0.4) * Math.min(1, t / 0.004) * Math.exp(-t * 3.5);
  }
  // falling filter sweep, done in blocks
  const out = new Float32Array(x.length), blk = 256;
  let z1 = 0, z2 = 0;
  for (let s = 0; s < x.length; s += blk) {
    const t = s / SR, fc = 180 + 2200 * Math.exp(-t * 11);
    const g = Math.tan(Math.PI * fc / SR), r = 0.35;
    for (let i = s; i < Math.min(x.length, s + blk); i++) {
      // simple state-variable low-pass
      const hp = (x[i] - (2 * r + g) * z1 - z2) / (1 + 2 * r * g + g * g);
      const bp = g * hp + z1; z1 = g * hp + bp;
      const lp = g * bp + z2; z2 = g * bp + lp;
      out[i] = lp;
    }
  }
  return normalize(out, 0.85);
}

// ---------- melodic ----------
function keysEP(m) {
  const f = mtof(m), x = buf(1.4);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    const mod = Math.sin(TAU * f * 14 * t) * 1.4 * Math.exp(-t * 9);
    const a = Math.sin(TAU * f * t + mod) * Math.exp(-t * 2.2);
    const b = Math.sin(TAU * f * 2 * t) * 0.18 * Math.exp(-t * 4);
    x[i] = (a + b) * Math.min(1, t / 0.003);
  }
  return normalize(x, 0.7);
}
function keysPluck(m) {
  const f = mtof(m), N = Math.round(SR / f), x = buf(1.1), n = rng(m * 7 + 3);
  const line = new Float32Array(N);
  for (let i = 0; i < N; i++) line[i] = n();
  let p = 0, prev = 0;
  for (let i = 0; i < x.length; i++) {
    const cur = line[p];
    const next = 0.497 * (cur + prev) + 0.0;
    prev = cur; line[p] = next * 1.0; x[i] = cur; p = (p + 1) % N;
  }
  biquad(x, 'lp', 5200);
  return normalize(x, 0.7);
}
function keysBell(m) {
  const f = mtof(m + 12), x = buf(1.6);
  const parts = [[1, 1, 1.6], [2.76, 0.45, 3.2], [5.4, 0.25, 5.5], [8.93, 0.12, 8]];
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; let v = 0;
    for (const [r, a, d] of parts) v += Math.sin(TAU * f * r * t) * a * Math.exp(-t * d);
    x[i] = v * Math.min(1, t / 0.002);
  }
  return normalize(x, 0.6);
}

// ---------- fx ----------
function fxLaser() {
  const x = buf(0.35); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += TAU * (2400 * Math.exp(-t * 11) + 180) / SR;
    x[i] = Math.sign(Math.sin(ph)) * 0.5 * Math.exp(-t * 7);
  }
  biquad(x, 'lp', 6000);
  return normalize(x, 0.55);
}
function fxBoing() {
  const x = buf(0.7); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; const f = 160 + 140 * t + 60 * Math.sin(TAU * 11 * t) * Math.exp(-t * 2);
    ph += TAU * f / SR;
    x[i] = (Math.sin(ph) + 0.3 * Math.sin(ph * 2)) * Math.exp(-t * 4) * Math.min(1, t / 0.005);
  }
  return normalize(x, 0.75);
}
function fxCoin() {
  const x = buf(0.45);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; const f = t < 0.07 ? 988 : 1319;
    const v = ((t * f) % 1) < 0.5 ? 1 : -1;
    x[i] = v * 0.4 * Math.exp(-Math.max(0, t - 0.07) * 7);
  }
  biquad(x, 'lp', 7000);
  return normalize(x, 0.5);
}
function fxWhoosh() {
  const x = buf(1.0), n = rng(71);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; x[i] = n() * Math.sin(Math.PI * t / 1.0) ** 2;
  }
  // sweeping band-pass in blocks
  const out = new Float32Array(x.length); let z1 = 0, z2 = 0;
  for (let s = 0; s < x.length; s += 256) {
    const fc = 300 + 5000 * (s / x.length) ** 2, g = Math.tan(Math.PI * fc / SR), r = 0.15;
    for (let i = s; i < Math.min(x.length, s + 256); i++) {
      const hp = (x[i] - (2 * r + g) * z1 - z2) / (1 + 2 * r * g + g * g);
      const bp = g * hp + z1; z1 = g * hp + bp; const lp = g * bp + z2; z2 = g * bp + lp; out[i] = bp;
    }
  }
  return normalize(out, 0.6);
}
function fxBloop() {
  const x = buf(0.3); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += TAU * (300 + 900 * (1 - Math.exp(-t * 25))) / SR;
    x[i] = Math.sin(ph) * Math.exp(-t * 12) * Math.min(1, t / 0.002);
  }
  return normalize(x, 0.75);
}
function fxDrop() {
  const x = buf(0.6); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += TAU * (900 * Math.exp(-t * 5) + 40) / SR;
    x[i] = Math.tanh(Math.sin(ph) * 2) * Math.exp(-t * 4);
  }
  return normalize(x, 0.7);
}
function fxSparkle() {
  const x = buf(0.9), n = rng(83); const notes = [88, 91, 95, 100, 96, 103];
  for (let k = 0; k < notes.length; k++) {
    const st = Math.round(k * 0.055 * SR), f = mtof(notes[k]);
    for (let i = st; i < x.length; i++) {
      const t = (i - st) / SR; x[i] += Math.sin(TAU * f * t) * Math.exp(-t * 9) * 0.5;
    }
  }
  for (let i = 0; i < x.length; i++) if (Math.abs(n()) > 0.995) x[i] += n() * 0.6;
  return normalize(x, 0.5);
}
function fxHonk() {
  const x = buf(0.45); let p1 = 0, p2 = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; const wob = 1 + 0.02 * Math.sin(TAU * 7 * t);
    p1 = (p1 + 233 * wob / SR) % 1; p2 = (p2 + 294 * wob / SR) % 1;
    const env = Math.min(1, t / 0.02) * (t > 0.33 ? Math.max(0, 1 - (t - 0.33) / 0.12) : 1);
    x[i] = ((p1 < 0.3 ? 1 : -1) + (p2 < 0.3 ? 1 : -1)) * 0.5 * env;
  }
  biquad(x, 'lp', 2400); biquad(x, 'peak', 900, 1.2, 6);
  return normalize(x, 0.65);
}

// ---------- building blocks for the bigger kit ----------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ar = (t, a, dec) => Math.min(1, t / a) * Math.exp(-t * dec);
// attack / hold / release envelope for sustained notes
const ahr = (t, a, hold, rel) => (t < a ? t / a : t < a + hold ? 1 : Math.max(0, 1 - (t - a - hold) / rel));
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
// band-limited oscillators (polyBLEP), frequency may change every sample
class Osc {
  constructor(ph = 0) { this.p = ph; }
  step(f) { this.dt = Math.min(0.45, f / SR); const p = this.p; this.p += this.dt; if (this.p >= 1) this.p -= 1; return p; }
  saw(f) { const p = this.step(f); return 2 * p - 1 - blep(p, this.dt); }
  sq(f, pw = 0.5) { const p = this.step(f); let v = p < pw ? 1 : -1; v += blep(p, this.dt); v -= blep((p + 1 - pw) % 1, this.dt); return v; }
  tri(f) { const p = this.step(f); return 1 - 4 * Math.abs(p - 0.5); }
  sin(f) { const p = this.step(f); return Math.sin(TAU * p); }
}
// state-variable filter with a cutoff that can move over time: fc(t) in Hz, res 0..0.95
function svf(x, fc, res = 0.3, mode = 'lp') {
  const out = new Float32Array(x.length);
  let ic1 = 0, ic2 = 0, a1 = 0, a2 = 0, a3 = 0, k = 2;
  for (let i = 0; i < x.length; i++) {
    if ((i & 31) === 0) {
      const f = Math.max(20, Math.min(typeof fc === 'function' ? fc(i / SR) : fc, SR * 0.45));
      const g = Math.tan(Math.PI * f / SR); k = 2 - 2 * res;
      a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
    }
    const v3 = x[i] - ic2, v1 = a1 * ic1 + a2 * v3, v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1; ic2 = 2 * v2 - ic2;
    out[i] = mode === 'lp' ? v2 : mode === 'bp' ? v1 : x[i] - k * v1 - v2;
  }
  return out;
}
// 8-bit flavour: fewer levels and a held (lower) sample rate
function crush(x, bits = 4, hold = 4) {
  const q = 2 ** (bits - 1); let h = 0;
  for (let i = 0; i < x.length; i++) { if (i % hold === 0) h = Math.round(x[i] * q) / q; x[i] = h; }
  return x;
}
function fuzz(x, drive) { for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive); return x; }
function mix(...parts) { const n = Math.max(...parts.map((p) => p.length)), o = new Float32Array(n); for (const p of parts) for (let i = 0; i < p.length; i++) o[i] += p[i]; return o; }
// short room so some sounds feel bigger (deterministic, offline)
function room(x, wet = 0.3, size = 0.8, extra = 0.6) {
  const n = x.length + Math.round(extra * SR), out = new Float32Array(n);
  out.set(x);
  const lens = [1557, 1617, 1491, 1422].map((l) => Math.round(l * size));
  const combs = lens.map((l) => ({ b: new Float32Array(l), i: 0, f: 0 }));
  for (let i = 0; i < n; i++) {
    const inp = (i < x.length ? x[i] : 0) * 0.2; let w = 0;
    for (const c of combs) { const o = c.b[c.i]; c.f = o * 0.7 + c.f * 0.3; c.b[c.i] = inp + c.f * 0.82; c.i = (c.i + 1) % c.b.length; w += o; }
    out[i] += w * wet;
  }
  return out;
}
// Karplus-Strong string (used by slap bass and guitar)
function ks(f, sec, seed, bright = 0.5, decay = 0.996) {
  const N = Math.max(2, Math.round(SR / f)), x = buf(sec), n = rng(seed), line = new Float32Array(N);
  for (let i = 0; i < N; i++) line[i] = n();
  let p = 0, prev = 0;
  for (let i = 0; i < x.length; i++) {
    const cur = line[p];
    line[p] = decay * (bright * cur + (1 - bright) * prev);
    prev = cur; x[i] = cur; p = (p + 1) % N;
  }
  return x;
}
const gen = (sec, fn) => { const x = buf(sec); for (let i = 0; i < x.length; i++) x[i] = fn(i / SR, i); return x; };
// LFSR noise like an old games console (short mode sounds metallic)
function lfsr(short = false) {
  let r = 1;
  return () => { const b = (r ^ (r >> (short ? 6 : 1))) & 1; r = (r >> 1) | (b << 14); return r & 1 ? 1 : -1; };
}

// ---------- drum kits ----------
const DRUM_KITS = {
  808: {
    kick: ['808 kick', () => { const o = new Osc(); return normalize(fuzz(gen(1.3, (t) => o.sin(46 + 110 * Math.exp(-t * 32)) * Math.exp(-t * 2.6) * 1.4), 1.3), 0.95); }],
    snare: ['808 snare', () => { const n = rng(91), a = new Osc(), b = new Osc(); const x = gen(0.3, (t) => (a.sin(180) * 0.5 + b.sin(330) * 0.3) * Math.exp(-t * 22) + n() * 0.6 * Math.exp(-t * 18)); return normalize(svf(x, 900, 0, 'hp'), 0.85); }],
    clap: ['808 clap', () => normalize(room(clap(), 0.45, 0.7, 0.3), 0.85)],
    hat: ['808 hat', () => normalize(svf(gen(0.07, (t) => { let m = 0; for (const f of [205, 304, 369, 522, 540, 800]) m += Math.sign(Math.sin(TAU * f * t)); return m * Math.exp(-t * 70); }), 8000, 0.2, 'hp'), 0.6)],
    ohat: ['808 open hat', () => normalize(svf(gen(0.45, (t) => { let m = 0; for (const f of [205, 304, 369, 522, 540, 800]) m += Math.sign(Math.sin(TAU * f * t)); return m * Math.exp(-t * 8); }), 8000, 0.2, 'hp'), 0.55)],
    cowbell: ['Cowbell', () => { const a = new Osc(), b = new Osc(); return normalize(svf(gen(0.5, (t) => (a.sq(540) + b.sq(800)) * (Math.exp(-t * 30) * 0.6 + Math.exp(-t * 7) * 0.4)), 2600, 0.5, 'bp'), 0.7); }],
    tom: ['808 tom', () => { const o = new Osc(); return normalize(gen(0.7, (t) => o.sin(95 + 50 * Math.exp(-t * 14)) * Math.exp(-t * 5)), 0.85); }],
    clave: ['Clave', () => normalize(gen(0.1, (t) => Math.sin(TAU * 2500 * t) * Math.exp(-t * 60)), 0.7)],
  },
  rock: {
    kick: ['Rock kick', () => { const o = new Osc(), n = rng(5); return normalize(gen(0.4, (t) => o.sin(58 + 90 * Math.exp(-t * 40)) * Math.exp(-t * 9) * 1.3 + n() * Math.exp(-t * 180) * 0.5), 0.95); }],
    snare: ['Rock snare', () => { const n = rng(15), o = new Osc(); const x = gen(0.45, (t) => o.sin(200 - 30 * t) * Math.exp(-t * 20) * 0.7 + n() * Math.exp(-t * 9) * 0.75); return normalize(room(fuzz(svf(x, 150, 0, 'hp'), 1.6), 0.35, 0.6, 0.25), 0.88); }],
    hat: ['Rock hat', () => normalize(svf(gen(0.1, (t, i) => rng(i + 1)() * Math.exp(-t * 45)), 6500, 0.3, 'hp'), 0.55)],
    crash: ['Crash', () => { const n = rng(77); let m = 0; const x = gen(1.8, (t) => { m = 0; for (const f of [431, 587, 743, 919, 1123]) m += Math.sign(Math.sin(TAU * f * 3.3 * t)); return (n() * 0.8 + m * 0.08) * (Math.exp(-t * 2.2) * 0.8 + Math.exp(-t * 20) * 0.4); }); return normalize(svf(x, 4500, 0.1, 'hp'), 0.6); }],
    ride: ['Ride', () => { const n = rng(79); const x = gen(1.4, (t) => { let m = 0; for (const [f, a] of [[3120, 1], [4380, 0.7], [5290, 0.5], [6810, 0.4]]) m += Math.sin(TAU * f * t) * a; return m * 0.25 * Math.exp(-t * 3) + n() * 0.35 * Math.exp(-t * 14); }); return normalize(svf(x, 2500, 0.1, 'hp'), 0.5); }],
    tomhi: ['High tom', () => { const o = new Osc(), n = rng(3); return normalize(gen(0.5, (t) => o.sin(165 + 60 * Math.exp(-t * 20)) * Math.exp(-t * 7) + n() * Math.exp(-t * 90) * 0.2), 0.85); }],
    tomlo: ['Floor tom', () => { const o = new Osc(), n = rng(4); return normalize(gen(0.8, (t) => o.sin(82 + 40 * Math.exp(-t * 16)) * Math.exp(-t * 4.5) + n() * Math.exp(-t * 90) * 0.2), 0.88); }],
    stick: ['Sticks', () => normalize(svf(gen(0.08, (t, i) => rng(i * 3 + 7)() * Math.exp(-t * 90) + Math.sin(TAU * 2100 * t) * Math.exp(-t * 70)), 1500, 0.4, 'bp'), 0.7)],
  },
  perc: {
    congahi: ['Conga high', () => normalize(gen(0.35, (t) => Math.sin(TAU * (330 + 40 * Math.exp(-t * 40)) * t) * Math.exp(-t * 11)), 0.8)],
    congalo: ['Conga low', () => normalize(gen(0.45, (t) => Math.sin(TAU * (210 + 30 * Math.exp(-t * 40)) * t) * Math.exp(-t * 8)), 0.85)],
    bongo: ['Bongo', () => normalize(gen(0.2, (t) => (Math.sin(TAU * 440 * t) + 0.3 * Math.sin(TAU * 1180 * t)) * Math.exp(-t * 22)), 0.8)],
    shaker: ['Shaker', () => { const n = rng(101); return normalize(svf(gen(0.16, (t) => n() * Math.sin(Math.PI * Math.min(1, t / 0.16)) ** 2), 6500, 0.3, 'bp'), 0.55); }],
    tamb: ['Tambourine', () => { const n = rng(103); return normalize(svf(gen(0.4, (t) => { let b = 0; for (const f of [5200, 6100, 7300, 8200]) b += Math.sin(TAU * f * t + f); return (b * 0.2 + n() * 0.5) * Math.exp(-t * 9); }), 4000, 0.1, 'hp'), 0.55); }],
    block: ['Woodblock', () => normalize(svf(gen(0.12, (t, i) => (i < 40 ? rng(i + 9)() : 0) + Math.sin(TAU * 920 * t) * Math.exp(-t * 45)), 920, 0.85, 'bp'), 0.75)],
    triangle: ['Triangle', () => normalize(gen(1.4, (t) => (Math.sin(TAU * 3960 * t) + 0.5 * Math.sin(TAU * 7130 * t) + 0.3 * Math.sin(TAU * 10500 * t)) * Math.exp(-t * 3) * Math.min(1, t / 0.001)), 0.45)],
    cowbell: ['Cowbell', () => renderBuiltin('dr.808.cowbell').data.slice()],
  },
  chip: {
    kick: ['8-bit kick', () => { const o = new Osc(); return normalize(crush(gen(0.25, (t) => o.sq(50 + 350 * Math.exp(-t * 30)) * Math.exp(-t * 12)), 4, 2), 0.8); }],
    snare: ['8-bit snare', () => { const r = lfsr(); return normalize(crush(gen(0.2, (t) => r() * Math.exp(-t * 18)), 4, 3), 0.7); }],
    hat: ['8-bit hat', () => { const r = lfsr(true); return normalize(crush(svf(gen(0.06, (t) => r() * Math.exp(-t * 60)), 5000, 0, 'hp'), 4, 1), 0.55); }],
    tom: ['8-bit tom', () => { const o = new Osc(); return normalize(crush(gen(0.3, (t) => o.tri(110 + 220 * Math.exp(-t * 16)) * Math.exp(-t * 9)), 4, 2), 0.8); }],
    blip: ['Blip', () => { const o = new Osc(); return normalize(crush(gen(0.09, (t) => o.sq(t < 0.03 ? 1568 : 2093)), 4, 2), 0.5); }],
    zap: ['Zap', () => { const o = new Osc(); return normalize(crush(gen(0.22, (t) => o.sq(200 + 3000 * t, 0.25) * Math.exp(-t * 9)), 4, 2), 0.5); }],
    crash: ['8-bit crash', () => { const r = lfsr(); let h = 0; return normalize(crush(gen(0.9, (t, i) => { if (i % 3 === 0) h = r(); return h * Math.exp(-t * 4); }), 4, 1), 0.5); }],
    arp: ['Arp', () => { const o = new Osc(); const ns = [72, 76, 79, 84]; return normalize(crush(gen(0.32, (t) => o.sq(mtof(ns[Math.floor(t / 0.04) % 4]), 0.25) * Math.exp(-t * 5)), 4, 2), 0.45); }],
  },
  cyber: {
    kick: ['Cyber kick', () => { const o = new Osc(), m = new Osc(); return normalize(crush(fuzz(gen(0.45, (t) => o.sin(52 + 200 * Math.exp(-t * 35) + 400 * m.sin(90) * Math.exp(-t * 60)) * Math.exp(-t * 7)), 2.5), 6, 2), 0.95); }],
    snare: ['Glitch snare', () => { const n = rng(131); const x = gen(0.3, (t) => (Math.floor(t * 60) % 2 ? 0.4 : 1) * n() * Math.exp(-t * 10)); return normalize(crush(svf(x, 2200, 0.5, 'bp'), 5, 3), 0.8); }],
    metal: ['Metal hit', () => { const x = gen(0.6, (t) => Math.sin(TAU * 523 * t + 4 * Math.sin(TAU * 1831 * t) * Math.exp(-t * 6)) * Math.exp(-t * 7)); return normalize(x, 0.7); }],
    servo: ['Servo', () => { const o = new Osc(); return normalize(svf(gen(0.35, (t) => o.sq(110 + 50 * Math.sin(TAU * 6 * t)) * ahr(t, 0.01, 0.25, 0.09)), (t) => 800 + 2500 * t, 0.7, 'bp'), 0.6); }],
    data: ['Data', () => { const o = new Osc(), n = rng(137); let f = 1000; return normalize(gen(0.3, (t, i) => { if (i % 900 === 0) f = 600 + 2400 * Math.abs(n()); return o.sq(f) * 0.6 * (i % 900 < 650 ? 1 : 0); }), 0.45); }],
    anvil: ['Anvil', () => normalize(gen(0.9, (t) => { let v = 0; for (const [r, a, d] of [[1, 1, 4], [2.61, 0.6, 6], [4.15, 0.4, 9], [6.78, 0.3, 12]]) v += Math.sin(TAU * 740 * r * t) * a * Math.exp(-t * d); return v; }), 0.6)],
    pulse: ['Pulse', () => { const o = new Osc(); return normalize(svf(gen(0.25, (t) => o.saw(55) * Math.exp(-t * 6)), (t) => 3500 * Math.exp(-t * 18) + 120, 0.85), 0.8); }],
    bithat: ['Bit hat', () => { const n = rng(139); return normalize(crush(svf(gen(0.09, (t) => n() * Math.exp(-t * 45)), 7000, 0.2, 'hp'), 3, 4), 0.5); }],
  },
};
// the kit order on the pads
const KIT_PADS = {
  kit: ['kick', 'snare', 'clap', 'hat', 'ohat', 'tom', 'rim', 'sleigh'],
  808: ['kick', 'snare', 'clap', 'hat', 'ohat', 'tom', 'cowbell', 'clave'],
  rock: ['kick', 'snare', 'hat', 'crash', 'ride', 'tomhi', 'tomlo', 'stick'],
  perc: ['congahi', 'congalo', 'bongo', 'shaker', 'tamb', 'block', 'triangle', 'cowbell'],
  chip: ['kick', 'snare', 'hat', 'tom', 'blip', 'zap', 'crash', 'arp'],
  cyber: ['kick', 'snare', 'metal', 'servo', 'data', 'anvil', 'pulse', 'bithat'],
};

// ---------- more bass ----------
const BASS_MORE = {
  acid: ['Acid', (m) => { const f = mtof(m), o = new Osc(); return normalize(fuzz(svf(gen(0.55, (t) => o.saw(f) * ahr(t, 0.004, 0.3, 0.2)), (t) => 200 + 2600 * Math.exp(-t * 9), 0.82), 1.5), 0.62); }],
  chip: ['8-bit', (m) => { const f = mtof(m), o = new Osc(); return normalize(crush(gen(0.5, (t) => o.sq(f, 0.25) * ahr(t, 0.002, 0.38, 0.1)), 4, 2), 0.45); }],
  wobble: ['Wobble', (m) => { const f = mtof(m), a = new Osc(), b = new Osc(0.3); return normalize(fuzz(svf(gen(1.0, (t) => (a.saw(f) + b.sq(f * 1.005)) * 0.5 * ahr(t, 0.005, 0.8, 0.15)), (t) => 250 + 1600 * (0.5 - 0.5 * Math.cos(TAU * 4 * t)), 0.7), 1.8), 0.55); }],
  reese: ['Cyber', (m) => { const f = mtof(m), a = new Osc(), b = new Osc(0.4), c = new Osc(); return normalize(svf(gen(0.9, (t) => (a.saw(f * 1.007) + b.saw(f * 0.993) + c.sin(f) * 1.2) * ahr(t, 0.01, 0.65, 0.2)), 900, 0.3), 0.85); }],
  slap: ['Slap', (m) => { const f = mtof(m); const x = ks(f, 0.7, m + 400, 0.62, 0.997); const pop = gen(0.05, (t) => Math.sin(TAU * f * 4 * t) * Math.exp(-t * 80)); return normalize(fuzz(mix(x, pop), 1.4), 0.85); }],
  fuzz: ['Fuzz', (m) => { const f = mtof(m), a = new Osc(), b = new Osc(0.2); return normalize(svf(fuzz(gen(0.8, (t) => (a.saw(f) + b.sq(f * 2) * 0.4) * ahr(t, 0.005, 0.6, 0.15)), 4), 1800, 0.2), 0.5); }],
};

// ---------- more instruments (keys row) ----------
const vib = (t, rate, depth, delay = 0.15) => 1 + depth * Math.sin(TAU * rate * t) * clamp01((t - delay) / 0.3);
const KEYS_MORE = {
  organ: ['Organ', (m) => { const f = mtof(m); const bars = [[0.5, 0.5], [1, 1], [2, 0.6], [3, 0.35], [4, 0.3], [6, 0.15], [8, 0.12]]; const x = gen(1.5, (t) => { let v = 0; for (const [r, a] of bars) v += Math.sin(TAU * f * r * t * (1 + 0.0015 * Math.sin(TAU * 5.5 * t))) * a; return v * ahr(t, 0.02, 1.2, 0.28); }); return normalize(room(x, 0.35, 1, 0.5), 0.55); }],
  choir: ['Choir', (m) => { const f = mtof(m), a = new Osc(), b = new Osc(0.5); const x = gen(1.7, (t) => (a.saw(f * vib(t, 5.2, 0.006)) + b.saw(f * 1.004 * vib(t, 4.7, 0.006))) * ahr(t, 0.18, 1.2, 0.3)); const v = mix(svf(x, 750, 0.85, 'bp'), svf(x, 1150, 0.8, 'bp'), svf(x, 2900, 0.75, 'bp').map((s) => s * 0.4)); return normalize(room(v, 0.4, 1, 0.5), 0.55); }],
  brass: ['Brass', (m) => { const f = mtof(m), a = new Osc(), b = new Osc(0.3); return normalize(svf(gen(1.0, (t) => (a.saw(f * (1 - 0.02 * Math.exp(-t * 30))) + b.saw(f * 1.003)) * ahr(t, 0.03, 0.75, 0.2)), (t) => 500 + 3500 * clamp01(t / 0.08) * (1 - 0.4 * clamp01((t - 0.1) / 0.6)), 0.25), 0.65); }],
  flute: ['Flute', (m) => { const f = mtof(m), n = rng(m + 600); const breath = svf(gen(1.1, () => n()), f * 2, 0.6, 'bp'); const x = gen(1.1, (t, i) => (Math.sin(TAU * f * t * vib(t, 5, 0.008)) + 0.15 * Math.sin(TAU * 2 * f * t) + breath[i] * 0.25) * ahr(t, 0.07, 0.8, 0.2)); return normalize(x, 0.6); }],
  guitar: ['Guitar', (m) => { const f = mtof(m - 12); const x = mix(ks(f, 1.3, m, 0.5, 0.998), ks(f * 1.4983, 1.3, m + 1, 0.5, 0.998), ks(f * 2, 1.3, m + 2, 0.5, 0.998)); const d = fuzz(x, 6); return normalize(svf(svf(d, 4200, 0.2), 1600, 0.3, 'bp').map((v, i) => v * 0.5 + d[i] * 0.35), 0.6); }],
  chip: ['8-bit', (m) => { const f = mtof(m), o = new Osc(); return normalize(crush(gen(0.55, (t) => o.sq(f * vib(t, 7, 0.015, 0.12), 0.5) * ahr(t, 0.002, 0.42, 0.1)), 4, 2), 0.38); }],
  synth: ['Synth', (m) => { const f = mtof(m), os = [-0.012, -0.006, 0, 0.006, 0.012].map((d, k) => [new Osc(k / 5), 1 + d]); return normalize(svf(gen(1.0, (t) => { let v = 0; for (const [o, r] of os) v += o.saw(f * r); return v * ahr(t, 0.01, 0.7, 0.25); }), 5000, 0.2), 0.55); }],
  cyber: ['Cyber', (m) => { const f = mtof(m); return normalize(crush(gen(0.8, (t) => Math.sin(TAU * f * t + 3 * Math.exp(-t * 4) * Math.sin(TAU * f * 3.5 * t)) * Math.exp(-t * 4) * Math.min(1, t / 0.002)), 6, 3), 0.6); }],
  marimba: ['Marimba', (m) => { const f = mtof(m); return normalize(gen(0.8, (t) => (Math.sin(TAU * f * t) * Math.exp(-t * 6) + 0.35 * Math.sin(TAU * f * 4 * t) * Math.exp(-t * 20)) * Math.min(1, t / 0.001)), 0.7); }],
};

// ---------- FX packs ----------
const FX_MORE = {
  cyber: {
    powerup: ['Power up', () => { const o = new Osc(); return normalize(crush(gen(0.6, (t) => o.sq(mtof(60 + Math.floor(t / 0.05) * 3)) * 0.5), 5, 2), 0.45); }],
    error: ['Error', () => { const o = new Osc(); return normalize(gen(0.45, (t) => o.sq(t < 0.2 ? 220 : 165) * (t % 0.2 < 0.17 ? 1 : 0)), 0.45); }],
    scan: ['Scan', () => normalize(gen(1.0, (t) => Math.sin(TAU * (400 + 1600 * t) * t) * (0.5 + 0.5 * Math.sin(TAU * 18 * t)) * ahr(t, 0.02, 0.8, 0.15)), 0.5)],
    teleport: ['Teleport', () => { const o = new Osc(), m = new Osc(); return normalize(gen(0.8, (t) => o.sin(300 + 2000 * Math.abs(Math.sin(Math.PI * t / 0.8)) + 300 * m.sin(37)) * Math.sin(Math.PI * t / 0.8)), 0.55); }],
    alarm: ['Alarm', () => { const o = new Osc(); return normalize(svf(gen(1.0, (t) => o.saw(700 + 400 * Math.sin(TAU * 2 * t)) * ahr(t, 0.02, 0.85, 0.1)), 3000), 0.45); }],
    robot: ['Robot', () => { const o = new Osc(), n = [523, 392, 659, 330]; return normalize(svf(gen(0.6, (t) => o.sq(n[Math.floor(t / 0.15) % 4]) * Math.sin(TAU * 60 * t) * (t % 0.15 < 0.12 ? 1 : 0)), 1200, 0.6, 'bp'), 0.55); }],
    glitch: ['Glitch', () => { const n = rng(151); let h = 0; return normalize(gen(0.4, (t, i) => { if (i % (40 + (Math.floor(t * 30) % 3) * 200) === 0) h = n(); return h * (Math.floor(t * 25) % 2 ? 1 : 0.2); }), 0.5); }],
    charge: ['Charge', () => { const n = rng(157), o = new Osc(); return normalize(gen(1.0, (t) => (o.saw(100 + 900 * t * t) * 0.4 + n() * 0.15 * t) * clamp01(t / 0.9) * (t > 0.95 ? 0 : 1)), 0.5); }],
  },
  spooky: {
    toll: ['Bell toll', () => normalize(room(gen(2.6, (t) => { let v = 0; for (const [r, a, d] of [[0.5, 0.6, 0.8], [1, 1, 1.2], [1.19, 0.5, 1.5], [1.5, 0.4, 1.8], [2, 0.35, 2.4], [2.74, 0.25, 3]]) v += Math.sin(TAU * 196 * r * t) * a * Math.exp(-t * d); return v * Math.min(1, t / 0.003); }), 0.35, 1.1, 0.8), 0.55)],
    thunder: ['Thunder', () => { const n = rng(163); let lo = 0; const x = gen(2.4, (t) => { lo += (n() - lo) * 0.02; return lo * 6 * (Math.exp(-t * 1.4)) + n() * Math.exp(-t * 18) * 0.6; }); return normalize(x, 0.75); }],
    creak: ['Creak', () => { const n = rng(167); let ph = 0; return normalize(svf(gen(1.1, (t) => { ph += (35 + 25 * Math.sin(TAU * 0.9 * t) + 10 * n()) / SR; const pulse = ph % 1 < 0.08 ? 1 : 0; return pulse * ahr(t, 0.05, 0.9, 0.15); }), 900, 0.8, 'bp'), 0.6); }],
    ghost: ['Ghost', () => { const o = new Osc(); return normalize(room(gen(1.8, (t) => o.sin((520 + 260 * Math.sin(Math.PI * t / 1.8)) * vib(t, 6, 0.02, 0)) * ahr(t, 0.3, 1.1, 0.4)), 0.4, 1, 0.6), 0.5); }],
    crow: ['Crow', () => { const n = rng(173), o = new Osc(); const x = gen(0.5, (t) => (o.saw(520 - 160 * t) * 0.6 + n() * 0.4) * ahr(t, 0.02, 0.32, 0.12) * (t > 0.2 && t < 0.24 ? 0.3 : 1)); return normalize(mix(svf(x, 1300, 0.7, 'bp'), svf(x, 2600, 0.6, 'bp')), 0.6); }],
    heart: ['Heartbeat', () => { const x = buf(0.9); for (const [s, a] of [[0, 1], [0.24, 0.7]]) { const st = Math.round(s * SR); for (let i = st; i < x.length; i++) { const t = (i - st) / SR; x[i] += Math.sin(TAU * (55 + 30 * Math.exp(-t * 20)) * t) * Math.exp(-t * 14) * a; } } return normalize(x, 0.9); }],
    chains: ['Chains', () => { const n = rng(179), x = buf(0.8); for (let k = 0; k < 14; k++) { const st = Math.round(Math.abs(n()) * 0.55 * SR), f = 2500 + 3000 * Math.abs(n()); for (let i = st; i < x.length; i++) { const t = (i - st) / SR; x[i] += Math.sin(TAU * f * t) * Math.exp(-t * 30) * 0.4; } } return normalize(x, 0.5); }],
    stab: ['Organ stab', () => { const ch = [57, 60, 64, 69].map(mtof); const x = gen(1.3, (t) => { let v = 0; for (const f of ch) for (const [r, a] of [[1, 1], [2, 0.5], [3, 0.3], [4, 0.2]]) v += Math.sin(TAU * f * r * t) * a; return v * ahr(t, 0.01, 0.6, 0.6); }); return normalize(room(x, 0.4, 1.1, 0.6), 0.55); }],
  },
  weather: {
    wind: ['Wind', () => { const n = rng(181); return normalize(svf(gen(2.2, () => n()), (t) => 500 + 700 * (0.5 + 0.5 * Math.sin(TAU * 0.6 * t)), 0.75, 'bp').map((v, i) => v * Math.sin(Math.PI * i / (2.2 * SR))), 0.55); }],
    gust: ['Gust', () => { const n = rng(191); return normalize(svf(gen(1.2, (t) => n() * Math.sin(Math.PI * t / 1.2) ** 3), (t) => 300 + 2500 * Math.sin(Math.PI * t / 1.2), 0.6, 'bp'), 0.6); }],
    rain: ['Rain', () => { const n = rng(193), x = gen(1.6, () => n() * 0.12); for (let k = 0; k < 90; k++) { const st = Math.floor(Math.abs(n()) * (x.length - 900)), f = 1800 + 3000 * Math.abs(n()); for (let i = 0; i < 700; i++) x[st + i] += Math.sin(TAU * f * i / SR) * Math.exp(-i / 90) * 0.5; } return normalize(svf(x, 900, 0.1, 'hp').map((v, i) => v * ahr(i / SR, 0.1, 1.2, 0.3)), 0.5); }],
    wave: ['Wave', () => { const n = rng(197); return normalize(svf(gen(2.4, (t) => n() * Math.sin(Math.PI * Math.min(1, t / 2.4)) ** 2), (t) => 300 + 2500 * Math.sin(Math.PI * Math.min(1, t / 2.4)), 0.2), 0.6); }],
    bird: ['Bird', () => normalize(gen(0.6, (t) => { const k = Math.floor(t / 0.15), u = t - k * 0.15; return u < 0.09 ? Math.sin(TAU * (3200 + 1800 * Math.sin(TAU * 11 * u)) * u) * Math.sin(Math.PI * u / 0.09) : 0; }), 0.45)],
    splash: ['Splash', () => { const n = rng(199); return normalize(svf(gen(0.7, (t) => n() * Math.exp(-t * 6) * Math.min(1, t / 0.01)), (t) => 5000 * Math.exp(-t * 4) + 400, 0.3), 0.6); }],
    chimes: ['Wind chimes', () => { const n = rng(211), x = buf(2.0), ns = [84, 86, 88, 91, 93, 96]; for (let k = 0; k < 9; k++) { const st = Math.round(Math.abs(n()) * 1.0 * SR), f = mtof(ns[Math.floor(Math.abs(n()) * ns.length) % ns.length]); for (let i = st; i < x.length; i++) { const t = (i - st) / SR; x[i] += (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * f * 2.76 * t)) * Math.exp(-t * 2.5) * 0.3; } } return normalize(x, 0.45); }],
    fire: ['Fire', () => { const n = rng(223), x = svf(gen(1.6, () => n() * 0.15), 700, 0.1); for (let k = 0; k < 40; k++) { const st = Math.floor(Math.abs(n()) * (x.length - 400)); for (let i = 0; i < 300; i++) x[st + i] += n() * Math.exp(-i / 40) * 0.8; } return normalize(x.map((v, i) => v * ahr(i / SR, 0.1, 1.3, 0.2)), 0.6); }],
  },
};

// ---------- catalogue ----------
const BASS_NOTES = [36, 38, 40, 43, 45, 48, 50, 52];     // C2 major pentatonic
const KEY_NOTES = [60, 62, 64, 67, 69, 72, 74, 76];      // C4 major pentatonic
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nn = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

export const BANKS = [
  { id: 'drums', name: 'Drums', instruments: [{ id: 'kit', name: 'Kit' }, { id: '808', name: '808' }, { id: 'rock', name: 'Rock' }, { id: 'perc', name: 'Percussion' }, { id: 'chip', name: '8-bit' }, { id: 'cyber', name: 'Cyber' }] },
  { id: 'bass', name: 'Bass', instruments: [{ id: 'sub', name: 'Sub' }, { id: 'rubber', name: 'Rubber' }, ...Object.entries(BASS_MORE).map(([id, [name]]) => ({ id, name }))] },
  { id: 'keys', name: 'Keys', instruments: [{ id: 'ep', name: 'E-piano' }, { id: 'pluck', name: 'Pluck' }, { id: 'bell', name: 'Bells' }, ...Object.entries(KEYS_MORE).map(([id, [name]]) => ({ id, name }))] },
  { id: 'fx', name: 'FX', instruments: [{ id: 'silly', name: 'Silly' }, { id: 'cyber', name: 'Cyber' }, { id: 'spooky', name: 'Spooky' }, { id: 'weather', name: 'Weather' }] },
  { id: 'mine', name: 'Mine' },
];

const DEFS = {};
function def(id, bank, name, short, gen) { DEFS[id] = { id, bank, name, short, gen }; }
def('dr.kick', 'drums', 'Kick', 'Kick', kick);
def('dr.snare', 'drums', 'Snare', 'Snr', snare);
def('dr.clap', 'drums', 'Clap', 'Clap', clap);
def('dr.hat', 'drums', 'Hi-hat', 'Hat', () => hat(false));
def('dr.ohat', 'drums', 'Open hat', 'OHat', () => hat(true));
def('dr.tom', 'drums', 'Tom', 'Tom', tom);
def('dr.rim', 'drums', 'Rim', 'Rim', rim);
def('dr.sleigh', 'drums', 'Sleigh bells', 'Bells', sleigh);
for (const m of BASS_NOTES) {
  def(`bs.sub.${m}`, 'bass', `Sub bass ${nn(m)}`, `Sub ${nn(m)}`, () => bassSub(m));
  def(`bs.rubber.${m}`, 'bass', `Rubber bass ${nn(m)}`, `Rub ${nn(m)}`, () => bassRubber(m));
}
for (const m of KEY_NOTES) {
  def(`ky.ep.${m}`, 'keys', `E-piano ${nn(m)}`, `EP ${nn(m)}`, () => keysEP(m));
  def(`ky.pluck.${m}`, 'keys', `Pluck ${nn(m)}`, `Plk ${nn(m)}`, () => keysPluck(m));
  def(`ky.bell.${m}`, 'keys', `Bells ${nn(m)}`, `Bel ${nn(m)}`, () => keysBell(m));
}
def('fx.laser', 'fx', 'Laser', 'Laser', fxLaser);
def('fx.boing', 'fx', 'Boing', 'Boing', fxBoing);
def('fx.coin', 'fx', 'Coin', 'Coin', fxCoin);
def('fx.whoosh', 'fx', 'Whoosh', 'Whsh', fxWhoosh);
def('fx.bloop', 'fx', 'Bloop', 'Bloop', fxBloop);
def('fx.drop', 'fx', 'Drop', 'Drop', fxDrop);
def('fx.sparkle', 'fx', 'Sparkle', 'Sprk', fxSparkle);
def('fx.honk', 'fx', 'Honk', 'Honk', fxHonk);
// short names for the timeline's layer headers (pads show the full name)
const ABBR = { acid: 'Acid', chip: '8bit', wobble: 'Wob', reese: 'Cybr', slap: 'Slap', fuzz: 'Fuzz', organ: 'Org', choir: 'Choir', brass: 'Brass', flute: 'Flute', guitar: 'Gtr', synth: 'Syn', cyber: 'Cybr', marimba: 'Mrmb' };
const shortOf = (name) => (name.length <= 8 ? name : name.replace(/^(Cyber|Glitch|Conga|Floor|High|Wind|Organ|Power|Bell)\s/, (w) => w.slice(0, 1) + '.').replace(/(\w{6})\w+/g, '$1'));
for (const [kit, pads] of Object.entries(DRUM_KITS)) for (const [k, [name, g]] of Object.entries(pads)) def(`dr.${kit}.${k}`, 'drums', name, shortOf(name), g);
for (const [id, [name, g]] of Object.entries(BASS_MORE)) for (const m of BASS_NOTES) def(`bs.${id}.${m}`, 'bass', `${name} bass ${nn(m)}`, `${ABBR[id]} ${nn(m)}`, () => g(m));
for (const [id, [name, g]] of Object.entries(KEYS_MORE)) for (const m of KEY_NOTES) def(`ky.${id}.${m}`, 'keys', `${name} ${nn(m)}`, `${ABBR[id]} ${nn(m)}`, () => g(m));
for (const [pack, pads] of Object.entries(FX_MORE)) for (const [k, [name, g]] of Object.entries(pads)) def(`fx.${pack}.${k}`, 'fx', name, shortOf(name), g);

export function padsFor(bankId, instrument) {
  if (bankId === 'drums') {
    const kit = KIT_PADS[instrument] ? instrument : 'kit';
    return KIT_PADS[kit].map((s) => (kit === 'kit' ? 'dr.' + s : `dr.${kit}.${s}`));
  }
  if (bankId === 'fx') {
    if (FX_MORE[instrument]) return Object.keys(FX_MORE[instrument]).map((s) => `fx.${instrument}.${s}`);
    return ['laser', 'boing', 'coin', 'whoosh', 'bloop', 'drop', 'sparkle', 'honk'].map((s) => 'fx.' + s);
  }
  if (bankId === 'bass') return BASS_NOTES.map((m) => `bs.${instrument || 'sub'}.${m}`);
  if (bankId === 'keys') return KEY_NOTES.map((m) => `ky.${instrument || 'ep'}.${m}`);
  return [];
}

export function builtinDef(id) { return DEFS[id] || null; }
export const ALL_SOUNDS = () => Object.keys(DEFS);

const cache = new Map();
export function renderBuiltin(id) {
  if (cache.has(id)) return cache.get(id);
  const d = DEFS[id];
  if (!d) return null;
  const data = d.gen();
  const out = { data, sr: SR };
  cache.set(id, out);
  return out;
}

// Peaks for drawing little waveforms.
export function peaks(data, n = 48) {
  const p = new Float32Array(n), step = data.length / n;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const a = Math.floor(i * step), b = Math.min(data.length, Math.floor((i + 1) * step));
    for (let j = a; j < b; j += 4) m = Math.max(m, Math.abs(data[j]));
    p[i] = m;
  }
  let max = 0; for (const v of p) max = Math.max(max, v);
  if (max > 0) for (let i = 0; i < n; i++) p[i] /= max;
  return p;
}
