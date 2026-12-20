// Timeline drawn on a canvas that sits under a native scroller.
// Sounds arrive from pad taps during playback; here taps select, drags move.
// Times are free (not tied to the grid) unless Snap is on.
import { patBeats, quantize } from './song.js';
import { hasFx, hasLane, LANES, BIPOLAR, RES } from './fxdsp.js';
const FX_COL = { filter: '#3596FF', echo: '#8cc4ff', space: '#c3e0ff', jet: '#5fb0ff', lofi: '#9aa7b8', pitch: '#ffffff', scratch: '#ff8b96' };

const HEAD = 96, RULER = 24, ROW = 46, ADD = 46;
const BANK_COL = { drums: '#3596FF', bass: '#2f7fe6', keys: '#5fb0ff', fx: '#86c6ff', mine: '#c3e0ff' };

export class Timeline {
  constructor(app) {
    this.app = app;
    this.wrap = document.getElementById('tl');
    this.cv = document.getElementById('tlc');
    this.sc = document.getElementById('tls');
    this.sp = document.getElementById('tlsp');
    this.g = this.cv.getContext('2d');
    this.zoom = 1;
    this.drag = null;
    this.dirty = true;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.wrap);
    this.sc.addEventListener('scroll', () => { this.dirty = true; });
    this.bind();
    const loop = () => { this.frame(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  get pat() { return this.app.pattern(); }
  get beats() { return patBeats(this.pat); }
  get rows() { return this.app.project.layers; }
  get fxRow() { return hasFx(this.pat); }   // recorded DJ moves get a row under the layers
  get pxb() { return Math.max(4, ((this.W - HEAD - 18) / this.beats)) * this.zoom; }

  resize() {
    const r = this.wrap.getBoundingClientRect();
    this.W = Math.max(200, r.width); this.H = Math.max(100, r.height);
    const d = Math.min(3, window.devicePixelRatio || 1);
    this.dpr = d;
    this.cv.width = Math.round(this.W * d); this.cv.height = Math.round(this.H * d);
    this.layout();
  }
  layout() {
    if (!this.W || !this.app.project) return;
    this.sp.style.width = Math.ceil(HEAD + this.beats * this.pxb + 18) + 'px';
    this.sp.style.height = Math.ceil(RULER + (this.rows.length + (this.fxRow ? 1 : 0)) * ROW + ADD + 60) + 'px'; // room to scroll rows above the edit bar
    this.dirty = true;
  }
  setZoom(z, anchorBeat) {
    const old = this.pxb;
    const center = anchorBeat ?? ((this.sc.scrollLeft + (this.W - HEAD) / 2) / old);
    this.zoom = Math.max(1, Math.min(16, z));
    this.layout();
    this.sc.scrollLeft = Math.max(0, center * this.pxb - (this.W - HEAD) / 2);
    this.dirty = true;
  }

  beatToX(b) { return HEAD + b * this.pxb - this.sc.scrollLeft; }
  rowToY(i) { return RULER + i * ROW - this.sc.scrollTop; }

  // ----- input -----
  local(e) { const r = this.sc.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  // Every block under (x, y), closest onset first. The whole block is a target:
  // tapping the timeline only ever selects, it never adds sounds.
  hitEvents(x, y) {
    const row = Math.floor((y - RULER + this.sc.scrollTop) / ROW);
    if (row < 0 || row >= this.rows.length) return [];
    const layer = this.rows[row];
    const w = Math.max(28, this.blockW(layer.sound));
    const out = [];
    for (const ev of this.pat.events) {
      if (ev.layer !== layer.id || ev.t >= this.beats) continue;
      const ex = this.beatToX(ev.t);
      if (x >= ex - 12 && x <= ex + w) out.push({ ev, d: Math.abs(x - ex) });
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.ev);
  }
  hitEvent(x, y) { return this.hitEvents(x, y)[0] || null; }

  bind() {
    const sc = this.sc;
    // Stop the native scroll when a finger lands on a sound block, so it can be dragged.
    sc.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0], p = this.local(t);
      if (p.x > HEAD && p.y > RULER && this.hitEvent(p.x, p.y)) e.preventDefault();
    }, { passive: false });

    sc.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      this.app.unlock();
      const p = this.local(e);
      this.down = { x: p.x, y: p.y, id: e.pointerId, moved: false, t: performance.now() };
      if (p.y < RULER) { this.down.kind = 'ruler'; return; }
      if (p.x < HEAD) { this.down.kind = 'head'; return; }
      const hits = this.hitEvents(p.x, p.y);
      if (hits.length) {
        // keep the current selection as the drag target if it is under the finger
        const cur = this.app.selected;
        const ev = hits.includes(cur) ? cur : hits[0];
        this.down.kind = 'event';
        this.down.hits = hits;
        this.down.wasSelected = ev === cur;
        this.drag = { ev, t0: ev.t, layer0: ev.layer, started: false };
        this.app.select(ev);
        try { sc.setPointerCapture(e.pointerId); } catch {}
      } else this.down.kind = 'empty';
    });

    sc.addEventListener('pointermove', (e) => {
      if (!this.down || e.pointerId !== this.down.id) return;
      const p = this.local(e);
      const dx = p.x - this.down.x, dy = p.y - this.down.y;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) this.down.moved = true;
      if (this.down.kind === 'event' && this.drag && this.down.moved) {
        const d = this.drag;
        if (!d.started) { this.app.checkpoint(); d.started = true; }
        let t = d.t0 + dx / this.pxb;
        if (this.app.project.snap) t = quantize(t, this.app.project.grid);
        d.ev.t = Math.max(0, Math.min(this.beats - 1e-3, t));
        const row = Math.floor((p.y - RULER + sc.scrollTop) / ROW);
        if (row >= 0 && row < this.rows.length) d.ev.layer = this.rows[row].id;
        this.dirty = true;
        this.app.selChanged();
      }
    });

    const end = (e, cancelled) => {
      if (!this.down || e.pointerId !== this.down.id) return;
      const dn = this.down; this.down = null;
      const p = this.local(e);
      if (dn.kind === 'event') {
        const d = this.drag; this.drag = null;
        if (d && d.started) {
          this.app.commit('Moved');
          const layer = this.rows.find((l) => l.id === d.ev.layer);
          if (layer && d.ev.layer !== d.layer0) this.app.audition(layer.sound);
        } else if (!cancelled && dn.hits.length > 1) {
          // sounds stacked on top of each other: each tap picks the next one
          if (dn.wasSelected) {
            const i = dn.hits.indexOf(d.ev);
            this.app.select(dn.hits[(i + 1) % dn.hits.length]);
          }
          this.app.toast(`${dn.hits.length} sounds here. Tap again for the next one`);
        }
        return;
      }
      if (cancelled || dn.moved) return;
      if (dn.kind === 'head') {
        const row = Math.floor((p.y - RULER + sc.scrollTop) / ROW);
        if (row >= 0 && row < this.rows.length) {
          if (p.x > HEAD - 38) this.app.toggleMute(this.rows[row]);
          else this.app.openLayer(this.rows[row]);
        } else if (row === this.rows.length && this.fxRow) this.app.openFx();
        return;
      }
      // tapping an empty part of the timeline just clears the selection
      if (dn.kind === 'empty' && this.app.selected) this.app.select(null);
      else if (dn.kind === 'empty' && this.fxRow && Math.floor((p.y - RULER + sc.scrollTop) / ROW) === this.rows.length) this.app.openFx();
    };
    sc.addEventListener('pointerup', (e) => end(e, false));
    sc.addEventListener('pointercancel', (e) => {
      // native scroll took over; abandon any drag
      if (this.drag && this.drag.started) { this.drag.ev.t = this.drag.t0; this.drag.ev.layer = this.drag.layer0; this.app.commit(null, true); }
      this.drag = null; end(e, true);
    });
    // iOS Safari pinch → timeline zoom (instead of zooming the whole page)
    let z0 = 1;
    sc.addEventListener('gesturestart', (e) => { e.preventDefault(); z0 = this.zoom; });
    sc.addEventListener('gesturechange', (e) => { e.preventDefault(); this.setZoom(z0 * e.scale); });
    sc.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.setZoom(this.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }
    }, { passive: false });
  }

  blockW(sound) { return this.app.duration(sound) * (this.app.project.bpm / 60) * this.pxb; }

  // ----- drawing -----
  frame() {
    if (!this.app.project || !this.W) return;
    const pos = this.app.engine.position();
    const live = pos && pos.pat.id === this.pat.id;
    if (pos && this.app.followPlayhead && live && !this.down) {
      const x = this.beatToX(pos.beat);
      if (x < HEAD || x > this.W - 24) this.sc.scrollLeft = Math.max(0, pos.beat * this.pxb - (this.W - HEAD) * 0.25);
    }
    if (!this.dirty && !pos && !this.app.anyLit) return;
    this.dirty = false;
    this.draw(live ? pos : null);
  }

  draw(pos) {
    const g = this.g, W = this.W, H = this.H, pxb = this.pxb, p = this.app.project, pat = this.pat, beats = this.beats;
    if (!W) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#15181d'; g.fillRect(0, 0, W, H);
    const sx = this.sc.scrollLeft, sy = this.sc.scrollTop;
    const rows = this.rows;
    const endX = this.beatToX(beats);

    const fxRow = this.fxRow, nRows = rows.length + (fxRow ? 1 : 0);
    // row bands
    for (let i = 0; i <= nRows; i++) {
      const y = this.rowToY(i);
      if (y > H || y + ROW < RULER) continue;
      g.fillStyle = i === nRows ? '#14171c' : i === rows.length ? '#17161f' : (i % 2 ? '#181b21' : '#1b1f25');
      g.fillRect(HEAD, y, Math.max(0, endX - HEAD), ROW);
    }
    // grid (a guide only)
    const sub = 1 / p.grid;
    const showSub = pxb * sub >= 9;
    const b0 = Math.max(0, Math.floor(sx / pxb) - 1), b1 = Math.min(beats, Math.ceil((sx + W) / pxb) + 1);
    g.lineWidth = 1;
    if (showSub) {
      g.strokeStyle = p.snap ? 'rgba(53,150,255,.16)' : 'rgba(255,255,255,.04)';
      g.beginPath();
      for (let b = b0; b < b1; b += sub) { const x = Math.round(this.beatToX(b)) + 0.5; g.moveTo(x, RULER); g.lineTo(x, H); }
      g.stroke();
    }
    for (let b = b0; b <= b1; b++) {
      const x = Math.round(this.beatToX(b)) + 0.5;
      if (x < HEAD - 1) continue;
      g.strokeStyle = b % 4 === 0 ? 'rgba(255,255,255,.18)' : 'rgba(255,255,255,.08)';
      g.beginPath(); g.moveTo(x, RULER); g.lineTo(x, H); g.stroke();
    }
    // pattern end
    g.fillStyle = 'rgba(53,150,255,.5)'; g.fillRect(Math.round(endX) - 1, RULER, 2, H - RULER);

    // events
    const sel = this.app.selected;
    for (const ev of pat.events) {
      if (ev.t >= beats) continue;
      const li = rows.findIndex((l) => l.id === ev.layer);
      if (li < 0) continue;
      const layer = rows[li];
      const x = this.beatToX(ev.t), y = this.rowToY(li) + 5;
      const w = Math.max(10, Math.min(this.blockW(layer.sound), endX - x));
      if (x > W || x + w < HEAD || y > H || y + ROW < RULER) continue;
      const bank = this.app.bankOf(layer.sound);
      const col = BANK_COL[bank] || '#3596FF';
      const lit = this.app.litLevel(layer.sound);
      g.globalAlpha = layer.mute ? 0.28 : 0.45 + 0.55 * (ev.vel ?? 1);
      g.fillStyle = col;
      if (lit > 0) { g.shadowColor = '#3596FF'; g.shadowBlur = 14 * lit; }
      rr(g, x, y, w, ROW - 10, 6); g.fill();
      g.shadowBlur = 0;
      // waveform detail
      const pk = this.app.peaks(layer.sound);
      if (pk && w > 14) {
        g.fillStyle = 'rgba(10,20,40,.45)';
        const mid = y + (ROW - 10) / 2, hh = (ROW - 18) / 2, n = pk.length;
        const step = Math.max(2, w / n);
        for (let i = 0; i < n; i++) {
          const bx = x + 3 + i * step; if (bx > x + w - 3) break;
          const a = Math.max(0.5, pk[i] * hh);
          g.fillRect(bx, mid - a, Math.max(1, step - 1), a * 2);
        }
      }
      // hit point
      g.globalAlpha = 1;
      g.fillStyle = '#fff'; g.fillRect(x, y, 2, ROW - 10);
      if (ev === sel) { g.strokeStyle = '#fff'; g.lineWidth = 2; rr(g, x - 1, y - 1, w + 2, ROW - 8, 7); g.stroke(); g.lineWidth = 1; }
    }
    g.globalAlpha = 1;

    // pending hits of a layer being recorded: outlines until Finish Layer
    const tk = this.app.take;
    if (tk && tk.kind === 'layer') {
      g.setLineDash([4, 3]); g.lineWidth = 2;
      for (const h of tk.hits) {
        if (h.pat !== pat.id) continue;
        const li = rows.findIndex((l) => l.sound === h.sound);
        if (li < 0) continue;
        const x = this.beatToX(h.t), y = this.rowToY(li) + 5;
        const w = Math.max(10, Math.min(this.blockW(h.sound), endX - x));
        g.strokeStyle = '#ff8b96'; rr(g, x, y, w, ROW - 10, 6); g.stroke();
        g.fillStyle = 'rgba(255,77,94,.18)'; g.fill();
      }
      g.setLineDash([]); g.lineWidth = 1;
    }

    // recorded DJ moves: one line per effect
    if (fxRow) {
      const y = this.rowToY(rows.length), top = y + 6, h = ROW - 12;
      if (y < H && y + ROW > RULER) {
        const i0 = Math.max(0, Math.floor((sx / pxb) * RES) - 1), i1 = Math.min(beats * RES, Math.ceil(((sx + W) / pxb) * RES) + 1);
        g.lineWidth = 2;
        for (const lane of LANES) {
          const a = pat.fx[lane]; if (!hasLane(a)) continue;
          g.strokeStyle = FX_COL[lane]; g.fillStyle = FX_COL[lane];
          if (lane === 'scratch') {
            g.globalAlpha = 0.55;
            for (let i = i0; i < i1; i++) if (a[i] != null) { const x = this.beatToX(i / RES); g.fillRect(x, top + h * 0.15, Math.max(1, pxb / RES + 0.5), h * 0.7); }
            g.globalAlpha = 1;
            continue;
          }
          g.beginPath(); let pen = false;
          for (let i = i0; i < i1; i++) {
            const v = a[i];
            if (v == null) { pen = false; continue; }
            const x = this.beatToX(i / RES), yy = BIPOLAR[lane] ? top + h / 2 - v * h / 2 : top + h - v * h;
            if (pen) g.lineTo(x, yy); else { g.moveTo(x, yy); pen = true; }
          }
          g.stroke();
        }
        g.lineWidth = 1;
      }
    }

    // hint row (sounds are added by tapping pads while the loop plays)
    const ay = this.rowToY(nRows);
    if (ay < H && ay + ADD > RULER) {
      g.fillStyle = '#8cc4ff'; g.font = '600 13px Outfit, system-ui, sans-serif'; g.textBaseline = 'middle';
      const tk = this.app.take;
      const msg = tk ? (tk.kind === 'layer' ? 'Play along: new hits show as outlines' : 'Recording your first loop…')
        : rows.length ? 'Tap Add Layer to record more sounds' : 'Tap Record Loop, then play your beat on the pads';
      const room = W - HEAD - 24;
      if (g.measureText(msg).width <= room) g.fillText(msg, HEAD + 14, ay + ADD / 2);
      else {
        // narrow phones: wrap onto two lines
        const words = msg.split(' '); let a = '';
        while (words.length && g.measureText((a + ' ' + words[0]).trim()).width <= room) a = (a + ' ' + words.shift()).trim();
        g.fillText(a, HEAD + 14, ay + ADD / 2 - 9); g.fillText(words.join(' '), HEAD + 14, ay + ADD / 2 + 9);
      }
    }

    // playhead (illuminated)
    if (pos) {
      const x = this.beatToX(pos.beat);
      if (x >= HEAD - 2 && x <= W) {
        const grd = g.createLinearGradient(x - 14, 0, x + 2, 0);
        grd.addColorStop(0, 'rgba(53,150,255,0)'); grd.addColorStop(1, 'rgba(53,150,255,.28)');
        g.fillStyle = grd; g.fillRect(x - 14, RULER, 14, H - RULER);
        g.shadowColor = '#3596FF'; g.shadowBlur = 12;
        g.fillStyle = '#9fd0ff'; g.fillRect(x - 1, RULER, 2, H - RULER);
        g.shadowBlur = 0;
      }
    }

    // headers (frozen left column)
    g.fillStyle = '#1a1d23'; g.fillRect(0, RULER, HEAD, H - RULER);
    g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(HEAD - 1, RULER, 1, H - RULER);
    g.textBaseline = 'middle';
    for (let i = 0; i < rows.length; i++) {
      const y = this.rowToY(i);
      if (y > H || y + ROW < RULER) continue;
      const l = rows[i];
      const lit = this.app.litLevel(l.sound);
      if (lit > 0) { g.fillStyle = `rgba(53,150,255,${0.35 * lit})`; g.fillRect(0, y, HEAD - 1, ROW); }
      g.fillStyle = l.mute ? '#6b7380' : '#eef3f9';
      g.font = '700 13px Outfit, system-ui, sans-serif';
      g.fillText(fit(g, this.app.soundShort(l.sound), HEAD - 48), 10, y + ROW / 2 - 6);
      // volume bar
      g.fillStyle = '#2d323c'; g.fillRect(10, y + ROW / 2 + 7, HEAD - 52, 4);
      g.fillStyle = l.mute ? '#4a515d' : '#3596FF'; g.fillRect(10, y + ROW / 2 + 7, (HEAD - 52) * l.vol, 4);
      // mute toggle
      drawSpeaker(g, HEAD - 28, y + ROW / 2, l.mute);
      g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(0, y + ROW - 1, HEAD, 1);
    }
    if (fxRow) {
      const y = this.rowToY(rows.length);
      if (y < H && y + ROW > RULER) {
        g.fillStyle = this.app.fxRec ? '#ff8b96' : '#8cc4ff'; g.font = '700 13px Outfit, system-ui, sans-serif';
        g.fillText(this.app.fxRec ? '● FX' : 'FX moves', 10, y + ROW / 2 - 6);
        g.fillStyle = '#98a1b0'; g.font = '600 11px Outfit, system-ui, sans-serif';
        g.fillText('tap to clear', 10, y + ROW / 2 + 9);
      }
    }

    // ruler
    const recLive = !!(this.app.take && (this.app.take.started || this.app.engine.playing));
    g.fillStyle = recLive ? '#3a1d24' : '#1f232a'; g.fillRect(0, 0, W, RULER);
    g.font = '600 12px Outfit, system-ui, sans-serif'; g.textBaseline = 'middle';
    for (let b = b0; b <= b1; b++) {
      const x = this.beatToX(b);
      if (x < HEAD - 1 || b > beats) continue;
      if (b % 4 === 0) {
        g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(Math.round(x), 4, 1, RULER - 4);
        if (b < beats) { g.fillStyle = '#c9d2de'; g.fillText(String(b / 4 + 1), x + 4, RULER / 2); }
      } else if (pxb > 18) { g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(Math.round(x), RULER - 7, 1, 7); }
    }
    if (pos) {
      const x = this.beatToX(pos.beat);
      if (x >= HEAD - 6) {
        g.fillStyle = '#3596FF'; g.shadowColor = '#3596FF'; g.shadowBlur = 10;
        g.beginPath(); g.moveTo(x - 6, 2); g.lineTo(x + 6, 2); g.lineTo(x, RULER - 4); g.closePath(); g.fill(); g.shadowBlur = 0;
      }
    }
    g.fillStyle = '#1f232a'; g.fillRect(0, 0, HEAD, RULER);
    g.fillStyle = recLive ? '#ff8b96' : '#8cc4ff'; g.font = '700 12px Outfit, system-ui, sans-serif';
    g.fillText(recLive ? (tk && tk.kind === 'layer' ? '● LAYER' : '● REC') : `Pattern ${pat.name}`, 10, RULER / 2);
  }
}

function rr(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
function fit(g, s, w) {
  if (g.measureText(s).width <= w) return s;
  while (s.length > 1 && g.measureText(s + '…').width > w) s = s.slice(0, -1);
  return s + '…';
}
function drawSpeaker(g, x, y, muted) {
  g.save(); g.translate(x - 9, y - 9); g.scale(0.75, 0.75);
  g.lineWidth = 2.4; g.lineJoin = 'round'; g.lineCap = 'round';
  g.strokeStyle = muted ? '#ff8b96' : '#98a1b0';
  g.beginPath(); g.moveTo(4, 9.5); g.lineTo(7.5, 9.5); g.lineTo(12, 5.5); g.lineTo(12, 18.5); g.lineTo(7.5, 14.5); g.lineTo(4, 14.5); g.closePath(); g.stroke();
  g.beginPath();
  if (muted) { g.moveTo(16, 9.5); g.lineTo(21, 14.5); g.moveTo(21, 9.5); g.lineTo(16, 14.5); }
  else { g.arc(13, 12, 4, -0.9, 0.9); }
  g.stroke(); g.restore();
}

export const TL = { HEAD, RULER, ROW };
