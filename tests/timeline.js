// Timeline interaction: taps only select (cycling through stacked blocks), drags move, nothing is ever added.
// NODE_PATH=$(npm root -g) node tests/timeline.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const OUT = process.env.OUT || 'test-output/';
fs.mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] || 'http://localhost:8080/';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'PASS' : 'FAIL', name, extra); if (!ok) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'], permissions: ['microphone'], acceptDownloads: true });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL); await sleep(2000);
  const L = (fn, arg) => p.evaluate(fn, arg);
  // v4 opens on a blank track: load the demo beat to have blocks to tap
  await p.tap('#menuBtn'); await p.waitForSelector('#mDemo'); await p.tap('#mDemo'); await sleep(400);
  const count = () => L(() => window.lewloops.app.project.patterns.reduce((n, pt) => n + pt.events.length, 0));

  // 6. tapping the timeline never adds: 40 taps all over it
  const box = await p.locator('#tls').boundingBox();
  const c2 = await count();
  for (let i = 0; i < 40; i++) {
    const x = box.x + 100 + ((i * 37) % (box.width - 110)), y = box.y + 30 + ((i * 53) % (box.height - 90)); // stay above the floating edit bar
    await p.mouse.click(x, y); await sleep(15);
  }
  check('40 timeline taps add nothing', (await count()) === c2, `${c2} -> ${await count()}`);

  // 7. tapping a block selects it
  await L(() => { window.lewloops.tl.sc.scrollTop = 0; window.lewloops.app.select(null); });
  const kick = await L(() => { const { app, tl } = window.lewloops; const l = app.project.layers.findIndex((x) => x.sound === 'dr.kick'); const ev = app.pattern().events.find((e) => e.layer === app.project.layers[l].id); return { x: tl.beatToX(ev.t) + 10, y: 24 + l * 46 + 23, id: ev.id }; });
  await p.mouse.click(box.x + kick.x, box.y + kick.y);
  check('tap on block selects it', await L((id) => window.lewloops.app.selected?.id === id, kick.id));
  check('selection bar visible', await p.isVisible('#selBar'));

  // 8. stacked blocks: tap cycles, delete removes one
  const st = await L(() => {
    const { app, tl } = window.lewloops; const l = app.project.layers.find((x) => x.sound === 'dr.snare');
    const pat = app.pattern(); const a = { id: 'stackA', layer: l.id, t: 5.5, vel: 1 }, b2 = { id: 'stackB', layer: l.id, t: 5.5, vel: 1 };
    pat.events.push(a, b2); app.select(null); tl.dirty = true;
    const row = app.project.layers.indexOf(l);
    return { x: tl.beatToX(5.5) + 6, y: 24 + row * 46 + 23 };
  });
  await p.mouse.click(box.x + st.x, box.y + st.y);
  const s1 = await L(() => window.lewloops.app.selected?.id);
  await sleep(120);
  await p.mouse.click(box.x + st.x, box.y + st.y);
  const s2 = await L(() => window.lewloops.app.selected?.id);
  check('stacked: second tap picks the other block', s1 && s2 && s1 !== s2 && [s1, s2].every((x) => x.startsWith('stack')), `${s1} -> ${s2}`);
  const c3 = await count();
  await p.tap('#selDel');
  check('delete removes exactly one', (await count()) === c3 - 1);

  // 9. drag moves a block, adds nothing
  const dr = await L(() => { const { app, tl } = window.lewloops; const ev = app.pattern().events.find((e) => e.id === 'stackA' || e.id === 'stackB'); const row = app.project.layers.findIndex((l) => l.id === ev.layer); return { x: tl.beatToX(ev.t) + 6, y: 24 + row * 46 + 23, id: ev.id, t: ev.t, pxb: tl.pxb }; });
  const c4 = await count();
  await p.mouse.move(box.x + dr.x, box.y + dr.y); await p.mouse.down();
  await p.mouse.move(box.x + dr.x + dr.pxb * 0.9, box.y + dr.y, { steps: 8 }); await p.mouse.up();
  const moved = await L((id) => window.lewloops.app.pattern().events.find((e) => e.id === id).t, dr.id);
  check('drag moves block', Math.abs(moved - (dr.t + 0.9)) < 0.1 && (await count()) === c4, `${dr.t} -> ${moved.toFixed(3)}`);

  // 10. persists across reload
  await sleep(700);
  const before = await L(() => JSON.stringify(window.lewloops.app.project.patterns));
  await p.reload(); await sleep(1500);
  check('reopen keeps recorded hits', before === (await L(() => JSON.stringify(window.lewloops.app.project.patterns))));

  // 11. icon wiring
  const icons = await L(() => [...document.querySelectorAll('link[rel*=icon]')].map((l) => l.getAttribute('href')));
  check('icon links', icons.some((h) => h.startsWith('icons/apple-touch-icon.png')), JSON.stringify(icons));
  await p.screenshot({ path: OUT + 'v2-main.png' });
  check('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
