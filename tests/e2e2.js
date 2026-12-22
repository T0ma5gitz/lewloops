const { chromium, devices } = require('playwright');
const OUT = (process.env.OUT || 'test-output/');
const URL = process.argv[2] || 'http://localhost:8080/';
const log = (...a) => console.log('•', ...a);
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  // ---- A: same storage as e2e run (new context = fresh storage, so build state here)
  const ctx = await b.newContext({ ...devices['iPhone 13'], permissions: [] });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  // Simulate the user denying the microphone prompt
  await p.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await p.goto(URL); await p.waitForTimeout(1800);
  if (await p.$('#splash.wait')) { await p.tap('#splash'); await p.waitForTimeout(1000); } // audio blocked: Tap to start
  await p.tap('#banks [data-bank=mine]');
  await p.tap('[data-tool=rec]');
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

  // v3: Add Layer over the running loop (Snap on -> hits land on the grid)
  await p.tap('#banks [data-bank=drums]');
  await p.tap('#snapBtn');
  await p.tap('#takeBtn'); await p.waitForTimeout(400);   // Add Layer (starts playback from stopped)
  for (let i = 0; i < 3; i++) { await p.tap('.pad[data-sound="dr.clap"]'); await p.waitForTimeout(333); }
  await p.tap('#takeBtn');                                 // Finish Layer
  await p.tap('#stopBtn');
  await p.tap('#snapBtn');
  log('layer claps (snap on):', await p.evaluate(() => { const a = window.lewloops.app; const l = a.project.layers.find((l) => l.sound === 'dr.clap'); return a.project.patterns.flatMap((pt) => pt.events.filter((e) => e.layer === l.id).map((e) => pt.name + '@' + e.t.toFixed(3))); }));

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
