// v2 interaction tests: pads record at the playhead, the timeline only selects.
// NODE_PATH=$(npm root -g) node tests/v2.js http://localhost:8080/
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
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL); await sleep(2000);
  const L = (fn, arg) => p.evaluate(fn, arg);
  const count = () => L(() => window.lewloops.app.project.patterns.reduce((n, pt) => n + pt.events.length, 0));

  // 1. stopped: pads only preview
  const c0 = await count();
  await p.tap('.pad[data-sound="dr.clap"]');
  check('pad tap while stopped adds nothing', (await count()) === c0);
  check('stopped hint shown', /Press Play/.test(await p.textContent('#toast')));

  // 2. playing: pad taps go in at the playhead
  await p.tap('#playBtn'); await sleep(500);
  check('Rec button armed + live while playing', await L(() => document.getElementById('recBtn').className.includes('on live')));
  const taps = [];
  for (let i = 0; i < 4; i++) {
    const pos = await L(() => window.lewloops.engine.position().beat);
    await p.tap('.pad[data-sound="dr.clap"]');
    taps.push(pos);
    await sleep(380);
  }
  const claps = await L(() => { const a = window.lewloops.app; const l = a.project.layers.find((x) => x.sound === 'dr.clap'); return a.project.patterns.flatMap((pt) => pt.events.filter((e) => e.layer === l.id).map((e) => e.t)); });
  check('4 pad taps -> 4 clap events', claps.length === 4, JSON.stringify(claps.map((t) => +t.toFixed(3))));
  const near = claps.every((t, i) => Math.abs(t - taps[i]) < 0.35 || Math.abs(t - taps[i]) > 7.6);
  check('each clap lands where the playhead was', near, 'playhead at taps ' + JSON.stringify(taps.map((t) => +t.toFixed(3))));
  check('off-grid by default (snap off)', claps.some((t) => Math.abs(t * 4 - Math.round(t * 4)) > 1e-3));

  // 3. undo removes the last recorded hit
  await p.tap('#undoBtn');
  check('undo removes last tap', (await count()) === c0 + 3);
  await p.tap('#redoBtn');

  // 4. same sound, same spot, next loop pass -> no stacked duplicate
  const dup = await L(() => {
    const { app, engine, recordHit } = window.lewloops;
    const { plan } = { plan: null };
    const total = 8; // pattern A is 2 bars
    const before = app.pattern().events.length;
    const orig = engine.tapTime.bind(engine);
    const tNow = engine.ctx.currentTime;
    const abs = engine.absAt(tNow);
    engine.tapTime = () => engine.timeAt(Math.floor(abs / total) * total + 2.3);
    const r1 = recordHit('fx.coin', {});
    engine.tapTime = () => engine.timeAt((Math.floor(abs / total) + 1) * total + 2.31);
    const r2 = recordHit('fx.coin', {});
    engine.tapTime = orig;
    return { r1, r2, added: app.pattern().events.length - before };
  });
  check('re-tap on next pass does not stack', dup.r1 === true && dup.r2 === false && dup.added === 1, JSON.stringify(dup));

  // 5. Jam mode: Rec off -> pads don't record
  await p.tap('#recBtn');
  const c1 = await count();
  await p.tap('.pad[data-sound="dr.kick"]'); await sleep(200); await p.tap('.pad[data-sound="dr.kick"]');
  check('Jam mode records nothing', (await count()) === c1);
  check('Rec label shows Jam', (await p.textContent('#recLbl')) === 'Jam');
  await p.tap('#recBtn');
  await p.tap('#stopBtn');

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
