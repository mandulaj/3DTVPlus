// Live snow model & weather prior fetcher for Estimated Snow's GPU topographic downscaling.
// Supports SLF (CH), GeoSphere Austria SNOWGRID + 1 km NWP (AT/Alps), and Open-Meteo (Global + 1–2 km Alpine ICON).
import { latToMercY, lngToMercX } from '../demCache';
import { elevations } from '../elevation';
import { inSwitzerland, intersectsViewport, REGION } from '../layers/regions';
import type { SlfLayers } from '../layers/slf';
import { fetchSnowgrid, sampleSnowgrid } from '../layers/snowgrid';
import type { Bounds } from '../viewport';
import type { GpuPriorData } from './gpuSnow';
import type { SnowLiveSource } from './snowModel';

const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const GEOSPHERE_NWP = 'https://dataset.api.hub.geosphere.at/v1/grid/forecast/nwp-v2-1h-1km';
const CACHE_TTL_MS = 15 * 60_000;

export interface LiveSnowPrior {
  sourceId: Exclude<SnowLiveSource, 'auto'>;
  sourceLabel: string;
  gpu: GpuPriorData;
  /** Human-readable 1-line summary for the sidebar readout bar. */
  summary: string;
  /** Estimated regional snowline elevation in metres (used for fallback & legend). */
  estimatedSnowlineM: number;
  /** Dominant alpine 700 hPa wind direction (degrees from north), if available. */
  autoWindDeg: number | null;
  /** Point lookup for right-click context menu. */
  sampleAt: (lng: number, lat: number) => { depthCm: number; refEleM: number } | null;
}

const priorCache = new Map<string, { at: number; prior: LiveSnowPrior }>();

export function clearLivePriorCache(): void {
  priorCache.clear();
}

function encodePriorRgba(
  cols: number,
  rows: number,
  depthsCm: Float32Array,
  refElesM: Float32Array,
): Uint8Array {
  const rgba = new Uint8Array(cols * rows * 4);
  for (let i = 0; i < cols * rows; i++) {
    const d = depthsCm[i];
    const e = refElesM[i];
    if (!Number.isFinite(d) || !Number.isFinite(e)) continue;
    const tenths = Math.max(0, Math.min(65535, Math.round(d * 10)));
    const o = i * 4;
    rgba[o] = (tenths >> 8) & 0xff;
    rgba[o + 1] = tenths & 0xff;
    rgba[o + 2] = Math.max(0, Math.min(255, Math.round(((e + 500) / 6000) * 255)));
    rgba[o + 3] = 255;
  }
  return rgba;
}

function buildSampler(
  cols: number,
  rows: number,
  west: number,
  south: number,
  east: number,
  north: number,
  depthsCm: Float32Array,
  refElesM: Float32Array,
): (lng: number, lat: number) => { depthCm: number; refEleM: number } | null {
  return (lng, lat) => {
    if (lng < west || lng > east || lat < south || lat > north) return null;
    const c = Math.max(0, Math.min(cols - 1, Math.round(((lng - west) / (east - west)) * (cols - 1))));
    const r = Math.max(0, Math.min(rows - 1, Math.round(((north - lat) / (north - south)) * (rows - 1))));
    const idx = r * cols + c;
    if (!Number.isFinite(depthsCm[idx]) || !Number.isFinite(refElesM[idx])) return null;
    return { depthCm: depthsCm[idx], refEleM: refElesM[idx] };
  };
}

function estimateSnowlineFromGrid(depthsCm: Float32Array, refElesM: Float32Array, fallbackM = 1600): { snowlineM: number; midDepthCm: number; midEleM: number } {
  const samples: { d: number; e: number }[] = [];
  for (let i = 0; i < depthsCm.length; i++) {
    if (Number.isFinite(depthsCm[i]) && Number.isFinite(refElesM[i])) {
      samples.push({ d: depthsCm[i], e: refElesM[i] });
    }
  }
  if (!samples.length) return { snowlineM: fallbackM, midDepthCm: 0, midEleM: fallbackM };

  // Infer snowline from the lowest snowy points and highest bare points
  let minSnowEle = Infinity;
  let maxBareEle = -Infinity;
  for (const s of samples) {
    if (s.d >= 8 && s.e < minSnowEle) minSnowEle = s.e;
    if (s.d < 4 && s.e > maxBareEle) maxBareEle = s.e;
  }
  let snowlineM = fallbackM;
  if (Number.isFinite(minSnowEle) && Number.isFinite(maxBareEle)) {
    snowlineM = Math.round(((minSnowEle + maxBareEle) * 0.5) / 50) * 50;
  } else if (Number.isFinite(minSnowEle)) {
    // All samples snowy: extrapolate downward at 15 cm/100 m
    const lowest = samples.reduce((a, b) => (a.e < b.e ? a : b));
    snowlineM = Math.max(0, Math.round((lowest.e - (lowest.d / 15) * 100) / 50) * 50);
  } else if (Number.isFinite(maxBareEle)) {
    snowlineM = Math.min(3600, Math.round((maxBareEle + 250) / 50) * 50);
  }

  // Representative upper-mountain point for the compact readout
  samples.sort((a, b) => a.e - b.e);
  const pick = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.72))];
  return { snowlineM, midDepthCm: Math.round(pick.d), midEleM: Math.round(pick.e) };
}

function paddedBounds(view: Bounds): { west: number; south: number; east: number; north: number } {
  const dx = Math.max(0.12, Math.min(1.5, (view.east - view.west) * 0.35));
  const dy = Math.max(0.08, Math.min(1.0, (view.north - view.south) * 0.35));
  return {
    west: Math.max(-179.5, view.west - dx),
    east: Math.min(179.5, view.east + dx),
    south: Math.max(-82, view.south - dy),
    north: Math.min(82, view.north + dy),
  };
}

/** Pick the highest-resolution Open-Meteo model with verified `snow_depth` + `freezing_level_height` support. */
export function openMeteoSnowModel(lng: number, lat: number): string {
  if (inSwitzerland(lng, lat)) return 'meteoswiss_icon_ch1';
  if (lng >= 5.5 && lng <= 17.5 && lat >= 45.0 && lat <= 51.0) return 'icon_d2';
  return 'best_match';
}

async function fetchOpenMeteoPrior(
  view: Bounds,
  factorWeather: boolean,
  dayOffset: number,
  signal?: AbortSignal,
): Promise<LiveSnowPrior> {
  const b = paddedBounds(view);
  const cols = 5;
  const rows = 5;
  const lats: number[] = [];
  const lngs: number[] = [];
  for (let r = 0; r < rows; r++) {
    const lat = b.north - (r / (rows - 1)) * (b.north - b.south);
    for (let c = 0; c < cols; c++) {
      const lng = b.west + (c / (cols - 1)) * (b.east - b.west);
      lats.push(Number(lat.toFixed(4)));
      lngs.push(Number(lng.toFixed(4)));
    }
  }
  const cLng = (b.west + b.east) * 0.5;
  const cLat = (b.south + b.north) * 0.5;
  const model = openMeteoSnowModel(cLng, cLat);
  const forecastDays = Math.max(2, Math.min(7, dayOffset + 2));

  const query = async (m: string) => {
    const url =
      `${OPEN_METEO}?latitude=${lats.join(',')}&longitude=${lngs.join(',')}` +
      `&hourly=snow_depth,snowfall,freezing_level_height,wind_direction_700hPa` +
      `&past_days=2&forecast_days=${forecastDays}&models=${m}`;
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000);
    const res = await fetch(url, { signal: sig });
    if (!res.ok) throw new Error(`Open-Meteo snow: HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data) ? data : [data];
  };

  let items: any[];
  try {
    items = await query(model);
  } catch {
    items = model !== 'best_match' ? await query('best_match') : [];
  }

  const depthsCm = new Float32Array(cols * rows);
  const refElesM = new Float32Array(cols * rows);
  depthsCm.fill(NaN);
  refElesM.fill(NaN);

  const targetMs = Date.now() + dayOffset * 86400_000;
  let freezeSum = 0;
  let freezeCnt = 0;
  let fresh72Sum = 0;
  let fresh72Cnt = 0;
  let windSin = 0;
  let windCos = 0;
  let windCnt = 0;

  for (let i = 0; i < Math.min(items.length, cols * rows); i++) {
    const it = items[i];
    const ele = Number(it?.elevation);
    const times: string[] = it?.hourly?.time ?? [];
    const sdArr: (number | null)[] = it?.hourly?.snow_depth ?? [];
    const sfArr: (number | null)[] = it?.hourly?.snowfall ?? [];
    const flArr: (number | null)[] = it?.hourly?.freezing_level_height ?? [];
    const wdArr: (number | null)[] = it?.hourly?.wind_direction_700hPa ?? [];
    if (!Number.isFinite(ele) || !times.length) continue;

    // Pick hour closest to targetMs
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let t = 0; t < times.length; t++) {
      const diff = Math.abs(Date.parse(times[t] + 'Z') - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = t;
      }
    }

    let sdM = sdArr[bestIdx];
    if (sdM == null) sdM = sdArr.find((v) => v != null && Number.isFinite(v)) ?? null;
    const baseDepthCm = typeof sdM === 'number' && Number.isFinite(sdM) ? Math.max(0, sdM * 100) : 0;

    // Recent 72h snowfall accumulation (cm)
    let recentSnowCm = 0;
    for (let k = Math.max(0, bestIdx - 72); k <= bestIdx; k++) {
      const v = sfArr[k];
      if (typeof v === 'number' && Number.isFinite(v)) recentSnowCm += v;
    }
    fresh72Sum += recentSnowCm;
    fresh72Cnt++;

    const fl = flArr[bestIdx];
    if (typeof fl === 'number' && Number.isFinite(fl)) {
      freezeSum += fl;
      freezeCnt++;
    }
    const wd = wdArr[bestIdx];
    if (typeof wd === 'number' && Number.isFinite(wd)) {
      const rad = (wd * Math.PI) / 180;
      windSin += Math.sin(rad);
      windCos += Math.cos(rad);
      windCnt++;
    }

    // When weather coupling is on and model reports fresh snow above freezing level, add a gentle dusting bump
    const weatherBoost = factorWeather && recentSnowCm > 1 && baseDepthCm < recentSnowCm ? Math.min(18, recentSnowCm * 0.4) : 0;
    depthsCm[i] = baseDepthCm + weatherBoost;
    refElesM[i] = ele;
  }

  const freezeM = freezeCnt ? freezeSum / freezeCnt : null;
  const fallbackLine = freezeM !== null ? Math.max(0, Math.round((freezeM - 250) / 50) * 50) : 1600;
  const stats = estimateSnowlineFromGrid(depthsCm, refElesM, fallbackLine);
  // If snow depth is near zero everywhere in grid (e.g. summer/warm spell) & weather coupling on, anchor to freezing level - 250 m
  const finalSnowline =
    factorWeather && freezeM !== null && stats.midDepthCm < 5 ? Math.max(stats.snowlineM, fallbackLine) : stats.snowlineM;
  const autoWindDeg = windCnt ? ((Math.atan2(windSin, windCos) * 180) / Math.PI + 360) % 360 : null;

  const mx0 = lngToMercX(b.west);
  const mx1 = lngToMercX(b.east);
  const my0 = latToMercY(b.north);
  const my1 = latToMercY(b.south);
  const modelShort = model === 'meteoswiss_icon_ch1' ? 'ICON-CH1' : model === 'icon_d2' ? 'ICON-D2' : 'Open-Meteo';
  const freshNote = factorWeather && fresh72Cnt && fresh72Sum / fresh72Cnt >= 2 ? ` · +${Math.round(fresh72Sum / fresh72Cnt)} cm/72h` : '';

  return {
    sourceId: 'openmeteo',
    sourceLabel: modelShort,
    gpu: {
      width: cols,
      height: rows,
      rgba: encodePriorRgba(cols, rows, depthsCm, refElesM),
      mercBounds: [mx0, my0, mx1 - mx0, my1 - my0],
    },
    summary: `${modelShort} · ~${stats.midDepthCm} cm @ ${stats.midEleM} m · line ~${finalSnowline} m${freshNote}`,
    estimatedSnowlineM: finalSnowline,
    autoWindDeg,
    sampleAt: buildSampler(cols, rows, b.west, b.south, b.east, b.north, depthsCm, refElesM),
  };
}

async function fetchSlfPrior(view: Bounds, slf: SlfLayers, signal?: AbortSignal): Promise<LiveSnowPrior | null> {
  const sampler = await slf.ensureSnowDepthSampler();
  if (!sampler || signal?.aborted) return null;

  const b = paddedBounds(view);
  const cols = 12;
  const rows = 12;
  const coords: [number, number][] = [];
  for (let r = 0; r < rows; r++) {
    const lat = b.north - (r / (rows - 1)) * (b.north - b.south);
    for (let c = 0; c < cols; c++) {
      const lng = b.west + (c / (cols - 1)) * (b.east - b.west);
      coords.push([lng, lat]);
    }
  }
  const eles = await elevations(coords);
  if (signal?.aborted) return null;

  const depthsCm = new Float32Array(cols * rows);
  const refElesM = new Float32Array(cols * rows);
  depthsCm.fill(NaN);
  refElesM.fill(NaN);
  let valid = 0;
  for (let i = 0; i < coords.length; i++) {
    const hit = sampler.at(coords[i][0], coords[i][1]);
    if (hit && Number.isFinite(eles[i])) {
      depthsCm[i] = Math.max(0, hit.value);
      refElesM[i] = eles[i];
      valid++;
    }
  }
  if (valid < 6) return null;

  const stats = estimateSnowlineFromGrid(depthsCm, refElesM, 1500);
  const mx0 = lngToMercX(b.west);
  const mx1 = lngToMercX(b.east);
  const my0 = latToMercY(b.north);
  const my1 = latToMercY(b.south);

  return {
    sourceId: 'slf',
    sourceLabel: 'SLF HS1D',
    gpu: {
      width: cols,
      height: rows,
      rgba: encodePriorRgba(cols, rows, depthsCm, refElesM),
      mercBounds: [mx0, my0, mx1 - mx0, my1 - my0],
    },
    summary: `SLF · ~${stats.midDepthCm} cm @ ${stats.midEleM} m · line ~${stats.snowlineM} m`,
    estimatedSnowlineM: stats.snowlineM,
    autoWindDeg: null,
    sampleAt: buildSampler(cols, rows, b.west, b.south, b.east, b.north, depthsCm, refElesM),
  };
}

/** Optional fast Alps-wide snowline lookup via GeoSphere 1 km NWP (`nwp-v2-1h-1km`) when SNOWGRID-CL is slow/unavailable. */
async function fetchGeoSphereNwpSnowline(b: { west: number; south: number; east: number; north: number }, signal?: AbortSignal): Promise<number | null> {
  try {
    const url =
      `${GEOSPHERE_NWP}?parameters=snowlmt` +
      `&bbox=${b.south.toFixed(3)},${b.west.toFixed(3)},${b.north.toFixed(3)},${b.east.toFixed(3)}` +
      `&output_format=geojson`;
    const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000);
    const res = await fetch(url, { signal: sig });
    if (!res.ok) return null;
    const json = await res.json();
    const vals: number[] = [];
    for (const f of json?.features ?? []) {
      const arr = f?.properties?.parameters?.snowlmt?.data;
      if (Array.isArray(arr)) {
        for (const v of arr.slice(0, 64)) if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 4500) vals.push(v);
      }
    }
    if (!vals.length) return null;
    vals.sort((a, b2) => a - b2);
    return Math.round(vals[Math.floor(vals.length / 2)] / 50) * 50;
  } catch {
    return null;
  }
}

async function fetchSnowgridPrior(view: Bounds, signal?: AbortSignal): Promise<LiveSnowPrior | null> {
  const b = paddedBounds(view);
  const clamped: [number, number, number, number] = [
    Math.max(46.35, b.south),
    Math.max(9.5, b.west),
    Math.min(49.05, b.north),
    Math.min(17.2, b.east),
  ];
  if (clamped[2] <= clamped[0] + 0.02 || clamped[3] <= clamped[1] + 0.02) return null;

  try {
    const grid = await fetchSnowgrid('snow_depth', clamped, undefined, signal);
    const cols = 10;
    const rows = 10;
    const coords: [number, number][] = [];
    for (let r = 0; r < rows; r++) {
      const lat = clamped[2] - (r / (rows - 1)) * (clamped[2] - clamped[0]);
      for (let c = 0; c < cols; c++) {
        const lng = clamped[1] + (c / (cols - 1)) * (clamped[3] - clamped[1]);
        coords.push([lng, lat]);
      }
    }
    const eles = await elevations(coords);
    if (signal?.aborted) return null;

    const depthsCm = new Float32Array(cols * rows);
    const refElesM = new Float32Array(cols * rows);
    depthsCm.fill(NaN);
    refElesM.fill(NaN);
    let valid = 0;
    for (let i = 0; i < coords.length; i++) {
      const v = sampleSnowgrid(grid, coords[i][0], coords[i][1]);
      if (v !== null && Number.isFinite(eles[i])) {
        depthsCm[i] = v;
        refElesM[i] = eles[i];
        valid++;
      }
    }
    if (valid < 6) return null;

    const stats = estimateSnowlineFromGrid(depthsCm, refElesM, 1500);
    const mx0 = lngToMercX(clamped[1]);
    const mx1 = lngToMercX(clamped[3]);
    const my0 = latToMercY(clamped[2]);
    const my1 = latToMercY(clamped[0]);

    return {
      sourceId: 'snowgrid',
      sourceLabel: 'SNOWGRID AT',
      gpu: {
        width: cols,
        height: rows,
        rgba: encodePriorRgba(cols, rows, depthsCm, refElesM),
        mercBounds: [mx0, my0, mx1 - mx0, my1 - my0],
      },
      summary: `SNOWGRID (${grid.date}) · ~${stats.midDepthCm} cm @ ${stats.midEleM} m · line ~${stats.snowlineM} m`,
      estimatedSnowlineM: stats.snowlineM,
      autoWindDeg: null,
      sampleAt: buildSampler(cols, rows, clamped[1], clamped[0], clamped[3], clamped[2], depthsCm, refElesM),
    };
  } catch {
    // Fallback to Open-Meteo enriched with GeoSphere NWP 1 km snowline if available
    const [om, nwpLine] = await Promise.all([
      fetchOpenMeteoPrior(view, true, 0, signal).catch(() => null),
      fetchGeoSphereNwpSnowline(b, signal),
    ]);
    if (om && nwpLine !== null) {
      om.estimatedSnowlineM = nwpLine;
      om.summary = `GeoSphere NWP + ${om.sourceLabel} · line ~${nwpLine} m`;
    }
    return om;
  }
}

/**
 * Fetch the best available live snow prior for `view` and `source`, with 15-minute spatial caching.
 */
export async function fetchLiveSnowPrior(
  source: SnowLiveSource,
  view: Bounds,
  slf: SlfLayers,
  options: { factorWeather: boolean; dayOffset?: number; force?: boolean; signal?: AbortSignal },
): Promise<LiveSnowPrior> {
  const cLng = (view.west + view.east) * 0.5;
  const cLat = (view.south + view.north) * 0.5;
  const dayOffset = options.dayOffset ?? 0;
  const key = `${source}:${Math.round(cLng * 4)}:${Math.round(cLat * 4)}:${options.factorWeather ? 1 : 0}:${dayOffset}`;
  if (!options.force) {
    const hit = priorCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.prior;
  }

  let prior: LiveSnowPrior | null = null;
  if (source === 'slf') {
    prior = await fetchSlfPrior(view, slf, options.signal);
  } else if (source === 'snowgrid') {
    prior = await fetchSnowgridPrior(view, options.signal);
  } else if (source === 'openmeteo') {
    prior = await fetchOpenMeteoPrior(view, options.factorWeather, dayOffset, options.signal);
  } else {
    // Auto routing: SLF in CH -> GeoSphere SNOWGRID in AT -> Open-Meteo (with Alpine ICON-CH1/D2) everywhere else
    if (inSwitzerland(cLng, cLat)) {
      prior = await fetchSlfPrior(view, slf, options.signal);
    } else if (intersectsViewport(REGION.AT, view, 0)) {
      prior = await fetchSnowgridPrior(view, options.signal);
    }
  }

  if (!prior) {
    prior = await fetchOpenMeteoPrior(view, options.factorWeather, dayOffset, options.signal);
  }

  // If primary source was SLF or SNOWGRID and weather coupling is enabled, enrich with Open-Meteo 700 hPa wind silently
  if (prior.autoWindDeg === null && options.factorWeather) {
    fetchOpenMeteoPrior(view, true, dayOffset, options.signal)
      .then((om) => {
        if (om.autoWindDeg !== null) prior!.autoWindDeg = om.autoWindDeg;
      })
      .catch(() => {});
  }

  priorCache.set(key, { at: Date.now(), prior });
  return prior;
}
