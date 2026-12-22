// Profile-picture Easter egg (v5.4): tap the header picture -> it flies to the middle, big, with a sound;
// tapping the big picture squishes it; tapping anywhere else (or Escape) flies it back.
// NODE_PATH=$(npm root -g) node tests/egg.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:8080/';
const OUT = __dirname + '/../test-output/';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m, x); if (!c) fails++; };

(async () => {
  const b = await chromium.launch();
  for (const dev of ['iPhone 13', 'iPhone SE']) {
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(() => {
      sessionStorage.setItem('lewloops.splash', '1'); localStorage.setItem('lewloops.welcomed', 'true');
      window.__plays = [];
      const st = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer.duration > 0.01) window.__plays.push(+this.buffer.duration.toFixed(2)); return st.apply(this, a); };
    });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(URL); await p.waitForTimeout(3000);
    const rect = (sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; }, sel);
    const home = await rect('.top .avatar');
    await p.tap('.top .avatar');
    await p.waitForTimeout(150);
    if (dev === 'iPhone 13') await p.screenshot({ path: OUT + 'egg-flying.png' });
    await p.waitForTimeout(600);
    const big = await rect('.eggpic');
    const vw = await p.evaluate(() => [innerWidth, innerHeight]);
    ok(!!big, `${dev}: tapping the picture opens the big version`);
    ok(big && Math.abs(big.x - vw[0] / 2) < 2 && Math.abs(big.y - vw[1] / 2) < 2 && big.w > home.w * 4, `${dev}: big and centred`, big && `${big.w.toFixed(0)}px at ${big.x.toFixed(0)},${big.y.toFixed(0)}`);
    ok(await p.evaluate(() => getComputedStyle(document.querySelector('.top .avatar')).visibility === 'hidden'), `${dev}: header picture lifts out of its place`);
    let plays = await p.evaluate(() => window.__plays.slice());
    ok(plays.includes(0.75), `${dev}: zoom-in sound`, JSON.stringify(plays));
    if (dev === 'iPhone 13') await p.screenshot({ path: OUT + 'egg-open.png' });
    await p.mouse.click(big.x, big.y); await p.waitForTimeout(600);
    plays = await p.evaluate(() => window.__plays.slice());
    ok(!!(await p.$('.eggpic')) && plays.includes(0.45), `${dev}: tapping the big picture squishes it (stays open)`, JSON.stringify(plays));
    await p.mouse.click(20, vw[1] - 20); await p.waitForTimeout(150);
    const mid = await rect('.eggpic');
    await p.waitForTimeout(600);
    plays = await p.evaluate(() => window.__plays.slice());
    ok(mid && mid.w < big.w, `${dev}: tapping off it flies back`, mid && mid.w.toFixed(0));
    ok(!(await p.$('.eggback')) && plays.includes(0.5), `${dev}: closed with the zoom-out sound`, JSON.stringify(plays));
    const back = await rect('.top .avatar');
    ok(Math.abs(back.x - home.x) < 1 && Math.abs(back.y - home.y) < 1 && await p.evaluate(() => getComputedStyle(document.querySelector('.top .avatar')).visibility === 'visible'), `${dev}: back in its rightful place`);
    await p.tap('.top .avatar'); await p.waitForTimeout(500); await p.keyboard.press('Escape'); await p.waitForTimeout(700);
    ok(!(await p.$('.eggback')), `${dev}: Escape closes it too`);
    // the app still works afterwards
    await p.tap('[data-bank=drums]'); await p.tap('.pad >> nth=0');
    ok(errs.length === 0, `${dev}: no page errors`, errs.join(' | '));
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
