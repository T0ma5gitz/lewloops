const { chromium, devices } = require('playwright');
const OUT = (process.env.OUT || 'test-output/');
(async () => {
  const b = await chromium.launch();
  for (const d of ['iPhone 13', 'iPhone SE', 'iPhone 15 Pro Max']) {
    const ctx = await b.newContext({ ...devices[d] });
    const p = await ctx.newPage();
    await p.addInitScript(() => { try { sessionStorage.setItem("lewloops.splash", "1"); localStorage.setItem("lewloops.welcomed", "true"); } catch {} }); // skip the start screen (tests/splash.js covers it)
    await p.goto('http://localhost:8080/'); await p.waitForTimeout(1900);
    await p.tap('#modeSong'); await p.waitForTimeout(300);
    await p.tap('#banks [data-bank=keys]');
    const m = await p.evaluate(() => ({ vh: innerHeight, docH: document.documentElement.scrollHeight, padsBottom: document.querySelector('#pads').getBoundingClientRect().bottom, tlH: document.querySelector('#tl').getBoundingClientRect().height }));
    console.log(d, JSON.stringify(m));
    await p.screenshot({ path: OUT + 'dev-' + d.replace(/ /g, '') + '.png' });
    await ctx.close();
  }
  await b.close();
})();
