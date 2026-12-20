// The DJ tab: faders for the effects, a platter to scratch, and Rec FX to record the moves
// into the loop. Live moves are just for playing; recorded moves replay every pass and go
// into the exported WAV.
import { RES, hasFx, laneAt, SECONDS_PER_TURN } from './fxdsp.js';
import { patBeats } from './song.js';

const pct = (v) => (v < 0.01 ? 'Off' : Math.round(v * 100) + '%');
export const FADERS = [
  { id: 'filter', name: 'Filter', bi: true, fmt: (v) => (v < -0.02 ? 'Low ' + Math.round(-v * 100) : v > 0.02 ? 'High ' + Math.round(v * 100) : 'Off'), tip: 'Down muffles it, up thins it out' },
  { id: 'echo', name: 'Echo', fmt: pct, tip: 'Repeats in time with the beat' },
  { id: 'space', name: 'Space', fmt: pct, tip: 'A big room' },
  { id: 'jet', name: 'Jet', fmt: pct, tip: 'A swooshing jet-plane sweep' },
  { id: 'lofi', name: 'Lo-fi', fmt: pct, tip: 'Crunchy old-computer sound' },
  { id: 'pitch', name: 'Pitch', bi: true, step: 1 / 12, fmt: (v) => { const s = Math.round(v * 12); return s > 0 ? '+' + s : s < 0 ? '−' + -s : '0'; }, tip: 'Sounds go higher or lower' },
];

export class DJ {
  constructor(app, api) {
    this.app = app; this.api = api;
    this.el = document.getElementById('dj');
    this.angle = 0; this.lastT = 0;
    this.build();
  }
  get engine() { return this.app.engine; }

  build() {
    const box = this.el.querySelector('#faders');
    box.innerHTML = FADERS.map((f) => `<div class="fader${f.bi ? ' bi' : ''}" data-fx="${f.id}" role="slider" tabindex="0" aria-label="${f.name}" aria-valuemin="${f.bi ? -100 : 0}" aria-valuemax="100" aria-valuenow="0">
      <div class="ftrk">${f.bi ? '<i class="fmid"></i>' : ''}<i class="ffill"></i><b class="fthumb"></b></div>
      <span class="fnm">${f.name}</span><span class="fval">Off</span></div>`).join('');
    this.faders = new Map([...box.querySelectorAll('.fader')].map((el) => [el.dataset.fx, el]));
    for (const [id, el] of this.faders) this.bindFader(id, el);
    this.bindPlatter(this.el.querySelector('#platter'));
    this.el.querySelector('#fxRec').onclick = () => (this.app.fxRec ? this.finishRec() : this.startRec());
    this.el.querySelector('#fxReset').onclick = () => { for (const f of FADERS) this.setLive(f.id, 0); this.api.toast('All effects off'); };
    this.el.querySelector('#fxClear').onclick = () => this.api.openFxSheet();
  }

  // ----- faders -----
  setLive(id, v) {
    const f = FADERS.find((x) => x.id === id);
    v = Math.max(f.bi ? -1 : 0, Math.min(1, v));
    if (f.step) v = Math.round(v / f.step) * f.step;
    this.engine.fxSet(id, v);
  }
  bindFader(id, el) {
    const f = FADERS.find((x) => x.id === id);
    const trk = el.querySelector('.ftrk');
    let pid = null, lastDown = 0;
    const valueAt = (e) => {
      const r = trk.getBoundingClientRect(), pad = 14;
      let u = 1 - (e.clientY - r.top - pad) / Math.max(1, r.height - 2 * pad);
      u = Math.max(0, Math.min(1, u));
      let v = f.bi ? u * 2 - 1 : u;
      if (f.bi && Math.abs(v) < 0.06) v = 0;
      if (!f.bi && v < 0.03) v = 0;
      return v;
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.app.unlock();
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch {}
      const now = performance.now();
      if (now - lastDown < 320) { this.setLive(id, 0); lastDown = 0; this.engine.fxTouchLane(id, true); return; }  // double-tap: off
      lastDown = now;
      this.engine.fxTouchLane(id, true);
      this.setLive(id, valueAt(e));
      el.classList.add('on');
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === pid) this.setLive(id, valueAt(e)); });
    const up = (e) => { if (e.pointerId !== pid) return; pid = null; el.classList.remove('on'); this.engine.fxTouchLane(id, false); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('keydown', (e) => {
      const d = { ArrowUp: 0.05, ArrowRight: 0.05, ArrowDown: -0.05, ArrowLeft: -0.05 }[e.key];
      if (d == null) return;
      e.preventDefault(); this.app.unlock();
      this.setLive(id, this.engine.fxLive[id] + (f.step ? Math.sign(d) * f.step : d));
    });
  }

  // ----- platter -----
  bindPlatter(el) {
    let pid = null, a0 = 0, travel = 0;
    const ang = (e) => { const r = el.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)); };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.app.unlock();
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch {}
      a0 = ang(e); travel = 0;
      this.scratching = true; el.classList.add('on');
      this.engine.scratch(true, 0);
    });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid) return;
      const a = ang(e);
      let d = a - a0; a0 = a;
      if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
      travel += (d / (2 * Math.PI)) * SECONDS_PER_TURN;   // clockwise = forwards
      this.angle += d;
      this.engine.scratch(true, travel);
    });
    const up = (e) => { if (e.pointerId !== pid) return; pid = null; this.scratching = false; el.classList.remove('on'); this.engine.scratch(false, 0); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  // ----- recording the moves -----
  startRec() {
    const eng = this.engine;
    if (eng.fxState !== 'ready') {
      // first tap of the session: the effects may still be loading
      this.app.unlock();
      if (eng.fxState === 'failed' || !eng.ctx) { this.api.toast('Effects need a newer iOS to record'); return; }
      const t0 = performance.now();
      const wait = () => {
        if (eng.fxState === 'ready') this.startRec();
        else if (eng.fxState === 'loading' && performance.now() - t0 < 3000) setTimeout(wait, 50);
        else this.api.toast('Effects need a newer iOS to record');
      };
      wait();
      return;
    }
    if (!eng.playing) this.api.play();
    if (!eng.playing) return;
    this.app.checkpoint();
    this.app.fxRec = true;
    eng.setFxRec(true);
    this.sync();
    this.api.toast('Recording FX: move the sliders or scratch. Tap Rec FX again to finish');
  }
  finishRec() {
    if (!this.app.fxRec || this.app.fxFinishing) return;
    this.app.fxFinishing = true;
    this.engine.setFxRec(false);    // the worklet replies with the last moves, then 'recDone'
    clearTimeout(this.recT);
    this.recT = setTimeout(() => { if (this.app.fxFinishing) this.done([]); }, 1500);
  }
  // Moves the worklet recorded: merge into the patterns.
  merge(list) {
    const p = this.app.project;
    let added = false;
    for (const w of list) {
      const pat = p.patterns.find((x) => x.id === w.id); if (!pat) continue;
      const N = patBeats(pat) * RES;
      pat.fx ||= {};
      let arr = pat.fx[w.lane];
      if (!arr || arr.length !== N) { const a = new Array(N).fill(null); if (arr) for (let i = 0; i < N; i++) a[i] = arr[i % arr.length] ?? null; arr = pat.fx[w.lane] = a; added = true; }
      for (let k = 0; k < w.vals.length; k++) arr[(w.from + k) % N] = w.vals[k];
    }
    if (added) this.api.layout();
    this.api.dirty();
  }
  done(lanes) {
    clearTimeout(this.recT);
    const app = this.app;
    app.fxRec = false; app.fxFinishing = false;
    // recorded faders now replay the recording, so their live value goes back to off
    for (const l of lanes) if (l !== 'scratch') this.engine.fxSet(l, 0);
    if (!lanes.length) { app.undo.pop(); this.api.syncHistory(); this.api.toast('Nothing recorded: move a slider while Rec FX is on'); }
    else {
      app.commit('FX recorded');
      const names = lanes.map((l) => (l === 'scratch' ? 'Scratch' : FADERS.find((f) => f.id === l).name));
      this.api.toast(`${names.join(', ')} recorded into pattern ${app.pattern().name}. It plays every loop`);
    }
    this.engine.sendLanes();
    this.sync();
  }

  // ----- drawing -----
  // What each fader shows: your finger, or the recording playing back, or where you left it.
  shown(id) {
    const eng = this.engine, live = eng.fxLive[id];
    if (eng.fxTouch.has(id) || eng.fxWriting.has(id)) return { v: live, auto: false };
    const pos = eng.position();
    if (pos && !pos.ended) { const lv = laneAt(pos.pat.fx?.[id], pos.beat); if (lv != null) return { v: lv, auto: true }; }
    return { v: live, auto: false };
  }
  frame(now) {
    if (this.el.hidden) return;
    for (const f of FADERS) {
      const el = this.faders.get(f.id), { v, auto } = this.shown(f.id);
      const key = v.toFixed(3) + auto;
      if (el._k === key) continue;
      el._k = key;
      const u = f.bi ? (v + 1) / 2 : v;
      el.style.setProperty('--u', u.toFixed(4));
      el.classList.toggle('lit', Math.abs(v) > 0.01);
      el.classList.toggle('auto', auto);
      el.querySelector('.fval').textContent = f.fmt(v);
      el.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    }
    // platter spins with playback, and follows the finger while scratching
    const dt = this.lastT ? Math.min(0.1, (now - this.lastT) / 1000) : 0; this.lastT = now;
    const eng = this.engine;
    let recScr = false;
    if (!this.scratching && eng.playing) {
      const pos = eng.position();
      recScr = !!(pos && !pos.ended && laneAt(pos.pat.fx?.scratch, pos.beat) != null);
      if (!recScr) this.angle += dt * (2 * Math.PI / SECONDS_PER_TURN);
    }
    const disc = this.el.querySelector('.disc');
    disc.style.transform = `rotate(${this.angle}rad)`;
    this.el.querySelector('#platter').classList.toggle('auto', recScr);
  }
  sync() {
    const app = this.app, rec = this.el.querySelector('#fxRec');
    rec.classList.toggle('on', !!app.fxRec);
    rec.setAttribute('aria-pressed', String(!!app.fxRec));
    rec.lastChild.textContent = app.fxRec ? 'Finish FX' : 'Rec FX';
    const has = app.project && hasFx(app.pattern());
    this.el.querySelector('#fxClear').hidden = !has;
    const failed = this.engine.fxState === 'failed';
    this.el.querySelector('#djNote').hidden = !failed;
    this.el.classList.toggle('nofx', failed);
  }
}
