// LewLoops — app shell and UI wiring.
import { BANKS, padsFor, builtinDef, renderBuiltin, peaks as calcPeaks } from './synth.js';
import {
  uid, newProject, demoProject, plan, locate, patBeats, getPattern, getLayer, layerFor,
  nextPatternName, quantize, renderMix, encodeWav,
} from './song.js';
import { Engine } from './engine.js';
import { Timeline } from './timeline.js';
import { MicRecorder, decodeFile, autoTrim, finishClip, MAX_SECONDS } from './recorder.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'i') => `<svg class="${cls}"><use href="#i-${n}"/></svg>`;
const fmtSec = (s) => s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

// ---------------------------------------------------------------- splash
(function splash() {
  const sp = $('splash');
  let seen = false;
  try { seen = sessionStorage.getItem('lewloops.splash') === '1'; sessionStorage.setItem('lewloops.splash', '1'); } catch {}
  if (seen) { sp.remove(); return; }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  setTimeout(() => {
    sp.classList.add('go');
    setTimeout(() => sp.remove(), reduce ? 400 : 700);
  }, reduce ? 800 : 1000);
})();

// ---------------------------------------------------------------- app
const app = {
  project: null,
  samples: new Map(),
  bank: store.getPref('bank', 'drums'),
  inst: store.getPref('inst', { bass: 'sub', keys: 'ep' }),
  brush: null,
  selected: null,
  armed: store.getPref('armed', true),   // pads record into the loop while it plays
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
engine.onTrigger = (sound, t) => { app.lit.set(sound, t); };
engine.onEnd = () => { syncTransport(); };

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
    $('saveDot').textContent = 'Saved'; $('saveDot').classList.remove('busy');
  } catch (e) {
    $('saveDot').textContent = 'Not saved'; console.error(e);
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
function doUndo() { if (!app.undo.length) return; app.redo.push(JSON.stringify(app.project)); restore(app.undo.pop()); toast('Undone'); }
function doRedo() { if (!app.redo.length) return; app.undo.push(JSON.stringify(app.project)); restore(app.redo.pop()); toast('Redone'); }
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
  engine.project = app.project;
  engine.metronome = app.click;
  engine.play(); syncTransport();
}
function stop() {
  engine.stop(); syncTransport(); tl.dirty = true;
}
function setClick(on) { app.click = on; store.setPref('click2', on); engine.metronome = on; }
// Rec is an arm switch: on = pad taps during playback go into the loop; off = jam along without recording.
function setArmed(on) {
  app.armed = on; store.setPref('armed', on);
  $('recBtn').classList.toggle('on', on);
  $('recBtn').setAttribute('aria-pressed', String(on));
  $('recLbl').textContent = on ? 'Rec' : 'Jam';
  syncTransport(); tl.dirty = true;
}
function toggleRecord() {
  setArmed(!app.armed);
  toast(app.armed ? 'Rec on: pads you tap while it plays go into the loop' : 'Jam mode: pads play along without recording');
}
function syncTransport() {
  const on = engine.playing;
  $('playBtn').classList.toggle('on', on);
  $('playBtn').setAttribute('aria-pressed', String(on));
  $('recBtn').classList.toggle('live', on && app.armed);
  if (!on) document.querySelectorAll('.slot').forEach((s) => s.classList.remove('live'));
}
function setLoop(on) {
  app.project.loop = on;
  engine.loopChanged();
  $('loopBtn').setAttribute('aria-checked', String(on));
  $('loopState').textContent = on ? 'On' : 'Off';
  scheduleSave();
  toast(on ? 'Loop on: repeats forever' : 'Loop off: plays once to the end');
}

// A pad tap during playback drops that sound into the loop at the playhead,
// at the moment it was heard (audio-clock time of the tap, latency compensated).
const SAME_SPOT = 0.06; // beats: re-tapping the same sound here on a later pass doesn't stack a copy
function recordHit(sound, e) {
  if (!app.armed || !engine.playing) return false;
  const p = app.project, pl = plan(p);
  const abs = engine.absAt(engine.tapTime(e));
  const loc = locate(pl, Math.max(0, abs), p.loop);
  if (!loc) return false;
  const len = patBeats(loc.pat);
  let t = loc.beat;
  if (p.snap) t = quantize(t, p.grid);
  if (t >= len) t -= len;
  t = Math.max(0, t);
  const existing = p.layers.find((l) => l.sound === sound);
  if (existing && loc.pat.events.some((ev) => ev.layer === existing.id && Math.min(Math.abs(ev.t - t), len - Math.abs(ev.t - t)) < SAME_SPOT)) return false;
  app.checkpoint();
  const layer = layerFor(p, sound);
  loc.pat.events.push({ id: uid(), layer: layer.id, t, vel: 1 });
  scheduleSave();
  tl.layout();
  tl.dirty = true;
  return true;
}

// ---------------------------------------------------------------- pads
function renderBanks() {
  $('banks').innerHTML = BANKS.map((b) => `<button role="tab" data-bank="${b.id}" aria-selected="${b.id === app.bank}">${b.name}</button>`).join('');
  const bank = BANKS.find((b) => b.id === app.bank);
  $('insts').innerHTML = bank.instruments
    ? bank.instruments.map((i) => `<button data-inst="${i.id}" aria-pressed="${app.inst[bank.id] === i.id}">${i.name}</button>`).join('')
    : '';
  renderPads();
}
function renderPads() {
  const grid = $('pads');
  let html = '';
  let ids = [];
  if (app.bank === 'mine') {
    html += `<button class="pad tool recme" data-tool="rec">${icon('mic')}<span class="nm">Record</span></button>`;
    html += `<button class="pad tool" data-tool="import">${icon('upload')}<span class="nm">Import</span></button>`;
    ids = [...app.samples.values()].map((s) => 'mic:' + s.id);
    if (!ids.length) html += `<div class="pad empty" style="grid-column: span 2"><span class="sub">Your recorded sounds appear here</span></div>`;
  } else ids = padsFor(app.bank, app.inst[app.bank]);
  const melodic = app.bank === 'bass' || app.bank === 'keys';
  const instLabel = app.bank === 'bass' ? (app.inst.bass === 'rubber' ? 'Rubber bass' : 'Sub bass') : instName();
  html += ids.map((id) => {
    const short = app.soundShort(id);
    const nm = melodic ? short.split(' ').pop() : short;
    const sub = melodic ? instLabel : (app.bank === 'mine' ? fmtSec(app.duration(id)) : '');
    return `<button class="pad${id === app.brush ? ' brush' : ''}" data-sound="${esc(id)}" aria-label="${esc(app.soundName(id))}"><canvas width="120" height="40"></canvas><span class="nm">${esc(nm)}</span><span class="sub">${esc(sub)}</span></button>`;
  }).join('');
  grid.innerHTML = html;
  grid.classList.toggle('scroll', app.bank === 'mine' && ids.length > 4);
  grid.querySelectorAll('.pad[data-sound]').forEach((b) => drawPadWave(b.querySelector('canvas'), b.dataset.sound));
}
function instName() { return BANKS.find((b) => b.id === 'keys').instruments.find((i) => i.id === app.inst.keys)?.name || 'Keys'; }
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
  engine.trigger(sound);
  if (engine.playing) recordHit(sound, e);
  else if (!app.hinted) { app.hinted = true; toast('Press Play, then tap pads in time to add them to the loop'); }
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
  p.patterns.push(np);
  p.song.push(np.id);
  p.current = np.id;
  app.selected = null; app.selChanged();
  app.commit();
  toast(copyFrom ? `Pattern ${np.name} is a copy of ${copyFrom.name}, added to the song` : `Pattern ${np.name} added to the song`);
}

function setBars(n) {
  const pat = app.pattern();
  app.checkpoint();
  pat.bars = n;
  const hidden = pat.events.filter((e) => e.t >= patBeats(pat)).length;
  app.commit();
  toast(hidden ? `${n} bar${n > 1 ? 's' : ''}. ${hidden} sound${hidden > 1 ? 's' : ''} past the end are kept but silent` : `Pattern ${pat.name}: ${n} bar${n > 1 ? 's' : ''}`);
}

// ---------------------------------------------------------------- sheets
let onSheetClose = null;
function openSheet(html, onClose) {
  closeSheet(true);
  const sh = $('sheet');
  sh.innerHTML = `<div class="grab"></div>${html}`;
  sh.hidden = false; $('scrim').hidden = false;
  onSheetClose = onClose || null;
  return sh;
}
function closeSheet(silent) {
  const sh = $('sheet');
  if (sh.hidden) return;
  sh.hidden = true; $('scrim').hidden = true;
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
    <div class="big-num"><span id="bpmBig">${app.project.bpm}</span> <small>BPM</small></div>
    <input id="bpmRange" type="range" min="60" max="180" step="1" value="${app.project.bpm}" aria-label="Tempo">
    <div class="row"><button class="btn wide" data-d="-5">−5</button><button class="btn wide" data-d="-1">−1</button><button class="btn wide" data-d="1">+1</button><button class="btn wide" data-d="5">+5</button></div>
    <div class="row" style="margin-top:8px"><button id="clickBtn" class="btn ghost wide" aria-pressed="${app.click}">${icon('metro')}Click ${app.click ? 'on' : 'off'}</button><button id="tapBtn" class="btn ghost wide">Tap tempo</button></div>
    <div class="row" style="margin-top:8px"><button id="bpmOk" class="btn pri wide">Done</button></div>`, () => {
    if (app.project.bpm === before) { app.undo.pop(); syncHistory(); } else app.commit();
  });
  const rng = sh.querySelector('#bpmRange');
  const set = (v) => {
    v = Math.max(60, Math.min(180, Math.round(v)));
    app.project.bpm = v; rng.value = v; sh.querySelector('#bpmBig').textContent = v; $('bpmTxt').textContent = v;
    rng.style.setProperty('--p', ((v - 60) / 120 * 100) + '%');
    durCache.clear(); tl.dirty = true;
  };
  set(app.project.bpm);
  rng.oninput = () => set(+rng.value);
  sh.querySelectorAll('[data-d]').forEach((b) => b.onclick = () => set(app.project.bpm + +b.dataset.d));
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
    <p class="note">Muted layers stay silent in playback and in the exported WAV.</p>`, () => {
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
    <div class="row" style="margin-top:8px"><button id="mExport" class="btn wide">${icon('share')}Export WAV</button><button id="mRec" class="btn wide">${icon('mic')}Record sample</button></div>
    <h3>My tracks (saved on this device)</h3>
    <div class="list">${list.map((t) => `<div class="item${t.id === app.project.id ? ' cur' : ''}"><button class="t" data-open="${t.id}"><b>${esc(t.name)}</b><small>${t.bpm} BPM · ${new Date(t.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</small></button><button class="ib danger" data-del="${t.id}" aria-label="Delete ${esc(t.name)}">${icon('trash')}</button></div>`).join('')}</div>
    <h3>Settings</h3>
    <div class="item"><span class="t"><b>Click</b><small>A metronome while the loop plays</small></span><button id="mClick" class="pill" aria-pressed="${app.click}">${app.click ? 'On' : 'Off'}</button></div>
    <h3>How it works</h3>
    <p>Press Play and tap pads in time: each tap drops that sound into the loop right where the playhead is. Switch to another bank and tap along again to build up layers. Turn Rec off (Jam) to play along without recording.</p>
    <p>Tap a block on the timeline to select it, then nudge, copy or delete it, or drag it to move it. Where sounds are stacked, tap again to pick the next one. Snap is optional. Tap a pattern letter twice to duplicate it, and use Song mode to chain patterns.</p>
    <p class="note">No account needed. Tracks and recordings stay on this iPhone. LewLoops by Wardstar Games · v2.0</p>`);
  sh.querySelector('#mNew').onclick = async () => { closeSheet(); await switchProject(newProject(`Track ${list.length + 1}`)); toast('New track. Tap pads to start'); };
  sh.querySelector('#mDemo').onclick = async () => { closeSheet(); await switchProject(demoProject()); toast('Demo loaded. Press Play'); };
  sh.querySelector('#mExport').onclick = () => openExport();
  sh.querySelector('#mRec').onclick = () => openRecorder();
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
  p.bpm = Math.max(60, Math.min(180, p.bpm || 100));
  if (p.loop == null) p.loop = true;
  p.grid ||= 4; p.mode ||= 'pattern';
  return p;
}

// ---------------------------------------------------------------- export
function openExport() {
  const p = app.project;
  const pat = app.pattern(), names = Object.fromEntries(p.patterns.map((x) => [x.id, x.name]));
  const loopSec = patBeats(pat) * 60 / p.bpm;
  const songPl = plan(p, 'song'), songSec = songPl.total * 60 / p.bpm;
  let range = p.mode === 'song' && p.song.length > 1 ? 'song' : 'loop';
  let result = null;
  const sh = openSheet(`<h2>Export WAV</h2>
    <div class="col">
      <input id="exName" class="field" maxlength="60" value="${esc(p.name)}" aria-label="File name">
      <div class="opts">
        <button class="opt" data-range="loop"><b>One loop</b><small>Pattern ${esc(pat.name)} · ${pat.bars} bar${pat.bars > 1 ? 's' : ''} · ${fmtSec(loopSec)}<br>Loops seamlessly</small></button>
        <button class="opt" data-range="song"><b>Full song</b><small>${esc(p.song.map((id) => names[id]).join(' '))} · ${fmtSec(songSec)}<br>Plays once with tails</small></button>
      </div>
      <button id="exGo" class="btn pri">${icon('wave')}Make WAV</button>
      <div id="exOut" class="col" hidden>
        <audio id="exAudio" controls preload="auto"></audio>
        <div class="row"><button id="exShare" class="btn pri wide">${icon('share')}Share</button><a id="exSave" class="btn wide" href="#" role="button">${icon('download')}Save file</a></div>
        <p id="exInfo" class="note"></p>
      </div>
      <p class="note">Mutes and layer volumes are included. The file is made on this device. Nothing is uploaded.</p>
    </div>`, () => { if (result) setTimeout(() => URL.revokeObjectURL(result.url), 60000); });
  const opts = sh.querySelectorAll('[data-range]');
  const paint = () => opts.forEach((o) => o.setAttribute('aria-pressed', String(o.dataset.range === range)));
  paint();
  opts.forEach((o) => o.onclick = () => { range = o.dataset.range; paint(); sh.querySelector('#exOut').hidden = true; });
  sh.querySelector('#exGo').onclick = async () => {
    const btn = sh.querySelector('#exGo'); btn.disabled = true; btn.lastChild.textContent = 'Mixing…';
    await new Promise((r) => setTimeout(r, 30));
    try {
      const mix = renderMix(p, range, app.getSound, 44100);
      const blob = encodeWav(mix.data, mix.sr);
      const base = (sh.querySelector('#exName').value.trim() || p.name || 'LewLoops track').replace(/[\\/:*?"<>|]+/g, '').slice(0, 60) || 'LewLoops track';
      const fname = `${base}.wav`;
      if (result) URL.revokeObjectURL(result.url);
      result = { blob, fname, url: URL.createObjectURL(blob), name: base };
      sh.querySelector('#exAudio').src = result.url;
      const a = sh.querySelector('#exSave'); a.href = result.url; a.download = fname;
      sh.querySelector('#exInfo').textContent = `${fname} · ${fmtSec(mix.seconds)} · ${(blob.size / 1048576).toFixed(1)} MB · 44.1 kHz 16-bit stereo`;
      const file = new File([blob], fname, { type: 'audio/wav' });
      result.file = file;
      const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
      sh.querySelector('#exShare').hidden = !canShare;
      sh.querySelector('#exOut').hidden = false;
      window.__lastExport = result;
    } catch (e) { console.error(e); toast('Could not make the WAV'); }
    btn.disabled = false; btn.lastChild.textContent = 'Make WAV again';
  };
  sh.querySelector('#exShare').onclick = async () => {
    if (!result) return;
    try { await navigator.share({ files: [result.file], title: result.name }); }
    catch (e) { if (e.name !== 'AbortError') { toast('Sharing is not available here, so saving instead'); saveFile(); } }
  };
  const saveFile = () => {
    const a = document.createElement('a'); a.href = result.url; a.download = result.fname; document.body.appendChild(a); a.click(); a.remove();
  };
  sh.querySelector('#exSave').onclick = (e) => { if (!result) e.preventDefault(); else toast('Saving ' + result.fname); };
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
  $('bpmTxt').textContent = p.bpm;
  $('loopBtn').setAttribute('aria-checked', String(p.loop));
  $('loopState').textContent = p.loop ? 'On' : 'Off';
  $('snapBtn').setAttribute('aria-pressed', String(p.snap));
  $('gridSel').hidden = !p.snap;
  $('gridSel').value = String(p.grid);
  if (app.selected && !app.pattern().events.includes(app.selected)) { app.selected = null; app.selChanged(); }
  renderPatterns();
  syncHistory();
  tl.layout();
  if (full) { tl.sc.scrollLeft = 0; renderPads(); }
}

function uiLoop() {
  const pos = engine.position();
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
  requestAnimationFrame(uiLoop);
}

// ---------------------------------------------------------------- wiring
const tl = new Timeline(app);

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
    const b = e.target.closest('[data-inst]'); if (!b) return;
    app.inst[app.bank] = b.dataset.inst; store.setPref('inst', app.inst); renderBanks();
  });
  $('playBtn').onclick = () => { if (engine.playing) stop(); else play(); };
  $('stopBtn').onclick = () => stop();
  $('recBtn').onclick = () => toggleRecord();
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
  if (!p) p = demoProject();
  app.project = migrate(p);
  engine.project = app.project;
  if (first) await saveNow();
  renderBanks(); refresh(true); syncHistory(); setArmed(app.armed);
  requestAnimationFrame(uiLoop);
  store.persist();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.lewloops = { app, engine, tl, store, renderMix, encodeWav, recordHit };
}
boot();
