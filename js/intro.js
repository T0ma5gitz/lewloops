// LewLoops start-sequence sounds. Every part of the logo reveal has its own sound:
//   tap     the Tap to start button
//   rise    the wordmark rising out of the blur
//   zipA/B  the two blue loops drawing themselves
//   blip0-4 the five EQ bars popping up (rising notes)
//   tick    the loop arrowhead snapping on
//   dumm    the logo landing (deep bass)
//   ripple  the shockwave ring spreading out
//   swoosh  flying into the app
// All synthesised here (no audio files), rendered once into stereo buffers and played straight
// into the limiter so the DJ effects never touch them.

const TAU = Math.PI * 2;
let cache = null;

function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1; }

function svf(x, sr, fcAt, q, mode = 'band') {
  // TPT state-variable filter with a time-varying cutoff
  const y = new Float32Array(x.length); const k = 1 / q;
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const g = Math.tan(Math.PI * Math.min(fcAt(i / sr), sr * 0.45) / sr);
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    const v3 = x[i] - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
    y[i] = mode === 'low' ? v2 : v1;
  }
  return y;
}

function peakTo(chs, p) {
  let m = 0; for (const c of chs) for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]));
  if (m > 0) for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= p / m;
}

// mono source -> stereo with a pan curve (-1 left .. 1 right), equal power
function stereo(mono, sr, panAt = () => 0) {
  const L = new Float32Array(mono.length), R = new Float32Array(mono.length);
  for (let i = 0; i < mono.length; i++) {
    const a = (Math.max(-1, Math.min(1, panAt(i / sr))) + 1) * Math.PI / 4;
    L[i] = mono[i] * Math.cos(a); R[i] = mono[i] * Math.sin(a);
  }
  return [L, R];
}

const make = (sr, dur, fn) => { const n = Math.round(sr * dur), x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = fn(i / sr, i); return x; };

// soft UI pop for the button: pitched blip, a little thud and a click
function tap(sr) {
  const nz = rand(3); let ph = 0;
  const x = make(sr, 0.22, (t) => {
    ph += TAU * 1050 * (1 + 0.5 * Math.exp(-t * 90)) / sr;
    return Math.sin(ph) * Math.exp(-t * 26) * (1 - Math.exp(-t * 2000)) * 0.8
      + Math.sin(TAU * 170 * t) * Math.exp(-t * 32) * 0.55
      + nz() * Math.exp(-t * 900) * 0.25;
  });
  const s = stereo(x, sr); peakTo(s, 0.7); return s;
}

// airy rise for the wordmark: a noise swell sweeping up, with a soft G chord fading in
function rise(sr) {
  const d = 0.75, nz = rand(11);
  const noise = svf(make(sr, d, () => nz()), sr, (t) => 300 * Math.pow(10, Math.min(1, t / 0.65)), 1.3);
  const x = make(sr, d, (t, i) => {
    const u = t / d, env = Math.pow(Math.min(1, u / 0.8), 2) * (u > 0.8 ? Math.max(0, (1 - u) / 0.2) : 1);
    const pad = (Math.sin(TAU * 196 * t) + 0.7 * Math.sin(TAU * 293.66 * t) + 0.5 * Math.sin(TAU * 392 * t + 1)) * (1 + 0.15 * Math.sin(TAU * 6 * t));
    return noise[i] * env * 1.4 + pad * 0.12 * env;
  });
  const s = stereo(x, sr); peakTo(s, 0.55); return s;
}

// a synth "zip" that glides up while the loop draws, brightening and circling across the stereo field
function zip(sr, d, mul, panFrom, seed) {
  let ph = 0; const nz = rand(seed);
  const air = svf(make(sr, d, () => nz()), sr, (t) => 1200 + 5000 * t / d, 2);
  const x = make(sr, d, (t, i) => {
    const u = t / d, f = 170 * mul * Math.pow(4.5, Math.pow(u, 1.3));
    ph += TAU * f / sr;
    let v = 0;
    for (let k = 1; k <= 8; k++) v += Math.sin(k * ph) / k * Math.exp(-(k - 1) * (1 - u) * 0.7);
    const env = Math.min(1, t / 0.03) * (u < 0.7 ? 1 : Math.max(0, (1 - u) / 0.3));
    return (v * (1 + 0.25 * Math.sin(TAU * (8 + 22 * u) * t)) * 0.5 + air[i] * 0.5) * env;
  });
  const s = stereo(x, sr, (t) => panFrom * Math.cos(Math.PI * t / d)); peakTo(s, 0.45); return s;
}

// mallet-like blip for each EQ bar (G major pentatonic, rising)
const NOTES = [392, 440, 493.88, 587.33, 659.25];
function blip(sr, i) {
  const f = NOTES[i];
  const x = make(sr, 0.4, (t) => (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * 2 * f * t) + 0.14 * Math.sin(TAU * 3.01 * f * t) * Math.exp(-t * 20))
    * Math.exp(-t * 10) * (1 - Math.exp(-t * 900)));
  const s = stereo(x, sr, () => -0.45 + i * 0.225); peakTo(s, 0.5); return s;
}

// the arrowhead snapping on: click + a bright little ping, on the right like the arrow
function tick(sr) {
  const nz = rand(5); let prev = 0;
  const x = make(sr, 0.15, (t) => {
    const n = nz(), hp = n - prev; prev = n;
    return hp * Math.exp(-t * 300) * 0.5 + Math.sin(TAU * 2400 * t) * Math.exp(-t * 40) * 0.45 + Math.sin(TAU * 1200 * t) * Math.exp(-t * 28) * 0.3;
  });
  const s = stereo(x, sr, () => 0.45); peakTo(s, 0.5); return s;
}

// "Dumm": a sub thump dropping to G1, with a saturated copy and harmonics so it still sounds deep
// on a phone speaker, a soft G octave underneath and a faint shimmer on top.
function dumm(sr) {
  const n = Math.round(sr * 2.2), L = new Float32Array(n), R = new Float32Array(n);
  const noise = rand(7); let ph = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 49 + 75 * Math.exp(-t * 16);
    ph += TAU * f / sr;
    const att = 1 - Math.exp(-t * 400);
    const sub = Math.sin(ph) * att * Math.exp(-t * 1.5);
    const grit = Math.tanh(3.2 * Math.sin(ph)) * att * Math.exp(-t * 3.2) * 0.55;
    const harm = (Math.sin(2 * ph) * 0.4 + Math.sin(3 * ph) * 0.22) * att * Math.exp(-t * 4.5);
    const oct = (Math.sin(TAU * 98 * t) * 0.16 + Math.sin(TAU * 147 * t) * 0.07) * (1 - Math.exp(-t * 30)) * Math.exp(-t * 2.4);
    lp += (noise() - lp) * 0.25;
    const click = lp * Math.exp(-t * 450) * 0.5;
    const v = Math.tanh(1.3 * (sub + grit + harm + oct + click)) / Math.tanh(1.3);
    L[i] = v; R[i] = v;
  }
  peakTo([L, R], 0.9);
  return [L, R];
}

// the shockwave: a shimmering bell chord whose wobble slows as the ring spreads, detuned L/R
function ripple(sr) {
  const P = [[784, 0.5], [1174.66, 0.35], [1567.98, 0.25], [1975.53, 0.15]];
  const d = 1.6, n = Math.round(sr * d), L = new Float32Array(n), R = new Float32Array(n);
  let tp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    tp += TAU * (16 * Math.exp(-t * 1.5) + 3) / sr;
    const env = (1 - Math.exp(-t * 60)) * Math.exp(-t * 2.2) * (1 - 0.5 * (0.5 + 0.5 * Math.sin(tp)));
    let l = 0, r = 0;
    for (const [f, a] of P) { l += a * Math.sin(TAU * (f - 1.5) * t); r += a * Math.sin(TAU * (f + 1.5) * t + 0.7); }
    L[i] = l * env; R[i] = r * env;
  }
  peakTo([L, R], 0.4);
  return [L, R];
}

// "Swoosh": noise through a band-pass sweeping from 250 Hz to 7 kHz, swelling mid-flight,
// panning left to right, with a low whoomp under the start.
function swoosh(sr) {
  const dur = 0.95, nz = rand(23);
  const sweep = (t) => 250 * Math.pow(7000 / 250, Math.min(1, t / 0.7) ** 1.4);
  const body = svf(make(sr, dur, () => nz()), sr, sweep, 1.6);
  const hiss = svf(make(sr, dur, () => nz()), sr, (t) => sweep(t) * 1.8 + 1500, 0.9);
  let ph = 0;
  const x = make(sr, dur, (t, i) => {
    const u = t / dur;
    const env = Math.pow(Math.sin(Math.PI * Math.min(1, u ** 0.75)), 2.2);
    ph += TAU * (70 + 120 * Math.exp(-t * 6)) / sr;
    const whoomp = t < 0.4 ? Math.sin(ph) * Math.sin(Math.PI * t / 0.4) ** 2 * 0.35 : 0;
    return (body[i] + hiss[i] * 0.35) * env + whoomp;
  });
  const s = stereo(x, sr, (t) => -0.7 + 1.4 * Math.min(1, t / dur * 1.2)); peakTo(s, 0.8); return s;
}

// ---- the profile-picture Easter egg ----
// zoomIn: a bouncy "bloop" sliding up, a soft air lift and a G-major sparkle arpeggio
function zoomIn(sr) {
  const d = 0.75, nz = rand(41); let ph = 0;
  const air = svf(make(sr, d, () => nz()), sr, (t) => 600 * Math.pow(8, Math.min(1, t / 0.3)), 1.2);
  const spark = [[0.13, 783.99, -0.5], [0.19, 987.77, 0], [0.25, 1174.66, 0.5], [0.31, 1567.98, 0.2]];
  const n = Math.round(sr * d), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += TAU * (300 * Math.pow(3.2, Math.min(1, t / 0.16))) / sr;
    const bloop = Math.sin(ph) * (1 - Math.exp(-t * 300)) * Math.exp(-t * 9) * 0.9;
    const lift = air[i] * Math.sin(Math.PI * Math.min(1, t / 0.32)) ** 2 * 0.5;
    let l = bloop + lift, r = bloop + lift;
    for (const [at, f, pan] of spark) {
      if (t < at) continue;
      const u = t - at, v = (Math.sin(TAU * f * u) + 0.25 * Math.sin(TAU * 2 * f * u)) * Math.exp(-u * 9) * (1 - Math.exp(-u * 800)) * 0.32;
      l += v * (1 - pan) * 0.7; r += v * (1 + pan) * 0.7;
    }
    L[i] = l; R[i] = r;
  }
  peakTo([L, R], 0.7);
  return [L, R];
}

// zoomOut: the bloop falling back down, landing with a soft thud
function zoomOut(sr) {
  let ph = 0;
  const x = make(sr, 0.5, (t) => {
    ph += TAU * (850 * Math.pow(0.3, Math.min(1, t / 0.2))) / sr;
    const fall = Math.sin(ph) * (1 - Math.exp(-t * 300)) * Math.exp(-t * 10);
    const tt = t - 0.2, thud = tt > 0 ? Math.sin(TAU * 120 * tt * (1 + 0.6 * Math.exp(-tt * 40))) * Math.exp(-tt * 22) * 0.8 : 0;
    return fall * 0.8 + thud;
  });
  const s = stereo(x, sr); peakTo(s, 0.65); return s;
}

// boing: a rubbery wobble for squishing the big picture
function boing(sr) {
  let ph = 0;
  const x = make(sr, 0.45, (t) => {
    ph += TAU * (230 * (1 + 0.35 * Math.exp(-t * 7) * Math.sin(TAU * 16 * t)) * (1 + 0.4 * Math.exp(-t * 30))) / sr;
    return (Math.sin(ph) + 0.3 * Math.sin(2 * ph)) * (1 - Math.exp(-t * 500)) * Math.exp(-t * 7);
  });
  const s = stereo(x, sr); peakTo(s, 0.6); return s;
}

export const RENDER = {
  zoomIn, zoomOut, boing,
  tap, rise, dumm, ripple, swoosh, tick,
  zipA: (sr) => zip(sr, 0.55, 1, -0.6, 31),
  zipB: (sr) => zip(sr, 0.5, 1.26, 0.6, 37),
  ...Object.fromEntries(NOTES.map((_, i) => ['blip' + i, (sr) => blip(sr, i)])),
};

// Sounds are rendered at 48 kHz into plain arrays while the start screen shows (no AudioContext
// is needed for that), then wrapped in AudioBuffers on the tap; Web Audio resamples if needed.
const SR = 48000;
const raw = {};
const rawOf = (name) => (raw[name] ||= RENDER[name](SR));

// Pre-render one sound per idle slice so the start screen never stutters.
export function prepareIntro() {
  const todo = Object.keys(RENDER).filter((k) => !raw[k]);
  const step = () => { const k = todo.shift(); if (!k) return; rawOf(k); setTimeout(step, 16); };
  setTimeout(step, 50);
}

function buffer(ctx, name) {
  if (!cache || cache.ctx !== ctx) cache = { ctx, b: {} };
  if (!cache.b[name]) {
    const [L, R] = rawOf(name);
    const b = ctx.createBuffer(2, L.length, SR); b.copyToChannel(L, 0); b.copyToChannel(R, 1);
    cache.b[name] = b;
  }
  return cache.b[name];
}

// Play a sound at audio-clock time `when` (0 = now) into `out` (the engine's limiter).
export function playIntro(ctx, out, name, gain = 1, when = 0) {
  if (!ctx || ctx.state === 'closed') return false;
  try {
    const s = ctx.createBufferSource(); s.buffer = buffer(ctx, name);
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(g); g.connect(out || ctx.destination);
    s.start(when);
    return true;
  } catch { return false; }
}
