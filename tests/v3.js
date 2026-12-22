// v3: the first loop sets the tempo (Record Loop -> hits -> Close Loop), then Add Layer / Finish Layer.
// NODE_PATH=$(npm root -g) node tests/v3.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const OUT = process.env.OUT || 'test-output/';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] || 'http://localhost:8080/';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'PASS' : 'FAIL', name, extra); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL); await sleep(2000);
  const L = (fn, arg) => p.evaluate(fn, arg);
  const label = () => p.textContent('#takeLbl');
  const pad = (s) => p.tap(`.pad[data-sound="${s}"]`);
  const newTrack = async () => { await p.tap('#menuBtn'); await p.waitForSelector('#mNew'); await p.tap('#mNew'); await sleep(300); };

  // log every scheduled (layer) trigger
  const hook = () => L(() => {
    const { engine } = window.lewloops; window.__trig = [];
    if (!engine.__hooked) {
      const orig = engine.trigger.bind(engine);
      engine.trigger = (s, when, vel, layer) => { window.__trig.push({ s, when, layer: !!layer, now: engine.ctx.currentTime }); return orig(s, when, vel, layer); };
      engine.__hooked = true;
    }
  });

  // ---------- A. exact first loop: 2 bars at 100 BPM, off-grid hits kept ----------
  await newTrack();
  check('blank track shows Record Loop', (await label()) === 'Record Loop');
  await p.tap('#takeBtn');
  check('armed: waiting for first hit', (await label()) === 'Hit a pad…');
  check('nothing playing while waiting', !(await L(() => window.lewloops.engine.playing)));
  const plan = [['dr.kick', 0], ['dr.hat', 0.97], ['dr.snare', 2], ['dr.kick', 2.5], ['dr.kick', 4], ['dr.hat', 5.13], ['dr.snare', 6]];
  for (const [s] of plan) { await pad(s); await sleep(60); }
  check('first hit started the take: Close Loop shown', (await label()) === 'Close Loop');
  await hook();
  // Make the take's timing exactly "human perfect" at 100 BPM (0.6 s a beat), ending right now.
  const tc = await L((pl) => {
    const { app, engine } = window.lewloops; const t = app.take;
    const now = engine.audibleTime(); t.t0 = now - 4.8;
    t.hits.forEach((h, i) => { h.time = t.t0 + pl[i][1] * 0.6; });
    engine.__closeAt = now;
    const orig = engine.tapTime.bind(engine);
    engine.tapTime = (e) => { const v = engine.__closeAt; engine.tapTime = orig; return v; };
    return now;
  }, plan);
  await p.tap('#takeBtn'); // Close Loop
  const st = await L(() => { const { app, engine } = window.lewloops; const pat = app.pattern(); return { bpm: app.project.bpm, bars: pat.bars, t0: engine.t0, playing: engine.playing, ev: pat.events.map((e) => ({ s: app.project.layers.find((l) => l.id === e.layer).sound, t: e.t })).sort((a, b) => a.t - b.t), take: app.take }; });
  check('BPM from 2 bars over 4.8 s = 100', near(st.bpm, 100, 1e-6), String(st.bpm));
  check('loop length 2 bars', st.bars === 2);
  check('every hit kept at its played position (no snapping)', st.ev.length === plan.length && plan.every(([s, beat]) => st.ev.some((e) => e.s === s && near(e.t, beat, 1e-6))), JSON.stringify(st.ev.map((e) => +e.t.toFixed(4))));
  check('first hit is beat 1', near(st.ev[0].t, 0) && st.ev[0].s === 'dr.kick');
  check('playback anchored at the Close Loop tap', st.playing && near(st.t0, tc, 1e-9));
  check('button now Add Layer', (await label()) === 'Add Layer');
  await sleep(5200);
  const k = await L((tc) => window.__trig.filter((x) => x.s === 'dr.kick' && x.layer).map((x) => +(x.when - tc).toFixed(4)), tc);
  check('repeat: first hit lands on the new 1, then every 4.8 s', k[0] === 0 && k.includes(1.5) && k.includes(2.4) && k.includes(4.8), JSON.stringify(k));

  // ---------- B. Add Layer: no restart, no length/BPM change, heard live, saved on Finish ----------
  const before = await L(() => { const { app, engine } = window.lewloops; return { t0: engine.t0, abs: engine.absStart, bpm: engine.bpm, pbpm: app.project.bpm, bars: app.pattern().bars, n: app.pattern().events.length }; });
  await p.tap('#takeBtn'); // Add Layer
  check('layer take running: Finish Layer shown', (await label()) === 'Finish Layer');
  await hook();
  const tapPos = [];
  for (let i = 0; i < 3; i++) {
    tapPos.push(await L(() => window.lewloops.engine.position().beat));
    await pad('dr.clap'); await sleep(450);
  }
  const mid = await L(() => { const { app, engine } = window.lewloops; return { pending: app.take.hits.length, n: app.pattern().events.length, heard: window.__trig.filter((x) => x.s === 'dr.clap' && !x.layer).length, playing: engine.playing, pos: engine.position().beat }; });
  check('new hits heard as tapped', mid.heard === 3);
  check('held back until Finish (not in the loop yet)', mid.pending === 3 && mid.n === before.n);
  // finish somewhere that is not beat 1
  check('finishing off beat 1', mid.pos > 0.3, 'at beat ' + mid.pos.toFixed(2));
  await p.tap('#takeBtn'); // Finish Layer
  const after = await L(() => { const { app, engine } = window.lewloops; const l = app.project.layers.find((x) => x.sound === 'dr.clap'); return { t0: engine.t0, abs: engine.absStart, bpm: engine.bpm, pbpm: app.project.bpm, bars: app.pattern().bars, n: app.pattern().events.length, claps: app.pattern().events.filter((e) => e.layer === l.id).map((e) => e.t), playing: engine.playing }; });
  check('playback never restarted', after.playing && after.t0 === before.t0 && after.abs === before.abs);
  check('loop length and BPM unchanged', after.bars === before.bars && after.pbpm === before.pbpm && after.bpm === before.bpm);
  check('3 claps saved where they were played', after.claps.length === 3 && after.claps.every((t, i) => Math.abs(t - tapPos[i]) < 0.3), JSON.stringify({ saved: after.claps.map((t) => +t.toFixed(3)), playhead: tapPos.map((t) => +t.toFixed(3)) }));
  await sleep(5000);
  const sched = await L(() => window.__trig.filter((x) => x.s === 'dr.clap' && x.layer).length);
  check('claps join in on the next pass', sched >= 3, `${sched} scheduled`);

  // ---------- C. undo removes the whole layer in one step ----------
  await p.tap('#undoBtn');
  check('undo removes the layer', (await L(() => { const { app } = window.lewloops; const l = app.project.layers.find((x) => x.sound === 'dr.clap'); return l ? app.pattern().events.filter((e) => e.layer === l.id).length : 0; })) === 0);
  await p.tap('#redoBtn');

  // ---------- D. discard a layer take: nothing saved, empty new layer removed ----------
  await p.tap('#banks [data-bank=fx]');
  await p.tap('#takeBtn'); await pad('fx.coin'); await sleep(200);
  check('new sound gets a row while recording', await L(() => window.lewloops.app.project.layers.some((l) => l.sound === 'fx.coin')));
  await p.tap('#takeX');
  check('discard: no coin events, row removed', await L(() => !window.lewloops.app.project.layers.some((l) => l.sound === 'fx.coin')));
  check('discard kept playing', await L(() => window.lewloops.engine.playing));

  // ---------- E. Stop during a layer keeps the hits ----------
  await p.tap('#takeBtn'); await pad('fx.boing'); await sleep(150);
  await p.tap('#stopBtn');
  check('Stop during a layer saves it', await L(() => { const { app } = window.lewloops; const l = app.project.layers.find((x) => x.sound === 'fx.boing'); return !!l && app.pattern().events.some((e) => e.layer === l.id) && !app.take; }));

  // ---------- F. persistence ----------
  await sleep(700);
  const saved = await L(() => JSON.stringify({ bpm: window.lewloops.app.project.bpm, pats: window.lewloops.app.project.patterns }));
  await p.reload(); await sleep(1500);
  check('reopen keeps exact BPM, length and hits', saved === (await L(() => JSON.stringify({ bpm: window.lewloops.app.project.bpm, pats: window.lewloops.app.project.patterns }))));
  check('reopened track offers Add Layer', (await label()) === 'Add Layer');

  // ---------- G. real taps (no stubs): ~120 BPM ----------
  await newTrack();
  await p.tap('#banks [data-bank=drums]');
  await p.tap('#takeBtn');
  const t0 = Date.now();
  for (let i = 0; i < 8; i++) {
    await pad(i % 2 ? 'dr.hat' : 'dr.kick');
    const next = t0 + (i + 1) * 500; await sleep(Math.max(0, next - Date.now()));
  }
  await p.tap('#takeBtn'); // close on the next 1 (4.0 s after the first hit)
  const real = await L(() => { const { app } = window.lewloops; return { bpm: app.project.bpm, bars: app.pattern().bars, ts: app.pattern().events.map((e) => e.t).sort((a, b) => a - b) }; });
  check('real taps: ~120 BPM, 2 bars', Math.abs(real.bpm - 120) < 4 && real.bars === 2, real.bpm.toFixed(2));
  check('real taps: 8 hits roughly a beat apart', real.ts.length === 8 && real.ts.every((t, i) => Math.abs(t - i) < 0.2), JSON.stringify(real.ts.map((t) => +t.toFixed(3))));

  // ---------- H. Loop Off is separate: closing still works, then it plays once and stops ----------
  await p.tap('#stopBtn');
  await newTrack();
  await p.tap('#loopBtn'); // Loop Off
  await p.tap('#takeBtn');
  const t1 = Date.now();
  for (let i = 0; i < 4; i++) { await pad('dr.kick'); const next = t1 + (i + 1) * 300; await sleep(Math.max(0, next - Date.now())); }
  await p.tap('#takeBtn');
  const lo = await L(() => ({ loop: window.lewloops.app.project.loop, playing: window.lewloops.engine.playing, n: window.lewloops.app.pattern().events.length }));
  check('Loop Off: Close Loop still creates the loop and plays it', !lo.loop && lo.playing && lo.n === 4);
  await sleep(1700);
  check('Loop Off: plays once and stops', !(await L(() => window.lewloops.engine.playing)));
  check('Loop Off: label is Add Layer (loop exists)', (await label()) === 'Add Layer');

  // ---------- I. too-short close is ignored ----------
  await newTrack();
  await p.tap('#takeBtn'); await pad('dr.kick'); await p.tap('#takeBtn');
  check('Close Loop straight after the first hit is ignored', (await label()) === 'Close Loop' && /Keep playing/.test(await p.textContent('#toast')));
  await p.tap('#takeX');
  check('cancelled first take leaves a blank track', (await label()) === 'Record Loop');

  // ---------- J. timeline taps never add ----------
  await p.tap('#menuBtn'); await p.waitForSelector('#mDemo'); await p.tap('#mDemo'); await sleep(300);
  const box = await p.locator('#tls').boundingBox();
  const c0 = await L(() => window.lewloops.app.pattern().events.length);
  for (let i = 0; i < 25; i++) await p.mouse.click(box.x + 100 + ((i * 37) % (box.width - 110)), box.y + 30 + ((i * 53) % (box.height - 90)));
  check('timeline taps add nothing', c0 === (await L(() => window.lewloops.app.pattern().events.length)));

  await p.tap('#takeBtn'); await sleep(900); await p.tap('.pad[data-sound="dr.clap"]'); await sleep(250);
  await p.screenshot({ path: OUT + 'v3-layer.png' });
  await p.tap('#takeBtn');
  check('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
