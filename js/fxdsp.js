// DJ effects. One DSP chain, used twice:
//  - live, inside an AudioWorklet on the master bus (this file is also loaded with
//    audioWorklet.addModule, see the registerProcessor block at the end), and
//  - offline, by the WAV export (renderFx), so recorded moves sound the same in the file.
// Plain maths only: nothing here may touch the DOM or import other modules.

export const RES = 48;   // automation steps per beat (about 10 ms at 120 BPM)
export const LANES = ['filter', 'echo', 'space', 'jet', 'lofi', 'pitch', 'scratch'];
export const BIPOLAR = { filter: true, pitch: true };
export const neutral = (lane) => (lane === 'scratch' ? null : 0);
const SCRATCH_MAX = 4;   // seconds the platter can reach back
const SPR = 1.8;         // seconds of audio per platter turn (33 1/3 rpm)
export { SPR as SECONDS_PER_TURN };

// Value of a recorded lane at a beat inside its pattern; null where nothing was recorded.
export function laneAt(arr, beat) {
  if (!arr || !arr.length) return null;
  const n = arr.length, x = beat * RES;
  let i = Math.floor(x); const f = x - i;
  i = ((i % n) + n) % n;
  const a = arr[i];
  if (a == null) return null;
  const b = arr[(i + 1) % n];
  return b == null ? a : a + (b - a) * f;
}
export const hasLane = (arr) => !!arr && arr.some((v) => v != null);
export const hasFx = (pat) => !!pat && !!pat.fx && LANES.some((l) => hasLane(pat.fx[l]));

// Where an absolute beat falls in a transport plan {segs:[{id,start,len}], total, loop}.
function locateIn(tr, abs) {
  let b = abs;
  if (tr.loop) b = ((abs % tr.total) + tr.total) % tr.total;
  else if (b < 0 || b >= tr.total) return null;
  if (b < 0) return null;
  for (const s of tr.segs) if (b < s.start + s.len) return { id: s.id, beat: b - s.start, len: s.len };
  return null;
}

// ------------------------------------------------------------------ the DSP chain
// mono in -> scratch -> lo-fi -> filter -> jet (to stereo) -> echo -> space -> stereo out
export class FxDsp {
  constructor(sr) {
    this.sr = sr;
    this.p = { filter: 0, echo: 0, space: 0, jet: 0, lofi: 0 };   // smoothed controls
    this.sm = 1 - Math.exp(-1 / (0.025 * sr));                      // 25 ms control smoothing
    // scratch ring buffer
    this.rN = 1 << Math.ceil(Math.log2(sr * (SCRATCH_MAX + 1)));
    this.ring = new Float32Array(this.rN); this.rw = 0;
    this.sg = 0; this.lastOff = 0;                                   // scratch mix + last offset
    this.vg = 1; this.hx = 0; this.hy = 0;                           // speed gain, DC blocker
    this.sgk = 1 - Math.exp(-1 / (0.004 * sr));
    // filter (TPT state-variable)
    this.ic1 = 0; this.ic2 = 0; this.fk = 0; this.fa1 = 0; this.fa2 = 0; this.fa3 = 0; this.fc = -1;
    // lo-fi
    this.hold = 0; this.ph = 1;
    // jet (flanger)
    this.jN = 4096; this.jb = new Float32Array(this.jN); this.jw = 0; this.lfo = 0; this.jfb = 0;
    // echo (ping-pong)
    this.eN = 1 << Math.ceil(Math.log2(sr * 2.4));
    this.eL = new Float32Array(this.eN); this.eR = new Float32Array(this.eN); this.ew = 0; this.edL = 0; this.edR = 0;
    // space (small Freeverb-style room)
    const k = sr / 44100;
    const mk = (ls) => ls.map((l) => ({ b: new Float32Array(Math.round(l * k)), i: 0, f: 0 }));
    this.cL = mk([1116, 1188, 1277, 1356]); this.cR = mk([1139, 1211, 1300, 1379]);
    this.aL = mk([556, 441]); this.aR = mk([579, 464]);
  }

  // inp: mono Float32Array; outL/outR: n samples; ctl: targets; off0/off1: scratch offset in
  // samples at the start/end of the block (null when not scratching); beatSec: seconds per beat.
  process(inp, outL, outR, n, ctl, off0, off1, beatSec) {
    const p = this.p, sm = this.sm, sr = this.sr;
    const ring = this.ring, rm = this.rN - 1;
    const scr = off0 != null;
    // a record held still is silent: fade the scratch with its speed (1 = normal play)
    const speed = scr ? 1 - (off1 - off0) / n : 1;
    const vgT = Math.min(1, Math.abs(speed) / 0.25);
    const jb = this.jb, jm = this.jN - 1;
    const eL = this.eL, eR = this.eR, em = this.eN - 1;
    const eD = Math.max(1, Math.min(em - 1, Math.round(0.75 * beatSec * sr)));  // dotted eighth
    const lfoInc = 1 / (4 * beatSec * sr);                                       // one sweep a bar
    for (let i = 0; i < n; i++) {
      p.filter += (ctl.filter - p.filter) * sm; p.echo += (ctl.echo - p.echo) * sm;
      p.space += (ctl.space - p.space) * sm; p.jet += (ctl.jet - p.jet) * sm; p.lofi += (ctl.lofi - p.lofi) * sm;
      let x = inp ? inp[i] : 0;

      // --- scratch: read the recent past at a moving offset
      ring[this.rw] = x;
      this.sg += ((scr ? 1 : 0) - this.sg) * this.sgk;
      let y = x;
      if (this.sg > 1e-4) {
        const off = scr ? off0 + (off1 - off0) * (i / n) : this.lastOff;
        if (scr) this.lastOff = off;
        const pos = this.rw - Math.max(0, off);
        const ip = Math.floor(pos), fr = pos - ip;
        const a = ring[ip & rm], b = ring[(ip + 1) & rm];
        y = a + (b - a) * fr;
      }
      this.hy = y - this.hx + 0.996 * this.hy; this.hx = y;            // no thump when it stops
      if (this.sg > 1e-4) {
        this.vg += (vgT - this.vg) * 0.01;
        x = x + (this.hy * this.vg - x) * this.sg;
      } else this.vg = 1;
      this.rw = (this.rw + 1) & rm;

      // --- lo-fi: fewer bits, lower sample rate
      const lf = p.lofi;
      if (lf > 1e-3) {
        this.ph += 1 / (1 + lf * lf * 14);
        if (this.ph >= 1) {
          this.ph -= Math.floor(this.ph);
          const steps = Math.pow(2, 12 - 9 * lf);
          this.hold = Math.round(x * steps) / steps;
        }
        x = x + (this.hold - x) * Math.min(1, lf * 5);
      }

      // --- filter: down = low-pass, up = high-pass, centre = off
      const fv = p.filter, av = fv < 0 ? -fv : fv;
      if ((i & 15) === 0) {
        let fc = fv < 0 ? 20000 * Math.pow(150 / 20000, av) : 20 * Math.pow(8000 / 20, av);
        fc = Math.min(fc, sr * 0.45);
        if (Math.abs(fc - this.fc) > 0.01) {
          this.fc = fc;
          const g = Math.tan(Math.PI * fc / sr), kq = 1 / (0.75 + 1.5 * av);
          this.fk = kq; this.fa1 = 1 / (1 + g * (g + kq)); this.fa2 = g * this.fa1; this.fa3 = g * this.fa2;
        }
      }
      {
        const v3 = x - this.ic2, v1 = this.fa1 * this.ic1 + this.fa2 * v3, v2 = this.ic2 + this.fa2 * this.ic1 + this.fa3 * v3;
        this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
        const y = fv < 0 ? v2 : x - this.fk * v1 - v2;
        const mix = Math.min(1, av * 25);
        x = x + (y - x) * mix;
      }

      // --- jet: a swept short delay, left and right a quarter-turn apart
      let L = x, R = x;
      const jt = p.jet;
      this.lfo += lfoInc; if (this.lfo >= 1) this.lfo -= 1;
      jb[this.jw] = x + this.jfb * 0.6 * jt;
      if (jt > 1e-3) {
        const ang = this.lfo * 2 * Math.PI;
        const dl = (0.0007 + 0.0045 * (0.5 + 0.5 * Math.sin(ang))) * sr;
        const dr = (0.0007 + 0.0045 * (0.5 + 0.5 * Math.cos(ang))) * sr;
        const tl = this.tap(jb, jm, this.jw - dl), tr = this.tap(jb, jm, this.jw - dr);
        this.jfb = tl;
        L = x * (1 - 0.35 * jt) + tl * 0.75 * jt;
        R = x * (1 - 0.35 * jt) + tr * 0.75 * jt;
      } else this.jfb = 0;
      this.jw = (this.jw + 1) & jm;

      // --- echo: ping-pong, tempo-synced; pulling the fader down lets the tail ring out
      const es = p.echo;
      const dL = eL[(this.ew - eD) & em], dR = eR[(this.ew - eD) & em];
      this.edL += (dL - this.edL) * 0.45; this.edR += (dR - this.edR) * 0.45;
      const fb = 0.32 + 0.43 * es;
      eL[this.ew] = (L + R) * 0.5 * es + this.edR * fb;
      eR[this.ew] = this.edL * fb;
      this.ew = (this.ew + 1) & em;
      L += dL * 0.65; R += dR * 0.65;

      // --- space: a small room; also rings out when the fader goes down
      const ss = p.space;
      const inS = (L + R) * 0.5 * ss * 0.12;
      const room = 0.80 + 0.12 * ss, damp = 0.3;
      let wl = 0, wr = 0;
      for (let c = 0; c < 4; c++) {
        const cl = this.cL[c], o1 = cl.b[cl.i]; cl.f = o1 * (1 - damp) + cl.f * damp; cl.b[cl.i] = inS + cl.f * room; if (++cl.i >= cl.b.length) cl.i = 0; wl += o1;
        const cr = this.cR[c], o2 = cr.b[cr.i]; cr.f = o2 * (1 - damp) + cr.f * damp; cr.b[cr.i] = inS + cr.f * room; if (++cr.i >= cr.b.length) cr.i = 0; wr += o2;
      }
      for (let c = 0; c < 2; c++) {
        const al = this.aL[c], bl = al.b[al.i], ol = -wl + bl; al.b[al.i] = wl + bl * 0.5; if (++al.i >= al.b.length) al.i = 0; wl = ol;
        const ar = this.aR[c], br = ar.b[ar.i], orr = -wr + br; ar.b[ar.i] = wr + br * 0.5; if (++ar.i >= ar.b.length) ar.i = 0; wr = orr;
      }
      outL[i] = L + wl * 0.75;
      outR[i] = R + wr * 0.75;
    }
  }
  tap(b, m, pos) { const i = Math.floor(pos), f = pos - i; const a = b[i & m]; return a + (b[(i + 1) & m] - a) * f; }
}

// ------------------------------------------------------------------ driver: automation + live controls
// Reads recorded lanes at the transport position, mixes in live fader moves, and (while
// recording) writes what was actually heard back into the lanes.
export class FxDriver {
  constructor(sr) {
    this.sr = sr;
    this.dsp = new FxDsp(sr);
    this.lanes = {};                       // patternId -> { lane: number[] (null = nothing recorded) }
    this.tr = { playing: false, bpm: 120 }; // {playing, t0, absStart, bpm, loop, segs, total}
    this.live = { filter: 0, echo: 0, space: 0, jet: 0, lofi: 0, pitch: 0 };
    this.touch = {};
    this.rec = false;
    this.writing = new Set();
    this.dirty = new Map();
    this.scr = { on: false, travel: 0 };
    this.scrOn = false; this.anchor = 0; this.travel0 = 0; this.offS = 0;
    this.ctl = { filter: 0, echo: 0, space: 0, jet: 0, lofi: 0 };
    this.now = {};                         // what each lane is doing right now (for the UI)
  }

  // t: seconds (audio clock) at the start of this block.
  block(inp, outL, outR, n, t) {
    const tr = this.tr, sr = this.sr;
    const bpm = tr.bpm || 120, beatSec = 60 / bpm;
    let loc = null;
    if (tr.playing && tr.total > 0) loc = locateIn(tr, tr.absStart + (t - tr.t0) * bpm / 60);
    const pl = loc ? this.lanes[loc.id] : null;
    const ctl = this.ctl;
    for (const lane of ['filter', 'echo', 'space', 'jet', 'lofi', 'pitch']) {
      const own = this.touch[lane] || this.writing.has(lane);
      let v = this.live[lane];
      if (!own && pl) { const lv = laneAt(pl[lane], loc.beat); if (lv != null) v = lv; }
      if (lane !== 'pitch') ctl[lane] = v;
      this.now[lane] = v;
      if (this.rec && loc && this.writing.has(lane)) this.write(loc, lane, v, n, bpm);
    }
    // scratch: offset (seconds behind "now") from the platter, or from the recording
    let off = null;
    if (this.scr.on) {
      if (!this.scrOn) { this.scrOn = true; this.anchor = t; this.travel0 = this.scr.travel; this.offS = 0; }
      const target = Math.max(0, Math.min(SCRATCH_MAX, t - (this.anchor + (this.scr.travel - this.travel0))));
      this.offS += (target - this.offS) * (1 - Math.exp(-(n / sr) / 0.012));
      off = this.offS;
    } else {
      this.scrOn = false;
      if (pl && !this.writing.has('scratch')) { const lv = laneAt(pl.scratch, loc.beat); if (lv != null) off = Math.min(SCRATCH_MAX, lv * beatSec); }
    }
    this.now.scratch = off == null ? null : off / beatSec;
    if (this.rec && loc && this.writing.has('scratch')) this.write(loc, 'scratch', off == null ? null : off / beatSec, n, bpm);
    const o1 = off == null ? null : off * sr;
    const o0 = off == null ? null : (this.prevOff != null ? this.prevOff : o1);
    this.prevOff = o1;
    this.dsp.process(inp, outL, outR, n, ctl, o0, o1, beatSec);
  }

  write(loc, lane, v, n, bpm) {
    const pl = (this.lanes[loc.id] ||= {});
    const N = Math.round(loc.len * RES);
    let arr = pl[lane];
    if (!arr || arr.length !== N) { const a = new Array(N).fill(null); if (arr) for (let i = 0; i < N; i++) a[i] = arr[i % arr.length] ?? null; arr = pl[lane] = a; }
    const b0 = loc.beat, b1 = b0 + (n / this.sr) * bpm / 60;
    const i0 = Math.ceil(b0 * RES - 1e-9), i1 = Math.ceil(b1 * RES - 1e-9);
    for (let i = i0; i < i1; i++) {
      const k = ((i % N) + N) % N;
      arr[k] = v == null ? null : Math.round(v * 1000) / 1000;
      const key = loc.id + '|' + lane;
      const d = this.dirty.get(key);
      if (!d) this.dirty.set(key, { id: loc.id, lane, lo: k, hi: k });
      else { if (k < d.lo) d.lo = k; if (k > d.hi) d.hi = k; }
    }
  }
  // Changes written since the last call: [{id, lane, from, vals}]
  takeDirty() {
    const out = [];
    for (const d of this.dirty.values()) out.push({ id: d.id, lane: d.lane, from: d.lo, vals: this.lanes[d.id][d.lane].slice(d.lo, d.hi + 1) });
    this.dirty.clear();
    return out;
  }
}

// ------------------------------------------------------------------ offline (export)
// dry: mono mix. lanes: {patternId: fx}. tr: {segs, total, loop, bpm}. If passes is 2, the
// arrangement is run twice and the second pass returned, so echoes and the room wrap
// round a seamless loop exactly as they do when it repeats live.
export function renderFx(dry, sr, lanes, tr, passes = 1) {
  const drv = new FxDriver(sr);
  drv.lanes = lanes;
  drv.tr = { playing: true, t0: 0, absStart: 0, bpm: tr.bpm, loop: tr.loop, segs: tr.segs, total: tr.total };
  const len = dry.length, N = len * passes, B = 128;
  const L = new Float32Array(N), R = new Float32Array(N);
  const inb = new Float32Array(B), lb = new Float32Array(B), rb = new Float32Array(B);
  for (let s = 0; s < N; s += B) {
    const n = Math.min(B, N - s);
    for (let i = 0; i < n; i++) inb[i] = dry[(s + i) % len];
    drv.block(inb, lb, rb, n, s / sr);
    L.set(lb.subarray(0, n), s); R.set(rb.subarray(0, n), s);
  }
  if (passes === 1) return { L, R };
  return { L: L.subarray(N - len), R: R.subarray(N - len) };
}

// ------------------------------------------------------------------ live (AudioWorklet)
if (typeof registerProcessor === 'function' && typeof AudioWorkletProcessor === 'function') {
  class LewFx extends AudioWorkletProcessor {
    constructor() {
      super();
      this.d = new FxDriver(sampleRate);
      this.n = 0;
      this.port.onmessage = (e) => {
        const m = e.data, d = this.d;
        if (m.type === 'tr') d.tr = m.tr;
        else if (m.type === 'lanes') d.lanes = m.lanes;
        else if (m.type === 'set') d.live[m.lane] = m.v;
        else if (m.type === 'touch') { d.touch[m.lane] = m.on; if (m.on && d.rec) d.writing.add(m.lane); }
        else if (m.type === 'scr') { d.scr.on = m.on; d.scr.travel = m.travel; if (m.on && d.rec) d.writing.add('scratch'); }
        else if (m.type === 'rec') {
          if (m.on) { d.rec = true; d.writing.clear(); for (const k in d.touch) if (d.touch[k]) d.writing.add(k); if (d.scr.on) d.writing.add('scratch'); }
          else { d.rec = false; const w = [...d.writing]; d.writing.clear(); this.port.postMessage({ type: 'wrote', list: d.takeDirty() }); this.port.postMessage({ type: 'recDone', lanes: w }); }
        }
      };
    }
    process(inputs, outputs) {
      const out = outputs[0]; if (!out || !out[0]) return true;
      const inp = inputs[0] && inputs[0][0];
      const L = out[0], R = out[1] || out[0];
      this.d.block(inp, L, R, L.length, currentTime);
      if (++this.n % 24 === 0 && this.d.dirty.size) this.port.postMessage({ type: 'wrote', list: this.d.takeDirty() });
      return true;
    }
  }
  registerProcessor('lewfx', LewFx);
}
