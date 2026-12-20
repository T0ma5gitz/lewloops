// Project model, arrangement maths and the WAV mixdown.
// Times inside a pattern are stored in beats (floats, not tied to any grid).
import { laneAt, hasFx, renderFx, RES } from './fxdsp.js';

export const BEATS_PER_BAR = 4;
export const MASTER = 0.7;

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function patBeats(p) { return Math.max(1, p.bars) * BEATS_PER_BAR; }

export function newProject(name = 'New track') {
  const a = { id: uid(), name: 'A', bars: 2, events: [] };
  return {
    v: 1, id: uid(), name, bpm: 100, loop: true, snap: false, grid: 4, mode: 'pattern',
    layers: [], patterns: [a], song: [a.id], current: a.id, created: Date.now(), updated: Date.now(),
  };
}

export function nextPatternName(project) {
  const used = new Set(project.patterns.map((p) => p.name));
  for (const l of LETTERS) if (!used.has(l)) return l;
  return 'P' + (project.patterns.length + 1);
}

export function getPattern(project, id) { return project.patterns.find((p) => p.id === id) || project.patterns[0]; }
export function getLayer(project, id) { return project.layers.find((l) => l.id === id); }

export function layerFor(project, sound, create = true) {
  let l = project.layers.find((x) => x.sound === sound);
  if (!l && create) { l = { id: uid(), sound, vol: 0.8, mute: false }; project.layers.push(l); }
  return l;
}

// The arrangement being played: a single pattern, or the chained song.
export function plan(project, mode = project.mode) {
  let ids = mode === 'song' ? project.song.filter((id) => project.patterns.some((p) => p.id === id)) : [project.current];
  if (!ids.length) ids = [project.current];
  const segs = []; let start = 0;
  for (const id of ids) {
    const pat = getPattern(project, id);
    const len = patBeats(pat);
    segs.push({ pat, start, len });
    start += len;
  }
  return { segs, total: start };
}

// Map an absolute beat position (counted from play start) to where we are in the plan.
export function locate(pl, abs, loop) {
  let b = abs;
  if (loop) b = ((abs % pl.total) + pl.total) % pl.total;
  else if (b >= pl.total) return null;
  for (let i = 0; i < pl.segs.length; i++) {
    const s = pl.segs[i];
    if (b < s.start + s.len) return { seg: i, pat: s.pat, beat: b - s.start, pass: loop ? Math.floor(abs / pl.total) : 0 };
  }
  return null;
}

// Every event whose absolute beat falls in [b0, b1).
export function eventsInRange(project, pl, b0, b1, loop) {
  const out = [];
  if (b1 <= b0 || pl.total <= 0) return out;
  const L = pl.total;
  const k0 = loop ? Math.floor(b0 / L) : 0, k1 = loop ? Math.floor((b1 - 1e-9) / L) : 0;
  for (let k = k0; k <= k1; k++) {
    const off = k * L;
    for (const s of pl.segs) {
      const base = off + s.start;
      if (base + s.len <= b0 || base >= b1) continue;
      for (const ev of s.pat.events) {
        if (ev.t < 0 || ev.t >= s.len) continue;
        const abs = base + ev.t;
        if (abs >= b0 && abs < b1) out.push({ abs, ev, pat: s.pat });
      }
    }
  }
  out.sort((a, b) => a.abs - b.abs);
  return out;
}

export function quantize(t, grid) { const g = 1 / grid; return Math.round(t / g) * g; }

// ---------- mixdown ----------

/**
 * Render the arrangement.
 * range: 'loop' = one pass of the current pattern (tails wrap so it loops seamlessly),
 *        'song' = the full chained arrangement once, with natural tails.
 * Recorded DJ moves are included: pitch per hit here, the rest through the same effects
 * chain the live output uses (fxdsp.js). Returns stereo L/R (data = L, for mono callers).
 */
export function renderMix(project, range, getSound, outSr = 44100) {
  const mode = range === 'song' ? 'song' : 'pattern';
  const pl = plan(project, mode);
  const withFx = pl.segs.some((s) => hasFx(s.pat));
  const spb = 60 / project.bpm;
  const lenSec = pl.total * spb;
  const body = Math.round(lenSec * outSr);
  const tail = range === 'song' ? Math.round((withFx ? 6 : 4) * outSr) : 0;
  const mix = new Float32Array(body + tail);
  const evs = eventsInRange(project, pl, 0, pl.total, false);
  const cache = new Map();
  for (const { abs, ev, pat } of evs) {
    const layer = getLayer(project, ev.layer);
    if (!layer || layer.mute) continue;
    let raw = cache.get(layer.sound);
    if (raw === undefined) { raw = getSound(layer.sound) || null; cache.set(layer.sound, raw); }
    if (!raw) continue;
    const pv = laneAt(pat.fx?.pitch, ev.t);
    const rate = pv ? Math.pow(2, pv) : 1;
    const step = rate * raw.sr / outSr, d = raw.data;
    const g = (ev.vel ?? 1) * layer.vol * MASTER;
    const start = Math.round(abs * spb * outSr);
    const n = step === 1 ? d.length : Math.floor(d.length / step);
    for (let i = 0; i < n; i++) {
      let j = start + i;
      if (j >= mix.length) {
        if (range !== 'song') j %= body; else break;
      }
      let v;
      if (step === 1) v = d[i];
      else { const q = i * step, a = Math.floor(q), f = q - a; v = d[a] * (1 - f) + (d[a + 1] ?? 0) * f; }
      mix[j] += v * g;
    }
  }
  let L = mix, R = mix;
  if (withFx) {
    const lanes = {};
    for (const p of project.patterns) if (p.fx) lanes[p.id] = p.fx;
    const tr = { bpm: project.bpm, loop: range !== 'song', total: pl.total, segs: pl.segs.map((s) => ({ id: s.pat.id, start: s.start, len: s.len })) };
    ({ L, R } = renderFx(range === 'song' ? mix : mix.subarray(0, body), outSr, lanes, tr, range === 'song' ? 1 : 2));
  }
  // soft limiter above -1 dBFS, same ceiling the live output uses
  const th = 0.89;
  const limit = (m) => {
    for (let i = 0; i < m.length; i++) {
      const x = m[i], a = Math.abs(x);
      if (a > th) m[i] = Math.sign(x) * (th + (1 - th) * Math.tanh((a - th) / (1 - th)));
    }
  };
  limit(L); if (R !== L) limit(R);
  let end = L.length;
  if (tail) {
    end = body;
    for (let i = L.length - 1; i >= body; i--) if (Math.abs(L[i]) > 1e-4 || Math.abs(R[i]) > 1e-4) { end = i + 1; break; }
    end = Math.min(L.length, end + Math.round(0.05 * outSr));
  }
  return { data: L.subarray(0, end), L: L.subarray(0, end), R: R.subarray(0, end), sr: outSr, seconds: end / outSr };
}

// Change a pattern's length. Growing repeats what is already there (bar 1 becomes bars 1
// and 2, and so on), sounds and recorded DJ moves alike; shrinking cuts off the end.
export function resizePattern(pat, bars) {
  const oldB = patBeats(pat), newB = Math.max(1, bars) * BEATS_PER_BAR;
  const keep = pat.events.filter((e) => e.t >= 0 && e.t < oldB);
  const out = [];
  for (let k = 0; k * oldB < newB; k++) {
    for (const e of keep) { const t = e.t + k * oldB; if (t < newB) out.push(k ? { ...e, id: uid(), t } : e); }
  }
  const removed = keep.filter((e) => e.t >= newB).length;
  pat.events = out;
  if (pat.fx) {
    const P = oldB * RES, N = newB * RES;
    for (const lane of Object.keys(pat.fx)) {
      const a = pat.fx[lane]; if (!a) continue;
      const b = new Array(N);
      for (let i = 0; i < N; i++) b[i] = a[i % P] ?? null;
      pat.fx[lane] = b;
    }
  }
  pat.bars = Math.max(1, bars);
  return { removed };
}

export function encodeWav(mono, sr, right = mono) {
  const ch = 2, n = mono.length, bytes = n * ch * 2;
  const buf = new ArrayBuffer(44 + bytes), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); w(8, 'WAVE');
  w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, bytes, true);
  let o = 44;
  const q = (x) => { const s = Math.max(-1, Math.min(1, x)); return s < 0 ? Math.round(s * 32768) : Math.round(s * 32767); };
  for (let i = 0; i < n; i++) {
    v.setInt16(o, q(mono[i]), true); v.setInt16(o + 2, q(right[i]), true); o += 4;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------- demo beat ----------
export function demoProject() {
  const p = newProject('Snow Day (demo)');
  p.bpm = 96;
  const A = p.patterns[0];
  const add = (pat, sound, times, vel = 1) => {
    const l = layerFor(p, sound);
    for (const t of times) pat.events.push({ id: uid(), layer: l.id, t, vel });
  };
  const B = { id: uid(), name: 'B', bars: 2, events: [] };
  p.patterns.push(B);
  for (const pat of [A, B]) {
    add(pat, 'dr.kick', [0, 1.5, 2.75, 4, 5.5, 6.5]);
    add(pat, 'dr.snare', [1, 3, 5, 7]);
    add(pat, 'dr.hat', [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5], 0.7);
    add(pat, 'dr.hat', [3.83, 7.7], 0.45);           // off-grid ghost hats
  }
  add(A, 'bs.sub.36', [0, 2.75]);
  add(A, 'bs.sub.43', [4, 6.5]);
  add(B, 'bs.sub.45', [0, 2.75]);
  add(B, 'bs.sub.40', [4, 6.5]);
  add(B, 'ky.bell.72', [0, 4]);
  add(B, 'ky.bell.76', [1, 5.5]);
  add(B, 'ky.bell.74', [2.5, 6]);
  add(B, 'dr.sleigh', [0, 2, 4, 6], 0.6);
  add(A, 'fx.sparkle', [7.5], 0.7);
  add(B, 'fx.boing', [7.34], 0.8);
  // slightly lower the hats and bells
  for (const l of p.layers) {
    if (l.sound === 'dr.hat') l.vol = 0.55;
    if (l.sound === 'ky.bell.72' || l.sound === 'ky.bell.74' || l.sound === 'ky.bell.76') l.vol = 0.6;
  }
  p.song = [A.id, A.id, B.id, B.id];
  p.current = A.id;
  return p;
}
