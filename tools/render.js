// Run from the repo root: node tools/render.js (uses Playwright's Chromium)
const {chromium}=require('playwright');const fs=require('fs');
(async()=>{const b=await chromium.launch();const p=await b.newPage();
const svg=fs.readFileSync('icons/icon.svg','utf8');
for(const s of [180,192,512,1024]){await p.setViewportSize({width:s,height:s});
await p.setContent(`<html><body style="margin:0;background:#000">${svg.replace('width="1024" height="1024"',`width="${s}" height="${s}"`)}</body></html>`);
await p.screenshot({path:`icons/icon-${s}.png`,omitBackground:false});}
fs.renameSync('icons/icon-180.png','icons/apple-touch-icon.png'); fs.unlinkSync('icons/icon-1024.png');
const wm=fs.readFileSync('icons/wordmark.svg','utf8');
await p.setViewportSize({width:900,height:300});
await p.setContent(`<body style="margin:0;background:#16181d;color:#fff;display:grid;place-items:center;height:100vh"><div style="width:700px">${wm}</div></body>`);
await p.screenshot({path:'tools/wordmark-preview.png'});
await b.close();})();
