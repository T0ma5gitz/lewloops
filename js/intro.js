// LewLoops launch sounds: a deep "dumm" when the logo lands and a "swoosh" as the app flies in.
// Synthesised here (no audio files), rendered once into buffers and played straight into the
// limiter so the DJ effects never touch them.

let cache = null;

function svfBand(x, sr, fcAt, q) {
  // TPT state-variable filter, band-pass output, time-varying cutoff
  const y = new Float32Array(x.length); const k = 1 / q;
  let s1 = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) {
    const g = Math.tan(Math.PI * Math.min(fcAt(i / sr), sr * 0.45) / sr);
    const a1 = 1 / (1 + g * (g + k)), a2 = g * a1, a3 = g * a2;
    const v3 = x[i] - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
    y[i] = v1;
  }
  return y;
}

function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1; }

function peakTo(chs, p) {
  let m = 0; for (const c of chs) for (let i = 0; i < c.length; i++) m = Math.max(m, Math.abs(c[i]));
  if (m > 0) for (const c of chs) for (let i = 0; i < c.length; i++) c[i] *= p / m;
}

// "Dumm": a sub thump that drops to G1, with a saturated copy and harmonics so it still
// sounds deep on a phone speaker, a soft G octave underneath and a faint shimmer on top.
function dumm(sr) {
  const n = Math.round(sr * 2.2), L = new Float32Array(n), R = new Float32Array(n);
  const noise = rand(7); let ph = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = 49 + 75 * Math.exp(-t * 16);
    ph += 2 * Math.PI * f / sr;
    const att = 1 - Math.exp(-t * 400);
    const sub = Math.sin(ph) * att * Math.exp(-t * 1.5);
    const grit = Math.tanh(3.2 * Math.sin(ph)) * att * Math.exp(-t * 3.2) * 0.55;
    const harm = (Math.sin(2 * ph) * 0.4 + Math.sin(3 * ph) * 0.22) * att * Math.exp(-t * 4.5);
    const oct = (Math.sin(2 * Math.PI * 98 * t) * 0.16 + Math.sin(2 * Math.PI * 147 * t) * 0.07) * (1 - Math.exp(-t * 30)) * Math.exp(-t * 2.4);
    lp += (noise() - lp) * 0.25;
    const click = lp * Math.exp(-t * 450) * 0.5;
    const v = Math.tanh(1.3 * (sub + grit + harm + oct + click)) / Math.tanh(1.3);
    const sh = (Math.sin(2 * Math.PI * 784 * t) * 0.035 + Math.sin(2 * Math.PI * 1175 * t + 1) * 0.02) * (1 - Math.exp(-t * 40)) * Math.exp(-t * 3);
    L[i] = v + sh; R[i] = v - sh * 0.6;
  }
  peakTo([L, R], 0.9);
  return [L, R];
}

// "Swoosh": noise through a band-pass sweeping up from 250 Hz to 7 kHz, swelling to a peak
// mid-flight, panning left to right, with a low whoomp under the start.
function swoosh(sr) {
  const dur = 0.95, n = Math.round(sr * dur);
  const noise = rand(23), x = new Float32Array(n), air = new Float32Array(n);
  for (let i = 0; i < n; i++) { x[i] = noise(); air[i] = noise(); }
  const sweep = (t) => 250 * Math.pow(7000 / 250, Math.min(1, t / 0.7) ** 1.4);
  const body = svfBand(x, sr, sweep, 1.6);
  const hiss = svfBand(air, sr, (t) => sweep(t) * 1.8 + 1500, 0.9);
  const L = new Float32Array(n), R = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, u = t / dur;
    const env = Math.pow(Math.sin(Math.PI * Math.min(1, u ** 0.75)), 2.2);
    ph += 2 * Math.PI * (70 + 120 * Math.exp(-t * 6)) / sr;
    const whoomp = Math.sin(ph) * Math.sin(Math.PI * Math.min(1, t / 0.4)) ** 2 * 0.35 * (t < 0.4);
    const v = (body[i] * 1.0 + hiss[i] * 0.35) * env + whoomp;
    const p = -0.7 + 1.4 * Math.min(1, u * 1.2); // pan -0.7 → 0.7
    const a = (p + 1) * Math.PI / 4;
    L[i] = v * Math.cos(a); R[i] = v * Math.sin(a);
  }
  peakTo([L, R], 0.8);
  return [L, R];
}

function buffers(ctx) {
  if (cache && cache.ctx === ctx) return cache;
  const mk = ([L, R]) => { const b = ctx.createBuffer(2, L.length, ctx.sampleRate); b.copyToChannel(L, 0); b.copyToChannel(R, 1); return b; };
  cache = { ctx, dumm: mk(dumm(ctx.sampleRate)), swoosh: mk(swoosh(ctx.sampleRate)) };
  return cache;
}

// Play one of the launch sounds now. `out` is where it goes (the engine's limiter).
export function playIntro(ctx, out, name, gain = 1) {
  if (!ctx || ctx.state === 'closed') return false;
  try {
    const b = buffers(ctx)[name];
    const s = ctx.createBufferSource(); s.buffer = b;
    const g = ctx.createGain(); g.gain.value = gain;
    s.connect(g); g.connect(out || ctx.destination);
    s.start();
    return true;
  } catch { return false; }
}

// for tests / offline checks
export const _render = { dumm, swoosh };
