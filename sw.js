// Lightweight offline Service Worker: caches app shell and bounded tiles/DEMs for zero-reception alpine use.
// Cache names: keep in sync with src/offline.ts (TILE_CACHE, OFFLINE_CACHE).
const SHELL_CACHE = 'terrain-shell-v2';
const TILE_CACHE = 'terrain-tiles-v2'; // browsing cache: bounded, entries expire
const OFFLINE_CACHE = 'terrain-offline-v1'; // "Download area": never trimmed, only cleared by the user
const KEEP = [SHELL_CACHE, TILE_CACHE, OFFLINE_CACHE];
const MAX_TILE_ENTRIES = 600;
// Hashed /assets/ files pile up with every build: keep the newest few dozen.
const MAX_SHELL_ENTRIES = 60;
const TILE_TTL = 30 * 24 * 3600 * 1000;
// Cross-origin responses hide their `date` header, so a cached tile carries its own fetch time.
const FETCHED_AT = 'x-sw-fetched-at';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest'];

const trimming = new Set();
async function trimCache(name, max, keep = []) {
  if (trimming.has(name)) return;
  trimming.add(name);
  try {
    const cache = await caches.open(name);
    const keys = (await cache.keys()).filter((k) => !keep.includes(k.url));
    if (keys.length > max) {
      const excess = keys.length - Math.floor(max * 0.8);
      await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
    }
  } catch {
    /* ignore quota/trim errors */
  } finally {
    trimming.delete(name);
  }
}

const scoped = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_FILES).catch(() => {})));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

async function stamped(response) {
  const headers = new Headers(response.headers);
  headers.set(FETCHED_AT, String(Date.now()));
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers });
}

const isFresh = (response) => Date.now() - Number(response.headers.get(FETCHED_AT) || 0) < TILE_TTL;

async function tile(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req);
  if (hit && isFresh(hit)) return hit;
  const saved = await caches.open(OFFLINE_CACHE).then((c) => c.match(req));
  if (saved) return saved;
  try {
    const fresh = await fetch(req);
    // Opaque responses can't be checked (an error page looks the same) and cost ~7 MB of quota each in Chrome.
    if (fresh.ok && fresh.type !== 'opaque') {
      stamped(fresh.clone())
        .then((r) => cache.put(req, r))
        .then(() => trimCache(TILE_CACHE, MAX_TILE_ENTRIES))
        .catch(() => {});
    } else if (hit) {
      return hit;
    }
    return fresh;
  } catch {
    return hit ?? new Response(null, { status: 503, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const isTile = /wmts\.geo\.admin\.ch|tiles\.mapterhorn\.com|tile\.opentopomap\.org|tile\.openstreetmap\.org|basemap\.at/i.test(url.hostname);
  if (isTile) {
    event.respondWith(tile(req));
    return;
  }
  if (url.origin !== self.location.origin || url.pathname.includes('/proxy/')) return;
  const keep = SHELL_FILES.map(scoped);
  if (url.pathname.includes('/assets/')) {
    // Hashed build output never changes under the same name: cache first.
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches
                .open(SHELL_CACHE)
                .then((c) => c.put(req, copy))
                .then(() => trimCache(SHELL_CACHE, MAX_SHELL_ENTRIES, keep))
                .catch(() => {});
            }
            return res;
          }),
      ),
    );
    return;
  }
  // The page itself (stored as index.html, whatever the query) and anything else same-origin:
  // network first, the cached shell when offline. Only the page is (re)stored.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && req.mode === 'navigate') {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put(scoped('./index.html'), copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((r) => r || (req.mode === 'navigate' ? caches.match(scoped('./index.html')) : new Response(null, { status: 503 }))),
      ),
  );
});
