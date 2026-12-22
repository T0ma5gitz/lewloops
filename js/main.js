// LewLoops — app shell and UI wiring.
import { BANKS, padsFor, builtinDef, renderBuiltin, peaks as calcPeaks } from './synth.js';
import {
  uid, newProject, demoProject, plan, locate, patBeats, getPattern, getLayer, layerFor,
  nextPatternName, quantize, renderMix, encodeWav, resizePattern,
} from './song.js';
import { RES, hasFx, hasLane, LANES } from './fxdsp.js';
import { DJ, FADERS } from './dj.js';
import { Engine } from './engine.js';
import { playIntro, prepareIntro } from './intro.js';
import { makeCard } from './card.js';
import { createWelcome } from './welcome.js';
import { Timeline } from './timeline.js';
import { MicRecorder, decodeFile, autoTrim, finishClip, MAX_SECONDS } from './recorder.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'i') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const fmtSec = (s) => s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

// ---------------------------------------------------------------- app
const app = {
  project: null,
  samples: new Map(),
  bank: store.getPref('bank', 'drums'),
  inst: { drums: 'kit', bass: 'sub', keys: 'ep', fx: 'silly', ...store.getPref('inst', {}) },
  brush: null,
  selected: null,
  take: null,  // a recording in progress: {kind:'first'|'layer', ...}
  fxRec: false, // DJ moves being recorded into the loop
  followPlayhead: true,
  undo: [], redo: [],
  lit: new Map(),
  anyLit: false,
  click: store.getPref('click2', false), // metronome while playing
};
const peakCache = new Map(), durCache = new Map();

app.getSound = (id) => {
  if (!id) return null;
  if (id.startsWith('mic:')) { const s = app.samples.get(id.slice(4)); return s ? { data: s.data, sr: s.sr } : null; }
  return renderBuiltin(id);
};
app.duration = (id) => {
  if (durCache.has(id)) return durCache.get(id);
  const s = app.getSound(id); const d = s ? s.data.length / s.sr : 0.25;
  durCache.set(id, d); return d;
};
app.peaks = (id) => {
  if (peakCache.has(id)) return peakCache.get(id);
  const s = app.getSound(id); const p = s ? calcPeaks(s.data, 40) : null;
  peakCache.set(id, p); return p;
};
app.bankOf = (id) => id.startsWith('mic:') ? 'mine' : ({ dr: 'drums', bs: 'bass', ky: 'keys', fx: 'fx' }[id.slice(0, 2)] || 'drums');
app.soundName = (id) => {
  if (id.startsWith('mic:')) return app.samples.get(id.slice(4))?.name || 'Missing sample';
  return builtinDef(id)?.name || id;
};
app.soundShort = (id) => {
  if (id.startsWith('mic:')) return app.samples.get(id.slice(4))?.name || 'Missing';
  return builtinDef(id)?.short || id;
};
app.pattern = () => getPattern(app.project, app.project.current);

const engine = new Engine(app.getSound);
app.engine = engine;

// ---------------------------------------------------------------- first-launch welcome
// Shown once ever, straight after the start sequence (or at once if the sequence already played this session).
const welcome = createWelcome({ $, store, avatar: 'icons/avatar-lg.webp', sound: (n, g) => playIntro(engine.ctx, engine.limiter, n, g) });
app.welcome = welcome;
let splashFinished = false, booted = false;
function splashDone() { splashFinished = true; if (booted) setTimeout(() => welcome.maybeOpen(), 250); }

// ---------------------------------------------------------------- splash
// Once per session. The start screen is just a "Tap to start" button (iPhones only allow sound after a
// tap, and the tap also unlocks audio for the pads). The tap gives a small pop, then the logo is revealed
// with a sound for each part, lands with a deep "dumm" and a ripple, and the app flies in with a swoosh.
// Sounds are scheduled on the audio clock against the same timeline as the CSS animations.
(function splash() {
  const sp = $('splash');
  let seen = false;
  try { seen = sessionStorage.getItem('lewloops.splash') === '1'; } catch {}
  if (seen) { sp.remove(); splashDone(); return; }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  sp.classList.add('wait');
  prepareIntro();
  // the reveal timeline, in seconds after the logo starts (matches the CSS delays in app.css)
  const CUES = reduce
    ? [['rise', 0, .5], ['dumm', .5, .8], ['ripple', .5, .4], ['swoosh', 1.3, .45]]
    : [['rise', 0, .5], ['zipA', .12, .5], ['zipB', .2, .45],
      ...[0, 1, 2, 3, 4].map((i) => ['blip' + i, .36 + i * .045, .42]),
      ['tick', .68, .4], ['dumm', 1.0, .8], ['ripple', 1.0, .5], ['swoosh', 1.86, .55]];
  const HIT = reduce ? .5 : 1.0, GO = reduce ? 1.35 : 1.9, LEAD = reduce ? .15 : .3;
  let started = false;
  const start = (e) => {
    if (started) return; started = true;
    if (e) e.preventDefault();
    try { sessionStorage.setItem('lewloops.splash', '1'); } catch {}
    const ctx = engine.init();
    const out = engine.limiter;
    playIntro(ctx, out, 'tap', 0.6); // inside the tap, so iOS unlocks audio
    sp.classList.remove('wait'); sp.classList.add('tapped');
    const run = () => {
      // audio clock: the logo starts LEAD s from now; shift by the output latency so sound meets picture
      const lat = (ctx && (ctx.outputLatency || ctx.baseLatency)) || 0;
      const base = ctx ? ctx.currentTime + LEAD - Math.min(lat, LEAD - 0.05) : 0;
      if (ctx) for (const [name, at, g] of CUES) playIntro(ctx, out, name, g, base + at);
      const ms = (s) => (LEAD + s) * 1000;
      setTimeout(() => sp.classList.add('in'), ms(0));
      setTimeout(() => sp.classList.add('hit'), ms(HIT));
      setTimeout(() => sp.classList.add('go'), ms(GO));
      setTimeout(() => { sp.remove(); splashDone(); }, ms(GO) + (reduce ? 500 : 800));
    };
    // a context that's still waking up has a frozen clock: wait for it (briefly) before scheduling
    if (!ctx || ctx.state === 'running') run();
    else Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]).then(run);
  };
  $('startBtn').addEventListener('click', start);
  sp.addEventListener('click', start); // a tap anywhere on the start screen counts
})();

// ---------------------------------------------------------------- profile picture Easter egg
// Tap Lewis's picture: it flies to a big version in the middle with a bloop and a sparkle. Tap anywhere
// else (or Escape) and it flies back into the header. Tapping the big picture gives it a squish.
(function avatarEgg() {
  const small = document.querySelector('.top .avatar');
  if (!small) return;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sound = (name, g) => { const c = engine.init(); playIntro(c, engine.limiter, name, g); };
  const BIG = new Image(); // the sharp version, fetched once the app is idle
  setTimeout(() => { BIG.src = 'icons/avatar-lg.webp'; }, 2500);
  let open = null;
  const show = () => {
    if (open) return;
    const r = small.getBoundingClientRect();
    const size = Math.min(innerWidth * 0.78, innerHeight * 0.5, 380);
    const back = document.createElement('div'); back.className = 'eggback';
    const img = document.createElement('img');
    img.className = 'eggpic'; img.alt = 'Lewis'; img.draggable = false;
    img.src = BIG.complete && BIG.naturalWidth ? BIG.src : small.src;
    if (img.src === small.src) BIG.onload = () => { if (open) img.src = BIG.src; };
    if (!BIG.src) BIG.src = 'icons/avatar-lg.webp';
    img.style.width = img.style.height = size + 'px';
    back.append(img); document.body.append(back);
    // FLIP: start exactly over the header picture, end centred and big
    const cx = innerWidth / 2, cy = innerHeight / 2;
    const from = `translate(${r.left + r.width / 2 - cx}px, ${r.top + r.height / 2 - cy}px) scale(${r.width / size})`;
    small.style.visibility = 'hidden';
    open = { back, img, from };
    sound('zoomIn', 0.6);
    if (reduce()) { img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'both' }); }
    else img.animate([{ transform: from }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,1.35,.4,1)', fill: 'both' });
    back.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, fill: 'both' });
    back.addEventListener('click', (e) => { if (e.target === img) squish(); else hide(); });
  };
  const squish = () => {
    if (!open || open.closing) return;
    sound('boing', 0.5);
    if (!reduce()) open.img.animate([{ transform: 'none' }, { transform: 'scale(.88, .84)' }, { transform: 'scale(1.06, 1.08)' }, { transform: 'scale(.98)' }, { transform: 'none' }],
      { duration: 480, easing: 'ease-out', composite: 'replace' });
  };
  const hide = () => {
    if (!open || open.closing) return;
    const o = open; o.closing = true;
    // recompute where the header picture is now, in case the page moved
    const r = small.getBoundingClientRect();
    const cx = innerWidth / 2, cy = innerHeight / 2, w = parseFloat(o.img.style.width);
    const to = `translate(${r.left + r.width / 2 - cx}px, ${r.top + r.height / 2 - cy}px) scale(${r.width / w})`;
    sound('zoomOut', 0.55);
    const dur = reduce() ? 180 : 380;
    o.img.getAnimations().forEach((a) => a.cancel());
    const a = reduce() ? o.img.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, fill: 'both' })
      : o.img.animate([{ transform: 'none' }, { transform: to }], { duration: dur, easing: 'cubic-bezier(.55,0,.75,.2)', fill: 'both' });
    o.back.animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur, fill: 'both' });
    a.onfinish = () => {
      o.back.remove(); small.style.visibility = ''; open = null;
      if (!reduce()) small.animate([{ transform: 'scale(1.12)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,1.6,.4,1)' });
    };
  };
  small.addEventListener('click', show);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) hide(); });
  addEventListener('resize', () => { if (open && !open.closing) hide(); });
})();
engine.onTrigger = (sound, t) => { app.lit.set(sound, t); };
engine.onEnd = () => { if (app.take?.kind === 'layer') finishLayer(); if (app.fxRec) dj.finishRec(); syncTransport(); };
engine.onFxMessage = (m) => {
  if (m.type === 'wrote') dj.merge(m.list);
  else if (m.type === 'recDone') dj.done(m.lanes);
};

app.unlock = () => engine.init();
app.audition = (sound) => { if (engine.init()) engine.trigger(sound); };
app.litLevel = (sound) => {
  const t = app.lit.get(sound); if (t == null || !engine.ctx) return 0;
  const d = engine.audibleTime() - t;
  return d < 0 ? 0 : Math.max(0, 1 - d / 0.22);
};

// ---------------------------------------------------------------- history + autosave
let saveTimer = null;
app.checkpoint = () => {
  app.undo.push(JSON.stringify(app.project));
  if (app.undo.length > 80) app.undo.shift();
  app.redo.length = 0;
  syncHistory();
};
app.commit = (label, revert = false) => {
  if (revert) app.undo.pop();
  scheduleSave();
  refresh();
};
function scheduleSave() {
  clearTimeout(saveTimer);
  $('saveDot').textContent = 'Saving…'; $('saveDot').classList.add('busy');
  saveTimer = setTimeout(saveNow, 350);
}
async function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  try {
    await store.saveProject(app.project);
    store.setPref('last', app.project.id);
    $('saveDot').textContent = 'Saved'; $('saveDot').classList.remove('busy', 'err');
  } catch (e) {
    $('saveDot').textContent = 'Not saved'; $('saveDot').classList.remove('busy'); $('saveDot').classList.add('err'); console.error(e);
  }
}
function restore(json) {
  const cur = app.project.current;
  app.project = JSON.parse(json);
  if (app.project.patterns.some((p) => p.id === cur)) app.project.current = cur;
  engine.project = app.project;
  app.selected = null;
  scheduleSave(); refresh(true);
}
const busy = () => { if (app.take || app.fxRec) { toast(app.fxRec ? 'Finish recording FX first' : 'Finish the take first'); return true; } return false; };
function doUndo() { if (busy()) return; if (app.take) { toast('Finish the take first'); return; } if (!app.undo.length) return; app.redo.push(JSON.stringify(app.project)); restore(app.undo.pop()); toast('Undone'); }
function doRedo() { if (busy()) return; if (app.take) { toast('Finish the take first'); return; } if (!app.redo.length) return; app.undo.push(JSON.stringify(app.project)); restore(app.redo.pop()); toast('Redone'); }
function syncHistory() { $('undoBtn').disabled = !app.undo.length; $('redoBtn').disabled = !app.redo.length; }

// ---------------------------------------------------------------- editing actions
app.select = (ev) => { app.selected = ev; app.selChanged(); tl.dirty = true; };
app.selChanged = () => {
  const ev = app.selected, bar = $('selBar');
  if (!ev) { bar.hidden = true; return; }
  const l = getLayer(app.project, ev.layer);
  bar.hidden = false;
  const bar1 = Math.floor(ev.t / 4) + 1, beat = (ev.t % 4) + 1;
  $('selName').textContent = `${l ? app.soundName(l.sound) : ''} · bar ${bar1}, beat ${beat.toFixed(2)}`;
};
app.toggleMute = (layer) => { app.checkpoint(); layer.mute = !layer.mute; app.commit(); toast(layer.mute ? `${app.soundShort(layer.sound)} muted` : `${app.soundShort(layer.sound)} on`); };
app.openLayer = (layer) => openLayerSheet(layer);
app.toast = (m) => toast(m);

function nudge(dir) {
  const ev = app.selected; if (!ev) return;
  app.checkpoint();
  const p = app.project, step = p.snap ? 1 / p.grid : 1 / 32;
  let t = ev.t + dir * step;
  if (p.snap) t = quantize(t, p.grid);
  ev.t = Math.max(0, Math.min(patBeats(app.pattern()) - 1e-3, t));
  app.commit(); app.selChanged();
}
function duplicateSel() {
  const ev = app.selected; if (!ev) return;
  app.checkpoint();
  const p = app.project, len = patBeats(app.pattern());
  const step = p.snap ? Math.max(1 / p.grid, 1) : 1;
  const copy = { ...ev, id: uid(), t: (ev.t + step) % len };
  app.pattern().events.push(copy);
  app.selected = copy; app.commit(); app.selChanged(); toast('Copied one beat later');
}
function deleteSel() {
  const ev = app.selected; if (!ev) return;
  app.checkpoint();
  const pat = app.pattern();
  pat.events = pat.events.filter((e) => e !== ev);
  app.selected = null; app.commit(); app.selChanged();
}

// ---------------------------------------------------------------- transport
function play() {
  if (!engine.init()) { toast('Audio is not available in this browser'); return; }
  if (app.take?.kind === 'first') cancelTake();
  engine.project = app.project;
  engine.metronome = app.click;
  engine.play(); syncTransport();
}
function stop() {
  if (app.take?.kind === 'first') cancelTake();
  if (app.take?.kind === 'layer') finishLayer();
  if (app.fxRec) dj.finishRec();
  engine.stop(); syncTransport(); tl.dirty = true;
}
function setClick(on) { app.click = on; store.setPref('click2', on); engine.metronome = on; }
function syncTransport() {
  const on = engine.playing;
  $('playBtn').classList.toggle('on', on);
  $('playBtn').setAttribute('aria-pressed', String(on));
  if (!on) document.querySelectorAll('.slot').forEach((s) => s.classList.remove('live'));
  syncTake();
}
function setLoop(on) {
  app.project.loop = on;
  engine.loopChanged();
  $('loopBtn').setAttribute('aria-checked', String(on));
  $('loopState').textContent = on ? 'On' : 'Off';
  scheduleSave();
  toast(on ? 'Loop on: repeats forever' : 'Loop off: plays once to the end');
}
const fmtBpm = (b) => String(Math.round(b));

// ---------------------------------------------------------------- recording takes
// The main flow, like a hardware looper:
//  1. Blank pattern: Record Loop. Lewis's first pad hit is beat 1. He plays two bars and taps
//     Close Loop on the next "1". That span sets the loop length and the BPM (2 bars of 4 by
//     default), his hits keep their exact timing, and playback repeats at once from that "1".
//  2. Add Layer: play along over the running loop. Hits are heard as tapped and held back until
//     Finish Layer, then saved where they were played. Playback never restarts and the loop
//     length and BPM never change.
// Outside a take, pads just play (jam along); they don't record.
const SAME_SPOT = 0.06;   // beats: the same sound this close to an existing hit isn't stacked again
const MIN_LOOP = 0.6, MAX_LOOP = 40; // seconds

const isBlank = () => app.pattern().events.length === 0;

function syncTake() {
  const btn = $('takeBtn'), t = app.take;
  let state, label, ico;
  if (t?.kind === 'first') {
    if (t.started) { state = 'close'; label = 'Close Loop'; ico = 'loop'; }
    else { state = 'wait'; label = 'Hit a pad…'; ico = 'rec'; }
  } else if (t?.kind === 'layer') { state = 'finish'; label = 'Finish Layer'; ico = 'check'; }
  else if (isBlank()) { state = 'rec'; label = 'Record Loop'; ico = 'rec'; }
  else { state = 'layer'; label = 'Add Layer'; ico = 'plus'; }
  btn.className = 'tbtn take ' + state;
  btn.dataset.state = state;
  $('takeLbl').textContent = label;
  $('takeIco').setAttribute('href', '#i-' + ico);
  btn.setAttribute('aria-label', label);
  // status pill over the timeline
  const bar = $('takeBar');
  if (!t) { bar.hidden = true; return; }
  bar.hidden = false;
  const n = t.hits.length;
  $('takeTxt').textContent = t.kind === 'first'
    ? (t.started ? `Recording your loop · ${n} hit${n === 1 ? '' : 's'}. Tap Close Loop on the next 1` : 'Your first pad hit is beat 1. Play two bars, then tap Close Loop on the next 1')
    : `Layer · ${n} new hit${n === 1 ? '' : 's'}`;
  bar.classList.toggle('first', t.kind === 'first');
}

function takeDown(e) {
  e.preventDefault();
  if (!engine.init()) return;
  const st = $('takeBtn').dataset.state;
  if (st === 'rec') startFirst();
  else if (st === 'wait') { cancelTake(); toast('Loop recording cancelled'); }
  else if (st === 'close') closeLoop(e);
  else if (st === 'layer') startLayer();
  else if (st === 'finish') finishLayer();
}

function showPads() { if (app.bank === 'dj') { app.bank = app.lastBank || 'drums'; renderBanks(); } }

function startFirst() {
  showPads();
  if (engine.playing) engine.stop();
  app.select(null);
  if (app.project.mode === 'song') { app.project.mode = 'pattern'; refresh(); }
  app.take = { kind: 'first', started: false, hits: [] };
  syncTransport(); tl.dirty = true;
}

function cancelTake() {
  const t = app.take; if (!t) return;
  app.take = null;
  if (t.kind === 'layer') {
    // drop layers this take created that ended up with no hits at all
    const p = app.project;
    p.layers = p.layers.filter((l) => !t.newLayers.includes(l.id) || p.patterns.some((pt) => pt.events.some((ev) => ev.layer === l.id)));
    tl.layout();
  }
  syncTake(); tl.dirty = true;
}

function closeLoop(e) {
  const t = app.take;
  const tc = engine.tapTime(e);
  const len = tc - t.t0;
  if (len < MIN_LOOP) { toast('Keep playing, then tap Close Loop on the next 1'); return; }
  if (len > MAX_LOOP) { toast('That loop is too long. Try a shorter one'); cancelTake(); return; }
  // 2 bars of 4 by default; fall back to 4, 8 or 1 bar only if that keeps the BPM sensible
  let bars = 2;
  const bpmFor = (b) => (b * 4 * 60) / len;
  if (bpmFor(bars) < 60) bars = bpmFor(4) >= 60 ? 4 : 8;
  else if (bpmFor(bars) > 180) bars = 1;
  const beats = bars * 4, bpm = bpmFor(bars);
  const p = app.project, pat = app.pattern();
  app.checkpoint();
  resizePattern(pat, bars); // (blank, so this only stretches any recorded DJ moves)
  p.bpm = bpm;              // kept exact so the loop is exactly as long as he played it
  for (const h of t.hits) {
    const beat = ((h.time - t.t0) / len) * beats;
    if (beat < 0 || beat >= beats) continue;
    pat.events.push({ id: uid(), layer: layerFor(p, h.sound).id, t: beat, vel: 1 });
  }
  app.take = null;
  durCache.clear();
  engine.project = p;
  engine.metronome = app.click;
  engine.playAt(tc);        // beat 1 of the repeat = the moment he tapped Close Loop
  app.commit('Loop closed');
  syncTransport();
  toast(`Loop closed: ${bars} bar${bars > 1 ? 's' : ''} at ${fmtBpm(bpm)} BPM. Pick a sound and tap Add Layer`);
}

function startLayer() {
  showPads();
  app.take = { kind: 'layer', hits: [], newLayers: [] };
  if (!engine.playing) play();   // starting from stopped; never restarts a running loop
  syncTake(); tl.dirty = true;
}

function finishLayer() {
  const t = app.take; if (!t || t.kind !== 'layer') return;
  if (!t.hits.length) { cancelTake(); return; }   // nothing played: tidy up any empty new layers
  app.take = null;
  app.checkpoint();
  const p = app.project;
  let added = 0;
  for (const h of t.hits) {
    const pat = p.patterns.find((x) => x.id === h.pat); if (!pat) continue;
    const layer = layerFor(p, h.sound);
    pat.events.push({ id: uid(), layer: layer.id, t: h.t, vel: 1 });
    added++;
  }
  app.commit('Layer added');
  syncTake();
  toast(`Layer added: ${added} hit${added === 1 ? '' : 's'}. They join in on the next pass`);
}

// A pad hit while a take is running.
function takeHit(sound, e) {
  const t = app.take; if (!t) return;
  const time = engine.tapTime(e);
  if (t.kind === 'first') {
    if (!t.started) { t.started = true; t.t0 = time; }
    t.hits.push({ sound, time });
    syncTake();
    return;
  }
  if (t.kind === 'layer' && engine.playing) {
    const p = app.project, pl = plan(p);
    const loc = locate(pl, Math.max(0, engine.absAt(time)), p.loop);
    if (!loc) return;
    const len = patBeats(loc.pat);
    let b = loc.beat;
    if (p.snap) b = quantize(b, p.grid);
    if (b >= len) b -= len;
    b = Math.max(0, b);
    const near = (x) => Math.min(Math.abs(x - b), len - Math.abs(x - b)) < SAME_SPOT;
    const existing = p.layers.find((l) => l.sound === sound);
    if (existing && loc.pat.events.some((ev) => ev.layer === existing.id && near(ev.t))) return;
    if (t.hits.some((h) => h.sound === sound && h.pat === loc.pat.id && near(h.t))) return;
    if (!existing) { const l = layerFor(p, sound); t.newLayers.push(l.id); tl.layout(); }
    t.hits.push({ sound, pat: loc.pat.id, t: b });
    syncTake(); tl.dirty = true;
  }
}

// ---------------------------------------------------------------- pads
function renderBanks() {
  $('banks').innerHTML = BANKS.map((b) => `<button role="tab" data-bank="${b.id}" aria-selected="${b.id === app.bank}">${b.name}</button>`).join('')
    + `<button role="tab" class="djtab" data-bank="dj" aria-selected="${app.bank === 'dj'}">DJ</button>`;
  const isDj = app.bank === 'dj';
  $('dj').hidden = !isDj; $('pads').hidden = isDj; $('insts').hidden = isDj;
  if (isDj) { dj.sync(); return; }
  app.lastBank = app.bank;
  const bank = BANKS.find((b) => b.id === app.bank);
  // one row of sound types on every tab, so the pads (and the tabs above) never move
  $('insts').innerHTML = bank.instruments
    ? bank.instruments.map((i) => `<button data-inst="${i.id}" aria-pressed="${app.inst[bank.id] === i.id}">${i.name}</button>`).join('')
    : `<button data-tool="rec" class="tool">${icon('mic', 'i sm')}Record a sound</button><button data-tool="import" class="tool">${icon('upload', 'i sm')}Import</button>`;
  const on = $('insts').querySelector('[aria-pressed=true]');
  if (on) { const r = $('insts'), a = r.getBoundingClientRect(), b = on.getBoundingClientRect(); r.scrollLeft += (b.left + b.width / 2) - (a.left + a.width / 2); } else $('insts').scrollLeft = 0;
  renderPads();
}
function renderPads() {
  const grid = $('pads');
  let html = '';
  let ids = [];
  if (app.bank === 'mine') {
    ids = [...app.samples.values()].map((s) => 'mic:' + s.id);
    if (!ids.length) html += `<div class="pad empty" style="grid-column: span 4"><span class="sub">Your recorded sounds appear here. Tap Record a sound to make one.</span></div>`;
  } else ids = padsFor(app.bank, app.inst[app.bank]);
  const melodic = app.bank === 'bass' || app.bank === 'keys';
  const instLabel = instName(app.bank);
  html += ids.map((id) => {
    const short = app.soundShort(id);
    const nm = melodic ? short.split(' ').pop() : app.soundName(id).replace(/\b(Tam|Wood|Heart)(bourine|block|beat)\b/g, '$1\u00AD$2');
    const sub = melodic ? instLabel : (app.bank === 'mine' ? fmtSec(app.duration(id)) : '');
    return `<button class="pad${id === app.brush ? ' brush' : ''}" data-sound="${esc(id)}" aria-label="${esc(app.soundName(id))}"><canvas width="120" height="40"></canvas><span class="nm">${esc(nm)}</span><span class="sub">${esc(sub)}</span></button>`;
  }).join('');
  grid.innerHTML = html;
  grid.classList.toggle('scroll', ids.length > 8);
  grid.querySelectorAll('.pad[data-sound]').forEach((b) => drawPadWave(b.querySelector('canvas'), b.dataset.sound));
}
function instName(bank) { const b = BANKS.find((x) => x.id === bank); return b?.instruments?.find((i) => i.id === app.inst[bank])?.name || b?.name || ''; }
function drawPadWave(cv, id) {
  const pk = app.peaks(id); if (!pk) return;
  const g = cv.getContext('2d'), w = cv.width, h = cv.height, n = pk.length, bw = w / n;
  g.clearRect(0, 0, w, h); g.fillStyle = '#8cc4ff';
  for (let i = 0; i < n; i++) { const a = Math.max(1, pk[i] * h * 0.48); g.fillRect(i * bw, h / 2 - a, Math.max(1, bw - 1.5), a * 2); }
}

let longPress = null;
function padDown(e) {
  const pad = e.target.closest('.pad'); if (!pad) return;
  e.preventDefault();
  engine.init();
  if (pad.dataset.tool) return;
  const sound = pad.dataset.sound; if (!sound) return;
  engine.trigger(sound, 0, 1, null, engine.fxLive.pitch ? Math.pow(2, engine.fxLive.pitch) : 1);
  if (app.take) takeHit(sound, e);
  else if (!app.hinted) {
    app.hinted = true;
    toast(isBlank() ? 'Tap Record Loop, then play your beat on the pads' : 'Tap Add Layer to record over the loop');
  }
  if (app.brush !== sound) {
    app.brush = sound;
    document.querySelectorAll('.pad.brush').forEach((p) => p.classList.remove('brush'));
    pad.classList.add('brush');
    tl.dirty = true;
  }
  if (sound.startsWith('mic:')) {
    clearTimeout(longPress);
    longPress = setTimeout(() => openSampleSheet(sound.slice(4)), 600);
  }
}
function padUp(e) {
  clearTimeout(longPress);
  const pad = e.target.closest('.pad');
  if (pad?.dataset.tool === 'rec') openRecorder();
  if (pad?.dataset.tool === 'import') pickFile();
}

// ---------------------------------------------------------------- patterns + song
function renderPatterns() {
  const p = app.project;
  $('modePat').setAttribute('aria-selected', String(p.mode === 'pattern'));
  $('modeSong').setAttribute('aria-selected', String(p.mode === 'song'));
  $('patList').innerHTML = p.patterns.map((pt) => `<button class="chip${pt.id === p.current ? ' on' : ''}" data-pat="${pt.id}" aria-label="Pattern ${esc(pt.name)}">${esc(pt.name)}</button>`).join('')
    + `<button class="chip add" data-pat="+" aria-label="Add or duplicate pattern">${icon('plus', 'i sm')}Pattern</button>`;
  const row = $('songRow');
  row.hidden = p.mode !== 'song';
  if (!row.hidden) {
    const names = Object.fromEntries(p.patterns.map((x) => [x.id, x.name]));
    row.innerHTML = `<span class="lab">${icon('chain', 'i sm')}Song</span>` + p.song.map((id, i) => `<button class="slot${id === p.current ? ' sel' : ''}" data-slot="${i}" aria-label="Slot ${i + 1}: pattern ${esc(names[id] || '?')}">${esc(names[id] || '?')}<i class="prog"></i></button>`).join('')
      + `<button class="chip add" data-slot="+" aria-label="Add pattern ${esc(app.pattern().name)} to the song">${icon('plus', 'i sm')}${esc(app.pattern().name)}</button>`;
  }
  $('barsTxt').textContent = app.pattern().bars;
}

function addPattern(copyFrom) {
  const p = app.project;
  app.checkpoint();
  const np = { id: uid(), name: nextPatternName(p), bars: copyFrom ? copyFrom.bars : app.pattern().bars, events: copyFrom ? copyFrom.events.map((e) => ({ ...e, id: uid() })) : [] };
  if (copyFrom?.fx) np.fx = JSON.parse(JSON.stringify(copyFrom.fx));
  p.patterns.push(np);
  p.song.push(np.id);
  p.current = np.id;
  app.selected = null; app.selChanged();
  app.commit();
  toast(copyFrom ? `Pattern ${np.name} is a copy of ${copyFrom.name}, added to the song` : `Pattern ${np.name} added to the song`);
}

// Longer: what's already there repeats to fill it (1 bar -> 2 bars plays bar 1 twice).
// Shorter: the end is cut off (Undo brings it back). Playback carries on without a jump.
function setBars(n) {
  if (busy()) return;
  const pat = app.pattern(), old = pat.bars;
  if (n === old) return;
  app.checkpoint();
  let res;
  engine.keepPlace(() => { res = resizePattern(pat, n); });
  if (app.selected && !pat.events.includes(app.selected)) app.select(null);
  app.commit();
  const bars = (k) => `${k} bar${k > 1 ? 's' : ''}`;
  if (n > old) toast(pat.events.length || hasFx(pat) ? `${bars(n)}: ${old === 1 ? 'bar 1' : 'bars 1–' + old} repeated to fill it` : `Pattern ${pat.name}: ${bars(n)}`);
  else toast(res.removed ? `${bars(n)}. ${res.removed} sound${res.removed > 1 ? 's' : ''} past the end removed. Undo brings ${res.removed > 1 ? 'them' : 'it'} back` : `Pattern ${pat.name}: ${bars(n)}`);
}

// ---------------------------------------------------------------- sheets
let onSheetClose = null;
// Every sheet has a close button, and can be swiped down or dismissed by tapping outside.
function openSheet(html, onClose) {
  closeSheet(true);
  const sh = $('sheet');
  sh.className = 'sheet'; sh.style.transform = '';
  sh.innerHTML = `<div class="stop"><div class="grab"></div><button class="sx" aria-label="Close">${icon('x')}</button></div><div class="sbody">${html}</div>`;
  sh.hidden = false; $('scrim').hidden = false;
  onSheetClose = onClose || null;
  sh.querySelector('.sx').onclick = () => closeSheet();
  const top = sh.querySelector('.stop');
  let y0 = null, dy = 0;
  top.addEventListener('pointerdown', (e) => { if (e.target.closest('.sx')) return; y0 = e.clientY; dy = 0; sh.classList.add('drag'); try { top.setPointerCapture(e.pointerId); } catch {} });
  top.addEventListener('pointermove', (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
  const end = () => {
    if (y0 == null) return; y0 = null; sh.classList.remove('drag');
    if (dy > 70) { sh.classList.add('going'); setTimeout(() => closeSheet(), 170); } else sh.style.transform = '';
  };
  top.addEventListener('pointerup', end); top.addEventListener('pointercancel', end);
  return sh;
}
function closeSheet(silent) {
  const sh = $('sheet');
  if (sh.hidden) return;
  sh.hidden = true; $('scrim').hidden = true;
  sh.className = 'sheet'; sh.style.transform = '';
  const cb = onSheetClose; onSheetClose = null;
  sh.innerHTML = '';
  if (cb) cb();
}

function openNameSheet() {
  const sh = openSheet(`<h2>Track name</h2><div class="col"><input id="nmIn" class="field" maxlength="60" value="${esc(app.project.name)}" aria-label="Track name"><button id="nmOk" class="btn pri">Save name</button></div>`);
  const inp = sh.querySelector('#nmIn');
  const ok = () => { const v = inp.value.trim(); if (v && v !== app.project.name) { app.checkpoint(); app.project.name = v; app.commit(); } closeSheet(); };
  sh.querySelector('#nmOk').onclick = ok;
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  setTimeout(() => inp.focus(), 50);
}

function openBpmSheet() {
  app.checkpoint();
  const before = app.project.bpm;
  const sh = openSheet(`<h2>Tempo</h2>
    <div class="big-num"><span id="bpmBig">${fmtBpm(app.project.bpm)}</span> <small>BPM</small></div>
    <input id="bpmRange" type="range" min="40" max="240" step="1" value="${Math.round(app.project.bpm)}" aria-label="Tempo">
    <div class="row"><button class="btn wide" data-d="-5">−5</button><button class="btn wide" data-d="-1">−1</button><button class="btn wide" data-d="1">+1</button><button class="btn wide" data-d="5">+5</button></div>
    <div class="row" style="margin-top:8px"><button id="clickBtn" class="btn ghost wide" aria-pressed="${app.click}">${icon('metro')}Click ${app.click ? 'on' : 'off'}</button><button id="tapBtn" class="btn ghost wide">Tap tempo</button></div>
    <div class="row" style="margin-top:8px"><button id="bpmOk" class="btn pri wide">Done</button></div>`, () => {
    if (app.project.bpm === before) { app.undo.pop(); syncHistory(); } else app.commit();
  });
  const rng = sh.querySelector('#bpmRange');
  const paint = (v) => rng.style.setProperty('--p', ((v - 40) / 200 * 100) + '%');
  // Only a deliberate change rounds the tempo; a tempo set by Close Loop stays exact until then.
  const set = (v) => {
    v = Math.max(40, Math.min(240, Math.round(v)));
    app.project.bpm = v; rng.value = v; sh.querySelector('#bpmBig').textContent = v; $('bpmTxt').textContent = v;
    paint(v);
    durCache.clear(); tl.dirty = true;
  };
  paint(app.project.bpm);
  rng.oninput = () => set(+rng.value);
  sh.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => set(Math.round(app.project.bpm) + +b.dataset.d));
  const taps = [];
  sh.querySelector('#tapBtn').onclick = () => {
    const now = performance.now(); taps.push(now); while (taps.length > 5) taps.shift();
    if (taps.length > 1 && now - taps[taps.length - 2] > 2000) taps.splice(0, taps.length - 1);
    if (taps.length >= 3) set(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)));
  };
  sh.querySelector('#bpmOk').onclick = () => closeSheet();
  sh.querySelector('#clickBtn').onclick = (e) => { setClick(!app.click); e.currentTarget.setAttribute('aria-pressed', String(app.click)); e.currentTarget.lastChild.textContent = `Click ${app.click ? 'on' : 'off'}`; };
}

function openLayerSheet(layer) {
  app.checkpoint();
  let changed = false;
  const sh = openSheet(`<h2>${esc(app.soundName(layer.sound))}</h2>
    <h3>Layer volume</h3>
    <div class="row"><button id="lyMute" class="ib" aria-label="Mute">${icon(layer.mute ? 'mute' : 'vol')}</button><input id="lyVol" type="range" min="0" max="1" step="0.01" value="${layer.vol}" aria-label="Layer volume" style="flex:1"></div>
    <div class="row" style="margin-top:8px"><button id="lyTry" class="btn wide">${icon('play')}Hear it</button><button id="lyClear" class="btn ghost wide">Clear in ${esc(app.pattern().name)}</button></div>
    <div class="row" style="margin-top:8px"><button id="lyDel" class="btn ghost danger wide">${icon('trash')}Delete layer</button><button id="lyOk" class="btn pri wide">Done</button></div>
    <p class="note">Muted layers stay silent when it plays and when you save your beat.</p>`, () => {
    if (!changed) { app.undo.pop(); syncHistory(); }
    app.commit();
  });
  const vol = sh.querySelector('#lyVol');
  const paint = () => vol.style.setProperty('--p', (layer.vol * 100) + '%');
  paint();
  vol.oninput = () => { changed = true; layer.vol = +vol.value; if (layer.vol > 0) layer.mute = false; paint(); sh.querySelector('#lyMute').innerHTML = icon(layer.mute ? 'mute' : 'vol'); tl.dirty = true; engine.syncLayers(); };
  sh.querySelector('#lyMute').onclick = () => { changed = true; layer.mute = !layer.mute; sh.querySelector('#lyMute').innerHTML = icon(layer.mute ? 'mute' : 'vol'); tl.dirty = true; engine.syncLayers(); };
  sh.querySelector('#lyTry').onclick = () => { engine.init(); engine.trigger(layer.sound, 0, 1, layer); };
  sh.querySelector('#lyClear').onclick = () => { changed = true; const pat = app.pattern(); pat.events = pat.events.filter((e) => e.layer !== layer.id); closeSheet(); toast(`Cleared from pattern ${pat.name}`); };
  sh.querySelector('#lyDel').onclick = () => {
    changed = true;
    const p = app.project;
    p.layers = p.layers.filter((l) => l !== layer);
    for (const pat of p.patterns) pat.events = pat.events.filter((e) => e.layer !== layer.id);
    app.selected = null; app.selChanged();
    closeSheet(); toast('Layer deleted, Undo brings it back');
  };
  sh.querySelector('#lyOk').onclick = () => closeSheet();
}

function openPatternSheet(pat) {
  const p = app.project;
  const sh = openSheet(`<h2>Pattern ${esc(pat.name)}</h2>
    <div class="col">
      <button id="ptDup" class="btn pri">${icon('copy')}Duplicate ${esc(pat.name)}</button>
      <button id="ptNew" class="btn">${icon('plus')}New empty pattern</button>
      <button id="ptChain" class="btn">${icon('chain')}Add ${esc(pat.name)} to the end of the song</button>
      <h3>Length</h3>
      <div class="row">${[1, 2, 4, 8].map((n) => `<button class="btn wide${pat.bars === n ? ' pri' : ''}" data-bars="${n}">${n} bar${n > 1 ? 's' : ''}</button>`).join('')}</div>
      <h3>Tidy up</h3>
      <div class="row"><button id="ptClear" class="btn ghost wide">Clear sounds</button><button id="ptDel" class="btn ghost danger wide"${p.patterns.length < 2 ? ' disabled' : ''}>${icon('trash')}Delete pattern</button></div>
    </div>`);
  sh.querySelector('#ptDup').onclick = () => { closeSheet(); addPattern(pat); };
  sh.querySelector('#ptNew').onclick = () => { closeSheet(); addPattern(null); };
  sh.querySelector('#ptChain').onclick = () => { app.checkpoint(); p.song.push(pat.id); app.commit(); closeSheet(); toast(`${pat.name} added to the song (${p.song.length} parts)`); };
  sh.querySelectorAll('[data-bars]').forEach((b) => b.onclick = () => { closeSheet(); setBars(+b.dataset.bars); });
  sh.querySelector('#ptClear').onclick = () => { app.checkpoint(); pat.events = []; app.selected = null; app.selChanged(); app.commit(); closeSheet(); toast('Pattern cleared, Undo brings it back'); };
  sh.querySelector('#ptDel').onclick = () => {
    if (p.patterns.length < 2) return;
    app.checkpoint();
    p.patterns = p.patterns.filter((x) => x !== pat);
    p.song = p.song.filter((id) => id !== pat.id);
    if (!p.song.length) p.song = [p.patterns[0].id];
    p.current = p.patterns[0].id;
    app.selected = null; app.selChanged();
    app.commit(); closeSheet(); toast(`Pattern ${pat.name} deleted`);
  };
}

function openSlotSheet(i) {
  const p = app.project;
  const id = p.song[i];
  const sh = openSheet(`<h2>Song part ${i + 1}</h2>
    <h3>Play pattern</h3>
    <div class="row">${p.patterns.map((pt) => `<button class="btn${pt.id === id ? ' pri' : ''}" data-swap="${pt.id}">${esc(pt.name)}</button>`).join('')}</div>
    <h3>Order</h3>
    <div class="row"><button id="slL" class="btn wide"${i === 0 ? ' disabled' : ''}>${icon('left')}Earlier</button><button id="slR" class="btn wide"${i === p.song.length - 1 ? ' disabled' : ''}>Later${icon('right')}</button></div>
    <div class="row" style="margin-top:8px"><button id="slEdit" class="btn wide">${icon('edit')}Edit this pattern</button><button id="slDel" class="btn ghost danger wide"${p.song.length < 2 ? ' disabled' : ''}>${icon('trash')}Remove</button></div>`);
  sh.querySelectorAll('[data-swap]').forEach((b) => b.onclick = () => { app.checkpoint(); p.song[i] = b.dataset.swap; app.commit(); closeSheet(); });
  const move = (d) => { app.checkpoint(); const [x] = p.song.splice(i, 1); p.song.splice(i + d, 0, x); app.commit(); closeSheet(); };
  sh.querySelector('#slL').onclick = () => move(-1);
  sh.querySelector('#slR').onclick = () => move(1);
  sh.querySelector('#slEdit').onclick = () => { p.current = id; closeSheet(); refresh(true); };
  sh.querySelector('#slDel').onclick = () => { if (p.song.length < 2) return; app.checkpoint(); p.song.splice(i, 1); app.commit(); closeSheet(); };
}

async function openMenu() {
  const list = await store.listProjects();
  const sh = openSheet(`<h2>LewLoops</h2>
    <div class="row"><button id="mNew" class="btn pri wide">${icon('plus')}New track</button><button id="mDemo" class="btn wide">${icon('play')}Demo beat</button></div>
    <div class="row" style="margin-top:8px"><button id="mExport" class="btn wide">${icon('share')}Save my beat</button><button id="mRec" class="btn wide">${icon('mic')}Record sample</button></div>
    <button id="mTour" class="btn wide" style="width:100%;margin-top:8px">${icon('play')}Show me how (tour)</button>
    <h3>My tracks (saved on this device)</h3>
    <div class="list">${list.map((t) => `<div class="item${t.id === app.project.id ? ' cur' : ''}"><button class="t" data-open="${t.id}"><b>${esc(t.name)}</b><small>${t.bpm} BPM · ${new Date(t.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</small></button><button class="ib danger" data-del="${t.id}" aria-label="Delete ${esc(t.name)}">${icon('trash')}</button></div>`).join('')}</div>
    <h3>Settings</h3>
    <div class="item"><span class="t"><b>Click</b><small>A metronome while the loop plays</small></span><button id="mClick" class="pill" aria-pressed="${app.click}">${app.click ? 'On' : 'Off'}</button></div>
    <h3>How it works</h3>
    <p><b>Make the first loop.</b> On an empty track, tap Record Loop. Your first pad hit is beat 1. Play two bars (1, 2, 3, 4 / 1, 2, 3, 4), then tap Close Loop on the next 1. That sets the loop length and the tempo, and it starts repeating straight away, exactly as you played it.</p>
    <p><b>Add layers.</b> Pick another sound, tap Add Layer and play along. You hear your new hits as you tap. Tap Finish Layer any time; they join in on the next pass. The loop keeps going.</p>
    <p><b>DJ.</b> Open the DJ tab while the loop plays. Hold and push the sliders for filter, echo, space, jet, lo-fi and pitch; let go and they spring back. Drag the record round to scratch. That's just for fun until you tap Rec FX: then whatever you do while holding a slider is recorded into the loop, plays every time round and goes into your saved beat.</p>
    <p><b>Sounds.</b> Each tab has a row of sound types: drum kits (808, rock, percussion, 8-bit, cyber), basses, instruments (organ, choir, brass, flute, rock guitar, synth and more) and FX packs (cyber, spooky, weather). Swipe the row for more.</p>
    <p><b>Longer loops.</b> Tap the bars button to make the pattern longer: what you've got repeats to fill it, so you can add something different in bar 2.</p>
    <p><b>Tidy up.</b> Tap a block on the timeline to select it, then nudge, copy or delete it, or drag it. Where sounds are stacked, tap again for the next one. Loop On/Off only decides whether playback repeats.</p>
    <p><b>Save and send.</b> Tap Save my beat, pick the loop or the whole song, and tap Make my beat. You get a share card with your picture and your beat's name. Send my beat pops up your phone's share menu with the card, the beat and a message ready to text.</p>
    <p class="note">No account needed. Tracks and recordings stay on this iPhone. LewLoops by Wardstar Games · v6.0</p>
    <button id="mClose" class="btn wide" style="width:100%;margin-top:4px">Close</button>`);
  sh.querySelector('#mClose').onclick = () => closeSheet();
  sh.querySelector('#mNew').onclick = async () => { closeSheet(); await switchProject(newProject(`Track ${list.length + 1}`)); toast('New track. Tap pads to start'); };
  sh.querySelector('#mDemo').onclick = async () => { closeSheet(); await switchProject(demoProject()); toast('Demo loaded. Press Play'); };
  sh.querySelector('#mExport').onclick = () => openExport();
  sh.querySelector('#mRec').onclick = () => openRecorder();
  sh.querySelector('#mTour').onclick = () => { closeSheet(); setTimeout(() => welcome.open(), 300); };
  sh.querySelector('#mClick').onclick = (e) => { setClick(!app.click); e.currentTarget.setAttribute('aria-pressed', String(app.click)); e.currentTarget.textContent = app.click ? 'On' : 'Off'; };
  sh.querySelectorAll('[data-open]').forEach((b) => b.onclick = async () => {
    const p = await store.loadProject(b.dataset.open); closeSheet();
    if (p) await switchProject(p, false);
  });
  sh.querySelectorAll('[data-del]').forEach((b) => b.onclick = async () => {
    const item = b.closest('.item');
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.innerHTML = '<span style="font-size:13px;font-weight:700">Delete?</span>'; b.style.width = '76px'; return; }
    await store.deleteProject(b.dataset.del);
    if (b.dataset.del === app.project.id) {
      const rest = await store.listProjects();
      const next = rest.length ? await store.loadProject(rest[0].id) : newProject('Track 1');
      await switchProject(next, !rest.length);
    }
    item.remove();
  });
}

async function switchProject(p, isNew = true) {
  stop();
  await saveNow();
  app.project = migrate(p);
  engine.project = app.project;
  app.undo = []; app.redo = []; app.selected = null;
  tl.zoom = 1;
  if (isNew) await saveNow(); else store.setPref('last', p.id);
  refresh(true); syncHistory(); app.selChanged();
}

function migrate(p) {
  p.v = p.v || 1;
  p.layers ||= []; p.patterns ||= [];
  if (!p.patterns.length) p.patterns.push({ id: uid(), name: 'A', bars: 2, events: [] });
  p.song = (p.song || []).filter((id) => p.patterns.some((x) => x.id === id));
  if (!p.song.length) p.song = [p.patterns[0].id];
  if (!p.patterns.some((x) => x.id === p.current)) p.current = p.patterns[0].id;
  p.bpm = Math.max(40, Math.min(240, +p.bpm || 100));  // may be fractional: set by Close Loop
  if (p.loop == null) p.loop = true;
  p.grid ||= 4; p.mode ||= 'pattern';
  for (const pat of p.patterns) {
    if (!pat.fx) continue;
    const N = patBeats(pat) * RES;
    for (const k of Object.keys(pat.fx)) {
      const a = pat.fx[k];
      if (!LANES.includes(k) || !Array.isArray(a) || !hasLane(a)) { delete pat.fx[k]; continue; }
      if (a.length !== N) { const b = new Array(N); for (let i = 0; i < N; i++) b[i] = a[i % a.length] ?? null; pat.fx[k] = b; }
    }
    if (!Object.keys(pat.fx).length) delete pat.fx;
  }
  return p;
}

// ---------------------------------------------------------------- save & share
// "Save my beat": makes the audio file (WAV under the hood, but the words are kept simple for Lewis), plus a
// share card picture. Send shares the card, the beat and a ready-made message in one go.
const SHARE_TEXT = 'Check out this beat I made with LewLoops!';
function openExport() {
  const p = app.project;
  const pat = app.pattern(), names = Object.fromEntries(p.patterns.map((x) => [x.id, x.name]));
  const loopSec = patBeats(pat) * 60 / p.bpm;
  const songPl = plan(p, 'song'), songSec = songPl.total * 60 / p.bpm;
  let range = p.mode === 'song' && p.song.length > 1 ? 'song' : 'loop';
  let result = null, card = null, cardUrl = null, job = 0;
  const sh = openSheet(`<h2>Save my beat</h2>
    <div class="col">
      <label class="lbl" for="exName">Name your beat</label>
      <input id="exName" class="field" maxlength="60" value="${esc(p.name)}">
      <div class="opts">
        <button class="opt" data-range="loop"><b>Just the loop</b><small>Pattern ${esc(pat.name)} · ${fmtSec(loopSec)}<br>Goes round and round</small></button>
        <button class="opt" data-range="song"><b>The whole song</b><small>${esc(p.song.map((id) => names[id]).join(' '))} · ${fmtSec(songSec)}<br>Plays once, start to end</small></button>
      </div>
      <button id="exGo" class="btn pri">${icon('wave')}<span>Make my beat</span></button>
      <div id="exOut" class="col" hidden>
        <p class="lbl">Have a listen</p>
        <audio id="exAudio" controls preload="auto"></audio>
        <div class="cardwrap"><img id="exCard" alt="Share card for your beat" hidden><div id="exCardWait" class="cardwait">Making your card…</div></div>
        <button id="exShare" class="btn pri wide">${icon('share')}<span>Send my beat</span></button>
        <div class="row"><a id="exSave" class="btn wide" href="#" role="button">${icon('download')}Save beat</a><button id="exSaveCard" class="btn wide">${icon('download')}Save card</button></div>
        <p id="exInfo" class="note"></p>
      </div>
      <p class="note">Everything you can hear goes in, even your DJ moves. It's all made right here on your phone.</p>
    </div>`, () => { if (result) setTimeout(() => URL.revokeObjectURL(result.url), 60000); if (cardUrl) setTimeout(() => URL.revokeObjectURL(cardUrl), 60000); });
  sh.classList.add('savesheet');
  const opts = sh.querySelectorAll('[data-range]');
  const paint = () => opts.forEach((o) => o.setAttribute('aria-pressed', String(o.dataset.range === range)));
  paint();
  opts.forEach((o) => o.onclick = () => { range = o.dataset.range; paint(); sh.querySelector('#exOut').hidden = true; });
  const label = (sel, txt) => { sh.querySelector(sel + ' span').textContent = txt; };
  sh.querySelector('#exGo').onclick = async () => {
    const btn = sh.querySelector('#exGo'); btn.disabled = true; label('#exGo', 'Mixing your beat…');
    await new Promise((r) => setTimeout(r, 30));
    try {
      const mix = renderMix(p, range, app.getSound, 44100);
      const blob = encodeWav(mix.L, mix.sr, mix.R);
      const base = (sh.querySelector('#exName').value.trim() || p.name || 'My beat').replace(/[\\/:*?"<>|]+/g, '').slice(0, 60) || 'My beat';
      const fname = `${base}.wav`;
      if (result) URL.revokeObjectURL(result.url);
      result = { blob, fname, url: URL.createObjectURL(blob), name: base };
      sh.querySelector('#exAudio').src = result.url;
      const a = sh.querySelector('#exSave'); a.href = result.url; a.download = fname;
      sh.querySelector('#exInfo').textContent = `${base} · ${fmtSec(mix.seconds)}`;
      result.file = new File([blob], fname, { type: 'audio/wav' });
      sh.querySelector('#exOut').hidden = false;
      window.__lastExport = result;
      const smooth = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      requestAnimationFrame(() => sh.querySelector('#exOut').scrollIntoView({ block: 'start', behavior: smooth }));
      // the share card, made in the background
      const my = ++job; card = null;
      const img = sh.querySelector('#exCard'), wait = sh.querySelector('#exCardWait');
      img.hidden = true; wait.hidden = false; wait.textContent = 'Making your card…';
      const sounds = new Set(p.layers.filter((l) => !l.mute).map((l) => l.sound)).size;
      makeCard({ name: base, seconds: mix.seconds, bpm: p.bpm, sounds, kind: range, L: mix.L, R: mix.R, avatar: 'icons/avatar-lg.webp' })
        .then((cb) => {
          if (my !== job) return;
          if (cardUrl) URL.revokeObjectURL(cardUrl);
          cardUrl = URL.createObjectURL(cb);
          card = new File([cb], `${base}.jpg`, { type: 'image/jpeg' });
          img.src = cardUrl; img.hidden = false; wait.hidden = true;
          // bring the card and the Send button into view
          img.onload = () => sh.querySelector('#exShare').scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
          window.__lastCard = card;
        })
        .catch((e) => { console.error(e); if (my === job) wait.textContent = 'The card could not be made, but your beat is ready.'; });
    } catch (e) { console.error(e); toast('Oops, your beat could not be made'); }
    btn.disabled = false; label('#exGo', 'Make it again'); if (result) btn.classList.remove('pri');
  };
  // Send: card + beat + message where the phone allows it, otherwise as much of it as it can take
  sh.querySelector('#exShare').onclick = async () => {
    if (!result) return;
    const can = (d) => { try { return !!(navigator.canShare && navigator.canShare(d)); } catch { return false; } };
    const tries = [];
    if (card) tries.push({ files: [card, result.file], text: SHARE_TEXT });
    tries.push({ files: [result.file], text: SHARE_TEXT });
    if (card) tries.push({ files: [card], text: SHARE_TEXT });
    const data = tries.find(can);
    if (!data || !navigator.share) { toast('Sending isn\'t available here, so saving instead'); saveFile(result.url, result.fname); return; }
    try { await navigator.share(data); }
    catch (e) { if (e.name !== 'AbortError') { toast('Sending didn\'t work, so saving instead'); saveFile(result.url, result.fname); } }
  };
  const saveFile = (url, name) => {
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  };
  sh.querySelector('#exSave').onclick = (e) => { if (!result) e.preventDefault(); else toast('Saving your beat'); };
  sh.querySelector('#exSaveCard').onclick = () => { if (card) { saveFile(cardUrl, card.name); toast('Saving your card'); } else toast('Your card is still being made'); };
}

// ---------------------------------------------------------------- sample recorder
let rec = null;
function openRecorder() {
  engine.init();
  const sh = openSheet(`<h2>Record a sample</h2><div id="rcBody" class="col"></div>`, () => { if (rec) { rec.stop(); rec = null; } cancelAnimationFrame(recRaf); });
  showRecIntro(sh.querySelector('#rcBody'));
}
function showRecIntro(body, err) {
  const supported = MicRecorder.supported();
  body.innerHTML = `${err ? `<div class="warn">${esc(err)}</div>` : ''}
    ${supported ? `<p>Make a noise: a beatbox, a clap, a silly voice. Up to ${MAX_SECONDS} seconds. The mic only starts when you tap the button.</p>
    <button id="rcStart" class="btn red">${icon('mic')}Start recording</button>` : `<div class="warn">This browser can't use the microphone here. You can import an audio file instead.</div>`}
    <button id="rcImport" class="btn">${icon('upload')}Import an audio file</button>
    <p class="note">Recordings stay on this device.</p>`;
  body.querySelector('#rcStart')?.addEventListener('click', () => startRec(body));
  body.querySelector('#rcImport').onclick = () => pickFile();
}
let recRaf = 0;
async function startRec(body) {
  body.innerHTML = `<p>Waiting for microphone permission…</p>`;
  stop();
  engine.init();
  rec = new MicRecorder(engine.ctx);
  try { await rec.start(); }
  catch (e) {
    rec = null;
    const msg = e.name === 'NotAllowedError' || e.name === 'SecurityError'
      ? 'Microphone access was blocked. Everything else still works. To record, allow the microphone for this site in Settings › Apps › Safari › Microphone, then try again. Or import an audio file.'
      : e.name === 'NotFoundError' ? 'No microphone was found. You can import an audio file instead.'
        : 'The microphone could not start. You can import an audio file instead.';
    showRecIntro(body, msg);
    return;
  }
  body.innerHTML = `<div class="row" style="justify-content:center;gap:10px"><span class="recdot"></span><b style="font-size:18px">Recording</b></div>
    <div class="big-num"><span id="rcTime">0.0</span><small> s</small></div>
    <div class="meter"><i id="rcLvl"></i></div>
    <button id="rcStop" class="btn red">${icon('stop')}Stop</button>`;
  const tick = () => {
    if (!rec) return;
    body.querySelector('#rcTime').textContent = rec.seconds.toFixed(1);
    body.querySelector('#rcLvl').style.width = Math.min(100, rec.level * 140) + '%';
    if (rec.full) { finishRec(body); return; }
    recRaf = requestAnimationFrame(tick);
  };
  tick();
  body.querySelector('#rcStop').onclick = () => finishRec(body);
}
function finishRec(body) {
  cancelAnimationFrame(recRaf);
  if (!rec) return;
  const clip = rec.stop(); rec = null;
  if (clip.data.length < clip.sr * 0.05) { showRecIntro(body, 'That was too short. Try again.'); return; }
  showTrim(body, clip, 'Mic ' + (app.samples.size + 1));
}

function pickFile() {
  const inp = $('fileIn');
  inp.value = '';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    engine.init();
    let sh = $('sheet');
    if (sh.hidden || !sh.querySelector('#rcBody')) { openRecorder(); sh = $('sheet'); }
    const body = sh.querySelector('#rcBody');
    body.innerHTML = '<p>Reading file…</p>';
    try {
      const clip = await decodeFile(engine.ctx, f);
      showTrim(body, clip, f.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Imported');
    } catch (e) { console.error(e); showRecIntro(body, 'That file could not be read as audio. Try a WAV, MP3 or M4A.'); }
  };
  inp.click();
}

function showTrim(body, clip, name) {
  let [a, b] = autoTrim(clip.data, clip.sr);
  const n = clip.data.length;
  body.innerHTML = `<p>Drag the blue handles to trim. Silence at the ends has been trimmed already.</p>
    <div class="trim" id="trim"><canvas id="trimCv"></canvas></div>
    <div class="row"><button id="tmPlay" class="btn wide">${icon('play')}Listen</button><button id="tmRedo" class="btn ghost wide">${icon('mic')}Again</button></div>
    <input id="tmName" class="field" maxlength="24" value="${esc(name)}" aria-label="Sample name">
    <div class="row"><button id="tmPad" class="btn pri wide">${icon('check')}Save to pads</button><button id="tmPlace" class="btn wide">${icon('plus')}Save + place</button></div>
    <p id="tmInfo" class="note"></p>`;
  const wrap = body.querySelector('#trim'), cv = body.querySelector('#trimCv');
  const pk = calcPeaks(clip.data, 220);
  const draw = () => {
    const r = wrap.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    cv.width = r.width * d; cv.height = r.height * d;
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
    const W = r.width, H = r.height;
    g.clearRect(0, 0, W, H);
    const xa = a / n * W, xb = b / n * W;
    g.fillStyle = 'rgba(53,150,255,.14)'; g.fillRect(xa, 0, xb - xa, H);
    const bw = W / pk.length;
    for (let i = 0; i < pk.length; i++) {
      const x = i * bw, inside = x >= xa && x <= xb;
      g.fillStyle = inside ? '#8cc4ff' : '#3b414c';
      const h = Math.max(1, pk[i] * H * 0.42);
      g.fillRect(x, H / 2 - h, Math.max(1, bw - 0.8), h * 2);
    }
    for (const x of [xa, xb]) {
      g.fillStyle = '#3596FF'; g.fillRect(x - 1.5, 0, 3, H);
      g.beginPath(); g.arc(x, H / 2, 10, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.fillRect(x - 1, H / 2 - 5, 2, 10);
    }
    body.querySelector('#tmInfo').textContent = `${((b - a) / clip.sr).toFixed(2)} s selected of ${(n / clip.sr).toFixed(2)} s`;
  };
  draw();
  let which = null;
  wrap.addEventListener('pointerdown', (e) => {
    const r = wrap.getBoundingClientRect(), x = e.clientX - r.left;
    const xa = a / n * r.width, xb = b / n * r.width;
    which = Math.abs(x - xa) < Math.abs(x - xb) ? 'a' : 'b';
    wrap.setPointerCapture(e.pointerId); move(e);
  });
  const move = (e) => {
    if (!which) return;
    const r = wrap.getBoundingClientRect();
    const s = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * n);
    const min = Math.round(clip.sr * 0.03);
    if (which === 'a') a = Math.min(s, b - min); else b = Math.max(s, a + min);
    draw();
  };
  wrap.addEventListener('pointermove', move);
  wrap.addEventListener('pointerup', () => { which = null; });
  let auditionSrc = null;
  body.querySelector('#tmPlay').onclick = () => {
    engine.init();
    try { auditionSrc?.stop(); } catch {}
    const c = engine.ctx, buf = c.createBuffer(1, b - a, clip.sr);
    buf.getChannelData(0).set(finishClip(clip.data, clip.sr, a, b));
    const s = c.createBufferSource(); s.buffer = buf; s.connect(engine.preview); s.start(); auditionSrc = s;
  };
  body.querySelector('#tmRedo').onclick = () => { try { auditionSrc?.stop(); } catch {} showRecIntro(body); };
  const save = async (place) => {
    const id = uid();
    const sample = { id, name: body.querySelector('#tmName').value.trim() || name, sr: clip.sr, data: finishClip(clip.data, clip.sr, a, b), created: Date.now() };
    app.samples.set(id, sample);
    try { await store.saveSample(sample); } catch (e) { console.error(e); toast('Could not store the sample on this device'); }
    const sound = 'mic:' + id;
    app.brush = sound;
    app.bank = 'mine'; store.setPref('bank', 'mine');
    closeSheet();
    renderBanks();
    if (place) {
      const pos = engine.position();
      let t = pos && pos.pat.id === app.project.current ? pos.beat : 0;
      if (app.project.snap) t = quantize(t, app.project.grid);
      app.checkpoint();
      const layer = layerFor(app.project, sound);
      const ev = { id: uid(), layer: layer.id, t: Math.min(t, patBeats(app.pattern()) - 1e-3), vel: 1 };
      app.pattern().events.push(ev);
      app.selected = ev;
      app.commit(); app.selChanged();
      toast('Placed. Drag it anywhere on the timeline');
    } else toast(`“${sample.name}” is on the Mine pads`);
  };
  body.querySelector('#tmPad').onclick = () => save(false);
  body.querySelector('#tmPlace').onclick = () => save(true);
}

function openFxSheet() {
  const pat = app.pattern();
  if (!hasFx(pat)) { toast('No recorded FX in this pattern'); return; }
  if (busy()) return;
  const name = (l) => (l === 'scratch' ? 'Scratch' : FADERS.find((f) => f.id === l)?.name || l);
  const lanes = LANES.filter((l) => hasLane(pat.fx[l]));
  const sh = openSheet(`<h2>FX moves in pattern ${esc(pat.name)}</h2>
    <p>These were recorded with Rec FX. They play every time the loop comes round and go into your saved beat.</p>
    <div class="list">${lanes.map((l) => `<div class="item"><span class="t"><b>${name(l)}</b></span><button class="btn ghost danger" data-clr="${l}">${icon('trash')}Clear</button></div>`).join('')}</div>
    <div class="row" style="margin-top:12px"><button id="fxAll" class="btn ghost danger wide">${icon('trash')}Clear all FX moves</button><button id="fxOk" class="btn pri wide">Done</button></div>`);
  const clear = (ls) => {
    app.checkpoint();
    for (const l of ls) delete pat.fx[l];
    if (!Object.keys(pat.fx).length) delete pat.fx;
    app.commit(); closeSheet();
    toast(`${ls.length > 1 ? 'FX moves' : name(ls[0])} cleared. Undo brings ${ls.length > 1 ? 'them' : 'it'} back`);
  };
  sh.querySelectorAll('[data-clr]').forEach((b) => b.onclick = () => clear([b.dataset.clr]));
  sh.querySelector('#fxAll').onclick = () => clear(lanes);
  sh.querySelector('#fxOk').onclick = () => closeSheet();
}

function openSampleSheet(id) {
  const s = app.samples.get(id); if (!s) return;
  const used = app.project.layers.some((l) => l.sound === 'mic:' + id);
  const sh = openSheet(`<h2>${esc(s.name)}</h2>
    <div class="col"><input id="smName" class="field" maxlength="24" value="${esc(s.name)}" aria-label="Sample name">
    <div class="row"><button id="smSave" class="btn pri wide">Rename</button><button id="smDel" class="btn ghost danger wide">${icon('trash')}Delete</button></div>
    ${used ? '<p class="note">This sound is used in the current track. Deleting it silences those blocks.</p>' : ''}</div>`);
  sh.querySelector('#smSave').onclick = async () => {
    s.name = sh.querySelector('#smName').value.trim() || s.name;
    await store.saveSample(s); closeSheet(); renderPads(); tl.dirty = true;
  };
  sh.querySelector('#smDel').onclick = async (e) => {
    const b = e.currentTarget;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.lastChild.textContent = 'Tap again to delete'; return; }
    await store.deleteSample(id); app.samples.delete(id); engine.forget('mic:' + id); peakCache.delete('mic:' + id); durCache.delete('mic:' + id);
    if (app.brush === 'mic:' + id) app.brush = null;
    closeSheet(); renderPads(); tl.dirty = true;
  };
}

// ---------------------------------------------------------------- toast
let toastT = 0;
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
}

// ---------------------------------------------------------------- refresh + loop
function refresh(full) {
  const p = app.project;
  $('nameTxt').textContent = p.name;
  $('bpmTxt').textContent = fmtBpm(p.bpm);
  syncTake();
  $('loopBtn').setAttribute('aria-checked', String(p.loop));
  $('loopState').textContent = p.loop ? 'On' : 'Off';
  $('snapBtn').setAttribute('aria-pressed', String(p.snap));
  $('gridSel').hidden = !p.snap;
  $('gridSel').value = String(p.grid);
  if (app.selected && !app.pattern().events.includes(app.selected)) { app.selected = null; app.selChanged(); }
  renderPatterns();
  syncHistory();
  tl.layout();
  if (!app.fxRec) engine.sendLanes();
  dj.sync();
  if (full) { tl.sc.scrollLeft = 0; renderPads(); }
}

function uiLoop() {
  const pos = engine.position();
  // BPM button lights on every beat while playing, exactly like a pad does when it plays (same look, same ~0.12 s)
  const bpmB = $('bpmBtn');
  const beatLit = !!(pos && engine.playing) && (pos.beat % 1) * 60 / app.project.bpm < 0.12;
  if (bpmB.classList.contains('hit') !== beatLit) bpmB.classList.toggle('hit', beatLit);
  // song follow + slot progress
  if (pos && app.project.mode === 'song' && !tl.down && pos.pat.id !== app.project.current) {
    app.project.current = pos.pat.id; app.selected = null; app.selChanged(); renderPatterns(); tl.layout();
  }
  if (pos && app.project.mode === 'song') {
    document.querySelectorAll('.slot').forEach((s, i) => {
      const live = i === pos.seg; s.classList.toggle('live', live);
      s.querySelector('.prog').style.width = live ? (pos.beat / patBeats(pos.pat) * 100) + '%' : '0';
    });
  }
  // chip glow for the playing pattern
  document.querySelectorAll('.chip[data-pat]').forEach((c) => c.classList.toggle('live', !!pos && c.dataset.pat === pos.pat.id && app.project.mode === 'song'));
  // pad lights
  let any = false;
  document.querySelectorAll('.pad[data-sound]').forEach((pad) => {
    const lv = app.litLevel(pad.dataset.sound);
    pad.classList.toggle('hit', lv > 0.45);
    if (lv > 0) any = true;
  });
  app.anyLit = any;
  if (pos && pos.ended && !engine.playing) syncTransport();
  dj.frame(performance.now());
  requestAnimationFrame(uiLoop);
}

// ---------------------------------------------------------------- wiring
const tl = new Timeline(app);
app.openFx = () => openFxSheet();
const dj = new DJ(app, {
  toast, play: () => play(), openFxSheet: () => openFxSheet(),
  layout: () => tl.layout(), dirty: () => { tl.dirty = true; }, syncHistory: () => syncHistory(),
});

function wire() {
  const pads = $('pads');
  pads.addEventListener('pointerdown', padDown);
  pads.addEventListener('pointerup', padUp);
  pads.addEventListener('pointercancel', () => clearTimeout(longPress));
  pads.addEventListener('contextmenu', (e) => e.preventDefault());
  $('banks').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bank]'); if (!b) return;
    app.bank = b.dataset.bank; store.setPref('bank', app.bank); renderBanks();
  });
  $('insts').addEventListener('click', (e) => {
    const tool = e.target.closest('[data-tool]');
    if (tool) { if (tool.dataset.tool === 'rec') openRecorder(); else pickFile(); return; }
    const b = e.target.closest('[data-inst]'); if (!b) return;
    app.inst[app.bank] = b.dataset.inst; store.setPref('inst', app.inst); renderBanks();
  });
  $('playBtn').onclick = () => { if (engine.playing) stop(); else play(); };
  $('stopBtn').onclick = () => stop();
  $('takeBtn').addEventListener('pointerdown', takeDown);
  $('takeBtn').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); takeDown(e); } });
  $('takeX').onclick = () => { const k = app.take?.kind; cancelTake(); toast(k === 'layer' ? 'Layer discarded' : 'Loop recording cancelled'); };
  $('loopBtn').onclick = () => setLoop(!app.project.loop);
  $('bpmBtn').onclick = () => openBpmSheet();
  $('nameBtn').onclick = () => openNameSheet();
  $('menuBtn').onclick = () => openMenu();
  $('undoBtn').onclick = doUndo;
  $('redoBtn').onclick = doRedo;
  $('snapBtn').onclick = () => { app.project.snap = !app.project.snap; scheduleSave(); refresh(); toast(app.project.snap ? 'Snap on: sounds land on the grid' : 'Snap off: place sounds anywhere'); };
  $('gridSel').onchange = () => { app.project.grid = +$('gridSel').value; scheduleSave(); tl.dirty = true; };
  $('zinBtn').onclick = () => tl.setZoom(tl.zoom * 2);
  $('zoutBtn').onclick = () => tl.setZoom(tl.zoom / 2);
  $('barsBtn').onclick = () => { const order = [1, 2, 4, 8], cur = app.pattern().bars; setBars(order[(order.indexOf(cur) + 1) % order.length]); };
  $('modePat').onclick = () => { app.project.mode = 'pattern'; scheduleSave(); refresh(); };
  $('modeSong').onclick = () => { app.project.mode = 'song'; scheduleSave(); refresh(); toast('Song mode: plays your chain of patterns'); };
  $('patList').addEventListener('click', (e) => {
    const c = e.target.closest('[data-pat]'); if (!c) return;
    const id = c.dataset.pat, p = app.project;
    if (busy()) return;
    if (id === '+') { openPatternSheet(app.pattern()); return; }
    if (id === p.current) { openPatternSheet(app.pattern()); return; }
    p.current = id; app.selected = null; app.selChanged(); scheduleSave(); refresh();
  });
  $('songRow').addEventListener('click', (e) => {
    const s = e.target.closest('[data-slot]'); if (!s) return;
    const p = app.project;
    if (s.dataset.slot === '+') { app.checkpoint(); p.song.push(p.current); app.commit(); toast(`${app.pattern().name} added to the song`); return; }
    openSlotSheet(+s.dataset.slot);
  });
  $('selLeft').onclick = () => nudge(-1);
  $('selRight').onclick = () => nudge(1);
  $('selCopy').onclick = duplicateSel;
  $('selDel').onclick = deleteSel;
  $('selClose').onclick = () => app.select(null);
  $('scrim').onclick = () => closeSheet();
  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.key === 'Escape') closeSheet();
    else if (e.key === ' ') { e.preventDefault(); engine.playing ? stop() : play(); }
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && app.selected) deleteSel();
  });
  // keep the app shell from page-zooming on iOS (pinch is handled by the timeline)
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  // unlock audio on the first touch anywhere (iOS needs a gesture)
  const unlock = () => engine.init();
  document.addEventListener('touchend', unlock, { passive: true });
  document.addEventListener('click', unlock);
  // save when leaving
  document.addEventListener('visibilitychange', () => { if (document.hidden) { saveNow(); } });
  window.addEventListener('pagehide', () => saveNow());
}

async function boot() {
  wire();
  try { for (const s of await store.listSamples()) app.samples.set(s.id, s); } catch (e) { console.warn('samples', e); }
  let p = null;
  const last = store.getPref('last', null);
  try { if (last) p = await store.loadProject(last); } catch {}
  if (!p) {
    try { const list = await store.listProjects(); if (list.length) p = await store.loadProject(list[0].id); } catch {}
  }
  const first = !p;
  if (!p) p = newProject('Track 1');   // first open: a blank track, ready for Record Loop
  app.project = migrate(p);
  engine.project = app.project;
  if (first) await saveNow();
  renderBanks(); refresh(true); syncHistory(); syncTake();
  requestAnimationFrame(uiLoop);
  store.persist();
  try { screen.orientation?.lock?.('portrait').catch(() => {}); } catch {}
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.lewloops = { app, engine, tl, store, dj, renderMix, encodeWav, takeHit, closeLoop, syncTake, setBars };
  booted = true; if (splashFinished) setTimeout(() => welcome.maybeOpen(), 250);
}
boot();
