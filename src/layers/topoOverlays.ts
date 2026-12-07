// Client-side global topography overlays computed directly from Mapterhorn Terrarium DEM tiles:
// - topo://slope/{z}/{x}/{y}    (5° increments from 30° to 55°+: yellow -> orange -> red -> crimson -> purple -> deep indigo)
// - topo://aspect/{z}/{x}/{y}   (8-sector compass aspect wheel on slopes >= 10°)
// - topo://contours/{z}/{x}/{y} (adaptive anti-aliased contour lines with major index intervals, crisp over aerials & snow)
import * as maplibregl from 'maplibre-gl';
import { fetchDemTileOrFallback } from '../demCache';
import type { Legend } from './slf';

const N = 256;
const CIRCUMFERENCE = 40075016.686;
const RAD = Math.PI / 180;

export const SLOPE_BANDS: readonly { min: number; max: number; hex: string; label: string; rgba: [number, number, number, number] }[] = [
  { min: 30, max: 35, hex: '#ffe14d', label: '30–35°', rgba: [255, 225, 77, 210] },
  { min: 35, max: 40, hex: '#ff9800', label: '35–40°', rgba: [255, 152, 0, 220] },
  { min: 40, max: 45, hex: '#f44336', label: '40–45°', rgba: [244, 67, 54, 228] },
  { min: 45, max: 50, hex: '#c2185b', label: '45–50°', rgba: [194, 24, 91, 232] },
  { min: 50, max: 55, hex: '#8e24aa', label: '50–55°', rgba: [142, 36, 170, 236] },
  { min: 55, max: 90, hex: '#311b92', label: '55°+', rgba: [49, 27, 146, 242] },
];

/** Map a slope angle in degrees to its 5°-granularity RGBA colour, or null below 30°. */
export function slopeRgba(deg: number): [number, number, number, number] | null {
  if (!Number.isFinite(deg) || deg < 30) return null;
  if (deg < 35) return SLOPE_BANDS[0].rgba;
  if (deg < 40) return SLOPE_BANDS[1].rgba;
  if (deg < 45) return SLOPE_BANDS[2].rgba;
  if (deg < 50) return SLOPE_BANDS[3].rgba;
  if (deg < 55) return SLOPE_BANDS[4].rgba;
  return SLOPE_BANDS[5].rgba;
}

export const SLOPE_LEGEND: Legend = {
  title: 'Slope angle (DEM, 5° steps)',
  entries: SLOPE_BANDS.map((b) => ({ color: b.hex, label: b.label })),
};

export const ASPECT_RGB: [number, number, number][] = [
  [37, 99, 235],   // N  #2563eb
  [6, 182, 212],   // NE #06b6d4
  [34, 197, 94],   // E  #22c55e
  [234, 179, 8],   // SE #eab308
  [249, 115, 22],  // S  #f97316
  [239, 68, 68],   // SW #ef4444
  [217, 70, 239],  // W  #d946ef
  [99, 102, 241],  // NW #6366f1
];

export const ASPECT_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export const ASPECT_HEX = ['#2563eb', '#06b6d4', '#22c55e', '#eab308', '#f97316', '#ef4444', '#d946ef', '#6366f1'] as const;

/** The eight aspect colours as a compass wheel, north at the top; `size` in px (letters are left out of a small one's north-east … north-west). */
export function aspectPolarWheelSvg(size = 108): string {
  const small = size < 70;
  const cx = 56;
  const cy = 56;
  const rOut = 48;
  const rIn = 12;
  const rLbl = 33;
  const wedges = ASPECT_DIRS.map((dir, i) => {
    const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180;
    const a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180;
    const am = ((i * 45 - 90) * Math.PI) / 180;
    const x0 = (cx + rOut * Math.cos(a0)).toFixed(1);
    const y0 = (cy + rOut * Math.sin(a0)).toFixed(1);
    const x1 = (cx + rOut * Math.cos(a1)).toFixed(1);
    const y1 = (cy + rOut * Math.sin(a1)).toFixed(1);
    const xi0 = (cx + rIn * Math.cos(a1)).toFixed(1);
    const yi0 = (cy + rIn * Math.sin(a1)).toFixed(1);
    const xi1 = (cx + rIn * Math.cos(a0)).toFixed(1);
    const yi1 = (cy + rIn * Math.sin(a0)).toFixed(1);
    const lx = (cx + rLbl * Math.cos(am)).toFixed(1);
    const ly = (cy + rLbl * Math.sin(am) + 3.5).toFixed(1);
    const textCol = i === 3 ? '#111' : '#fff';
    return (
      `<path d="M${xi1},${yi1}L${x0},${y0}A${rOut},${rOut} 0 0,1 ${x1},${y1}L${xi0},${yi0}A${rIn},${rIn} 0 0,0 ${xi1},${yi1}Z" fill="${ASPECT_HEX[i]}" stroke="#1e2430" stroke-width="1"/>` +
      (small && dir.length > 1 ? '' : `<text x="${lx}" y="${small ? (Number(ly) + 2).toFixed(1) : ly}" text-anchor="middle" font-size="${small ? 17 : 9.5}" font-weight="700" fill="${textCol}">${dir}</text>`)
    );
  }).join('');
  return `<svg class="aspect-polar-legend" viewBox="0 0 112 112" width="${size}" height="${size}" role="img" aria-label="Slope aspect compass wheel">${wedges}<circle cx="${cx}" cy="${cy}" r="${rIn}" fill="var(--bg, #18202c)" stroke="#1e2430" stroke-width="1"/></svg>`;
}

export const ASPECT_LEGEND: Legend = {
  title: 'Slope aspect (DEM, ≥10°)',
  entries: [],
  svg: aspectPolarWheelSvg(),
};

export const CONTOURS_LEGEND: Legend = {
  title: 'Contour lines (DEM, global)',
  subtitle: '10/50 m (z14+) · 20/100 m (z13) · 50/250 m (z12)',
  entries: [
    { color: '#5c3b1e', label: 'Index contour (major)' },
    { color: '#8a623c', label: 'Intermediate contour' },
  ],
};

/** Adaptive minor/major contour elevation intervals (metres) by tile zoom level. */
export function contourIntervals(z: number): { minor: number; major: number } {
  if (z >= 14) return { minor: 10, major: 50 };
  if (z === 13) return { minor: 20, major: 100 };
  if (z === 12) return { minor: 50, major: 250 };
  return { minor: 100, major: 500 };
}

/**
 * Analytic anti-aliased contour shading for a single pixel given elevation `h` (m)
 * and elevation change per pixel `dhPerPx` (m/px). Returns RGBA or null when transparent.
 */
export function contourRgba(h: number, dhPerPx: number, minor: number, major: number): [number, number, number, number] | null {
  if (!Number.isFinite(h) || h < 1 || !Number.isFinite(dhPerPx) || dhPerPx < 0.02) return null;
  // Distance in elevation metres to nearest major & minor contour
  const distMajorM = Math.abs(h - Math.round(h / major) * major);
  const distMinorM = Math.abs(h - Math.round(h / minor) * minor);

  // Convert vertical distance to perpendicular screen-space pixels (clamp dhPerPx on extreme cliffs so lines don't vanish or merge into blobs)
  const effDh = Math.max(0.35, dhPerPx);
  const distMajorPx = distMajorM / effDh;
  const distMinorPx = distMinorM / effDh;

  // Major index contour (rich dark sepia/espresso with subtle pale halo for dark aerials)
  if (distMajorPx < 1.35) {
    if (distMajorPx < 0.85) {
      const a = Math.round(235 * (1 - Math.max(0, (distMajorPx - 0.35) / 0.5)));
      return [74, 46, 22, a];
    }
    const haloA = Math.round(95 * (1 - (distMajorPx - 0.85) / 0.5));
    return [255, 250, 240, haloA];
  }

  // Hide minor contours on ultra-steep cliffs where lines would pack closer than ~2.5 px apart
  if (minor / effDh < 2.6) return null;

  if (distMinorPx < 0.72) {
    const a = Math.round(165 * (1 - Math.max(0, (distMinorPx - 0.22) / 0.5)));
    return [122, 86, 52, a];
  }
  return null;
}

const demCache = new Map<string, Promise<Float32Array | null>>();
const CACHE_LIMIT = 80;

function loadDemHeights(z: number, x: number, y: number): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`;
  const hit = demCache.get(key);
  if (hit) {
    demCache.delete(key);
    demCache.set(key, hit);
    return hit;
  }
  const p = fetchDemTileOrFallback(z, x, y)
    .then((tile) => {
      if (!tile) return null;
      const { bmp, u0, v0, span } = tile;
      const size = bmp.width;
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      const px = ctx.getImageData(0, 0, size, size).data;

      // Bilinear height sampling on unpacked Terrarium heights (handles z12 fallback cleanly without byte carry corruption)
      const unpack = (ix: number, iy: number) => {
        const cx = Math.max(0, Math.min(size - 1, ix));
        const cy = Math.max(0, Math.min(size - 1, iy));
        const o = (cy * size + cx) * 4;
        return px[o] * 256 + px[o + 1] + px[o + 2] / 256 - 32768;
      };
      const out = new Float32Array(N * N);
      for (let j = 0; j < N; j++) {
        const sy = (v0 + ((j + 0.5) / N) * span) * size - 0.5;
        const iy = Math.floor(sy);
        const fy = sy - iy;
        for (let i = 0; i < N; i++) {
          const sx = (u0 + ((i + 0.5) / N) * span) * size - 0.5;
          const ix = Math.floor(sx);
          const fx = sx - ix;
          if (span === 1 && size >= N) {
            out[j * N + i] = unpack(Math.round(sx), Math.round(sy));
          } else {
            const h00 = unpack(ix, iy);
            const h10 = unpack(ix + 1, iy);
            const h01 = unpack(ix, iy + 1);
            const h11 = unpack(ix + 1, iy + 1);
            const top = h00 + (h10 - h00) * fx;
            const bot = h01 + (h11 - h01) * fx;
            out[j * N + i] = top + (bot - top) * fy;
          }
        }
      }
      return out;
    })
    .catch(() => null);
  demCache.set(key, p);
  if (demCache.size > CACHE_LIMIT) demCache.delete(demCache.keys().next().value!);
  return p;
}

let registered = false;

export function registerTopoProtocol(): void {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol('topo', async (params) => {
    const m = /^topo:\/\/(slope|aspect|contours)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`bad topo url ${params.url}`);
    const mode = m[1] as 'slope' | 'aspect' | 'contours';
    const z = Number(m[2]);
    const x = Number(m[3]);
    const y = Number(m[4]);
    const heights = await loadDemHeights(z, x, y);
    const rgba = new Uint8ClampedArray(N * N * 4);
    if (heights) {
      const count = 2 ** z;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / count))) * 180) / Math.PI;
      const cellM = (CIRCUMFERENCE * Math.cos(lat * RAD)) / (count * N);
      const eightCell = 8 * cellM;
      const intervals = mode === 'contours' ? contourIntervals(z) : null;
      for (let j = 0; j < N; j++) {
        const j0 = j > 0 ? j - 1 : 0;
        const j1 = j < N - 1 ? j + 1 : N - 1;
        for (let i = 0; i < N; i++) {
          const i0 = i > 0 ? i - 1 : 0;
          const i1 = i < N - 1 ? i + 1 : N - 1;
          // Horn 3×3 weighted gradient (smoother & more accurate for 5° bands and anti-aliased contours)
          const zNW = heights[j0 * N + i0];
          const zN = heights[j0 * N + i];
          const zNE = heights[j0 * N + i1];
          const zW = heights[j * N + i0];
          const zC = heights[j * N + i];
          const zE = heights[j * N + i1];
          const zSW = heights[j1 * N + i0];
          const zS = heights[j1 * N + i];
          const zSE = heights[j1 * N + i1];
          const dzdx = (zNE + 2 * zE + zSE - (zNW + 2 * zW + zSW)) / eightCell;
          const dzdy = (zNW + 2 * zN + zNE - (zSW + 2 * zS + zSE)) / eightCell; // +y north
          const grad = Math.hypot(dzdx, dzdy);
          const o = (j * N + i) * 4;
          if (mode === 'contours') {
            const col = contourRgba(zC, grad * cellM, intervals!.minor, intervals!.major);
            if (!col) continue;
            rgba[o] = col[0];
            rgba[o + 1] = col[1];
            rgba[o + 2] = col[2];
            rgba[o + 3] = col[3];
          } else {
            const deg = Math.atan(grad) / RAD;
            if (mode === 'slope') {
              const col = slopeRgba(deg);
              if (!col) continue;
              rgba[o] = col[0];
              rgba[o + 1] = col[1];
              rgba[o + 2] = col[2];
              rgba[o + 3] = col[3];
            } else {
              if (deg < 10) continue;
              const aspectDeg = ((Math.atan2(-dzdx, -dzdy) / RAD) + 360) % 360;
              const sector = Math.round(aspectDeg / 45) % 8;
              const rgb = ASPECT_RGB[sector];
              rgba[o] = rgb[0];
              rgba[o + 1] = rgb[1];
              rgba[o + 2] = rgb[2];
              rgba[o + 3] = 185;
            }
          }
        }
      }
    }
    const bitmap = await createImageBitmap(new ImageData(rgba, N, N));
    return { data: bitmap };
  });
}
