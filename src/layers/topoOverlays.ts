// Client-side global topography overlays computed directly from Mapterhorn Terrarium DEM tiles:
// - topo://slope/{z}/{x}/{y}  (30-35° yellow, 35-40° orange, 40-45° red, >45° purple)
// - topo://aspect/{z}/{x}/{y} (8-sector compass aspect wheel on slopes >= 10°)
import * as maplibregl from 'maplibre-gl';
import { DEM_TILES } from '../map';
import type { Legend } from './slf';

const N = 256;
const CIRCUMFERENCE = 40075016.686;
const RAD = Math.PI / 180;

export const SLOPE_LEGEND: Legend = {
  title: 'Slope angle (DEM)',
  entries: [
    { color: '#ffe14d', label: '30–35°' },
    { color: '#ff9800', label: '35–40°' },
    { color: '#f44336', label: '40–45°' },
    { color: '#9c27b0', label: '>45°' },
  ],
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
  const url = DEM_TILES.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const p = fetch(url, { signal: AbortSignal.timeout(12000) })
    .then((r) => (r.ok ? r.blob() : null))
    .then(async (blob) => {
      if (!blob) return null;
      const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const size = bmp.width;
      const canvas = new OffscreenCanvas(size, size);
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const px = ctx.getImageData(0, 0, size, size).data;
      const f = Math.max(1, size / N);
      const out = new Float32Array(N * N);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const o = (Math.floor(j * f) * size + Math.floor(i * f)) * 4;
          out[j * N + i] = px[o] * 256 + px[o + 1] + px[o + 2] / 256 - 32768;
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
    const m = /^topo:\/\/(slope|aspect)\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`bad topo url ${params.url}`);
    const mode = m[1] as 'slope' | 'aspect';
    const z = Number(m[2]);
    const x = Number(m[3]);
    const y = Number(m[4]);
    const heights = await loadDemHeights(z, x, y);
    const rgba = new Uint8ClampedArray(N * N * 4);
    if (heights) {
      const count = 2 ** z;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / count))) * 180) / Math.PI;
      const cellM = (CIRCUMFERENCE * Math.cos(lat * RAD)) / (count * N);
      const twoCell = 2 * cellM;
      for (let j = 0; j < N; j++) {
        const j0 = j > 0 ? j - 1 : 0;
        const j1 = j < N - 1 ? j + 1 : N - 1;
        for (let i = 0; i < N; i++) {
          const i0 = i > 0 ? i - 1 : 0;
          const i1 = i < N - 1 ? i + 1 : N - 1;
          const dzdx = (heights[j * N + i1] - heights[j * N + i0]) / twoCell;
          const dzdy = (heights[j0 * N + i] - heights[j1 * N + i]) / twoCell; // +y north
          const deg = Math.atan(Math.hypot(dzdx, dzdy)) / RAD;
          const o = (j * N + i) * 4;
          if (mode === 'slope') {
            if (deg < 30) continue;
            if (deg < 35) {
              rgba[o] = 255; rgba[o + 1] = 225; rgba[o + 2] = 77; rgba[o + 3] = 215;
            } else if (deg < 40) {
              rgba[o] = 255; rgba[o + 1] = 152; rgba[o + 2] = 0; rgba[o + 3] = 225;
            } else if (deg < 45) {
              rgba[o] = 244; rgba[o + 1] = 67; rgba[o + 2] = 54; rgba[o + 3] = 230;
            } else {
              rgba[o] = 156; rgba[o + 1] = 39; rgba[o + 2] = 176; rgba[o + 3] = 235;
            }
          } else {
            if (deg < 10) continue;
            const aspectDeg = ((Math.atan2(-dzdx, -dzdy) / RAD) + 360) % 360;
            const sector = Math.round(aspectDeg / 45) % 8;
            const rgb = ASPECT_RGB[sector];
            rgba[o] = rgb[0]; rgba[o + 1] = rgb[1]; rgba[o + 2] = rgb[2]; rgba[o + 3] = 185;
          }
        }
      }
    }
    const bitmap = await createImageBitmap(new ImageData(rgba, N, N));
    return { data: bitmap };
  });
}
