// Audio engine: one AudioContext, a look-ahead scheduler on the audio clock,
// per-layer gain nodes, and a limiter that matches the export's ceiling.
import { MASTER, plan, locate, eventsInRange } from './song.js';
import { laneAt } from './fxdsp.js';

const LOOKAHEAD = 0.14;  // seconds scheduled ahead of the audio clock
const TICK_MS = 25;

export class Engine {
  constructor(getSound) {
    this.getSound = getSound;    // soundId -> {data, sr} | null
    this.ctx = null;
    this.buffers = new Map();
    this.layerGains = new Map();
    this.sources = new Set();
    this.playing = false;
    this.project = null;
    this.metronome = false;
    this.onEnd = null;
    this.onTrigger = null;       // (soundId, ctxTime) for pad lights
    this.timer = null;
    // DJ effects: live fader values, which are under a finger, and which are being recorded
    this.fx = null;              // AudioWorkletNode once loaded
    this.fxState = 'none';       // none | loading | ready | failed
    this.fxLive = { filter: 0, echo: 0, space: 0, jet: 0, lofi: 0, pitch: 0 };
    this.fxTouch = new Set();
    this.fxWriting = new Set();
    this.onFxMessage = null;
    this.trSig = '';
  }

  init() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
      this.ctx = new AC({ latencyHint: 'interactive' });
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = MASTER;
      this.limiter = c.createDynamicsCompressor();
      this.limiter.threshold.value = -1; this.limiter.knee.value = 0; this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.002; this.limiter.release.value = 0.12;
      this.master.connect(this.limiter); this.limiter.connect(c.destination);
      this.loadFx();
      this.preview = c.createGain(); this.preview.connect(this.master);
      // iOS: play a 1-sample silent buffer inside the gesture to fully unlock output
      const b = c.createBuffer(1, 1, c.sampleRate); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  // The DJ effects run in an AudioWorklet between the master gain and the limiter.
  loadFx() {
    const c = this.ctx;
    if (!c.audioWorklet || typeof AudioWorkletNode === 'undefined') { this.fxState = 'failed'; return; }
    this.fxState = 'loading';
    c.audioWorklet.addModule(new URL('./fxdsp.js', import.meta.url).href).then(() => {
      const fx = new AudioWorkletNode(c, 'lewfx', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers',
      });
      fx.port.onmessage = (e) => this.onFxMessage?.(e.data);
      this.master.disconnect(); this.master.connect(fx); fx.connect(this.limiter);
      this.fx = fx; this.fxState = 'ready';
      for (const [lane, v] of Object.entries(this.fxLive)) fx.port.postMessage({ type: 'set', lane, v });
      this.trSig = ''; this.sendTransport(); this.sendLanes();
    }).catch((e) => { console.warn('fx', e); this.fxState = 'failed'; });
  }
  fxPost(m) { this.fx?.port.postMessage(m); }
  fxSet(lane, v) { this.fxLive[lane] = v; this.fxPost({ type: 'set', lane, v }); }
  fxTouchLane(lane, on) {
    if (on) { this.fxTouch.add(lane); if (this.fxRec) this.fxWriting.add(lane); } else this.fxTouch.delete(lane);
    this.fxPost({ type: 'touch', lane, on });
  }
  scratch(on, travel) { if (on && this.fxRec) this.fxWriting.add('scratch'); this.fxPost({ type: 'scr', on, travel }); }
  setFxRec(on) {
    this.fxRec = on;
    this.fxWriting = new Set(on ? [...this.fxTouch] : []);
    this.fxPost({ type: 'rec', on });
  }
  sendLanes() {
    if (!this.fx || !this.project) return;
    const lanes = {};
    for (const p of this.project.patterns) if (p.fx) lanes[p.id] = p.fx;
    this.fxPost({ type: 'lanes', lanes });
  }
  // Tell the worklet where the transport is, so recorded moves play in time.
  sendTransport() {
    if (!this.fx) return;
    let tr = { playing: false, bpm: this.project?.bpm || 120 };
    if (this.playing) {
      const pl = plan(this.project);
      tr = { playing: true, t0: this.t0, absStart: this.absStart, bpm: this.bpm, loop: !!this.project.loop, total: pl.total,
        segs: pl.segs.map((s) => ({ id: s.pat.id, start: s.start, len: s.len })) };
    }
    const sig = JSON.stringify(tr);
    if (sig === this.trSig) return;
    this.trSig = sig;
    this.fxPost({ type: 'tr', tr });
  }
  // Pitch is per hit (like a sampler): the recorded lane at that beat, or the live fader.
  rateFor(pat, beat) {
    let v = this.fxLive.pitch;
    if (!this.fxTouch.has('pitch') && !this.fxWriting.has('pitch')) { const lv = laneAt(pat?.fx?.pitch, beat); if (lv != null) v = lv; }
    return v ? Math.pow(2, v) : 1;
  }

  buffer(soundId) {
    if (this.buffers.has(soundId)) return this.buffers.get(soundId);
    const s = this.getSound(soundId);
    if (!s || !this.ctx) return null;
    const ab = this.ctx.createBuffer(1, s.data.length, s.sr);
    ab.getChannelData(0).set(s.data);
    this.buffers.set(soundId, ab);
    return ab;
  }
  forget(soundId) { this.buffers.delete(soundId); }

  layerGain(layer) {
    let g = this.layerGains.get(layer.id);
    if (!g) { g = this.ctx.createGain(); g.connect(this.master); this.layerGains.set(layer.id, g); g.gain.value = layer.mute ? 0 : layer.vol; }
    return g;
  }
  syncLayers() {
    if (!this.ctx || !this.project) return;
    for (const l of this.project.layers) {
      const g = this.layerGain(l), v = l.mute ? 0 : l.vol;
      if (Math.abs(g.gain.value - v) > 1e-3) g.gain.setTargetAtTime(v, this.ctx.currentTime, 0.015);
    }
  }

  // Fire a sound now (pads) or at an exact audio-clock time (scheduler).
  trigger(soundId, when = 0, vel = 1, layer = null, rate = 1) {
    if (!this.ctx) return;
    const b = this.buffer(soundId);
    if (!b) return;
    const src = this.ctx.createBufferSource(); src.buffer = b;
    if (rate !== 1) src.playbackRate.value = rate;
    const g = this.ctx.createGain(); g.gain.value = vel;
    src.connect(g); g.connect(layer ? this.layerGain(layer) : this.preview);
    const t = Math.max(when, this.ctx.currentTime);
    src.start(t);
    this.sources.add(src);
    src.onended = () => { this.sources.delete(src); try { g.disconnect(); } catch {} };
    this.onTrigger?.(soundId, t);
    return src;
  }

  click(when, accent) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.frequency.value = accent ? 1760 : 1180;
    g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(0.25, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    o.connect(g); g.connect(this.limiter); o.start(when); o.stop(when + 0.06);
  }

  // ----- transport -----
  play() {
    if (!this.init() || this.playing) return;
    const c = this.ctx;
    this.playing = true;
    this.t0 = c.currentTime + 0.06;
    this.absStart = 0;
    this.nextTime = this.t0;
    this.bpm = this.project.bpm;
    this.syncLayers();
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  // Run a change to the arrangement (pattern length, say) without the playhead jumping:
  // afterwards playback carries on from the same spot in the same pattern.
  keepPlace(fn) {
    if (!this.playing) { fn(); return; }
    const p = this.project, abs = this.absAt(this.nextTime);
    const loc = locate(plan(p), abs, p.loop);
    fn();
    if (!loc) return;
    const s = plan(p).segs[loc.seg]; if (!s) return;
    this.absStart += (s.start + (loc.beat % s.len)) - abs;
    this.sendTransport();
  }

  // Start playback with beat 0 anchored at an exact audio-clock time (the moment the
  // player closed the loop). The time may be a few ms in the past: anything due
  // before now fires at once, and everything after stays on that grid.
  playAt(t0) {
    if (!this.init()) return;
    if (this.playing) this.stop(false);
    this.playing = true;
    this.t0 = t0;
    this.absStart = 0;
    this.nextTime = t0;
    this.bpm = this.project.bpm;
    this.syncLayers();
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop(hard = true) {
    clearInterval(this.timer); this.timer = null;
    this.playing = false;
    this.sendTransport();
    if (hard && this.ctx) {
      const now = this.ctx.currentTime;
      for (const s of this.sources) { try { s.stop(now + 0.02); } catch {} }
      this.sources.clear();
    }
  }

  // Turning looping off mid-play: fold the position back into the current pass,
  // so playback finishes at the end of this pass instead of stopping at once.
  loopChanged() {
    if (!this.playing) return;
    const pl = plan(this.project);
    const k = Math.floor(this.absAt(this.nextTime) / pl.total);
    if (!this.project.loop && k > 0) this.absStart -= k * pl.total;
    this.sendTransport();
  }

  absAt(t) { return this.absStart + (t - this.t0) * this.bpm / 60; }
  timeAt(abs) { return this.t0 + (abs - this.absStart) * 60 / this.bpm; }

  setBpm(bpm) {
    if (this.playing && this.ctx) {
      // re-anchor so the position stays continuous
      const at = this.nextTime, abs = this.absAt(at);
      this.t0 = at; this.absStart = abs;
    }
    this.bpm = bpm;
  }

  tick() {
    if (!this.playing) return;
    const c = this.ctx, p = this.project;
    if (p.bpm !== this.bpm) this.setBpm(p.bpm);
    this.syncLayers();
    const pl = plan(p);
    const until = c.currentTime + LOOKAHEAD;
    if (until <= this.nextTime) return;
    const b0 = this.absAt(this.nextTime), b1 = this.absAt(until);
    for (const { abs, ev, pat } of eventsInRange(p, pl, b0, b1, p.loop)) {
      const layer = p.layers.find((l) => l.id === ev.layer);
      if (!layer) continue;
      this.trigger(layer.sound, this.timeAt(abs), ev.vel ?? 1, layer, this.rateFor(pat, ev.t));
    }
    if (this.metronome) {
      for (let b = Math.ceil(b0 - 1e-9); b < b1; b++) {
        if (!p.loop && b >= pl.total) break;
        const loc = locate(pl, b, p.loop);
        this.click(this.timeAt(b), loc && Math.abs(loc.beat % 4) < 1e-6);
      }
    }
    this.nextTime = until;
    this.sendTransport();
    if (!p.loop) {
      const endT = this.timeAt(pl.total);
      if (c.currentTime >= endT) { this.stop(false); this.onEnd?.(); }
    }
  }

  // Audible position (what the listener hears right now).
  audibleTime() {
    const c = this.ctx; if (!c) return 0;
    const lat = (c.outputLatency || 0);
    return c.currentTime - lat;
  }
  position() {
    if (!this.playing) return null;
    const p = this.project, pl = plan(p);
    const abs = this.absAt(this.audibleTime());
    if (abs < 0) return { abs, seg: 0, pat: pl.segs[0].pat, beat: 0, pl };
    const loc = locate(pl, abs, p.loop);
    if (!loc) return { abs, seg: pl.segs.length - 1, pat: pl.segs[pl.segs.length - 1].pat, beat: pl.segs[pl.segs.length - 1].len, pl, ended: true };
    return { ...loc, abs, pl };
  }

  // Convert a UI event's timestamp into the audible audio-clock time of that tap.
  tapTime(e) {
    const c = this.ctx; if (!c) return 0;
    if (c.getOutputTimestamp && e && e.timeStamp) {
      const ts = c.getOutputTimestamp();
      if (ts.contextTime > 0 && ts.performanceTime > 0) {
        const t = ts.contextTime + (e.timeStamp - ts.performanceTime) / 1000;
        if (Math.abs(t - c.currentTime) < 0.5) return t;
      }
    }
    return this.audibleTime();
  }
}
