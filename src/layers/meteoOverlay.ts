// Windy-style client-side Meteo map overlay & route weather sampler via Open-Meteo multi-point batch API.
// Supports selectable NWP models (ECMWF IFS, DWD ICON / ICON-D2, Météo-France AROME, NOAA GFS, Auto)
// and variables (Temperature, Wind + arrows, Precipitation, Cloud cover) with zero API keys.
import type * as maplibregl from 'maplibre-gl';
import type { CanvasSource } from 'maplibre-gl';
import { SLOT } from '../map';
import { groundBounds } from '../viewport';
import { CLOUD_HOURLY_FIELDS, CLOUD_LEVELS, Cloud3DLayer, resolveCloudProfile, type Cloud3DVolume, type CloudSliceSpec } from './cloud3d';
import type { Legend } from './slf';

const API = 'https://api.open-meteo.com/v1/forecast';
const SOURCE_ID = 'meteo-overlay';
const LAYER_ID = 'meteo-overlay';
const GRID = 5; // 5x5 = 25 points (keeps Open-Meteo free-tier weight low)
const CLOUD_GRID = 3; // 3x3 = 9 points × 6 pressure levels (bilinear + FBM noise in WebGL)
const CACHE_TTL_MS = 20 * 60_000;
const CANVAS_SIZE = 320;

export const METEO_MODELS = {
  best_match: { name: 'Auto (ICON-CH / best)' },
  ecmwf_ifs025: { name: 'ECMWF IFS (0.25°)' },
  icon_seamless: { name: 'DWD ICON / ICON-D2' },
  meteofrance_seamless: { name: 'Météo-France AROME' },
  gfs_seamless: { name: 'NOAA GFS' },
} as const;
export type MeteoModel = keyof typeof METEO_MODELS;

export const METEO_VARS = {
  temperature_2m: { name: 'Temperature (2 m)', unit: '°C' },
  wind_speed_10m: { name: 'Wind speed (10 m)', unit: 'km/h' },
  precipitation: { name: 'Precipitation', unit: 'mm/h' },
  snow_depth: { name: 'Snow depth (model)', unit: 'cm' },
  freezing_level_height: { name: 'Freezing level (0 °C)', unit: 'm' },
  cloud_cover: { name: '3D Clouds (altitude)', unit: '%' },
} as const;
export type MeteoVar = keyof typeof METEO_VARS;

type Stop = [value: number, r: number, g: number, b: number, a: number];

const RAMPS: Record<MeteoVar, Stop[]> = {
  temperature_2m: [
    [-20, 124, 58, 237, 210],
    [-10, 37, 99, 235, 200],
    [0, 6, 182, 212, 195],
    [10, 34, 197, 94, 195],
    [20, 234, 179, 8, 200],
    [30, 239, 68, 68, 210],
  ],
  wind_speed_10m: [
    [0, 37, 99, 235, 90],
    [15, 6, 182, 212, 145],
    [30, 34, 197, 94, 175],
    [50, 234, 179, 8, 200],
    [70, 249, 115, 22, 215],
    [95, 217, 70, 239, 230],
  ],
  precipitation: [
    [0, 0, 0, 0, 0],
    [0.15, 96, 165, 250, 140],
    [1, 37, 99, 235, 185],
    [3, 16, 185, 129, 205],
    [8, 245, 158, 11, 220],
    [18, 217, 70, 239, 235],
  ],
  snow_depth: [
    [0, 0, 0, 0, 0],
    [5, 214, 240, 255, 145],
    [25, 141, 211, 255, 180],
    [60, 56, 161, 243, 205],
    [120, 29, 95, 214, 220],
    [220, 142, 36, 170, 232],
  ],
  freezing_level_height: [
    [0, 99, 102, 241, 195],
    [1000, 37, 99, 235, 190],
    [1800, 6, 182, 212, 185],
    [2600, 34, 197, 94, 185],
    [3400, 234, 179, 8, 195],
    [4200, 239, 68, 68, 205],
  ],
  cloud_cover: [
    [0, 255, 255, 255, 0],
    [25, 226, 232, 240, 65],
    [60, 203, 213, 225, 130],
    [100, 148, 163, 184, 195],
  ],
};

export function meteoColorRgba(variable: MeteoVar, value: number): [number, number, number, number] {
  const stops = RAMPS[variable];
  if (!Number.isFinite(value)) return [0, 0, 0, 0];
  if (value <= stops[0][0]) return [stops[0][1], stops[0][2], stops[0][3], stops[0][4]];
  for (let i = 1; i < stops.length; i++) {
    const [v1, r1, g1, b1, a1] = stops[i];
    if (value <= v1) {
      const [v0, r0, g0, b0, a0] = stops[i - 1];
      const t = v1 > v0 ? (value - v0) / (v1 - v0) : 0;
      return [
        Math.round(r0 + (r1 - r0) * t),
        Math.round(g0 + (g1 - g0) * t),
        Math.round(b0 + (b1 - b0) * t),
        Math.round(a0 + (a1 - a0) * t),
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3], last[4]];
}

export function meteoColorHex(variable: MeteoVar, value: number): string {
  const [r, g, b, a] = meteoColorRgba(variable, value);
  if (a < 10) return '#9aa3ad';
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

export function meteoLegend(variable: MeteoVar, model: MeteoModel, timeLabel?: string): Legend {
  const spec = METEO_VARS[variable];
  const stops = RAMPS[variable].filter((s) => s[4] > 0);
  return {
    title: `${spec.name} (${METEO_MODELS[model].name})`,
    subtitle: timeLabel,
    unit: spec.unit,
    entries: stops.map(([v, r, g, b]) => ({
      color: `rgb(${r},${g},${b})`,
      label: `${v} ${spec.unit}`,
    })),
  };
}

interface GridCache {
  key: string;
  fetched: number;
  bounds: [west: number, south: number, east: number, north: number];
  times: number[]; // epoch ms per forecast hour
  temp: number[][]; // [cellIndex][hourIndex]
  wind: number[][];
  windDir: number[][];
  precip: number[][];
  snowDepth: number[][]; // cm
  freezingLevel: number[][]; // m
  cloud: number[][];
}

interface CloudGridCache {
  key: string;
  fetched: number;
  bounds: [west: number, south: number, east: number, north: number];
  times: number[];
  hourly: Record<string, (number | null)[] | undefined>[];
}

function coversViewport(cached: [number, number, number, number], view: { west: number; south: number; east: number; north: number }): boolean {
  const [w, s, e, n] = cached;
  if (view.west < w || view.east > e || view.south < s || view.north > n) return false;
  // Also re-fetch if user zoomed way in (>4× smaller span than cached box) so resolution stays crisp.
  const spanRatio = Math.max((e - w) / Math.max(0.02, view.east - view.west), (n - s) / Math.max(0.02, view.north - view.south));
  return spanRatio <= 4;
}

export class MeteoOverlay {
  variable: MeteoVar | null = null;
  model: MeteoModel = 'best_match';
  hourOffset = 0; // 0..72 hours from now
  opacity = 0.58;
  onError: (message: string) => void = () => {};
  onLegend: (key: string, legend: Legend | null) => void = () => {};
  onHint: (hint: string | null) => void = () => {};
  onCloudVolume: () => void = () => {};

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cloud3d: Cloud3DLayer;
  private currentCloudVolume: Cloud3DVolume | null = null;
  private grid: GridCache | null = null;
  private cloudGrid: CloudGridCache | null = null;
  private cooldownUntil = 0;
  private timer: number | undefined;
  private request = 0;
  private abort: AbortController | null = null;
  private pauseRaf = 0;

  constructor(private map: maplibregl.Map) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_SIZE;
    this.canvas.height = CANVAS_SIZE;
    this.ctx = this.canvas.getContext('2d')!;
    this.cloud3d = new Cloud3DLayer(map);
    this.cloud3d.setOpacity(this.opacity);
    map.on('moveend', () => {
      if (this.variable) this.schedule();
    });
  }

  setVariable(variable: MeteoVar | null): void {
    this.variable = variable;
    if (!variable) {
      clearTimeout(this.timer);
      this.abort?.abort();
      this.onLegend('meteo', null);
      this.onHint(null);
      if (this.map.getLayer(LAYER_ID)) this.map.setLayoutProperty(LAYER_ID, 'visibility', 'none');
      this.cloud3d.setVisible(false);
      return;
    }
    if (variable === 'cloud_cover') {
      if (this.map.getLayer(LAYER_ID)) this.map.setLayoutProperty(LAYER_ID, 'visibility', 'none');
      this.cloud3d.setVisible(true);
      if (this.cloudGrid) this.drawClouds3D();
    } else {
      this.cloud3d.setVisible(false);
      if (this.map.getLayer(LAYER_ID)) this.map.setLayoutProperty(LAYER_ID, 'visibility', 'visible');
      if (this.grid) this.draw();
    }
    this.schedule(0);
  }

  setModel(model: MeteoModel): void {
    if (this.model === model) return;
    this.model = model;
    this.grid = null;
    this.cloudGrid = null;
    if (this.variable) this.schedule(0);
  }

  setHourOffset(hours: number): void {
    this.hourOffset = Math.max(0, Math.min(72, Math.round(hours)));
    if (this.variable === 'cloud_cover') {
      if (this.cloudGrid) this.drawClouds3D();
    } else if (this.variable && this.grid) {
      this.draw();
    }
  }

  setOpacity(opacity: number): void {
    this.opacity = opacity;
    if (this.map.getLayer(LAYER_ID)) this.map.setPaintProperty(LAYER_ID, 'raster-opacity', opacity);
    this.cloud3d.setOpacity(opacity);
  }

  getCloudVolume(): Cloud3DVolume | null {
    return this.currentCloudVolume;
  }

  setCloudSlice(spec: CloudSliceSpec | null): void {
    this.cloud3d.setSlice(spec);
  }

  private schedule(delay = 900): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.load(), delay);
  }

  private async load(): Promise<void> {
    if (!this.variable) return;
    if (this.variable === 'cloud_cover') {
      await this.loadClouds3D();
      return;
    }
    const b = groundBounds(this.map, 90);
    const needsSnowVars = this.variable === 'snow_depth' || this.variable === 'freezing_level_height';
    const effectiveModel =
      needsSnowVars && (this.model === 'meteofrance_seamless' || (this.variable === 'freezing_level_height' && this.model === 'ecmwf_ifs025'))
        ? 'best_match'
        : this.model;
    if (this.grid && Date.now() - this.grid.fetched < CACHE_TTL_MS && this.grid.key.startsWith(`${effectiveModel}:`) && coversViewport(this.grid.bounds, b)) {
      this.draw();
      return;
    }
    if (Date.now() < this.cooldownUntil) {
      const secs = Math.ceil((this.cooldownUntil - Date.now()) / 1000);
      this.onHint(`Open-Meteo rate limit — retrying in ${secs}s`);
      return;
    }
    const padLng = Math.max(0.12, (b.east - b.west) * 0.35);
    const padLat = Math.max(0.12, (b.north - b.south) * 0.35);
    const west = Math.max(-180, b.west - padLng);
    const east = Math.min(180, b.east + padLng);
    const south = Math.max(-80, b.south - padLat);
    const north = Math.min(80, b.north + padLat);
    const key = `${effectiveModel}:${west.toFixed(1)},${south.toFixed(1)},${east.toFixed(1)},${north.toFixed(1)}`;

    const token = ++this.request;
    this.abort?.abort();
    const controller = (this.abort = new AbortController());
    this.onHint(`Loading ${METEO_MODELS[effectiveModel].name} grid…`);

    const lats: string[] = [];
    const lngs: string[] = [];
    for (let r = 0; r < GRID; r++) {
      const lat = north - ((north - south) * r) / (GRID - 1);
      for (let c = 0; c < GRID; c++) {
        const lng = west + ((east - west) * c) / (GRID - 1);
        lats.push(lat.toFixed(4));
        lngs.push(lng.toFixed(4));
      }
    }

    const q = new URLSearchParams({
      latitude: lats.join(','),
      longitude: lngs.join(','),
      hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,snow_depth,freezing_level_height',
      forecast_days: '3',
      timezone: 'UTC',
    });
    if (effectiveModel !== 'best_match') q.set('models', effectiveModel);

    try {
      const res = await fetch(`${API}?${q}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
      if (res.status === 429) {
        this.cooldownUntil = Date.now() + 60_000;
        throw new Error('Open-Meteo rate limit (HTTP 429) — wait ~1 min');
      }
      if (!res.ok) throw new Error(`Meteo API: HTTP ${res.status}`);
      const raw = await res.json();
      if (token !== this.request || !this.variable) return;
      const list = Array.isArray(raw) ? raw : [raw];
      if (list.length !== GRID * GRID) throw new Error('Unexpected meteo grid size');
      const times = ((list[0].hourly?.time ?? []) as string[]).map((t) => Date.parse(t.endsWith('Z') ? t : `${t}Z`));
      this.grid = {
        key,
        fetched: Date.now(),
        bounds: [west, south, east, north],
        times,
        temp: list.map((p) => p.hourly?.temperature_2m ?? []),
        wind: list.map((p) => p.hourly?.wind_speed_10m ?? []),
        windDir: list.map((p) => p.hourly?.wind_direction_10m ?? []),
        precip: list.map((p) => p.hourly?.precipitation ?? []),
        snowDepth: list.map((p) => (p.hourly?.snow_depth ?? []).map((v: number | null) => (typeof v === 'number' ? v * 100 : NaN))),
        freezingLevel: list.map((p) => p.hourly?.freezing_level_height ?? []),
        cloud: list.map((p) => p.hourly?.cloud_cover ?? []),
      };
      this.onHint(null);
      this.draw();
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }

  private draw(): void {
    const g = this.grid;
    const variable = this.variable;
    if (!g || !variable || !g.times.length) return;
    const targetMs = Date.now() + this.hourOffset * 3600_000;
    let hIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < g.times.length; i++) {
      const diff = Math.abs(g.times[i] - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        hIdx = i;
      }
    }
    const series =
      variable === 'temperature_2m'
        ? g.temp
        : variable === 'wind_speed_10m'
          ? g.wind
          : variable === 'precipitation'
            ? g.precip
            : variable === 'snow_depth'
              ? g.snowDepth
              : variable === 'freezing_level_height'
                ? g.freezingLevel
                : g.cloud;
    const vals = series.map((s) => Number(s[hIdx] ?? NaN));

    const img = this.ctx.createImageData(CANVAS_SIZE, CANVAS_SIZE);
    const px = img.data;
    for (let y = 0; y < CANVAS_SIZE; y++) {
      const fy = (y / (CANVAS_SIZE - 1)) * (GRID - 1);
      const r0 = Math.min(GRID - 2, Math.floor(fy));
      const ty = fy - r0;
      for (let x = 0; x < CANVAS_SIZE; x++) {
        const fx = (x / (CANVAS_SIZE - 1)) * (GRID - 1);
        const c0 = Math.min(GRID - 2, Math.floor(fx));
        const tx = fx - c0;
        const v00 = vals[r0 * GRID + c0];
        const v10 = vals[r0 * GRID + c0 + 1];
        const v01 = vals[(r0 + 1) * GRID + c0];
        const v11 = vals[(r0 + 1) * GRID + c0 + 1];
        const v = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
        const [r, gr, b, a] = meteoColorRgba(variable, v);
        const o = (y * CANVAS_SIZE + x) * 4;
        px[o] = r;
        px[o + 1] = gr;
        px[o + 2] = b;
        px[o + 3] = a;
      }
    }
    this.ctx.putImageData(img, 0, 0);

    // Draw crisp directional wind arrows across the grid when showing wind speed.
    if (variable === 'wind_speed_10m') {
      const ctx = this.ctx;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.6;
      for (let r = 0; r < GRID; r++) {
        for (let c = 0; c < GRID; c++) {
          const spd = g.wind[r * GRID + c]?.[hIdx] ?? 0;
          const dirFrom = g.windDir[r * GRID + c]?.[hIdx];
          if (!Number.isFinite(dirFrom) || spd < 2) continue;
          const cx = ((c + 0.5) / GRID) * CANVAS_SIZE;
          const cy = ((r + 0.5) / GRID) * CANVAS_SIZE;
          const blowToRad = (((dirFrom + 180) % 360) * Math.PI) / 180;
          const len = Math.min(18, 6 + spd * 0.2);
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(blowToRad);
          ctx.beginPath();
          ctx.moveTo(0, len * 0.5);
          ctx.lineTo(0, -len * 0.5);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(0, -len * 0.5 - 2);
          ctx.lineTo(-3.5, -len * 0.5 + 4);
          ctx.lineTo(3.5, -len * 0.5 + 4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
      ctx.restore();
    }

    const [w, s, e, n] = g.bounds;
    const coords: [[number, number], [number, number], [number, number], [number, number]] = [
      [w, n],
      [e, n],
      [e, s],
      [w, s],
    ];
    if (!this.map.getSource(SOURCE_ID)) {
      this.map.addSource(SOURCE_ID, { type: 'canvas', canvas: this.canvas, coordinates: coords, animate: false });
      this.map.addLayer(
        { id: LAYER_ID, type: 'raster', source: SOURCE_ID, paint: { 'raster-opacity': this.opacity, 'raster-fade-duration': 0 } },
        SLOT.overlay,
      );
    } else {
      (this.map.getSource(SOURCE_ID) as CanvasSource).setCoordinates(coords);
      this.map.setLayoutProperty(LAYER_ID, 'visibility', 'visible');
    }
    const src = this.map.getSource(SOURCE_ID) as CanvasSource | undefined;
    if (src) {
      cancelAnimationFrame(this.pauseRaf);
      src.play();
      this.map.once('render', () => src.pause());
      this.map.triggerRepaint();
    }

    const whenLabel = new Date(g.times[hIdx]).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    this.onLegend('meteo', meteoLegend(variable, this.model, whenLabel));
  }

  private async loadClouds3D(): Promise<void> {
    const b = groundBounds(this.map, 90);
    if (
      this.cloudGrid &&
      Date.now() - this.cloudGrid.fetched < CACHE_TTL_MS &&
      this.cloudGrid.key.startsWith(`c3d:${this.model}:`) &&
      coversViewport(this.cloudGrid.bounds, b)
    ) {
      this.drawClouds3D();
      return;
    }
    if (Date.now() < this.cooldownUntil) {
      const secs = Math.ceil((this.cooldownUntil - Date.now()) / 1000);
      this.onHint(`Open-Meteo rate limit — retrying in ${secs}s`);
      return;
    }
    const padLng = Math.max(0.15, (b.east - b.west) * 0.4);
    const padLat = Math.max(0.15, (b.north - b.south) * 0.4);
    const west = Math.max(-180, b.west - padLng);
    const east = Math.min(180, b.east + padLng);
    const south = Math.max(-80, b.south - padLat);
    const north = Math.min(80, b.north + padLat);
    const key = `c3d:${this.model}:${west.toFixed(1)},${south.toFixed(1)},${east.toFixed(1)},${north.toFixed(1)}`;

    const token = ++this.request;
    this.abort?.abort();
    const controller = (this.abort = new AbortController());
    this.onHint(`Loading 3D ${METEO_MODELS[this.model].name} clouds…`);

    const lats: string[] = [];
    const lngs: string[] = [];
    for (let r = 0; r < CLOUD_GRID; r++) {
      const lat = north - ((north - south) * r) / (CLOUD_GRID - 1);
      for (let c = 0; c < CLOUD_GRID; c++) {
        const lng = west + ((east - west) * c) / (CLOUD_GRID - 1);
        lats.push(lat.toFixed(4));
        lngs.push(lng.toFixed(4));
      }
    }

    const q = new URLSearchParams({
      latitude: lats.join(','),
      longitude: lngs.join(','),
      hourly: CLOUD_HOURLY_FIELDS.join(','),
      forecast_days: '3',
      timezone: 'UTC',
    });
    if (this.model !== 'best_match') q.set('models', this.model);

    try {
      const res = await fetch(`${API}?${q}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
      if (res.status === 429) {
        this.cooldownUntil = Date.now() + 60_000;
        throw new Error('Open-Meteo rate limit (HTTP 429) — wait ~1 min');
      }
      if (!res.ok) throw new Error(`3D Cloud API: HTTP ${res.status}`);
      const raw = await res.json();
      if (token !== this.request || this.variable !== 'cloud_cover') return;
      const list = Array.isArray(raw) ? raw : [raw];
      if (list.length !== CLOUD_GRID * CLOUD_GRID) throw new Error('Unexpected 3D cloud grid size');
      const times = ((list[0].hourly?.time ?? []) as string[]).map((t) => Date.parse(t.endsWith('Z') ? t : `${t}Z`));
      this.cloudGrid = {
        key,
        fetched: Date.now(),
        bounds: [west, south, east, north],
        times,
        hourly: list.map((p) => p.hourly ?? {}),
      };
      this.onHint(null);
      this.drawClouds3D();
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }

  private drawClouds3D(): void {
    const g = this.cloudGrid;
    if (!g || !g.times.length) return;
    const targetMs = Date.now() + this.hourOffset * 3600_000;
    let hIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < g.times.length; i++) {
      const diff = Math.abs(g.times[i] - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        hIdx = i;
      }
    }

    const cellCount = CLOUD_GRID * CLOUD_GRID;
    const levels = CLOUD_LEVELS.map(() => new Float32Array(cellCount));
    for (let cell = 0; cell < cellCount; cell++) {
      const profile = resolveCloudProfile(g.hourly[cell], hIdx);
      for (let lvl = 0; lvl < CLOUD_LEVELS.length; lvl++) {
        levels[lvl][cell] = profile[lvl];
      }
    }

    const vol: Cloud3DVolume = { bounds: g.bounds, gridSize: CLOUD_GRID, levels };
    this.currentCloudVolume = vol;
    this.cloud3d.setVolume(vol);
    this.cloud3d.setVisible(true);
    this.onCloudVolume();

    let peakCover = 0;
    let peakAlt = '';
    for (let lvl = 0; lvl < CLOUD_LEVELS.length; lvl++) {
      for (let cell = 0; cell < cellCount; cell++) {
        if (levels[lvl][cell] > peakCover) {
          peakCover = levels[lvl][cell];
          peakAlt = CLOUD_LEVELS[lvl].label;
        }
      }
    }
    this.onHint(
      peakCover < 5
        ? '✓ Loaded — clear skies at this hour (scrub forecast hours for clouds)'
        : `✓ Loaded — 3D clouds up to ${Math.round(peakCover)}% (densest around ${peakAlt} AMSL)`,
    );

    const whenLabel = new Date(g.times[hIdx]).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    this.onLegend('meteo', {
      title: `3D Clouds (${METEO_MODELS[this.model].name})`,
      subtitle: `${whenLabel} · 500 m – 9.2 km AMSL`,
      unit: '%',
      entries: [
        { color: 'rgb(148,163,184)', label: 'Low stratus (0.5–2 km)' },
        { color: 'rgb(203,213,225)', label: 'Mid clouds (3–5.6 km)' },
        { color: 'rgb(241,245,249)', label: 'High cirrus (7.2–9.2 km)' },
      ],
    });
  }
}

export interface RouteMeteoSample {
  temp: number;
  wind: number;
  windDir: number;
  precip: number;
}

/**
 * Fetches hourly weather along a planned route (at each sample's actual terrain elevation) in a
 * single Open-Meteo batch request and interpolates values for each sample's exact timestamp `timesMs[i]`.
 */
export async function fetchRouteMeteo(
  coords: [number, number][],
  heights: number[],
  timesMs: number[],
  model: MeteoModel = 'best_match',
  signal?: AbortSignal,
): Promise<RouteMeteoSample[]> {
  if (!coords.length) return [];
  const count = Math.min(12, coords.length);
  const sampleIdx: number[] = [];
  for (let k = 0; k < count; k++) {
    sampleIdx.push(Math.round((k * (coords.length - 1)) / Math.max(1, count - 1)));
  }
  const q = new URLSearchParams({
    latitude: sampleIdx.map((i) => coords[i][1].toFixed(4)).join(','),
    longitude: sampleIdx.map((i) => coords[i][0].toFixed(4)).join(','),
    elevation: sampleIdx.map((i) => String(Math.round(heights[i] ?? 0))).join(','),
    hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,precipitation',
    forecast_days: '4',
    timezone: 'UTC',
  });
  if (model !== 'best_match') q.set('models', model);
  const res = await fetch(`${API}?${q}`, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Route meteo: HTTP ${res.status}`);
  const raw = await res.json();
  const list = Array.isArray(raw) ? raw : [raw];
  const hourlyTimes = ((list[0]?.hourly?.time ?? []) as string[]).map((t) => Date.parse(t.endsWith('Z') ? t : `${t}Z`));
  if (!hourlyTimes.length) return [];

  const atTime = (arr: number[], targetMs: number): number => {
    if (!arr.length) return NaN;
    let hi = 0;
    while (hi < hourlyTimes.length - 1 && hourlyTimes[hi] < targetMs) hi++;
    if (hi === 0) return Number(arr[0]);
    const lo = hi - 1;
    const span = hourlyTimes[hi] - hourlyTimes[lo];
    const t = span > 0 ? Math.max(0, Math.min(1, (targetMs - hourlyTimes[lo]) / span)) : 0;
    return Number(arr[lo]) * (1 - t) + Number(arr[hi]) * t;
  };

  return coords.map((_, i) => {
    const pos = (i / Math.max(1, coords.length - 1)) * (list.length - 1);
    const p0 = Math.min(list.length - 1, Math.floor(pos));
    const p1 = Math.min(list.length - 1, Math.ceil(pos));
    const f = pos - p0;
    const tMs = timesMs[i] ?? timesMs[0] ?? Date.now();
    const lerp = (field: string) => atTime(list[p0].hourly?.[field] ?? [], tMs) * (1 - f) + atTime(list[p1].hourly?.[field] ?? [], tMs) * f;
    return {
      temp: lerp('temperature_2m'),
      wind: lerp('wind_speed_10m'),
      windDir: atTime(list[p0].hourly?.wind_direction_10m ?? [], tMs),
      precip: lerp('precipitation'),
    };
  });
}
