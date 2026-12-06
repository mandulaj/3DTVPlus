// Shared LRU cache for Mapterhorn Terrarium DEM tile ImageBitmaps & Web Mercator helpers.
// Used by GpuShadows, GpuSnow, and topoOverlays so elevation tiles are never fetched/decoded twice.
import { DEM_TILES } from './map';

export const DEM_TILE_SIZE = 512;
export const DEM_GLOBAL_MAX_Z = 12;
const BITMAP_CACHE_LIMIT = 144;
const RAD = Math.PI / 180;

export const lngToMercX = (lng: number): number => (lng + 180) / 360;
export const latToMercY = (lat: number): number =>
  (1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2;
export const mercXToLng = (mx: number): number => mx * 360 - 180;
export const mercYToLat = (my: number): number => Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) / RAD;

const bitmaps = new Map<string, Promise<ImageBitmap | null>>();

/** Fetch and decode a single Terrarium DEM tile as an un-premultiplied ImageBitmap. */
export function fetchDemBitmap(z: number, x: number, y: number): Promise<ImageBitmap | null> {
  const n = 2 ** z;
  if (y < 0 || y >= n) return Promise.resolve(null);
  const wx = ((x % n) + n) % n;
  const key = `${z}/${wx}/${y}`;
  const hit = bitmaps.get(key);
  if (hit) {
    bitmaps.delete(key);
    bitmaps.set(key, hit);
    return hit;
  }
  const url = DEM_TILES.replace('{z}', String(z)).replace('{x}', String(wx)).replace('{y}', String(y));
  const p = fetch(url, { signal: AbortSignal.timeout(12000) })
    .then((r) => (r.ok ? r.blob() : null))
    .then((blob) => (blob ? createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }) : null))
    .catch(() => null)
    .then((bmp) => {
      // Never poison the cache with a transient failure (or 404 probe).
      if (!bmp && bitmaps.get(key) === p) bitmaps.delete(key);
      return bmp;
    });
  bitmaps.set(key, p);
  if (bitmaps.size > BITMAP_CACHE_LIMIT) {
    const oldestKey = bitmaps.keys().next().value!;
    bitmaps.delete(oldestKey);
  }
  return p;
}

export interface DemBlock {
  z: number;
  x: number;
  y: number;
}

export interface LoadedDemBlock {
  block: DemBlock;
  tiles: { col: number; row: number; bmp: ImageBitmap | null }[];
}

/**
 * Fetch an `across × across` block of DEM tiles.
 * When `block.z > DEM_GLOBAL_MAX_Z` (regions where Mapterhorn only publishes tiles up to z12),
 * if any tile in the block returns 404/null, cleanly falls back to a `z = DEM_GLOBAL_MAX_Z` block
 * covering the same center so packed Terrarium RGB bytes are never mixed across resolutions.
 */
export async function fetchDemBlock(block: DemBlock, across = 3): Promise<LoadedDemBlock> {
  const load = async (b: DemBlock) => {
    const n = 2 ** b.z;
    const reqs: { col: number; row: number; p: Promise<ImageBitmap | null> }[] = [];
    for (let col = 0; col < across; col++) {
      for (let row = 0; row < across; row++) {
        const y = b.y + row;
        reqs.push({
          col,
          row,
          p: y < 0 || y >= n ? Promise.resolve(null) : fetchDemBitmap(b.z, b.x + col, y),
        });
      }
    }
    const resolved = await Promise.all(reqs.map((r) => r.p));
    return reqs.map((r, i) => ({ col: r.col, row: r.row, bmp: resolved[i] }));
  };

  const tiles = await load(block);
  if (block.z > DEM_GLOBAL_MAX_Z && tiles.some((t) => t.bmp === null)) {
    const scale = 2 ** (DEM_GLOBAL_MAX_Z - block.z);
    const n = 2 ** DEM_GLOBAL_MAX_Z;
    const cx = (block.x + across / 2) * scale;
    const cy = (block.y + across / 2) * scale;
    const fallback: DemBlock = {
      z: DEM_GLOBAL_MAX_Z,
      x: Math.floor(cx) - Math.floor(across / 2),
      y: Math.max(0, Math.min(n - across, Math.floor(cy) - Math.floor(across / 2))),
    };
    return { block: fallback, tiles: await load(fallback) };
  }
  return { block, tiles };
}

/**
 * Fetch a tile at (z, x, y) or, if > z12 is unavailable outside high-res regions,
 * return the covering z12 tile plus the sub-rectangle (in normalized [0..1] tile coords) to slice.
 */
export async function fetchDemTileOrFallback(
  z: number,
  x: number,
  y: number,
): Promise<{ bmp: ImageBitmap; u0: number; v0: number; span: number } | null> {
  const direct = await fetchDemBitmap(z, x, y);
  if (direct) return { bmp: direct, u0: 0, v0: 0, span: 1 };
  if (z <= DEM_GLOBAL_MAX_Z) return null;
  const shift = z - DEM_GLOBAL_MAX_Z;
  const fx = x >> shift;
  const fy = y >> shift;
  const fallback = await fetchDemBitmap(DEM_GLOBAL_MAX_Z, fx, fy);
  if (!fallback) return null;
  const across = 2 ** shift;
  const span = 1 / across;
  return {
    bmp: fallback,
    u0: (x - (fx << shift)) * span,
    v0: (y - (fy << shift)) * span,
    span,
  };
}
