// Lightweight offline Service Worker: caches app shell and tiles/DEMs for zero-reception alpine use.
const SHELL_CACHE = 'terrain-shell-v1';
const TILE_CACHE = 'terrain-tiles-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(['./', './index.html', './manifest.webmanifest']).catch(() => {})));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== TILE_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isTile = /wmts\.geo\.admin\.ch|tiles\.mapterhorn\.com|tile\.opentopomap\.org|tile\.openstreetmap\.org|basemap\.at/i.test(url.hostname);
  if (isTile) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const fresh = await fetch(req);
        if (fresh.ok || fresh.type === 'opaque') cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      }),
    );
    return;
  }
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) caches.open(SHELL_CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))),
    );
  }
});
