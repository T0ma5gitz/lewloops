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
    await new Promise((r) => setTimeout(r, 2200));
    log('UA:', await exec('return navigator.userAgent.slice(0,60)'));
    log('module booted:', await exec('return !!window.lewloops && !!window.lewloops.app.project && window.lewloops.app.project.name'));
    log('splash gone:', await exec('return !document.getElementById("splash")'));
    await shot('wk-main.png');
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
    // menu sheet render
    await exec('document.getElementById("menuBtn").click()');
    await new Promise((r) => setTimeout(r, 500));
    await shot('wk-menu.png');
  } finally { await req('DELETE', S); }
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
