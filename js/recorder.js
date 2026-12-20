// Microphone capture to raw PCM (kept on the device), plus audio-file import.

export const MAX_SECONDS = 20;

export class MicRecorder {
  constructor(ctx) { this.ctx = ctx; this.chunks = []; this.length = 0; this.level = 0; }

  static supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }

  // Must be called from a tap. Resolves once recording has started.
  async start() {
    if (!MicRecorder.supported()) {
      const e = new Error('This browser has no microphone access here.'); e.name = 'NotSupportedError'; throw e;
    }
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
    });
    const c = this.ctx;
    if (c.state !== 'running') await c.resume().catch(() => {});
    this.src = c.createMediaStreamSource(this.stream);
    this.sink = c.createGain(); this.sink.gain.value = 0; this.sink.connect(c.destination);
    this.chunks = []; this.length = 0; this.sr = c.sampleRate;
    const take = (f) => {
      if (this.length >= MAX_SECONDS * this.sr) return;
      this.chunks.push(f); this.length += f.length;
      let m = 0; for (let i = 0; i < f.length; i += 8) m = Math.max(m, Math.abs(f[i]));
      this.level = Math.max(m, this.level * 0.85);
    };
    const proc = c.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = (e) => take(new Float32Array(e.inputBuffer.getChannelData(0)));
    this.src.connect(proc); proc.connect(this.sink);
    this.node = proc;
    this.startedAt = performance.now();
  }

  get seconds() { return this.length / (this.sr || 44100); }
  get full() { return this.length >= MAX_SECONDS * (this.sr || 44100); }

  stop() {
    try { this.src?.disconnect(); this.node?.disconnect(); this.sink?.disconnect(); } catch {}
    try { this.stream?.getTracks().forEach((t) => t.stop()); } catch {}
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    const out = new Float32Array(this.length); let o = 0;
    for (const ch of this.chunks) { out.set(ch, o); o += ch.length; }
    this.chunks = [];
    return { data: out, sr: this.sr || 44100 };
  }
}

export async function decodeFile(ctx, file) {
  const ab = await file.arrayBuffer();
  const audio = await new Promise((res, rej) => {
    const p = ctx.decodeAudioData(ab, res, rej);
    if (p && p.then) p.then(res, rej);
  });
  const n = audio.length, chs = audio.numberOfChannels, out = new Float32Array(Math.min(n, Math.round(audio.sampleRate * 30)));
  for (let c = 0; c < chs; c++) { const d = audio.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / chs; }
  return { data: out, sr: audio.sampleRate };
}

// Suggest trim points by skipping leading/trailing near-silence.
export function autoTrim(data, sr) {
  let peak = 0; for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const th = Math.max(0.01, peak * 0.06);
  let a = 0, b = data.length;
  while (a < b && Math.abs(data[a]) < th) a++;
  while (b > a && Math.abs(data[b - 1]) < th) b--;
  a = Math.max(0, a - Math.round(sr * 0.01));
  b = Math.min(data.length, b + Math.round(sr * 0.12));
  if (b - a < sr * 0.05) return [0, data.length];
  return [a, b];
}

// Cut, normalise and fade the edges of a clip.
export function finishClip(data, sr, a, b) {
  const out = data.slice(a, b);
  let m = 0; for (const v of out) m = Math.max(m, Math.abs(v));
  const g = m > 0 ? Math.min(8, 0.9 / m) : 1;
  const fi = Math.min(out.length, Math.round(sr * 0.004)), fo = Math.min(out.length, Math.round(sr * 0.02));
  for (let i = 0; i < out.length; i++) {
    let e = g;
    if (i < fi) e *= i / fi;
    if (i > out.length - fo) e *= (out.length - i) / fo;
    out[i] *= e;
  }
  return out;
}
