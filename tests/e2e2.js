const { chromium, devices } = require('playwright');
const OUT = (process.env.OUT || 'test-output/');
const URL = process.argv[2] || 'http://localhost:8080/';
const log = (...a) => console.log('•', ...a);
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  // ---- A: same storage as e2e run (new context = fresh storage, so build state here)
  const ctx = await b.newContext({ ...devices['iPhone 13'], permissions: [] });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  // Simulate the user denying the microphone prompt
  await p.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await p.goto(URL); await p.waitForTimeout(1800);
  await p.tap('#banks [data-bank=mine]');
  await p.tap('.pad[data-tool=rec]');
  await p.tap('#rcStart');
  await p.waitForSelector('.warn');
  log('denied message:', (await p.textContent('.warn')).slice(0, 80) + '…', '| import visible:', await p.isVisible('#rcImport'));
  await p.screenshot({ path: OUT + 'denied.png' });
  // import an audio file instead
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.tap('#rcImport')]);
  await fc.setFiles(OUT + 'export-loop.wav');
  await p.waitForSelector('#trim');
  await p.fill('#tmName', 'Imported loop');
  await p.tap('#tmPad');
  await p.waitForTimeout(300);
  log('after import, Mine pads:', await p.$$eval('.pad[data-sound]', (els) => els.map((e) => e.getAttribute('aria-label'))));
  // rest of the app still usable after denial: play/stop + pad tap
  await p.tap('#playBtn'); await p.waitForTimeout(600);
  log('playing after denial:', await p.evaluate(() => window.lewloops.engine.playing));
  await p.tap('#stopBtn');

  // tap-to-place in a gap (tail region) and undo/redo
  await p.tap('#banks [data-bank=drums]');
  const tl = await p.locator('#tls').boundingBox();
  const n0 = await p.evaluate(() => window.lewloops.app.pattern().events.length);
  const kx = await p.evaluate(() => window.lewloops.tl.beatToX(3.55));
  await p.mouse.click(tl.x + kx, tl.y + 24 + 23);
  const last = await p.evaluate(() => { const a = window.lewloops.app, ev = a.pattern().events.at(-1); return [a.pattern().events.length, +ev.t.toFixed(4), a.project.layers.find((l) => l.id === ev.layer).sound]; });
  log('tap-place in kick tail:', n0, '->', JSON.stringify(last));
  await p.tap('#undoBtn'); const u = await p.evaluate(() => window.lewloops.app.pattern().events.length);
  await p.tap('#redoBtn'); const r = await p.evaluate(() => window.lewloops.app.pattern().events.length);
  log('undo/redo:', u, r);
  // Snap on: placement lands on grid
  await p.tap('#snapBtn');
  const sx = await p.evaluate(() => window.lewloops.tl.beatToX(6.1));
  await p.mouse.click(tl.x + sx, tl.y + 24 + 46 + 23);
  log('snap placement t:', await p.evaluate(() => window.lewloops.app.pattern().events.at(-1).t));
  await p.tap('#snapBtn');

  // live record pad taps while playing
  await p.tap('#recBtn'); await p.waitForTimeout(400);
  for (let i = 0; i < 3; i++) { await p.tap('.pad[data-sound="dr.clap"]'); await p.waitForTimeout(333); }
  await p.tap('#recBtn'); await p.tap('#stopBtn');
  log('live-recorded claps:', await p.evaluate(() => { const a = window.lewloops.app; const l = a.project.layers.find((l) => l.sound === 'dr.clap'); return a.project.patterns.flatMap((pt) => pt.events.filter((e) => e.layer === l.id).map((e) => pt.name + '@' + e.t.toFixed(3))); }));

  // mix checks: mute excluded, seamless loop, limiter amount
  const res = await p.evaluate(() => {
    const { app, renderMix } = window.lewloops;
    const pr = JSON.parse(JSON.stringify(app.project));
    const full = renderMix(pr, 'loop', app.getSound).data;
    const clapL = pr.layers.find((l) => l.sound === 'dr.clap');
    clapL.mute = true;
    const muted = renderMix(pr, 'loop', app.getSound).data;
    let diff = 0; for (let i = 0; i < full.length; i++) diff = Math.max(diff, Math.abs(full[i] - muted[i]));
    // where do they differ first?
    let first = -1; for (let i = 0; i < full.length; i++) if (Math.abs(full[i] - muted[i]) > 1e-3) { first = i; break; }
    let over = 0; for (const v of full) if (Math.abs(v) > 0.89) over++;
    const pt = app.pattern(); const evs = pt.events.filter((e) => e.layer === clapL.id).map((e) => e.t).sort((a, b) => a - b);
    return { maxDiff: diff.toFixed(3), firstDiffSec: (first / 44100).toFixed(4), expectedSec: (evs[0] * 60 / pr.bpm).toFixed(4), overLimitPct: (over / full.length * 100).toFixed(2), len: full.length };
  });
  log('mute/timing check:', JSON.stringify(res));
  console.log(errs.join('\n') || 'no page errors');
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
