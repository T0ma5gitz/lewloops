// Local-only persistence: projects + recorded samples live in this device's IndexedDB.
// Falls back to memory (and localStorage for projects) if IndexedDB is unavailable.

const DB_NAME = 'lewloops';
const DB_VER = 1;
let dbp = null;
const mem = { projects: new Map(), samples: new Map() };

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('samples')) db.createObjectStore('samples', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  if (!db) return fn(null);
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const req2p = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function saveProject(p) {
  const copy = JSON.parse(JSON.stringify(p));
  copy.updated = Date.now();
  p.updated = copy.updated;
  const db = await open();
  if (!db) {
    mem.projects.set(copy.id, copy);
    try { localStorage.setItem('lewloops.p.' + copy.id, JSON.stringify(copy)); } catch {}
    return;
  }
  await tx('projects', 'readwrite', (s) => { s.put(copy); });
}

export async function loadProject(id) {
  const db = await open();
  if (!db) {
    if (mem.projects.has(id)) return mem.projects.get(id);
    try { const j = localStorage.getItem('lewloops.p.' + id); return j ? JSON.parse(j) : null; } catch { return null; }
  }
  return tx('projects', 'readonly', (s) => req2p(s.get(id)));
}

export async function listProjects() {
  const db = await open();
  let all;
  if (!db) all = [...mem.projects.values()];
  else all = await tx('projects', 'readonly', (s) => req2p(s.getAll()));
  return (all || []).map((p) => ({ id: p.id, name: p.name, updated: p.updated || 0, bpm: p.bpm }))
    .sort((a, b) => b.updated - a.updated);
}

export async function deleteProject(id) {
  const db = await open();
  if (!db) { mem.projects.delete(id); try { localStorage.removeItem('lewloops.p.' + id); } catch {} return; }
  await tx('projects', 'readwrite', (s) => { s.delete(id); });
}

export async function saveSample(sample) {
  const db = await open();
  if (!db) { mem.samples.set(sample.id, sample); return; }
  // Store PCM as an ArrayBuffer copy (structured-clone friendly everywhere).
  const rec = { ...sample, data: sample.data.buffer.slice(sample.data.byteOffset, sample.data.byteOffset + sample.data.byteLength) };
  await tx('samples', 'readwrite', (s) => { s.put(rec); });
}

export async function listSamples() {
  const db = await open();
  let all;
  if (!db) all = [...mem.samples.values()];
  else all = await tx('samples', 'readonly', (s) => req2p(s.getAll()));
  return (all || []).map((r) => ({ ...r, data: r.data instanceof Float32Array ? r.data : new Float32Array(r.data) }))
    .sort((a, b) => (a.created || 0) - (b.created || 0));
}

export async function deleteSample(id) {
  const db = await open();
  if (!db) { mem.samples.delete(id); return; }
  await tx('samples', 'readwrite', (s) => { s.delete(id); });
}

export function getPref(k, d) { try { const v = localStorage.getItem('lewloops.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }
export function setPref(k, v) { try { localStorage.setItem('lewloops.' + k, JSON.stringify(v)); } catch {} }

// Ask the browser not to evict our data (best effort, no prompt on iOS).
export function persist() { try { navigator.storage?.persist?.(); } catch {} }
