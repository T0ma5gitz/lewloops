// Start sequence (v5.2): the start screen is only the Tap to start button; the tap gives a pop, then
// the logo reveal plays a sound for each part, lands with the dumm and ripple, and flies in with the swoosh.
// NODE_PATH=$(npm root -g) node tests/splash.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:8080/';
const OUT = __dirname + '/../test-output/';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m, x); if (!c) fails++; };

(async () => {
  const b = await chromium.launch();
  for (const [dev, reduce] of [['iPhone 13', false], ['iPhone SE', false], ['iPhone 13', true]]) {
    const ctx = await b.newContext({ ...devices[dev], reducedMotion: reduce ? 'reduce' : 'no-preference' });
    await ctx.addInitScript(() => {
      window.__plays = [];
      const st = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when = 0, ...a) {
        if (this.buffer.duration > 0.01) window.__plays.push({ len: +this.buffer.duration.toFixed(2), at: when ? +(when - this.context.currentTime).toFixed(3) : 0 });
        return st.call(this, when, ...a);
      };
    });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const tag = `${dev}${reduce ? ' (reduced motion)' : ''}`;
    await p.goto(URL); await p.waitForTimeout(900);
    const s0 = await p.evaluate(() => {
      const sp = document.getElementById('splash'), btn = document.getElementById('startBtn'), wm = sp.querySelector('.wm');
      const r = btn.getBoundingClientRect();
      return { cls: sp.className, cx: r.left + r.width / 2 - innerWidth / 2, cy: r.top + r.height / 2 - innerHeight * 3 / 4, w: r.width,
        logo: +getComputedStyle(wm).opacity, plays: window.__plays.length, ctx: window.lewloops.engine.ctx ? window.lewloops.engine.ctx.state : 'none' };
    });
    ok(/wait/.test(s0.cls), `${tag}: opens on the start screen`, s0.cls);
    ok(Math.abs(s0.cx) < 2 && Math.abs(s0.cy) < 2, `${tag}: button centred in the bottom half`, `${s0.cx.toFixed(1)},${s0.cy.toFixed(1)} w ${s0.w}`);
    ok(s0.logo === 0, `${tag}: no logo before the tap`, s0.logo);
    ok(s0.plays === 0 && s0.ctx === 'none', `${tag}: silent, no audio started before the tap`, `${s0.plays} ${s0.ctx}`);
    if (!reduce && dev === 'iPhone 13') await p.screenshot({ path: OUT + 'splash-start.png' });
    // app underneath can't be tapped through the start screen
    const blocked = await p.evaluate(() => document.elementFromPoint(innerWidth / 2, 60).closest('#splash') !== null);
    ok(blocked, `${tag}: start screen covers the app`);
    await p.tap('#startBtn');
    await p.waitForTimeout(80);
    const s1 = await p.evaluate(() => ({ cls: document.getElementById('splash').className, plays: window.__plays.slice(), ctx: window.lewloops.engine.ctx.state }));
    ok(s1.plays.length >= 1 && s1.plays[0].len === 0.22, `${tag}: tap pop plays at once`, JSON.stringify(s1.plays[0]));
    ok(/tapped/.test(s1.cls), `${tag}: button bursts away`, s1.cls);
    if (!reduce && dev === 'iPhone 13') { await p.waitForTimeout(500); await p.screenshot({ path: OUT + 'splash-draw.png' }); await p.waitForTimeout(700); await p.screenshot({ path: OUT + 'splash-hit.png' }); }
    await p.waitForTimeout(reduce ? 1200 : 400);
    const s2 = await p.evaluate(() => ({ plays: window.__plays.slice(), cls: document.getElementById('splash')?.className }));
    const cues = s2.plays.slice(1).map((x) => x.at).sort((a, c) => a - c);
    const want = reduce ? 4 : 12;
    ok(s2.plays.length === want + 1, `${tag}: a sound for each part of the reveal`, `${s2.plays.length - 1} cues at ${cues.map((x) => x.toFixed(2)).join(' ')}`);
    ok(cues.every((x, i) => i === 0 || x >= cues[i - 1]) && cues[0] >= 0.05, `${tag}: cues scheduled ahead on the audio clock`);
    await p.waitForTimeout(reduce ? 1000 : 2600);
    const s3 = await p.evaluate(() => ({ gone: !document.getElementById('splash'), ctx: window.lewloops.engine.ctx.state, take: document.getElementById('takeLbl').textContent }));
    ok(s3.gone && s3.ctx === 'running', `${tag}: launches into the app with audio unlocked`, JSON.stringify(s3));
    await p.reload(); await p.waitForTimeout(600);
    ok(!(await p.$('#splash')), `${tag}: not shown again in the same session`);
    ok(errs.length === 0, `${tag}: no page errors`, errs.join(' | '));
    await ctx.close();
  }
  // keyboard: Enter on the focused button starts it too
  const c = await b.newContext({ viewport: { width: 400, height: 800 } });
  const k = await c.newPage(); await k.goto(URL); await k.waitForTimeout(600);
  await k.focus('#startBtn'); await k.keyboard.press('Enter'); await k.waitForTimeout(100);
  ok(/tapped/.test(await k.evaluate(() => document.getElementById('splash').className)), 'Enter on the button starts the sequence');
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
