// VITTORIA V12 — offline cache. Bump VERSION whenever any file changes.
const VERSION = 'v12-2026-12-15-1';
const SHELL = ["./", "index.html", "manifest.webmanifest", "css/v12.css", "js/app.js", "js/audio.js", "js/music.js", "js/presets.js", "js/recorder.js", "js/sequencer.js", "js/ui.js", "js/dsp/engine-worklet.js", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
    // keep web fonts for offline use after the first online visit
    if (res.ok && /fonts\.(googleapis|gstatic)\.com/.test(e.request.url)) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => hit)));
});
