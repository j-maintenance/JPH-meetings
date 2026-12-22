// App-shell cache: the app opens even with a weak connection. Data calls are never cached.
const CACHE = 'jph-meetings-v60';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'core.js', 'actions.js', 'meetings.js', 'exports.js', 'mom.js', 'kpis.js', 'comms.js', 'sap.js', 'sap-parse.js', 'users-import.js', 'actions-import.js', 'ics.js', 'minutes-sync.js', 'outlook-import.js', 'i18n.js', 'config.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'brand/jesa-logo.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first so updates show immediately; fall back to the cache when offline.
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html'))));
});
