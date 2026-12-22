// v4: blank first open, bars repeat, sheets can be closed, DJ tab (live + recorded FX, scratch, pitch, export).
// NODE_PATH=$(npm root -g) node tests/v4.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const OUT = process.env.OUT || 'test-output/';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] || 'http://localhost:8080/';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'PASS' : 'FAIL', name, extra); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL); await sleep(2000);
  const L = (fn, arg) => p.evaluate(fn, arg);
  const sheetOpen = () => L(() => !document.getElementById('sheet').hidden);

  // ---------- A. first open is a blank track ----------
  const first = await L(() => { const { app } = window.lewloops; return { name: app.project.name, pats: app.project.patterns.length, ev: app.project.patterns[0].events.length, layers: app.project.layers.length, lbl: document.getElementById('takeLbl').textContent }; });
  check('first open: blank track, not the demo', first.ev === 0 && first.layers === 0 && first.pats === 1 && first.name === 'Track 1', JSON.stringify(first));
  check('first open: Record Loop ready', first.lbl === 'Record Loop');

  // ---------- B. every way out of the menu ----------
  const openMenu = async () => { await p.tap('#menuBtn'); await p.waitForSelector('#mNew'); };
  await openMenu(); check('menu opens', await sheetOpen());
  await p.tap('#sheet .sx'); await sleep(150); check('menu: × closes it', !(await sheetOpen()));
  await openMenu(); await p.tap('#scrim', { position: { x: 190, y: 40 } }); await sleep(150); check('menu: tapping outside closes it', !(await sheetOpen()));
  await openMenu(); await p.click('#mClose'); await sleep(150); check('menu: Close button at the bottom closes it', !(await sheetOpen()));
  await openMenu();
  { const r = await p.locator('#sheet .stop').boundingBox(); await p.mouse.move(r.x + 60, r.y + 15); await p.mouse.down(); await p.mouse.move(r.x + 60, r.y + 60, { steps: 4 }); await p.mouse.move(r.x + 60, r.y + 160, { steps: 6 }); await p.mouse.up(); }
  await sleep(350); check('menu: swiping down closes it', !(await sheetOpen()));
  await openMenu(); await p.keyboard.press('Escape'); await sleep(100); check('menu: Escape closes it', !(await sheetOpen()));
  await p.tap('#bpmBtn'); await sleep(200); await p.tap('#sheet .sx'); await sleep(150); check('other sheets (tempo) have the × too', !(await sheetOpen()));

  // ---------- C. bars repeat what is there ----------
  await L(() => {
    const { app } = window.lewloops; const { project: pr } = app; const pat = app.pattern();
    app.checkpoint(); pat.bars = 1;
    const k = { id: 'lk', sound: 'dr.kick', vol: 0.8, mute: false }, s = { id: 'ls', sound: 'dr.snare', vol: 0.8, mute: false };
    pr.layers.push(k, s);
    pat.events.push({ id: 'e1', layer: 'lk', t: 0, vel: 1 }, { id: 'e2', layer: 'ls', t: 1.47, vel: 1 }, { id: 'e3', layer: 'lk', t: 2.5, vel: 1 });
    pr.bpm = 120; app.commit();
  });
  const ts = () => L(() => window.lewloops.app.pattern().events.map((e) => +e.t.toFixed(3)).sort((a, b) => a - b));
  const bars = () => L(() => window.lewloops.app.pattern().bars);
  await p.tap('#barsBtn'); await sleep(100);
  let t = await ts();
  check('1 → 2 bars: bar 1 repeated into bar 2', (await bars()) === 2 && JSON.stringify(t) === JSON.stringify([0, 1.47, 2.5, 4, 5.47, 6.5]), JSON.stringify(t));
  check('toast says it repeated', /repeated/.test(await p.textContent('#toast')), await p.textContent('#toast'));
  // make bar 2 different, then 2 → 4 repeats both bars
  await L(() => { const { app } = window.lewloops; app.checkpoint(); app.pattern().events.push({ id: 'e4', layer: 'ls', t: 7, vel: 1 }); app.commit(); });
  await p.tap('#barsBtn'); await sleep(100);
  t = await ts();
  check('2 → 4 bars: bars 1–2 (with the new hit) repeated', (await bars()) === 4 && t.length === 14 && t.includes(7) && t.includes(15) && t.includes(13.47), JSON.stringify(t));
  await p.tap('#barsBtn'); await sleep(100);
  check('4 → 8 bars: 28 hits', (await bars()) === 8 && (await ts()).length === 28);
  await p.tap('#barsBtn'); await sleep(100);
  t = await ts();
  check('8 → 1 bar: cut back to bar 1', (await bars()) === 1 && JSON.stringify(t) === JSON.stringify([0, 1.47, 2.5]), JSON.stringify(t));
  check('toast says Undo brings them back', /Undo/.test(await p.textContent('#toast')), await p.textContent('#toast'));
  await p.tap('#undoBtn'); await sleep(100);
  check('Undo restores the 8 bars', (await bars()) === 8 && (await ts()).length === 28);
  // back to 2 bars via the pattern sheet, then change length while playing: no jump
  await p.tap('.chip.on'); await sleep(150); await p.tap('[data-bars="2"]'); await sleep(100);
  check('pattern sheet length buttons work too (8 → 2)', (await bars()) === 2);
  await p.tap('#playBtn'); await sleep(1500);
  const jump = await L(async () => {
    const { engine, setBars } = window.lewloops;
    const a = engine.position(); const ta = engine.ctx.currentTime;
    setBars(4);
    await new Promise((r) => setTimeout(r, 100));
    const c = engine.position(); const tc = engine.ctx.currentTime;
    const expect = a.beat + (tc - ta) * engine.bpm / 60;
    return { a: a.beat, c: c.beat, expect };
  });
  check('changing bars while playing keeps the playhead in place', Math.abs(jump.c - jump.expect) < 0.08, JSON.stringify(jump));
  await p.tap('#stopBtn');

  // ---------- D. DJ tab: live filter really changes the sound ----------
  await openMenu(); await p.tap('#mDemo'); await sleep(400);
  await p.tap('[data-bank=dj]'); await sleep(200);
  check('DJ tab shows sliders and the platter', await L(() => !document.getElementById('dj').hidden && document.querySelectorAll('.fader').length === 6 && !!document.getElementById('platter')));
  check('pads hidden on the DJ tab', await L(() => document.getElementById('pads').hidden));
  await p.tap('#playBtn'); await sleep(600);
  check('effects engine (AudioWorklet) running', (await L(() => window.lewloops.engine.fxState)) === 'ready');
  const hiEnergy = () => L(async () => {
    const { engine } = window.lewloops; const c = engine.ctx;
    if (!window.__an) { window.__an = c.createAnalyser(); window.__an.fftSize = 2048; window.__an.smoothingTimeConstant = 0; engine.fx.connect(window.__an); }
    const an = window.__an, f = new Float32Array(an.frequencyBinCount), bin = c.sampleRate / an.fftSize;
    let hi = 0, all = 0, n = 0;
    for (let k = 0; k < 40; k++) {
      await new Promise((r) => setTimeout(r, 40));
      an.getFloatFrequencyData(f);
      for (let i = 2; i < f.length; i++) { const e = Math.pow(10, f[i] / 10); all += e; if (i * bin > 4000) hi += e; }
      n++;
    }
    return { hi: hi / n, all: all / n };
  });
  const before = await hiEnergy();
  const fbox = await p.locator('.fader[data-fx=filter] .ftrk').boundingBox();
  const thumbY = () => p.locator('.fader[data-fx=filter] .fthumb').boundingBox().then((r) => r.y + r.height / 2);
  const restY = await thumbY();
  check('filter handle rests in the middle', Math.abs(restY - (fbox.y + fbox.height / 2)) < 4, `${restY} vs ${fbox.y + fbox.height / 2}`);
  // hold the slider and slide it down: the handle follows the finger
  await p.mouse.move(fbox.x + fbox.width / 2, fbox.y + fbox.height / 2); await p.mouse.down();
  await p.mouse.move(fbox.x + fbox.width / 2, fbox.y + fbox.height * 0.75, { steps: 4 }); await sleep(80);
  const midY = await thumbY();
  check('handle moves with the finger (halfway down)', Math.abs(midY - (fbox.y + fbox.height * 0.75)) < 8, `${midY} vs ${fbox.y + fbox.height * 0.75}`);
  await p.mouse.move(fbox.x + fbox.width / 2, fbox.y + fbox.height - 6, { steps: 4 }); await sleep(80);
  check('filter slider down = low-pass', (await L(() => window.lewloops.engine.fxLive.filter)) < -0.9);
  check('handle at the bottom', (await thumbY()) > fbox.y + fbox.height - 24, String(await thumbY()));
  check('slider shows Low', /Low/.test(await p.textContent('.fader[data-fx=filter] .fval')));
  await sleep(250);
  const after = await hiEnergy();   // still held
  check('live filter cuts the highs (heard through the worklet)', after.hi < before.hi * 0.01, `${before.hi.toExponential(2)} -> ${after.hi.toExponential(2)}`);
  await p.mouse.up(); await sleep(350);
  check('let go: it springs back to off', (await L(() => window.lewloops.engine.fxLive.filter)) === 0 && (await p.textContent('.fader[data-fx=filter] .fval')) === 'Off');
  check('…and the handle is back in the middle', Math.abs((await thumbY()) - restY) < 2);
  // a one-way slider springs back to the bottom
  const sbox = await p.locator('.fader[data-fx=space] .ftrk').boundingBox();
  const sThumb = () => p.locator('.fader[data-fx=space] .fthumb').boundingBox().then((r) => r.y + r.height / 2);
  const sRest = await sThumb();
  await p.mouse.move(sbox.x + sbox.width / 2, sbox.y + 20); await p.mouse.down(); await sleep(80);
  const sTop = await sThumb();
  check('Space handle jumps up to the finger', sTop < sRest - sbox.height * 0.6, `${sRest} -> ${sTop}`);
  await p.mouse.up(); await sleep(350);
  check('Space springs back to off at the bottom', Math.abs((await sThumb()) - sRest) < 2 && (await L(() => window.lewloops.engine.fxLive.space)) === 0);
  const back = await hiEnergy();
  check('filter off: the highs come back', back.hi > before.hi * 0.3, back.hi.toExponential(2));
  check('live moves are not saved into the track', await L(() => !window.lewloops.app.project.patterns.some((x) => x.fx)));

  // ---------- E. Rec FX: moves recorded into the loop ----------
  await L(() => { window.lewloops.engine.setBpm; });
  await p.tap('#fxRec'); await sleep(100);
  check('Rec FX on', await L(() => window.lewloops.app.fxRec) && (await p.textContent('#fxRec')).includes('Finish'));
  const ebox = await p.locator('.fader[data-fx=echo] .ftrk').boundingBox();
  const recStart = await L(() => window.lewloops.engine.position().beat);
  await p.mouse.move(ebox.x + ebox.width / 2, ebox.y + 16); await p.mouse.down();
  await sleep(700);
  await p.mouse.move(ebox.x + ebox.width / 2, ebox.y + ebox.height - 16, { steps: 5 });
  await p.mouse.up();
  // a scratch, too
  const pl = await p.locator('#platter').boundingBox();
  const cx = pl.x + pl.width / 2, cy = pl.y + pl.height / 2, R = pl.width * 0.35;
  await p.mouse.move(cx + R, cy); await p.mouse.down();
  for (let i = 0; i <= 24; i++) { const a = Math.sin(i / 24 * Math.PI * 4) * 1.2; await p.mouse.move(cx + R * Math.cos(a), cy + R * Math.sin(a)); await sleep(16); }
  await p.mouse.up();
  await sleep(200);
  await p.tap('#fxRec'); await sleep(600);
  const rec = await L(() => {
    const { app, engine } = window.lewloops; const pat = app.pattern();
    const nn = (a) => (a ? a.filter((v) => v != null).length : 0);
    return { fxRec: app.fxRec, lanes: pat.fx ? Object.keys(pat.fx) : [], echo: nn(pat.fx?.echo), scr: nn(pat.fx?.scratch), len: pat.fx?.echo?.length, beats: pat.bars * 4, live: engine.fxLive.echo, maxEcho: Math.max(...(pat.fx?.echo || [0]).filter((v) => v != null)), undo: app.undo.length };
  });
  check('Rec FX finished', !rec.fxRec);
  check('echo move recorded into the pattern', rec.lanes.includes('echo') && rec.echo > 20 && rec.maxEcho > 0.9, JSON.stringify(rec));
  check('scratch recorded', rec.lanes.includes('scratch') && rec.scr > 5, String(rec.scr));
  check('lane length = beats × 48', rec.len === rec.beats * 48);
  check('the echo slider sprang back to off', rec.live === 0);
  check('only the held part was recorded (not the whole take)', rec.echo < rec.len, `${rec.echo} of ${rec.len}`);
  check('timeline shows an FX moves row', await L(() => window.lewloops.tl.fxRow));
  check('"FX moves" button shown on the DJ bar', await L(() => !document.getElementById('fxClear').hidden));
  // playback: the echo slider moves by itself through the recorded bit
  let sawAuto = false;
  for (let i = 0; i < 120 && !sawAuto; i++) { sawAuto = await L(() => document.querySelector('.fader[data-fx=echo]').classList.contains('auto')); await sleep(50); }
  check('recorded moves play back: echo slider moves on its own', sawAuto);
  // saved?
  await sleep(600);
  await p.reload(); await sleep(1800);
  check('recorded FX survive a reload', await L(() => { const pat = window.lewloops.app.pattern(); return !!(pat.fx && pat.fx.echo && pat.fx.scratch); }));
  check('reopens on the DJ tab', await L(() => !document.getElementById('dj').hidden));

  // ---------- F. export includes recorded FX; stereo ----------
  const exportStats = () => L(async () => {
    const { app, renderMix } = window.lewloops;
    const m = renderMix(app.project, 'loop', app.getSound, 44100);
    let diff = 0, e = 0; for (let i = 0; i < m.L.length; i++) { diff += Math.abs(m.L[i] - m.R[i]); e += Math.abs(m.L[i]); }
    return { diff, e, n: m.L.length, seconds: m.seconds };
  });
  const withFx = await exportStats();
  check('export with recorded echo is stereo (ping-pong)', withFx.diff > 1, JSON.stringify(withFx));
  const exportedFile = await L(async () => {
    document.getElementById('menuBtn').click(); await new Promise((r) => setTimeout(r, 300));
    document.getElementById('mExport').click(); await new Promise((r) => setTimeout(r, 200));
    document.getElementById('exGo').click(); await new Promise((r) => setTimeout(r, 1500));
    const r = window.__lastExport; const buf = await r.blob.arrayBuffer(); const v = new DataView(buf);
    let lr = 0; for (let o = 44; o < buf.byteLength; o += 4) lr += Math.abs(v.getInt16(o, true) - v.getInt16(o + 2, true));
    return { ch: v.getUint16(22, true), sr: v.getUint32(24, true), lr, bytes: buf.byteLength };
  });
  check('WAV file has different left and right', exportedFile.ch === 2 && exportedFile.sr === 44100 && exportedFile.lr > 1000, JSON.stringify(exportedFile));
  fs.writeFileSync(OUT + 'export-fx.wav', Buffer.from(await L(async () => { const b = await window.__lastExport.blob.arrayBuffer(); return Array.from(new Uint8Array(b)); })));
  await p.keyboard.press('Escape');
  // clear the FX via the sheet, export goes back to dry mono
  await L(() => window.lewloops.app.openFx()); await sleep(150);
  await p.tap('#fxAll'); await sleep(150);
  const dry = await exportStats();
  check('Clear all FX moves', await L(() => !window.lewloops.app.project.patterns.some((x) => x.fx && x.fx.echo)) && dry.diff === 0, JSON.stringify(dry));
  await p.tap('#undoBtn'); await sleep(100);
  check('Undo brings the FX back', await L(() => !!window.lewloops.app.pattern().fx?.echo));

  // ---------- G. bars repeat recorded FX too ----------
  const lanesBefore = await L(() => { const a = window.lewloops.app.pattern().fx.echo; return { n: a.length, s: JSON.stringify(a) }; });
  await L(() => window.lewloops.setBars(window.lewloops.app.pattern().bars * 2)); await sleep(100);
  const lanesAfter = await L(() => { const a = window.lewloops.app.pattern().fx.echo; return { n: a.length, first: JSON.stringify(a.slice(0, a.length / 2)), second: JSON.stringify(a.slice(a.length / 2)) }; });
  check('doubling the bars repeats the FX moves', lanesAfter.n === lanesBefore.n * 2 && lanesAfter.first === lanesBefore.s && lanesAfter.second === lanesBefore.s);
  await p.tap('#undoBtn');

  // ---------- H. pitch ----------
  await L(() => {
    const { engine } = window.lewloops; window.__rates = [];
    const orig = engine.trigger.bind(engine);
    engine.trigger = (s, when, vel, layer, rate) => { window.__rates.push({ layer: !!layer, rate: rate ?? 1 }); return orig(s, when, vel, layer, rate); };
  });
  if (!(await L(() => window.lewloops.engine.playing))) await p.tap('#playBtn');
  const pbox = await p.locator('.fader[data-fx=pitch] .ftrk').boundingBox();
  await p.mouse.move(pbox.x + pbox.width / 2, pbox.y + 4); await p.mouse.down(); await sleep(100);
  check('pitch slider held at the top = +12', (await p.textContent('.fader[data-fx=pitch] .fval')) === '+12');
  await L(() => { window.__rates = []; }); await sleep(700);
  const rates = await L(() => window.__rates.filter((r) => r.layer).map((r) => r.rate));
  check('pitch +12: loop hits play an octave up', rates.length > 2 && rates.every((r) => Math.abs(r - 2) < 1e-9), JSON.stringify(rates.slice(0, 5)));
  await p.mouse.up(); await sleep(350);
  check('pitch springs back to 0', (await p.textContent('.fader[data-fx=pitch] .fval')) === '0' && await L(() => Object.values(window.lewloops.engine.fxLive).every((v) => v === 0)));
  await p.tap('#stopBtn');
  await p.screenshot({ path: OUT + 'v4-dj.png' });

  // ---------- I. take flow from the DJ tab jumps back to the pads ----------
  await openMenu(); await p.tap('#mNew'); await sleep(300);
  await p.tap('[data-bank=dj]'); await sleep(100);
  await p.tap('#takeBtn'); await sleep(100);
  check('Record Loop from the DJ tab shows the pads', await L(() => !document.getElementById('pads').hidden && document.getElementById('dj').hidden));
  await p.tap('#takeX');

  // ---------- J. Rec FX as the very first tap of a session waits for the effects to load ----------
  {
    const c2 = await b.newContext({ ...devices['iPhone 13'] });
    const q = await c2.newPage();
    await q.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
    q.on('pageerror', (e) => errs.push(e.message));
    await q.goto(URL); await sleep(1800);
    await q.tap('[data-bank=dj]'); await q.tap('#fxRec'); await sleep(1500);
    check('Rec FX as the first tap: starts once the effects load', await q.evaluate(() => window.lewloops.app.fxRec && window.lewloops.engine.playing));
    await q.tap('#fxRec'); await sleep(600);
    check('…and finishing with no moves records nothing', await q.evaluate(() => !window.lewloops.app.fxRec && !window.lewloops.app.pattern().fx && window.lewloops.app.undo.length === 0));
    await c2.close();
  }

  check('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
