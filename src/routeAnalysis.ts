// Route intelligence: sun/shadow exposure, aspect-crux breakdown, steepness hazards, and CH wildlife quiet-zone checks.
import * as SunCalc from 'suncalc';
import { elevations } from './elevation';

export type Point = [lng: number, lat: number];
export const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type Aspect = (typeof ASPECTS)[number];

const RAD = Math.PI / 180;

/** Convert terrain gradient (dz/dx east, dz/dy north) to compass aspect (0° = N, 90° = E) and 8-sector label. */
export function aspectFromGradient(dzdx: number, dzdy: number): { degrees: number; sector: Aspect } {
  // Downhill normal points in (-dzdx, -dzdy).
  const deg = ((Math.atan2(-dzdx, -dzdy) / RAD) + 360) % 360;
  return { degrees: deg, sector: ASPECTS[Math.round(deg / 45) % 8] };
}

/**
 * Local solar incidence on a sloped surface (cosine of angle between sun vector and terrain normal).
 * Positive (> 0.04) = direct sun; <= 0.04 = terrain-shaded or sun below horizon.
 */
export function solarIncidence(lng: number, lat: number, dzdx: number, dzdy: number, time: Date): number {
  const pos = SunCalc.getPosition(time, lat, lng);
  if (pos.altitude <= 0) return -1;
  // suncalc 2: altitude & azimuth in degrees, azimuth clockwise from north.
  const alt = pos.altitude * RAD;
  const az = pos.azimuth * RAD;
  const sx = Math.cos(alt) * Math.sin(az);
  const sy = Math.cos(alt) * Math.cos(az);
  const sz = Math.sin(alt);
  const norm = Math.hypot(dzdx, dzdy, 1);
  return (-dzdx * sx - dzdy * sy + sz) / norm;
}

const CAST_STEPS = [150, 400, 900, 1800, 3500]; // metres toward the sun to test ridge occlusion

/**
 * Computes direct sun vs shadow (both local slope self-shadowing AND distant mountain ridge cast shadows)
 * for every route sample at `time` (a single Date, or per-sample arrival timestamps in epoch ms).
 */
export async function computeRouteSunlit(
  coords: Point[],
  heights: number[],
  dzdx: number[],
  dzdy: number[],
  time: Date | number[],
  heightsOf: (points: Point[]) => Promise<number[]> = elevations,
): Promise<boolean[]> {
  if (!coords.length) return [];
  const timeAt = (i: number) => (Array.isArray(time) ? new Date(time[i] ?? time[0] ?? Date.now()) : time);
  if (!Array.isArray(time)) {
    const mid = coords[Math.floor(coords.length / 2)];
    if (SunCalc.getPosition(time, mid[1], mid[0]).altitude <= 0) return coords.map(() => false);
  }

  // Sample up to 60 points along the route for ridge ray-marching and interpolate to all samples.
  const stride = Math.max(1, Math.ceil(coords.length / 60));
  const tested: { idx: number; tanAlt: number }[] = [];
  const probePoints: Point[] = [];
  for (let i = 0; i < coords.length; i += stride) {
    const t = timeAt(i);
    const [lng, lat] = coords[i];
    if (solarIncidence(lng, lat, dzdx[i] ?? 0, dzdy[i] ?? 0, t) <= 0.04) continue;
    const pos = SunCalc.getPosition(t, lat, lng);
    if (pos.altitude <= 0) continue;
    const alt = pos.altitude * RAD;
    const az = pos.azimuth * RAD;
    const sinAz = Math.sin(az);
    const cosAz = Math.cos(az);
    tested.push({ idx: i, tanAlt: Math.tan(alt) });
    const cosLat = Math.cos(lat * RAD);
    for (const d of CAST_STEPS) {
      probePoints.push([lng + (d * sinAz) / (111320 * cosLat), lat + (d * cosAz) / 111320]);
    }
  }

  const ridgeBlocked = new Set<number>();
  if (probePoints.length) {
    const probeH = await heightsOf(probePoints).catch(() => []);
    if (probeH.length === probePoints.length) {
      for (let t = 0; t < tested.length; t++) {
        const { idx, tanAlt } = tested[t];
        const z0 = heights[idx] ?? 0;
        for (let s = 0; s < CAST_STEPS.length; s++) {
          const zRay = z0 + CAST_STEPS[s] * tanAlt;
          if (probeH[t * CAST_STEPS.length + s] > zRay + 3) {
            ridgeBlocked.add(idx);
            break;
          }
        }
      }
    }
  }

  return coords.map((c, i) => {
    if (solarIncidence(c[0], c[1], dzdx[i] ?? 0, dzdy[i] ?? 0, timeAt(i)) <= 0.04) return false;
    const nearest = Math.round(i / stride) * stride;
    return !ridgeBlocked.has(Math.min(coords.length - 1, nearest));
  });
}

export const SUN_HOURS_STEPS: [upTo: number, color: string, label: string][] = [
  [1, '#1e3a8a', '<1 h'],
  [3, '#3b82f6', '1–3 h'],
  [5, '#06b6d4', '3–5 h'],
  [7, '#eab308', '5–7 h'],
  [9, '#f97316', '7–9 h'],
  [Infinity, '#fde047', '>9 h'],
];

export const sunHoursColour = (hours: number) => SUN_HOURS_STEPS.find(([upTo]) => hours < upTo)![1];

/**
 * Integrates direct sunlight hours across the entire calendar day of `date` (every 30 min from
 * sunrise to sunset), accounting for both local slope self-shadowing and distant ridge occlusion.
 */
export async function computeDailySunHours(
  coords: Point[],
  heights: number[],
  dzdx: number[],
  dzdy: number[],
  date: Date,
  heightsOf: (points: Point[]) => Promise<number[]> = elevations,
): Promise<number[]> {
  if (!coords.length) return [];
  const mid = coords[Math.floor(coords.length / 2)];
  const times = SunCalc.getTimes(date, mid[1], mid[0]);
  const startMs = times.sunrise && !Number.isNaN(times.sunrise.getTime()) ? times.sunrise.getTime() : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 6).getTime();
  const endMs = times.sunset && !Number.isNaN(times.sunset.getTime()) ? times.sunset.getTime() : new Date(date.getFullYear(), date.getMonth(), date.getDate(), 18).getTime();
  if (endMs <= startMs) return coords.map(() => 0);

  const stepHours = 0.5;
  const stepMs = stepHours * 3600_000;
  const slots: { t: Date; sinAz: number; cosAz: number; tanAlt: number }[] = [];
  for (let ms = startMs + stepMs * 0.5; ms < endMs; ms += stepMs) {
    const t = new Date(ms);
    const pos = SunCalc.getPosition(t, mid[1], mid[0]);
    if (pos.altitude <= 0.5) continue;
    const alt = pos.altitude * RAD;
    const az = pos.azimuth * RAD;
    slots.push({ t, sinAz: Math.sin(az), cosAz: Math.cos(az), tanAlt: Math.tan(alt) });
  }
  if (!slots.length) return coords.map(() => 0);

  // Sample up to 45 points along the route and batch all ridge-occlusion DEM probes into one lookup.
  const stride = Math.max(1, Math.ceil(coords.length / 45));
  const sampleIndices: number[] = [];
  for (let i = 0; i < coords.length; i += stride) sampleIndices.push(i);

  const probes: Point[] = [];
  const probeMeta: { samplePos: number; slotIdx: number; z0: number; tanAlt: number }[] = [];
  for (let sPos = 0; sPos < sampleIndices.length; sPos++) {
    const idx = sampleIndices[sPos];
    const [lng, lat] = coords[idx];
    const gx = dzdx[idx] ?? 0;
    const gy = dzdy[idx] ?? 0;
    const z0 = heights[idx] ?? 0;
    const cosLat = Math.cos(lat * RAD);
    for (let sIdx = 0; sIdx < slots.length; sIdx++) {
      const slot = slots[sIdx];
      if (solarIncidence(lng, lat, gx, gy, slot.t) <= 0.04) continue;
      probeMeta.push({ samplePos: sPos, slotIdx: sIdx, z0, tanAlt: slot.tanAlt });
      for (const d of CAST_STEPS) {
        probes.push([lng + (d * slot.sinAz) / (111320 * cosLat), lat + (d * slot.cosAz) / 111320]);
      }
    }
  }

  const probeH = probes.length ? await heightsOf(probes).catch(() => []) : [];
  const sampleHours = new Float32Array(sampleIndices.length);
  for (let m = 0; m < probeMeta.length; m++) {
    const meta = probeMeta[m];
    let blocked = false;
    if (probeH.length === probes.length) {
      for (let k = 0; k < CAST_STEPS.length; k++) {
        if (probeH[m * CAST_STEPS.length + k] > meta.z0 + CAST_STEPS[k] * meta.tanAlt + 3) {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) sampleHours[meta.samplePos] += stepHours;
  }

  return coords.map((_, i) => {
    const pos = Math.min(sampleHours.length - 1, Math.round(i / stride));
    return sampleHours[pos];
  });
}

export interface RouteHazardSummary {
  steep30m: number; // metres of route in 30–35°
  steep35m: number; // metres of route in 35–40°
  steep40m: number; // metres of route >40°
  cruxAspects: Aspect[]; // top aspects among >=30° segments
  sunlitPct: number; // percentage of route in direct sun at given time
}

export function analyzeRouteSamples(
  distance: number[],
  angle: number[],
  aspect: Aspect[],
  sunlit: boolean[],
): RouteHazardSummary {
  let steep30m = 0;
  let steep35m = 0;
  let steep40m = 0;
  let sunlitM = 0;
  let totalM = 0;
  const aspectDist = new Map<Aspect, number>();
  for (let i = 1; i < distance.length; i++) {
    const seg = Math.max(0, distance[i] - distance[i - 1]);
    totalM += seg;
    if (sunlit[i]) sunlitM += seg;
    const a = angle[i] ?? 0;
    if (a >= 40) steep40m += seg;
    else if (a >= 35) steep35m += seg;
    else if (a >= 30) steep30m += seg;
    if (a >= 30 && aspect[i]) aspectDist.set(aspect[i], (aspectDist.get(aspect[i]) ?? 0) + seg);
  }
  const cruxAspects = [...aspectDist.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 2)
    .map(([sec]) => sec);
  return {
    steep30m: Math.round(steep30m),
    steep35m: Math.round(steep35m),
    steep40m: Math.round(steep40m),
    cruxAspects,
    sunlitPct: totalM > 0 ? Math.round((sunlitM / totalM) * 100) : 0,
  };
}

/** Extract contiguous coordinate runs where `mask[i]` is true (expanding 1 neighbour for single-point hits). */
export function extractContiguousRuns(coords: Point[], mask: readonly boolean[]): Point[][] {
  const runs: Point[][] = [];
  let cur: Point[] = [];
  for (let i = 0; i < coords.length; i++) {
    if (mask[i]) {
      if (!cur.length && i > 0) cur.push(coords[i - 1]);
      cur.push(coords[i]);
    } else if (cur.length) {
      if (cur.length === 1) cur.push(coords[i]);
      runs.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 2) runs.push(cur);
  return runs;
}

export interface WildlifeCheckResult {
  names: string[];
  hitIndices: number[];
}

/** Check whether a route inside Switzerland intersects any official BAFU winter wildlife quiet zone, returning zone names and hit sample indices. */
export async function checkWildlifeHits(coords: Point[], signal?: AbortSignal): Promise<WildlifeCheckResult> {
  if (!coords.length) return { names: [], hitIndices: [] };
  // Quick CH bounding box gate.
  const inCh = coords.some(([lng, lat]) => lng >= 5.9 && lng <= 10.6 && lat >= 45.8 && lat <= 47.9);
  if (!inCh) return { names: [], hitIndices: [] };
  const step = Math.max(1, Math.floor(coords.length / 8));
  const sampleIndices: number[] = [];
  for (let i = 0; i < coords.length; i += step) sampleIndices.push(i);
  if (sampleIndices[sampleIndices.length - 1] !== coords.length - 1) sampleIndices.push(coords.length - 1);

  const found = new Set<string>();
  const hitIndices: number[] = [];
  const url = 'https://api3.geo.admin.ch/rest/services/all/MapServer/identify';
  await Promise.all(
    sampleIndices.slice(0, 8).map(async (idx) => {
      const [lng, lat] = coords[idx];
      const box = `${(lng - 0.0005).toFixed(5)},${(lat - 0.0005).toFixed(5)},${(lng + 0.0005).toFixed(5)},${(lat + 0.0005).toFixed(5)}`;
      const q = new URLSearchParams({
        geometryType: 'esriGeometryPoint',
        geometry: `${lng.toFixed(5)},${lat.toFixed(5)}`,
        mapExtent: box,
        imageDisplay: '100,100,96',
        tolerance: '2',
        sr: '4326',
        layers: 'all:ch.bafu.wrz-wildruhezonen_portal',
        returnGeometry: 'false',
        lang: 'en',
        limit: '3',
      });
      try {
        const res = await fetch(`${url}?${q}`, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000) });
        if (!res.ok) return;
        const data = await res.json();
        const results = (data.results ?? []) as any[];
        if (results.length) hitIndices.push(idx);
        for (const r of results) {
          const name = r.attributes?.wrz_name || r.properties?.wrz_name || 'Wildlife quiet zone';
          found.add(String(name));
        }
      } catch {
        /* non-fatal */
      }
    }),
  );
  hitIndices.sort((a, b) => a - b);
  return { names: [...found], hitIndices };
}

/** Check whether a route inside Switzerland intersects any official BAFU winter wildlife quiet zone. */
export async function checkWildlifeZones(coords: Point[], signal?: AbortSignal): Promise<string[]> {
  return (await checkWildlifeHits(coords, signal)).names;
}
