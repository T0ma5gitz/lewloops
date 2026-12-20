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

// ---------- catalogue ----------
const BASS_NOTES = [36, 38, 40, 43, 45, 48, 50, 52];     // C2 major pentatonic
const KEY_NOTES = [60, 62, 64, 67, 69, 72, 74, 76];      // C4 major pentatonic
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const nn = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);

export const BANKS = [
  { id: 'drums', name: 'Drums' },
  { id: 'bass', name: 'Bass', instruments: [{ id: 'sub', name: 'Sub' }, { id: 'rubber', name: 'Rubber' }] },
  { id: 'keys', name: 'Keys', instruments: [{ id: 'ep', name: 'E-piano' }, { id: 'pluck', name: 'Pluck' }, { id: 'bell', name: 'Bells' }] },
  { id: 'fx', name: 'FX' },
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

export function padsFor(bankId, instrument) {
  if (bankId === 'drums') return ['kick', 'snare', 'clap', 'hat', 'ohat', 'tom', 'rim', 'sleigh'].map((s) => 'dr.' + s);
  if (bankId === 'fx') return ['laser', 'boing', 'coin', 'whoosh', 'bloop', 'drop', 'sparkle', 'honk'].map((s) => 'fx.' + s);
  if (bankId === 'bass') return BASS_NOTES.map((m) => `bs.${instrument || 'sub'}.${m}`);
  if (bankId === 'keys') return KEY_NOTES.map((m) => `ky.${instrument || 'ep'}.${m}`);
  return [];
}

export function builtinDef(id) { return DEFS[id] || null; }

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
