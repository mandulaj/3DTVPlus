// Offline Backcountry PWA: Service Worker registration & "Download area for offline" tile pre-cacher.
import type * as maplibregl from 'maplibre-gl';
import { byId, defaultParam } from './layers/catalog';
import type { LayerManager } from './layers/manager';

// Cache names: keep in sync with public/sw.js, which serves tiles from both.
const TILE_CACHE = 'terrain-tiles-v2'; // browsing cache (trimmed, expires)
const OFFLINE_CACHE = 'terrain-offline-v1'; // "Download area": never trimmed
const DEM_TILES = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
const MAX_TILES = 160;

export function registerOfflineSw(): void {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('./sw.js').catch(() => {
    /* ignore in dev/unsupported contexts */
  });
}

function lngLatToTile(lng: number, lat: number, z: number): [number, number] {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return [Math.max(0, Math.min(n - 1, x)), Math.max(0, Math.min(n - 1, y))];
}

export async function downloadAreaForOffline(
  map: maplibregl.Map,
  layers: LayerManager,
  onProgress: (text: string) => void,
): Promise<void> {
  if (!('caches' in window)) {
    onProgress('Offline Cache API not available in this browser.');
    return;
  }
  const b = map.getBounds();
  const baseZ = Math.max(10, Math.min(14, Math.round(map.getZoom())));
  const zooms = [baseZ, Math.min(15, baseZ + 1)];
  const templates: string[] = [DEM_TILES];
  const baseDef = layers.baseId ? byId.get(layers.baseId) : undefined;
  if (baseDef?.kind === 'raster' && baseDef.tiles && !baseDef.needsKey && !baseDef.needsProxy) {
    templates.push(baseDef.param ? baseDef.tiles.replace('{param}', layers.baseParam ?? defaultParam(baseDef) ?? '') : baseDef.tiles);
  }

  const urls: string[] = [];
  for (const z of zooms) {
    const [x0, y0] = lngLatToTile(b.getWest(), b.getNorth(), z);
    const [x1, y1] = lngLatToTile(b.getEast(), b.getSouth(), z);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (const tpl of templates) {
          urls.push(tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
          if (urls.length >= MAX_TILES) break;
        }
        if (urls.length >= MAX_TILES) break;
      }
      if (urls.length >= MAX_TILES) break;
    }
    if (urls.length >= MAX_TILES) break;
  }

  const cache = await caches.open(OFFLINE_CACHE);
  let done = 0;
  let saved = 0;
  onProgress(`Downloading 0 / ${urls.length} tiles…`);
  for (let i = 0; i < urls.length; i += 6) {
    const batch = urls.slice(i, i + 6);
    await Promise.all(
      batch.map(async (url) => {
        try {
          if (!(await cache.match(url))) {
            const res = await fetch(url);
            if (res.ok) {
              await cache.put(url, res);
              saved++;
            }
          } else {
            saved++;
          }
        } catch {
          /* skip unreachable tile */
        } finally {
          done++;
        }
      }),
    );
    onProgress(`Downloading ${done} / ${urls.length} tiles…`);
  }
  onProgress(`Offline ready: ${saved} tiles cached for this area.`);
}

export async function clearOfflineCache(): Promise<void> {
  if (!('caches' in window)) return;
  await Promise.all([caches.delete(OFFLINE_CACHE), caches.delete(TILE_CACHE)]);
}
