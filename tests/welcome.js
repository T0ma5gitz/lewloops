// First-launch welcome + tour (v6): shown once after the start sequence; Show me walks through 6 spotlighted
// steps; Skip works; never shown again; menu "Show me how" replays it.
// NODE_PATH=$(npm root -g) node tests/welcome.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:8080/';
const OUT = __dirname + '/../test-output/';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m, x); if (!c) fails++; };
const TARGETS = ['.bankpanel', '#takeBtn', '#takeBtn', '#banks', '[data-bank=dj]', '#menuBtn'];

(async () => {
  const b = await chromium.launch();
  for (const dev of ['iPhone 13', 'iPhone SE']) {
    const ctx = await b.newContext({ ...devices[dev] });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(URL); await p.waitForTimeout(800);
    ok(!(await p.$('.welcome')), `${dev}: no welcome on top of the start screen`);
    await p.tap('#startBtn'); await p.waitForTimeout(3600);
    ok(!(await p.$('#splash')) && !!(await p.$('.welcome .wcard')), `${dev}: welcome appears after the start sequence`);
    ok((await p.textContent('.wcard h2')) === 'Hey Lewis!', `${dev}: says Hey Lewis!`);
    if (dev === 'iPhone 13') await p.screenshot({ path: OUT + 'welcome.png' });
    await p.tap('.wgo'); await p.waitForTimeout(500);
    for (let i = 0; i < TARGETS.length; i++) {
      await p.waitForTimeout(450); // spotlight glides into place
      const r = await p.evaluate((sel) => {
        const h = document.querySelector('.coach-hole').getBoundingClientRect(), t = document.querySelector(sel).getBoundingClientRect();
        const bub = document.querySelector('.coach-bub').getBoundingClientRect();
        const overlap = !(bub.bottom <= t.top || bub.top >= t.bottom);
        return { dx: Math.abs(h.left + 6 - t.left), dy: Math.abs(h.top + 6 - t.top), step: document.querySelector('.cstep').textContent, title: document.querySelector('.coach-bub h3').textContent,
          onscreen: bub.top >= 0 && bub.bottom <= innerHeight && bub.left >= 0 && bub.right <= innerWidth, overlap };
      }, TARGETS[i]);
      ok(r.dx < 1.5 && r.dy < 1.5 && r.onscreen && !r.overlap, `${dev}: step ${r.step} "${r.title}" spotlights ${TARGETS[i]}, bubble on screen beside it`);
      if (dev === 'iPhone 13' && (i === 1 || i === 4)) await p.screenshot({ path: OUT + `tour-${i + 1}.png` });
      await p.tap('.cnext');
    }
    await p.waitForTimeout(500);
    ok(!(await p.$('.welcome')), `${dev}: Let's go! closes the tour`);
    ok(await p.evaluate(() => localStorage.getItem('lewloops.welcomed') === 'true'), `${dev}: remembered`);
    // new session (new tab): start screen again, but no welcome
    const q = await ctx.newPage(); await q.goto(URL); await q.waitForTimeout(600); await q.tap('#startBtn'); await q.waitForTimeout(3600);
    ok(!(await q.$('.welcome')), `${dev}: not shown on later launches`);
    // replay from the menu, then Skip
    await q.tap('#menuBtn'); await q.tap('#mTour'); await q.waitForTimeout(700);
    ok(!!(await q.$('.welcome .wcard')), `${dev}: menu Show me how replays it`);
    await q.tap('.wgo'); await q.waitForTimeout(500); await q.tap('.cskip'); await q.waitForTimeout(500);
    ok(!(await q.$('.welcome')), `${dev}: Skip closes it`);
    await q.tap('[data-bank=drums]'); await q.tap('.pad >> nth=0');
    ok(errs.length === 0, `${dev}: no page errors`, errs.join(' | '));
    await ctx.close();
  }
  // skipping on the first screen also counts as seen
  const c = await b.newContext({ ...devices['iPhone 13'] }); const k = await c.newPage();
  await k.goto(URL); await k.waitForTimeout(600); await k.tap('#startBtn'); await k.waitForTimeout(3600);
  await k.tap('.wskip'); await k.waitForTimeout(400);
  ok(!(await k.$('.welcome')) && await k.evaluate(() => localStorage.getItem('lewloops.welcomed') === 'true'), "I'll figure it out skips and is remembered");
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
