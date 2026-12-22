// Drive WebKitGTK (MiniBrowser) over W3C WebDriver and exercise LewLoops in the WebKit engine.
const fs = require('fs');
const OUT = (process.env.OUT || 'test-output/');
fs.mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] || 'http://localhost:8080/';
const WD = 'http://127.0.0.1:4444';
const req = async (m, path, body) => {
  const r = await fetch(WD + path, { method: m, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json(); if (j.value && j.value.error) throw new Error(j.value.error + ': ' + j.value.message); return j.value;
};
const log = (...a) => console.log('•', ...a);
(async () => {
  const s = await req('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'MiniBrowser', 'webkitgtk:browserOptions': { binary: '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation', '--enable-media-stream=true', '--enable-mock-capture-devices=true', '--enable-webaudio=true', '--media-playback-requires-user-gesture=false', '--user-agent=Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'] } } } });
  const id = s.sessionId; const S = '/session/' + id;
  const exec = (script, args = []) => req('POST', S + '/execute/sync', { script, args });
  const execA = (script, args = []) => req('POST', S + '/execute/async', { script, args });
  const shot = async (name) => fs.writeFileSync(OUT + name, Buffer.from(await req('GET', S + '/screenshot'), 'base64'));
  try {
    await req('POST', S + '/window/rect', { width: 390, height: 844 });
    await req('POST', S + '/url', { url: URL });
    await new Promise((r) => setTimeout(r, 400));
    await shot('wk-splash.png');
    await new Promise((r) => setTimeout(r, 1200));
    const spState = await exec('const s=document.getElementById("splash"); return s ? s.className : "gone"');
    log('splash after 1.6 s (wait = Tap to start, audio blocked):', spState);
    if (/wait/.test(spState)) {
      await shot('wk-splash-wait.png');
      await req('POST', S + '/actions', { actions: [{ type: 'pointer', id: 'f0', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', duration: 0, x: 195, y: await exec('return Math.round(innerHeight * 3 / 4)'), origin: 'viewport' }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
      await req('DELETE', S + '/actions');
      await new Promise((r) => setTimeout(r, 150));
      log('after tap: splash', await exec('const s=document.getElementById("splash"); return s ? s.className : "gone"'), '| audio', await exec('return window.lewloops.engine.ctx.state'));
    }
    await new Promise((r) => setTimeout(r, 3200));
    log('UA:', await exec('return navigator.userAgent.slice(0,60)'));
    log('module booted:', await exec('return !!window.lewloops && !!window.lewloops.app.project && window.lewloops.app.project.name'));
    log('splash gone:', await exec('return !document.getElementById("splash")'));
    log('first-launch welcome in WebKit:', await exec('const w=document.querySelector(".welcome .wcard h2"); return w ? w.textContent : "none"'));
    if (await exec('return !!document.querySelector(".welcome")')) { await exec('document.querySelector(".wskip").click()'); await new Promise((r) => setTimeout(r, 500)); }
    await shot('wk-main.png');
    log('first open is a blank track:', await exec('const a=window.lewloops.app; return a.project.name+", "+a.project.layers.length+" layers, button: "+document.getElementById("takeLbl").textContent'));
    // load the demo beat for the layer test
    await exec('document.getElementById("menuBtn").click()'); await new Promise((r) => setTimeout(r, 400));
    await exec('document.getElementById("mDemo").click()'); await new Promise((r) => setTimeout(r, 500));
    // click a pad (real WebDriver click → pointer events)
    const pad = await req('POST', S + '/element', { using: 'css selector', value: '.pad[data-sound="dr.kick"]' });
    const el = Object.values(pad)[0];
    await req('POST', S + `/element/${el}/click`, {});
    log('AudioContext after pad click:', await exec('const c=window.lewloops.engine.ctx; return c ? c.state + " @" + c.sampleRate : "none"'));
    // play and check the clock advances
    await req('POST', S + `/element/${Object.values(await req('POST', S + '/element', { using: 'css selector', value: '#playBtn' }))[0]}/click`, {});
    await new Promise((r) => setTimeout(r, 1500));
    log('position after 1.5s play:', await exec('const p=window.lewloops.engine.position(); return p ? (p.abs.toFixed(2)+" beats, playing="+window.lewloops.engine.playing) : "null"'));
    await shot('wk-playing.png');
    // v3: Add Layer, a real pad click, Finish Layer (loop keeps playing throughout)
    const n0 = await exec('return window.lewloops.app.pattern().events.length');
    const t0 = await exec('return window.lewloops.engine.t0');
    const tb = Object.values(await req('POST', S + '/element', { using: 'css selector', value: '#takeBtn' }))[0];
    await req('POST', S + `/element/${tb}/click`, {});
    const clap = Object.values(await req('POST', S + '/element', { using: 'css selector', value: '.pad[data-sound="dr.clap"]' }))[0];
    await req('POST', S + `/element/${clap}/click`, {});
    await req('POST', S + `/element/${tb}/click`, {});
    const rec = await exec(`const a=window.lewloops.app, en=window.lewloops.engine; const l=a.project.layers.find(l=>l.sound==='dr.clap'); const evs=l?a.pattern().events.filter(e=>e.layer===l.id):[]; return {n:a.pattern().events.length, t: evs.length ? evs[0].t : null, sameT0: en.t0===${'${t0}'}, playing: en.playing}`.replace('${t0}', t0));
    log('layer in WebKit: clap at beat', rec.t && rec.t.toFixed(3), '| events', n0, '->', rec.n, '| no restart:', rec.sameT0, rec.playing);
    await exec('document.getElementById("stopBtn").click()');
    await new Promise((r) => setTimeout(r, 800));
    await req('POST', S + '/refresh', {});
    await new Promise((r) => setTimeout(r, 1500));
    log('after reload, layer persisted:', await exec(`const a=window.lewloops.app; const l=a.project.layers.find(l=>l.sound==='dr.clap'); return !!l && a.project.patterns.some(p=>p.events.some(e=>e.layer===l.id))`));
    log('splash replayed on reload (should be false):', await exec('return !!document.getElementById("splash")'));
    // v3 first loop in WebKit: Record Loop, 8 real hits 400 ms apart, Close Loop on the next 1 (~150 BPM)
    const click = async (sel) => req('POST', S + `/element/${Object.values(await req('POST', S + '/element', { using: 'css selector', value: sel }))[0]}/click`, {});
    await click('#menuBtn'); await new Promise((r) => setTimeout(r, 400)); await click('#mNew'); await new Promise((r) => setTimeout(r, 400));
    await click('#takeBtn');
    const start = Date.now();
    for (let i = 0; i < 8; i++) { await click(i % 2 ? '.pad[data-sound="dr.hat"]' : '.pad[data-sound="dr.kick"]'); const nx = start + (i + 1) * 400; await new Promise((r) => setTimeout(r, Math.max(0, nx - Date.now()))); }
    await click('#takeBtn');
    const fl = await exec(`const a=window.lewloops.app,en=window.lewloops.engine; return {bpm:a.project.bpm, bars:a.pattern().bars, ts:a.pattern().events.map(e=>+e.t.toFixed(2)).sort((x,y)=>x-y), playing:en.playing, label:document.getElementById('takeLbl').textContent}`);
    log('first loop in WebKit:', JSON.stringify(fl));
    await exec('document.getElementById("stopBtn").click()');
    // mic via mock capture device
    const mic = await execA(`const done=arguments[arguments.length-1]; (async()=>{ try{ const {engine}=window.lewloops; engine.init(); const m=await import('./js/recorder.js'); const r=new m.MicRecorder(engine.ctx); await r.start(); await new Promise(x=>setTimeout(x,1200)); const c=r.stop(); let pk=0; for(const v of c.data) pk=Math.max(pk,Math.abs(v)); done('ok len='+c.data.length+' sr='+c.sr+' peak='+pk.toFixed(3)); }catch(e){ done('err '+e.name+': '+e.message); } })();`);
    log('mic capture (mock device):', mic);
    // export WAV in WebKit and check header
    log('WAV export:', await exec(`const {app,renderMix,encodeWav}=window.lewloops; const m=renderMix(app.project,'song',app.getSound); const b=encodeWav(m.data,m.sr); window.__b=b; return b.size+' bytes, '+m.seconds.toFixed(2)+' s, type '+b.type+', canShare files: '+(!!navigator.canShare && navigator.canShare({files:[new File([b],'x.wav',{type:'audio/wav'})]}))`));
    log('WAV decodes in WebKit:', await execA(`const done=arguments[arguments.length-1]; window.__b.arrayBuffer().then(ab=>window.lewloops.engine.ctx.decodeAudioData(ab)).then(a=>done('yes, '+a.duration.toFixed(2)+' s, '+a.numberOfChannels+' ch')).catch(e=>done('no '+e));`));
    // menu sheet render, and the × closes it
    await exec('document.getElementById("menuBtn").click()');
    await new Promise((r) => setTimeout(r, 500));
    await shot('wk-menu.png');
    await click('#sheet .sx'); await new Promise((r) => setTimeout(r, 200));
    log('menu closed by ×:', await exec('return document.getElementById("sheet").hidden'));
    // v4 DJ tab in WebKit: worklet, a real slider drag, Rec FX, scratch, export
    await click('#menuBtn'); await new Promise((r) => setTimeout(r, 400)); await click('#mDemo'); await new Promise((r) => setTimeout(r, 500));
    await click('[data-bank=dj]'); await click('#playBtn'); await new Promise((r) => setTimeout(r, 1200));
    log('effects engine in WebKit:', await exec('return window.lewloops.engine.fxState'));
    const rect = (sel) => exec(`const r=document.querySelector('${sel}').getBoundingClientRect(); return {x:Math.round(r.left), y:Math.round(r.top), w:Math.round(r.width), h:Math.round(r.height)}`);
    const drag = async (pts, holdMs = 0, keep = false) => {
      const acts = [{ type: 'pointerMove', duration: 0, x: pts[0][0], y: pts[0][1], origin: 'viewport' }, { type: 'pointerDown', button: 0 }];
      for (const [x, y] of pts.slice(1)) acts.push({ type: 'pointerMove', duration: 30, x, y, origin: 'viewport' });
      if (holdMs) acts.push({ type: 'pause', duration: holdMs });
      if (!keep) acts.push({ type: 'pointerUp', button: 0 });
      await req('POST', S + '/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'mouse' }, actions: acts }] });
      if (!keep) await req('DELETE', S + '/actions');
    };
    const f = await rect('.fader[data-fx=filter] .ftrk');
    await drag([[f.x + f.w / 2, f.y + f.h / 2], [f.x + f.w / 2, f.y + f.h - 8]], 300, true);
    log('filter slider held down:', await exec('return window.lewloops.engine.fxLive.filter.toFixed(2)+" "+document.querySelector(".fader[data-fx=filter] .fval").textContent+" thumb --u "+getComputedStyle(document.querySelector(".fader[data-fx=filter]")).getPropertyValue("--u")'));
    await req('POST', S + '/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerUp', button: 0 }] }] });
    await req('DELETE', S + '/actions');
    await new Promise((r) => setTimeout(r, 500));
    log('filter after release (springs back):', await exec('return window.lewloops.engine.fxLive.filter.toFixed(2)+" touched "+window.lewloops.engine.fxTouch.has("filter")'));
    await click('#fxRec');
    const e = await rect('.fader[data-fx=echo] .ftrk');
    await drag([[e.x + e.w / 2, e.y + 12], [e.x + e.w / 2, e.y + 14]], 900);
    const pl = await rect('#platter'); const cx = pl.x + pl.w / 2, cy = pl.y + pl.h / 2, R = pl.w * 0.35;
    const pts = []; for (let i = 0; i <= 20; i++) { const a = Math.sin(i / 20 * Math.PI * 4) * 1.2; pts.push([Math.round(cx + R * Math.cos(a)), Math.round(cy + R * Math.sin(a))]); }
    await drag(pts);
    await click('#fxRec'); await new Promise((r) => setTimeout(r, 800));
    log('Rec FX in WebKit:', JSON.stringify(await exec('const pat=window.lewloops.app.pattern(); const n=(a)=>a?a.filter(v=>v!=null).length:0; return {lanes: pat.fx?Object.keys(pat.fx):[], echo:n(pat.fx&&pat.fx.echo), scratch:n(pat.fx&&pat.fx.scratch), recording: window.lewloops.app.fxRec}')));
    await shot('wk-dj.png');
    await exec('document.getElementById("stopBtn").click()');
    log('FX export in WebKit:', await execA(`const done=arguments[arguments.length-1]; const {app,renderMix,encodeWav,engine}=window.lewloops; const m=renderMix(app.project,'loop',app.getSound); let d=0; for(let i=0;i<m.L.length;i++) d+=Math.abs(m.L[i]-m.R[i]); const b=encodeWav(m.L,m.sr,m.R); b.arrayBuffer().then(ab=>engine.ctx.decodeAudioData(ab)).then(a=>done('decodes, '+a.duration.toFixed(2)+' s, '+a.numberOfChannels+' ch, L/R differ by '+d.toFixed(0))).catch(err=>done('no '+err));`));
    // v5.5 save & send: the share card is drawn (logo SVG + picture on a canvas) and exported as a JPEG in WebKit
    await exec('document.getElementById("sheet").hidden || document.querySelector("#sheet .sx").click()');
    await new Promise((r) => setTimeout(r, 400));
    await click('#menuBtn'); await new Promise((r) => setTimeout(r, 400)); await click('#mExport'); await new Promise((r) => setTimeout(r, 400));
    await click('#exGo'); await new Promise((r) => setTimeout(r, 3500));
    log('share card in WebKit:', await exec('const f=window.__lastCard, i=document.getElementById("exCard"); return f ? f.type+" "+f.size+" bytes "+i.naturalWidth+"x"+i.naturalHeight : "not made: "+document.getElementById("exCardWait").textContent'));
    log('share files+text accepted by canShare:', await exec('const c=window.__lastCard, w=window.__lastExport; try { return !!(navigator.canShare && navigator.canShare({files:[c,w.file], text:"x"})); } catch(e) { return "error "+e.message }'));
    await shot('wk-share.png');
    log('page errors: none thrown so far');
  } finally { await req('DELETE', S); }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
