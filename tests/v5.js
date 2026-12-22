// v5 (gold master): anchored tabs, sound types on every tab, every new sound plays, portrait only, less dead space.
// NODE_PATH=$(npm root -g) node tests/v5.js http://localhost:8080/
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
  const errs = [];
  for (const dev of ['iPhone 13', 'iPhone SE', 'iPhone 15 Pro Max']) {
    const ctx = await b.newContext({ ...devices[dev] });
    const p = await ctx.newPage();
    await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
    p.on('pageerror', (e) => errs.push(dev + ': ' + e.message));
    await p.goto(URL); await sleep(1800);
    const L = (fn, arg) => p.evaluate(fn, arg);
    // tabs (and the timeline) must not move whichever tab or sound type is picked
    const geo = () => L(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); return { banks: Math.round(r('banks').top), tl: Math.round(r('tl').height), bottom: Math.round(document.querySelector('.bankpanel').getBoundingClientRect().bottom) }; });
    const g0 = await geo();
    const seen = [];
    for (const bank of ['drums', 'bass', 'keys', 'fx', 'mine', 'dj']) {
      await p.tap(`[data-bank=${bank}]`); await sleep(120);
      seen.push(JSON.stringify(await geo()));
      if (bank !== 'mine' && bank !== 'dj') {
        const insts = await L(() => [...document.querySelectorAll('#insts [data-inst]')].map((x) => x.dataset.inst));
        for (const inst of insts) {
          await L((id) => document.querySelector(`#insts [data-inst="${id}"]`).click(), inst); await sleep(30);
          seen.push(JSON.stringify(await geo()));
        }
      }
    }
    check(`${dev}: tabs and timeline never move across all tabs and sound types`, new Set(seen).size === 1, `${JSON.stringify(g0)} / ${[...new Set(seen)].join(' ')}`);
    const vh = await L(() => innerHeight);
    check(`${dev}: little dead space at the bottom`, vh - g0.bottom <= 8, `${vh - g0.bottom}px`);
    await p.tap('[data-bank=drums]');
    await p.screenshot({ path: `${OUT}v5-${dev.replace(/ /g, '')}.png` });
    // landscape: the app is replaced by a "turn upright" message
    const vp = p.viewportSize();
    await p.setViewportSize({ width: vp.height, height: vp.width }); await sleep(200);
    const land = await L(() => ({ rot: getComputedStyle(document.getElementById('rotate')).display, app: getComputedStyle(document.getElementById('app')).visibility }));
    check(`${dev}: landscape shows "Turn your phone upright"`, land.rot === 'flex' && land.app === 'hidden', JSON.stringify(land));
    if (dev === 'iPhone 13') await p.screenshot({ path: `${OUT}v5-landscape.png` });
    await p.setViewportSize(vp); await sleep(200);
    check(`${dev}: back to portrait, app is back`, (await L(() => getComputedStyle(document.getElementById('rotate')).display)) === 'none');
    await ctx.close();
  }

  // every pad of every sound type renders, plays, and goes into an export
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(URL); await sleep(1800);
  const res = await p.evaluate(async () => {
    const { app, engine, renderMix } = window.lewloops;
    const S = await import('./js/synth.js');
    engine.init();
    const out = { types: 0, pads: 0, missing: [], silent: [] };
    for (const bk of S.BANKS) {
      for (const inst of bk.instruments || []) {
        out.types++;
        for (const id of S.padsFor(bk.id, inst.id)) {
          out.pads++;
          const s = app.getSound(id);
          if (!s) { out.missing.push(id); continue; }
          let pk = 0; for (const v of s.data) pk = Math.max(pk, Math.abs(v));
          if (!(pk > 0.1) || !engine.buffer(id)) out.silent.push(id);
        }
      }
    }
    // a little song with one hit from several new sound types, exported
    const p = app.project, pat = app.pattern();
    const ids = ['dr.808.kick', 'dr.rock.crash', 'dr.perc.congahi', 'dr.chip.snare', 'dr.cyber.metal', 'bs.acid.36', 'bs.wobble.43', 'ky.organ.60', 'ky.choir.64', 'ky.brass.67', 'ky.flute.72', 'ky.guitar.60', 'ky.chip.76', 'ky.synth.69', 'fx.spooky.toll', 'fx.weather.wind', 'fx.cyber.alarm'];
    ids.forEach((id, i) => { const l = { id: 'L' + i, sound: id, vol: 0.8, mute: false }; p.layers.push(l); pat.events.push({ id: 'E' + i, layer: l.id, t: (i * 0.45) % 8, vel: 1 }); });
    const m = renderMix(p, 'loop', app.getSound);
    let pk = 0, nan = false; for (const v of m.L) { if (!Number.isFinite(v)) nan = true; pk = Math.max(pk, Math.abs(v)); }
    out.exportPeak = pk; out.nan = nan; out.secs = m.seconds;
    return out;
  });
  check('sound types: drums 6, bass 8, keys 12, fx 4', res.types === 30, String(res.types));
  check(`all ${res.pads} pads load and make sound`, res.missing.length === 0 && res.silent.length === 0, JSON.stringify({ missing: res.missing, silent: res.silent }));
  check('new sounds export cleanly', !res.nan && res.exportPeak > 0.2 && res.exportPeak <= 1, JSON.stringify(res));
  // tapping a new instrument's pad plays it (and the pads show its name)
  await p.tap('[data-bank=keys]'); await sleep(100);
  await p.evaluate(() => document.querySelector('#insts [data-inst=guitar]').click()); await sleep(200);
  check('Keys > Guitar pads', (await p.evaluate(() => [...document.querySelectorAll('.pad[data-sound]')].map((x) => x.dataset.sound))).every((s) => s.startsWith('ky.guitar.')));
  check('pad label names the instrument', (await p.textContent('.pad[data-sound] .sub')) === 'Guitar');
  await p.tap('.pad[data-sound="ky.guitar.60"]'); await sleep(100);
  check('the pad plays', await p.evaluate(() => window.lewloops.app.lit.has('ky.guitar.60')));
  await p.tap('[data-bank=mine]'); await sleep(100);
  check('Mine: Record and Import sit in the sound-type row', await p.evaluate(() => !!document.querySelector('#insts [data-tool=rec]') && !!document.querySelector('#insts [data-tool=import]')));
  await p.tap('#insts [data-tool=rec]'); await sleep(200);
  check('Record a sound opens the recorder', await p.evaluate(() => !!document.getElementById('rcStart') || !!document.getElementById('rcImport')));
  await ctx.close();

  check('no page errors', errs.length === 0, errs.join(' | '));
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
