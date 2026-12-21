// The share card: a 1080×1350 picture of Lewis's beat (logo, his picture, the track name, the waveform and a
// few stats) made on the phone with a canvas, to send along with the beat. Nothing is uploaded.

const W = 1080, H = 1350;
const ACC = '#3596FF', INK = '#f2f4f8', DIM = '#9aa3b2';

function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

// the LewLoops wordmark, taken from the header and coloured for the card
async function wordmark() {
  const svg = document.querySelector('.top .mark svg');
  if (!svg) return null;
  const xml = new XMLSerializer().serializeToString(svg).replace(/currentColor/g, INK);
  const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml.includes('xmlns=') ? xml : xml.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'));
  try { return await loadImg(src); } catch { return null; }
}

function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// fit text to a width: shrink a little, then wrap onto at most two lines, then ellipsis
function fitLines(g, text, maxW, size, weight) {
  for (let s = size; s >= size * 0.62; s -= 4) {
    g.font = `${weight} ${s}px Outfit, system-ui, sans-serif`;
    if (g.measureText(text).width <= maxW) return { lines: [text], size: s };
  }
  const s = Math.round(size * 0.72); g.font = `${weight} ${s}px Outfit, system-ui, sans-serif`;
  const words = text.split(/\s+/); let a = '';
  while (words.length && g.measureText((a + ' ' + words[0]).trim()).width <= maxW) a = (a + ' ' + words.shift()).trim();
  if (!a) { a = words.shift() || ''; }
  let b = words.join(' ');
  if (g.measureText(b).width > maxW) { while (b && g.measureText(b + '…').width > maxW) b = b.slice(0, -1); b += '…'; }
  return { lines: b ? [a, b] : [a], size: s };
}

// bar heights from the mix: the loudest part of each slice, gently compressed so quiet bits still show
function bars(L, R, n) {
  const out = new Float32Array(n), step = L.length / n;
  let top = 0;
  for (let b = 0; b < n; b++) {
    let m = 0; const i0 = Math.floor(b * step), i1 = Math.floor((b + 1) * step);
    for (let i = i0; i < i1; i++) m = Math.max(m, Math.abs(L[i]), Math.abs(R ? R[i] : 0));
    out[b] = m; top = Math.max(top, m);
  }
  for (let b = 0; b < n; b++) out[b] = top ? Math.pow(out[b] / top, 0.6) : 0;
  return out;
}

/**
 * @param {{name:string, seconds:number, bpm:number, sounds:number, kind:'loop'|'song', L:Float32Array, R?:Float32Array, avatar:string}} o
 * @returns {Promise<Blob>} a JPEG
 */
export async function makeCard(o) {
  try { await document.fonts.load('800 80px Outfit'); await document.fonts.load('600 30px Outfit'); } catch {}
  const [logo, face] = await Promise.all([wordmark(), loadImg(o.avatar).catch(() => null)]);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');

  // background: charcoal with a blue glow behind the picture and faint loop rings
  g.fillStyle = '#0f1115'; g.fillRect(0, 0, W, H);
  let gr = g.createRadialGradient(W / 2, 420, 40, W / 2, 420, 760);
  gr.addColorStop(0, 'rgba(53,150,255,.30)'); gr.addColorStop(0.45, 'rgba(29,34,48,.9)'); gr.addColorStop(1, 'rgba(15,17,21,1)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.lineWidth = 2;
  for (let i = 0; i < 6; i++) {
    g.strokeStyle = `rgba(53,150,255,${0.10 - i * 0.014})`;
    g.beginPath(); g.arc(W / 2, 420, 210 + i * 70, 0, Math.PI * 2); g.stroke();
  }
  // card edge
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 3; rrect(g, 18, 18, W - 36, H - 36, 48); g.stroke();

  // logo
  if (logo) { const lw = 400, lh = lw * 990 / 4680; g.drawImage(logo, (W - lw) / 2, 74, lw, lh); }

  // Lewis's picture with the blue ring
  const ar = 160, ax = W / 2, ay = 400;
  g.save(); g.shadowColor = 'rgba(53,150,255,.75)'; g.shadowBlur = 60;
  g.fillStyle = ACC; g.beginPath(); g.arc(ax, ay, ar + 10, 0, Math.PI * 2); g.fill(); g.restore();
  g.fillStyle = 'rgba(53,150,255,.18)'; g.beginPath(); g.arc(ax, ay, ar + 24, 0, Math.PI * 2); g.fill();
  g.fillStyle = ACC; g.beginPath(); g.arc(ax, ay, ar + 10, 0, Math.PI * 2); g.fill();
  g.save(); g.beginPath(); g.arc(ax, ay, ar, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#0e1116'; g.fillRect(ax - ar, ay - ar, ar * 2, ar * 2);
  if (face) g.drawImage(face, ax - ar, ay - ar, ar * 2, ar * 2);
  g.restore();

  // "A BEAT BY LEWIS" and the track name
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillStyle = '#8cc4ff'; g.font = '700 30px Outfit, system-ui, sans-serif';
  if (g.letterSpacing !== undefined) g.letterSpacing = '6px';
  g.fillText('A BEAT BY LEWIS', W / 2, 655);
  if (g.letterSpacing !== undefined) g.letterSpacing = '0px';
  const t = fitLines(g, o.name || 'My beat', W - 160, 92, 800);
  g.fillStyle = INK;
  const ty = t.lines.length > 1 ? 738 : 762;
  t.lines.forEach((ln, i) => g.fillText(ln, W / 2, ty + i * (t.size * 1.08)));

  // the waveform: mirrored blue bars on a dark panel, with a play button in the middle
  const px = 70, py = 840, pw = W - 140, ph = 250;
  g.fillStyle = 'rgba(26,29,35,.85)'; rrect(g, px, py, pw, ph, 36); g.fill();
  g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 2; rrect(g, px, py, pw, ph, 36); g.stroke();
  const n = 64, bw = 9, gap = (pw - 80 - n * bw) / (n - 1), mid = py + ph / 2, hmax = ph / 2 - 30;
  const hs = bars(o.L, o.R, n);
  const bg = g.createLinearGradient(0, mid - hmax, 0, mid + hmax);
  bg.addColorStop(0, '#8cc4ff'); bg.addColorStop(0.5, ACC); bg.addColorStop(1, '#1f74de');
  g.save(); g.shadowColor = 'rgba(53,150,255,.5)'; g.shadowBlur = 16; g.fillStyle = bg;
  for (let i = 0; i < n; i++) {
    const h = Math.max(6, hs[i] * hmax), x = px + 40 + i * (bw + gap);
    rrect(g, x, mid - h, bw, h * 2, bw / 2); g.fill();
  }
  g.restore();
  g.save(); g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 24;
  const pb = g.createLinearGradient(0, mid - 52, 0, mid + 52); pb.addColorStop(0, '#62b2ff'); pb.addColorStop(1, '#1f74de');
  g.fillStyle = pb; g.beginPath(); g.arc(W / 2, mid, 52, 0, Math.PI * 2); g.fill(); g.restore();
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 3; g.beginPath(); g.arc(W / 2, mid, 52, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.moveTo(W / 2 - 15, mid - 24); g.lineTo(W / 2 + 25, mid); g.lineTo(W / 2 - 15, mid + 24); g.closePath(); g.fill();

  // stats
  const secs = o.seconds < 60 ? `${o.seconds.toFixed(1)} s` : `${Math.floor(o.seconds / 60)}:${String(Math.round(o.seconds % 60)).padStart(2, '0')}`;
  const chips = [secs, `${Math.round(o.bpm)} BPM`, `${o.sounds} sound${o.sounds === 1 ? '' : 's'}`, o.kind === 'song' ? 'Full song' : 'Loop'];
  g.font = '600 32px Outfit, system-ui, sans-serif';
  const cw = chips.map((s) => g.measureText(s).width + 56), cg = 18, total = cw.reduce((a, b) => a + b, 0) + cg * (chips.length - 1);
  let cx = (W - total) / 2; const cy = 1130, chh = 68;
  chips.forEach((s, i) => {
    g.fillStyle = '#1a1d23'; rrect(g, cx, cy, cw[i], chh, chh / 2); g.fill();
    g.strokeStyle = i === 1 ? 'rgba(53,150,255,.6)' : 'rgba(255,255,255,.08)'; g.lineWidth = 2; rrect(g, cx, cy, cw[i], chh, chh / 2); g.stroke();
    g.fillStyle = i === 1 ? '#8cc4ff' : INK; g.fillText(s, cx + cw[i] / 2, cy + 45);
    cx += cw[i] + cg;
  });

  // footer
  g.fillStyle = DIM; g.font = '600 28px Outfit, system-ui, sans-serif';
  g.fillText('Made with LewLoops  ·  Wardstar Games', W / 2, 1272);

  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('card'))), 'image/jpeg', 0.92));
}
