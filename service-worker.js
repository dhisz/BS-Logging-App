/* service-worker.js — lets the app open with no internet connection.
   Bump VERSION whenever you upload changed files. The app then shows
   "A new version is ready — Update" to anyone who has it open. */
const VERSION = 'sugar-log-v9.2.1';
const FILES = [
  './',
  './index.html',
  './style.css',
  './units.js',
  './db.js',
  './events.js',
  './cgm.js',
  './foods.js',
  './history.js',
  './export.js',
  './import.js',
  './app.js',
  './jspdf.umd.min.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  // Download the new version, then wait until the app says "go" (see SKIP_WAITING).
  // On a phone's very first visit there is no older version, so it starts at once.
  event.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first (asking GitHub whether files changed, skipping the browser's
// 10-minute cache), cached copy when offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const sameOrigin = new URL(req.url).origin === self.location.origin;
  const netReq = sameOrigin ? new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : req;
  event.respondWith(
    fetch(netReq)
      .then(res => {
        if (sameOrigin && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
