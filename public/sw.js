// Lightweight offline Service Worker: caches app shell and bounded tiles/DEMs for zero-reception alpine use.
const SHELL_CACHE = 'terrain-shell-v1';
const TILE_CACHE = 'terrain-tiles-v1';
const MAX_TILE_ENTRIES = 600;

let trimPending = false;
async function trimTileCache(cache) {
  if (trimPending) return;
  trimPending = true;
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_TILE_ENTRIES) {
      const excess = keys.length - Math.floor(MAX_TILE_ENTRIES * 0.8);
      await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
    }
  } catch {
    /* ignore quota/trim errors */
  } finally {
    trimPending = false;
  }
}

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
        try {
          const fresh = await fetch(req);
          if (fresh.ok || fresh.type === 'opaque') {
            cache.put(req, fresh.clone()).then(() => trimTileCache(cache)).catch(() => {});
          }
          return fresh;
        } catch {
          return new Response(null, { status: 503, statusText: 'Offline' });
        }
      }),
    );
    return;
  }
  if (url.origin === self.location.origin && !url.pathname.startsWith('/proxy/')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !url.pathname.includes('/data/')) {
            caches.open(SHELL_CACHE).then((c) => c.put(req, res.clone())).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : new Response(null, { status: 503 }))),
        ),
    );
  }
});
