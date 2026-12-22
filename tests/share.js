// Save & send (v5.5): friendly wording, a share card (logo, Lewis's picture, name, waveform, stats) and
// Send my beat sharing the card + the beat + the message together.
// NODE_PATH=$(npm root -g) node tests/share.js http://localhost:8080/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const URL = process.argv[2] || 'http://localhost:8080/';
const OUT = __dirname + '/../test-output/';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, m, x = '') => { console.log((c ? 'PASS ' : 'FAIL ') + m, x); if (!c) fails++; };

(async () => {
  const b = await chromium.launch();
  for (const mode of ['share', 'noshare']) {
    const ctx = await b.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
    await ctx.addInitScript((mode) => {
      sessionStorage.setItem('lewloops.splash', '1'); localStorage.setItem('lewloops.welcomed', 'true');
      if (mode === 'share') {
        window.__shared = null;
        navigator.canShare = (d) => !!d && Array.isArray(d.files);
        navigator.share = async (d) => { window.__shared = { text: d.text, files: d.files.map((f) => [f.name, f.type, f.size]) }; };
      } else { navigator.canShare = undefined; navigator.share = undefined; }
    }, mode);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(URL); await p.waitForTimeout(1200);
    // demo beat so there's something to hear
    await p.tap('#menuBtn'); await p.tap('#mDemo'); await p.waitForTimeout(400);
    await p.tap('#menuBtn'); await p.waitForSelector('#mExport');
    ok((await p.textContent('#mExport')).trim() === 'Save my beat', `${mode}: menu says Save my beat`);
    await p.tap('#mExport'); await p.waitForSelector('#exGo');
    const words = await p.evaluate(() => document.getElementById('sheet').innerText);
    ok(!/WAV|export|kHz|16-bit|MB/i.test(words), `${mode}: no techie words on the save screen`, JSON.stringify(words.slice(0, 120)));
    await p.fill('#exName', 'Lewis Xmas Beat');
    await p.tap('#exGo');
    await p.waitForSelector('#exOut:not([hidden])');
    await p.waitForSelector('#exCard:not([hidden])', { timeout: 10000 });
    const after = await p.evaluate(() => document.getElementById('sheet').innerText);
    ok(!/WAV|export|kHz|16-bit|MB/i.test(after), `${mode}: still no techie words after making it`);
    const card = await p.evaluate(async () => {
      const f = window.__lastCard; const img = document.getElementById('exCard');
      return { name: f.name, type: f.type, size: f.size, w: img.naturalWidth, h: img.naturalHeight };
    });
    ok(card.type === 'image/jpeg' && card.w === 1080 && card.h === 1350 && card.size > 80000 && card.size < 1500000, `${mode}: share card made`, JSON.stringify(card));
    if (mode === 'share') {
      fs.writeFileSync(OUT + 'share-card.jpg', Buffer.from(await p.evaluate(async () => Array.from(new Uint8Array(await window.__lastCard.arrayBuffer())))));
      await p.waitForTimeout(800);
      await p.screenshot({ path: OUT + 'share-sheet.png' });
      await p.tap('#exShare'); await p.waitForTimeout(300);
      const sh = await p.evaluate(() => window.__shared);
      ok(sh && sh.text === 'Check out this beat I made with LewLoops!', 'Send my beat: message filled in', sh && sh.text);
      ok(sh && sh.files.length === 2 && sh.files[0][1] === 'image/jpeg' && sh.files[1][1] === 'audio/wav' && sh.files[1][0] === 'Lewis Xmas Beat.wav', 'Send my beat: card + beat attached', sh && JSON.stringify(sh.files));
    } else {
      const [dl] = await Promise.all([p.waitForEvent('download'), p.tap('#exShare')]);
      ok(dl.suggestedFilename() === 'Lewis Xmas Beat.wav', 'no share menu (computer): Send saves the beat instead', dl.suggestedFilename());
      const [dc] = await Promise.all([p.waitForEvent('download'), p.tap('#exSaveCard')]);
      ok(dc.suggestedFilename() === 'Lewis Xmas Beat.jpg', 'Save card downloads the picture', dc.suggestedFilename());
    }
    ok(errs.length === 0, `${mode}: no page errors`, errs.join(' | '));
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
