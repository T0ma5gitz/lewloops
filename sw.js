// LewLoops offline cache. Network first, so a new deploy shows up on the next launch;
// the cached copy is used when offline. Scope is this folder only.
const CACHE = 'lewloops-v6.0.0';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'fonts/outfit-latin.woff2',
  'js/main.js', 'js/engine.js', 'js/song.js', 'js/synth.js', 'js/timeline.js', 'js/recorder.js', 'js/store.js', 'js/fxdsp.js', 'js/dj.js', 'js/intro.js', 'js/card.js', 'js/welcome.js', 'icons/avatar.png', 'icons/avatar-lg.webp',
  'icons/favicon-64.png', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lewloops-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
