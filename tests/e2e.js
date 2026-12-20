const { chromium, devices } = require('playwright');
const fs = require('fs');
const OUT = (process.env.OUT || 'test-output/');
fs.mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] || 'http://localhost:8080/';
const log = (...a) => console.log('•', ...a);
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'], permissions: ['microphone'], acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await p.goto(URL);
  await p.waitForTimeout(2000);

  // 1. Record a mic sample
  await p.tap('#banks [data-bank=mine]');
  await p.tap('.pad[data-tool=rec]');
  await p.tap('#rcStart');
  await p.waitForSelector('#rcStop');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: OUT + 'recording.png' });
  await p.tap('#rcStop');
  await p.waitForSelector('#trim');
  await p.screenshot({ path: OUT + 'trim.png' });
  // drag the start handle in a bit
  const box = await p.locator('#trim').boundingBox();
  await p.mouse.move(box.x + 3, box.y + box.height / 2); await p.mouse.down();
  await p.mouse.move(box.x + box.width * 0.1, box.y + box.height / 2, { steps: 5 }); await p.mouse.up();
  await p.tap('#tmPlay');
  await p.fill('#tmName', 'Lewis beatbox');
  await p.tap('#tmPlace');
  await p.waitForTimeout(300);
  let st = await p.evaluate(() => { const a = window.lewloops.app; return { samples: a.samples.size, layers: a.project.layers.map((l) => l.sound), sel: a.selected && a.selected.t }; });
  log('after mic save+place:', JSON.stringify(st));

  // 2. drag it off-grid: find its block and drag right by an odd amount
  const tl = await p.locator('#tls').boundingBox();
  const geo = await p.evaluate(() => { const { app, tl } = window.lewloops; const i = app.project.layers.findIndex((l) => l.sound.startsWith('mic:')); return { y: 24 + i * 46 + 23 - tl.sc.scrollTop, x: tl.beatToX(app.selected.t), pxb: tl.pxb, rowIdx: i }; });
  if (geo.y > tl.height - 10) { await p.evaluate((i) => { window.lewloops.tl.sc.scrollTop = i * 46; }, geo.rowIdx); }
  const geo2 = await p.evaluate(() => { const { app, tl } = window.lewloops; const i = app.project.layers.findIndex((l) => l.sound.startsWith('mic:')); return { y: 24 + i * 46 + 23 - tl.sc.scrollTop, x: tl.beatToX(app.selected.t), pxb: tl.pxb }; });
  await p.mouse.move(tl.x + geo2.x + 8, tl.y + geo2.y); await p.mouse.down();
  await p.mouse.move(tl.x + geo2.x + 8 + geo2.pxb * 1.37, tl.y + geo2.y, { steps: 8 }); await p.mouse.up();
  st = await p.evaluate(() => { const a = window.lewloops.app; const l = a.project.layers.find((l) => l.sound.startsWith('mic:')); return a.pattern().events.filter((e) => e.layer === l.id).map((e) => e.t); });
  log('mic event beat after drag (snap off):', st, 'on 1/16 grid?', st.map((t) => Math.abs(t * 4 - Math.round(t * 4)) < 1e-6));

  // 3. tap-to-place on the kick row off grid
  await p.evaluate(() => { window.lewloops.tl.sc.scrollTop = 0; });
  const before = await p.evaluate(() => window.lewloops.app.pattern().events.length);
  await p.tap('#selClose');
  const kx = await p.evaluate(() => window.lewloops.tl.beatToX(3.3));
  await p.mouse.click(tl.x + kx, tl.y + 24 + 23);
  const after = await p.evaluate(() => { const a = window.lewloops.app; const e = a.pattern().events[a.pattern().events.length - 1]; return [a.pattern().events.length, e.t.toFixed(3), a.project.layers.find((l) => l.id === e.layer).sound]; });
  log('tap place on kick row:', before, '->', JSON.stringify(after));

  // 4. undo / redo
  await p.tap('#undoBtn'); const u = await p.evaluate(() => window.lewloops.app.pattern().events.length);
  await p.tap('#redoBtn'); const r = await p.evaluate(() => window.lewloops.app.pattern().events.length);
  log('undo/redo counts:', u, r);

  // 5. duplicate pattern A -> new pattern in chain
  await p.tap('#patList [data-pat]:first-child'); // A is current: opens sheet
  await p.waitForSelector('#ptDup');
  await p.tap('#ptDup');
  st = await p.evaluate(() => { const pr = window.lewloops.app.project; const n = Object.fromEntries(pr.patterns.map((x) => [x.id, x.name])); return { pats: pr.patterns.map((x) => x.name + ':' + x.events.length), song: pr.song.map((i) => n[i]).join(' ') }; });
  log('after duplicate:', JSON.stringify(st));

  // 6. Song mode + clock accuracy check + loop off ends
  await p.tap('#modeSong');
  await p.screenshot({ path: OUT + 'song.png' });
  await p.evaluate(() => {
    const { engine } = window.lewloops; window.__trig = [];
    const orig = engine.trigger.bind(engine);
    engine.trigger = (s, when, vel, layer) => { if (layer) window.__trig.push({ s, when }); return orig(s, when, vel, layer); };
  });
  await p.tap('#loopBtn');  // loop off
  await p.evaluate(() => { window.lewloops.app.project.bpm = 180; });
  await p.tap('#playBtn');
  const total = await p.evaluate(() => { const { plan } = window; const a = window.lewloops.app; return a.project.song.length * 8 * 60 / 180; });
  log('song length (s):', total.toFixed(2));
  await p.waitForTimeout(1500);
  await p.screenshot({ path: OUT + 'playing.png' });
  await p.waitForTimeout(total * 1000);
  st = await p.evaluate(() => {
    const { engine, app } = window.lewloops; const t = window.__trig;
    const t0 = engine.t0; const spb = 60 / app.project.bpm;
    // every trigger time should be t0 + abs*spb for some event: check kicks
    const errs = t.map((x) => { const beats = (x.when - t0) / spb; return beats; });
    return { playing: engine.playing, n: t.length, lastBeat: Math.max(...errs).toFixed(4), firstFew: errs.slice(0, 6).map((v) => v.toFixed(4)) };
  });
  log('loop-off song playback finished:', JSON.stringify(st));

  // 7. reopen after refresh
  await p.waitForTimeout(600);
  const snapBefore = await p.evaluate(() => JSON.stringify(window.lewloops.app.project));
  await p.reload(); await p.waitForTimeout(1500);
  const snapAfter = await p.evaluate(() => JSON.stringify(window.lewloops.app.project));
  const sAfter = await p.evaluate(() => [...window.lewloops.app.samples.values()].map((s) => s.name + ':' + s.data.length));
  const A = JSON.parse(snapBefore), B = JSON.parse(snapAfter);
  log('reopen: same patterns/events?', JSON.stringify(A.patterns) === JSON.stringify(B.patterns), 'loop', B.loop, 'mode', B.mode, 'samples', sAfter);
  await p.screenshot({ path: OUT + 'reopened.png' });

  // 8. Export full song WAV
  await p.tap('#menuBtn'); await p.waitForSelector('#mExport'); await p.tap('#mExport');
  await p.waitForSelector('#exGo');
  await p.fill('#exName', 'Lewis Xmas Beat');
  await p.tap('[data-range=song]');
  await p.tap('#exGo');
  await p.waitForSelector('#exOut:not([hidden])');
  await p.screenshot({ path: OUT + 'export.png' });
  const info = await p.textContent('#exInfo');
  const shareVisible = await p.isVisible('#exShare');
  log('export info:', info, '| share button visible:', shareVisible);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.tap('#exSave')]);
  await dl.saveAs(OUT + 'export-song.wav');
  log('downloaded as', dl.suggestedFilename());
  // loop export too
  await p.tap('[data-range=loop]'); await p.tap('#exGo'); await p.waitForSelector('#exOut:not([hidden])');
  const [dl2] = await Promise.all([p.waitForEvent('download'), p.tap('#exSave')]);
  await dl2.saveAs(OUT + 'export-loop.wav');
  // export-mute check: mic layer times
  const micInfo = await p.evaluate(() => { const a = window.lewloops.app, pr = a.project; const l = pr.layers.find((l) => l.sound.startsWith('mic:')); const out = []; const { plan } = {}; return { bpm: pr.bpm, layer: l.id }; });
  fs.writeFileSync(OUT + 'project.json', await p.evaluate(() => JSON.stringify(window.lewloops.app.project)));
  console.log(errs.join('\n') || 'no page errors');
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
