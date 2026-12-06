// GeoSphere Austria SNOWGRID-CL (1 km daily snow depth & SWE, CC BY 4.0, keyless, CORS *).
// Renders a gridded overlay over Austria (before SLOT.overlay), exposes a SnowSampler for the
// route planner (ConditionsRegistry), and provides snow-depth points for Estimated Snow live priors.
import type * as maplibregl from 'maplibre-gl';
import type { CanvasSource } from 'maplibre-gl';
import { SLOT } from '../map';
import { status } from '../ui/status';
import type { Legend, SnowSampler } from './slf';

const SNOWGRID_API = 'https://dataset.api.hub.geosphere.at/v1/grid/historical/snowgrid_cl-v2-1d-1km';
const ATTRIBUTION = '© <a href="https://data.hub.geosphere.at" target="_blank">GeoSphere Austria</a> SNOWGRID-CL (CC BY 4.0)';
const SOURCE_ID = 'geosphere-snowgrid';
const LAYER_ID = 'geosphere-snowgrid';

// Austria bounding box for full-country SNOWGRID rendering
const AT_BBOX: [south: number, west: number, north: number, east: number] = [46.35, 9.5, 49.05, 17.2];
const GRID_COLS = 180;
const GRID_ROWS = 90;
const CACHE_TTL_MS = 30 * 60_000;

export const SNOWGRID_PRODUCTS = {
  snow_depth: { name: 'SNOWGRID snow depth (AT)', short: 'Depth', unit: 'cm', param: 'snow_depth' },
  swe_tot: { name: 'SNOWGRID snow water equiv. (AT)', short: 'SWE', unit: 'mm', param: 'swe_tot' },
} as const;
export type SnowgridProduct = keyof typeof SNOWGRID_PRODUCTS;

export interface SnowgridPoint {
  lng: number;
  lat: number;
  value: number; // cm for snow_depth, mm (kg/m²) for swe_tot
}

export interface SnowgridGrid {
  product: SnowgridProduct;
  date: string;
  west: number;
  south: number;
  east: number;
  north: number;
  cols: number;
  rows: number;
  /** Row-major (north -> south, west -> east), NaN where no data. */
  values: Float32Array;
}

type ColorStop = [threshold: number, hex: string, rgb: [number, number, number]];

const DEPTH_STOPS: ColorStop[] = [
  [5, '#d6f0ff', [214, 240, 255]],
  [20, '#8dd3ff', [141, 211, 255]],
  [50, '#38a1f3', [56, 161, 243]],
  [100, '#1d5fd6', [29, 95, 214]],
  [150, '#5a3ec8', [90, 62, 200]],
  [250, '#9c27b0', [156, 39, 176]],
];

const SWE_STOPS: ColorStop[] = [
  [10, '#e0f7fa', [224, 247, 250]],
  [50, '#80deea', [128, 222, 234]],
  [150, '#26a69a', [38, 166, 154]],
  [300, '#0277bd', [2, 119, 189]],
  [500, '#283593', [40, 53, 147]],
  [800, '#6a1b9a', [106, 27, 154]],
];

export function snowgridColor(product: SnowgridProduct, value: number): { hex: string; rgb: [number, number, number] } | null {
  if (!Number.isFinite(value) || value < 2) return null;
  const stops = product === 'snow_depth' ? DEPTH_STOPS : SWE_STOPS;
  let chosen = stops[0];
  for (const s of stops) if (value >= s[0]) chosen = s;
  return { hex: chosen[1], rgb: chosen[2] };
}

export function snowgridLegend(product: SnowgridProduct, date: string): Legend {
  const spec = SNOWGRID_PRODUCTS[product];
  const stops = product === 'snow_depth' ? DEPTH_STOPS : SWE_STOPS;
  return {
    title: spec.name,
    subtitle: `${date} · 1 km (GeoSphere AT)`,
    unit: spec.unit,
    entries: stops.map((s, i) => ({
      color: s[1],
      label: i + 1 < stops.length ? `${s[0]}–${stops[i + 1][0]}` : `> ${s[0]}`,
    })),
  };
}

/**
 * Parse GeoSphere Data Hub GeoJSON grid response (handles both MultiPoint grid feature
 * and individual Point features, automatically normalizing `snow_depth` metres -> cm).
 */
export function parseSnowgridGeoJson(json: any, product: SnowgridProduct): SnowgridPoint[] {
  const features = Array.isArray(json?.features) ? json.features : [];
  const points: SnowgridPoint[] = [];

  for (const f of features) {
    const geom = f?.geometry;
    const paramObj = f?.properties?.parameters?.[product];
    if (!geom || !paramObj) continue;
    const unit = String(paramObj.unit ?? '').toLowerCase();
    const scale = product === 'snow_depth' && (unit === 'm' || unit === 'meter' || unit === 'meters') ? 100 : 1;
    const data: unknown[] = Array.isArray(paramObj.data) ? paramObj.data : [];

    if (geom.type === 'MultiPoint' && Array.isArray(geom.coordinates)) {
      const coords = geom.coordinates as [number, number][];
      // MultiPoint grid responses contain N coordinates; if multiple timestamps exist, data has T * N entries (take last day).
      const count = coords.length;
      const offset = data.length >= count ? data.length - count : 0;
      for (let i = 0; i < count; i++) {
        const raw = data[offset + i];
        if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
        const c = coords[i];
        if (!Array.isArray(c) || c.length < 2) continue;
        points.push({ lng: Number(c[0]), lat: Number(c[1]), value: Math.max(0, raw * scale) });
      }
    } else if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      const raw = data.length ? data[data.length - 1] : null;
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      points.push({ lng: Number(geom.coordinates[0]), lat: Number(geom.coordinates[1]), value: Math.max(0, raw * scale) });
    }
  }
  return points;
}

/** Rasterize irregular/projected GeoJSON points onto a regular WGS84 grid with 1-cell hole fill. */
export function rasterizeSnowgrid(
  points: SnowgridPoint[],
  product: SnowgridProduct,
  date: string,
  bbox: [number, number, number, number],
  cols = GRID_COLS,
  rows = GRID_ROWS,
): SnowgridGrid {
  const [south, west, north, east] = bbox;
  const sum = new Float32Array(cols * rows);
  const cnt = new Uint16Array(cols * rows);

  for (const p of points) {
    if (p.lng < west || p.lng > east || p.lat < south || p.lat > north) continue;
    const c = Math.min(cols - 1, Math.max(0, Math.floor(((p.lng - west) / (east - west)) * cols)));
    const r = Math.min(rows - 1, Math.max(0, Math.floor(((north - p.lat) / (north - south)) * rows)));
    const idx = r * cols + c;
    sum[idx] += p.value;
    cnt[idx]++;
  }

  const values = new Float32Array(cols * rows);
  values.fill(NaN);
  for (let i = 0; i < values.length; i++) {
    if (cnt[i] > 0) values[i] = sum[i] / cnt[i];
  }

  // Light 3×3 gap fill for tiny projection gaps between 1 km EPSG:3416 cells
  const filled = new Float32Array(values);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (!Number.isNaN(values[idx])) continue;
      let s = 0;
      let n = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = r + dr;
        if (rr < 0 || rr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          if (cc < 0 || cc >= cols) continue;
          const v = values[rr * cols + cc];
          if (!Number.isNaN(v)) {
            s += v;
            n++;
          }
        }
      }
      if (n >= 3) filled[idx] = s / n;
    }
  }

  return { product, date, west, south, east, north, cols, rows, values: filled };
}

/** Sample a SnowgridGrid at (lng, lat) via bilinear interpolation, returning null if outside/no-data. */
export function sampleSnowgrid(grid: SnowgridGrid, lng: number, lat: number): number | null {
  if (lng < grid.west || lng > grid.east || lat < grid.south || lat > grid.north) return null;
  const fx = ((lng - grid.west) / (grid.east - grid.west)) * (grid.cols - 1);
  const fy = ((grid.north - lat) / (grid.north - grid.south)) * (grid.rows - 1);
  const c0 = Math.max(0, Math.min(grid.cols - 1, Math.floor(fx)));
  const r0 = Math.max(0, Math.min(grid.rows - 1, Math.floor(fy)));
  const c1 = Math.min(grid.cols - 1, c0 + 1);
  const r1 = Math.min(grid.rows - 1, r0 + 1);
  const tx = fx - c0;
  const ty = fy - r0;

  const v00 = grid.values[r0 * grid.cols + c0];
  const v10 = grid.values[r0 * grid.cols + c1];
  const v01 = grid.values[r1 * grid.cols + c0];
  const v11 = grid.values[r1 * grid.cols + c1];
  const weights = [
    [v00, (1 - tx) * (1 - ty)],
    [v10, tx * (1 - ty)],
    [v01, (1 - tx) * ty],
    [v11, tx * ty],
  ] as const;
  let total = 0;
  let wSum = 0;
  for (const [v, w] of weights) {
    if (!Number.isNaN(v)) {
      total += v * w;
      wSum += w;
    }
  }
  return wSum > 0.25 ? total / wSum : null;
}

const gridCache = new Map<string, { at: number; grid: SnowgridGrid }>();

/** Return YYYY-MM-DD for `daysAgo` UTC days before today. */
export function snowgridDefaultDate(daysAgo = 2): string {
  return new Date(Date.now() - daysAgo * 86400_000).toISOString().slice(0, 10);
}

/**
 * Fetch a GeoSphere Austria SNOWGRID-CL grid for a bounding box and date.
 * Automatically tries `daysAgo = 1, 2, 4` when no explicit date is given (SNOWGRID-CL has a ~1-2 day lag).
 */
export async function fetchSnowgrid(
  product: SnowgridProduct,
  bbox: [number, number, number, number] = AT_BBOX,
  date?: string,
  signal?: AbortSignal,
): Promise<SnowgridGrid> {
  const candidates = date ? [date] : [snowgridDefaultDate(1), snowgridDefaultDate(2), snowgridDefaultDate(5)];
  const bboxKey = bbox.map((v) => v.toFixed(2)).join(',');

  let lastErr: Error = new Error('GeoSphere SNOWGRID returned no data');
  for (const day of candidates) {
    const key = `${product}:${day}:${bboxKey}`;
    const cached = gridCache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.grid;

    const url =
      `${SNOWGRID_API}?parameters=${product}` +
      `&start=${day}T00:00&end=${day}T23:59` +
      `&bbox=${bbox[0].toFixed(3)},${bbox[1].toFixed(3)},${bbox[2].toFixed(3)},${bbox[3].toFixed(3)}` +
      `&output_format=geojson`;
    try {
      const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(18000)]) : AbortSignal.timeout(18000);
      const res = await fetch(url, { signal: sig });
      if (!res.ok) {
        lastErr = new Error(`GeoSphere SNOWGRID: HTTP ${res.status}`);
        continue;
      }
      const json = await res.json();
      const pts = parseSnowgridGeoJson(json, product);
      if (!pts.length) {
        lastErr = new Error(`GeoSphere SNOWGRID: no data for ${day}`);
        continue;
      }
      const grid = rasterizeSnowgrid(pts, product, day, bbox);
      gridCache.set(key, { at: Date.now(), grid });
      return grid;
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      lastErr = err as Error;
    }
  }
  throw lastErr;
}

export class SnowgridLayer {
  product: SnowgridProduct | '' = '';
  date = '';
  opacity = 0.72;
  onLegend: (key: string, legend: Legend | null) => void = () => {};
  onError: (msg: string) => void = () => {};
  onChange: () => void = () => {};

  private grid: SnowgridGrid | null = null;
  private canvas: HTMLCanvasElement;
  private token = 0;

  constructor(private map: maplibregl.Map) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = GRID_COLS * 2;
    this.canvas.height = GRID_ROWS * 2;
  }

  snowSampler(): SnowSampler | null {
    const g = this.grid;
    if (!g || g.product !== 'snow_depth') return null;
    return {
      name: SNOWGRID_PRODUCTS.snow_depth.name,
      unit: 'cm',
      shown: this.product === 'snow_depth',
      at: (lng, lat) => {
        const value = sampleSnowgrid(g, lng, lat);
        if (value === null) return null;
        const c = snowgridColor('snow_depth', value);
        return { value, colour: c?.hex ?? '#d6f0ff' };
      },
    };
  }

  async setProduct(product: SnowgridProduct | '', date = this.date, opacity = this.opacity): Promise<void> {
    const tok = ++this.token;
    this.product = product;
    this.date = date;
    this.opacity = opacity;
    this.remove();
    this.onLegend('snowgrid', null);
    this.onChange();
    if (!product) return;

    status.busy('snowgrid', `Loading ${SNOWGRID_PRODUCTS[product].name}…`);
    try {
      const grid = await fetchSnowgrid(product, AT_BBOX, date || undefined);
      if (tok !== this.token) return;
      this.grid = grid;
      this.drawGrid(grid);
      this.mount(grid, opacity);
      this.onLegend('snowgrid', snowgridLegend(product, grid.date));
      this.onChange();
    } catch (err) {
      if (tok === this.token) {
        this.product = '';
        this.onError((err as Error).message);
        this.onChange();
      }
    } finally {
      if (tok === this.token) status.busy('snowgrid', null);
    }
  }

  setOpacity(opacity: number): void {
    this.opacity = opacity;
    if (this.map.getLayer(LAYER_ID)) this.map.setPaintProperty(LAYER_ID, 'raster-opacity', opacity);
  }

  private drawGrid(grid: SnowgridGrid): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.canvas.getContext('2d')!;
    const img = ctx.createImageData(w, h);
    const px = img.data;
    for (let y = 0; y < h; y++) {
      const lat = grid.north - (y / (h - 1)) * (grid.north - grid.south);
      for (let x = 0; x < w; x++) {
        const lng = grid.west + (x / (w - 1)) * (grid.east - grid.west);
        const v = sampleSnowgrid(grid, lng, lat);
        if (v === null) continue;
        const col = snowgridColor(grid.product, v);
        if (!col) continue;
        const o = (y * w + x) * 4;
        px[o] = col.rgb[0];
        px[o + 1] = col.rgb[1];
        px[o + 2] = col.rgb[2];
        px[o + 3] = 225;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  private mount(grid: SnowgridGrid, opacity: number): void {
    const coords: [[number, number], [number, number], [number, number], [number, number]] = [
      [grid.west, grid.north],
      [grid.east, grid.north],
      [grid.east, grid.south],
      [grid.west, grid.south],
    ];
    this.map.addSource(SOURCE_ID, { type: 'canvas', canvas: this.canvas, coordinates: coords, animate: false });
    (this.map.getSource(SOURCE_ID) as CanvasSource & { attribution?: string }).attribution = ATTRIBUTION;
    this.map.addLayer(
      { id: LAYER_ID, type: 'raster', source: SOURCE_ID, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 } },
      SLOT.overlay,
    );
  }

  private remove(): void {
    if (this.map.getLayer(LAYER_ID)) this.map.removeLayer(LAYER_ID);
    if (this.map.getSource(SOURCE_ID)) this.map.removeSource(SOURCE_ID);
  }
}
