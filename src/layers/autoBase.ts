// Live region-aware Auto Base Map resolver:
// Automatically picks the highest-resolution base map for any location across
// Aerial Auto, Topo Auto, and Winter Auto modes (preferring Mapy.com when configured).
import { inSwitzerland, REGION, type BBox } from './regions';

export type AutoBaseMode = 'aerial' | 'topo' | 'winter';

export const AUTO_BASE_LABELS: Record<AutoBaseMode, string> = {
  aerial: 'Aerial (Auto)',
  topo: 'Topo (Auto)',
  winter: 'Winter (Auto)',
};

const AERIAL_IDS = new Set(['ch-ortho', 'at-tirol-ortho', 'at-ortho', 'fr-ortho', 'it-bz-ortho', 'esri-imagery', 's2cloudless', 'gibs-hls']);
const WINTER_IDS = new Set(['ch-map-winter', 'ch-vt-winter', 'mapy-winter']);

export function isAerialBase(baseId: string | null): boolean {
  return baseId !== null && AERIAL_IDS.has(baseId);
}

export function isWinterBase(baseId: string | null): boolean {
  return baseId !== null && WINTER_IDS.has(baseId);
}

export function parseAutoBaseParam(raw: string | null | undefined): AutoBaseMode | null {
  if (raw === 'auto-aerial') return 'aerial';
  if (raw === 'auto-topo') return 'topo';
  if (raw === 'auto-winter') return 'winter';
  return null;
}

export function formatAutoBaseParam(mode: AutoBaseMode): string {
  return `auto-${mode}`;
}

type Ring = readonly [number, number][];

function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInBox(lng: number, lat: number, box: BBox): boolean {
  return lng >= box[0] && lng <= box[2] && lat >= box[1] && lat <= box[3];
}

// Lightweight rough national/regional outlines (matching SWISS_OUTLINE in regions.ts)
// so border transitions (Zermatt↔Chamonix, Tyrol↔South Tyrol, Bavaria↔Austria, Czechia) stay accurate.
const SOUTH_TYROL_OUTLINE: Ring = [
  [10.45, 46.52], [10.48, 46.85], [10.75, 46.88], [11.1, 46.97], [11.52, 47.01],
  [12.15, 47.09], [12.48, 46.72], [12.38, 46.56], [11.9, 46.46], [11.65, 46.36],
  [11.25, 46.22], [10.9, 46.4], [10.55, 46.48],
];

const AUSTRIA_OUTLINE: Ring = [
  [9.45, 47.24], [9.65, 47.56], [10.18, 47.55], [10.98, 47.42], [12.18, 47.6],
  [12.9, 47.82], [13.84, 48.77], [15.0, 49.02], [16.95, 48.8], [17.16, 48.01],
  [16.5, 47.0], [15.98, 46.65], [13.71, 46.52], [12.48, 46.72], [12.15, 47.05],
  [11.51, 46.98], [10.48, 46.84], [10.05, 46.82], [9.5, 46.98],
];

const BAVARIA_OUTLINE: Ring = [
  [9.68, 47.55], [10.0, 48.4], [9.05, 50.1], [10.1, 50.56], [11.4, 50.45],
  [12.1, 50.32], [13.1, 49.2], [13.84, 48.77], [12.9, 47.82], [12.18, 47.6],
  [10.98, 47.42], [10.18, 47.55],
];

const CZECHIA_OUTLINE: Ring = [
  [12.09, 50.32], [12.95, 50.45], [14.25, 51.05], [15.5, 50.85], [16.5, 50.2],
  [18.85, 49.55], [17.9, 48.9], [16.95, 48.62], [15.0, 48.95], [13.84, 48.77],
  [13.1, 49.2], [12.4, 49.8],
];

// Note: `inSwitzerland` is checked before `inFrance`, so the eastern edge intentionally overlaps
// Lake Geneva / Valais slightly to leave zero dead wedge around Chamonix, Argentière, Vallorcine, or Chablais.
const FRANCE_OUTLINE: Ring = [
  [-5.1, 48.4], [-1.8, 49.7], [2.5, 51.1], [4.9, 50.1], [6.2, 49.5],
  [8.25, 48.95], [7.6, 47.58], [7.15, 46.45], [7.08, 45.93], [7.02, 45.75],
  [7.16, 45.35], [7.05, 45.05], [7.12, 44.65], [7.7, 44.08], [7.5, 43.78],
  [6.6, 43.0], [3.2, 42.4], [-1.8, 43.35], [-1.3, 46.0],
];
const CORSICA_BOX: BBox = [8.5, 41.3, 9.6, 43.05];

const GERMANY_OUTLINE: Ring = [
  [6.0, 50.7], [6.7, 51.9], [7.1, 53.5], [8.5, 55.0], [10.0, 54.8],
  [14.4, 53.9], [14.8, 51.2], [14.2, 50.9], [12.1, 50.3], [13.84, 48.77],
  [12.9, 47.82], [10.2, 47.4], [7.6, 47.6], [8.2, 49.0], [6.4, 49.5],
];

const TYROL_OUTLINE: Ring = [
  [10.08, 46.96], [10.18, 47.55], [10.98, 47.42], [12.18, 47.62], [12.66, 47.62],
  [12.62, 47.25], [12.2, 47.1], [11.51, 47.01], [10.48, 46.88],
];

export const inSouthTyrol = (lng: number, lat: number): boolean => pointInRing(lng, lat, SOUTH_TYROL_OUTLINE);
export const inTyrol = (lng: number, lat: number): boolean => pointInRing(lng, lat, TYROL_OUTLINE);
export const inAustria = (lng: number, lat: number): boolean => pointInRing(lng, lat, AUSTRIA_OUTLINE);
export const inBavaria = (lng: number, lat: number): boolean => pointInRing(lng, lat, BAVARIA_OUTLINE);
export const inCzechia = (lng: number, lat: number): boolean => pointInRing(lng, lat, CZECHIA_OUTLINE);
export const inFrance = (lng: number, lat: number): boolean => pointInRing(lng, lat, FRANCE_OUTLINE) || pointInBox(lng, lat, CORSICA_BOX);
export const inGermany = (lng: number, lat: number): boolean => pointInRing(lng, lat, GERMANY_OUTLINE);

/**
 * Resolve the best concrete catalog base map ID for a given Auto mode and map center.
 * - Aerial Auto: CH 10 cm -> South Tyrol -> Austria 30 cm -> France IGN -> Esri World Imagery
 * - Topo Auto: dedicated national topos (CH/South Tyrol/AT/FR/Bavaria/DE/NO/SE/US/JP),
 *   preferring Mapy.com Outdoor in Czechia and wherever no dedicated national topo exists,
 *   falling back to OpenTopoMap when no Mapy key is configured.
 * - Winter Auto: swisstopo winter in CH -> Mapy.com winter (when enabled) everywhere else ->
 *   regional topo / OpenTopoMap fallback when Mapy is not enabled.
 */
export function resolveAutoBase(mode: AutoBaseMode, lng: number, lat: number, hasMapyKey: boolean): string {
  if (mode === 'aerial') {
    if (inSwitzerland(lng, lat)) return 'ch-ortho';
    if (inSouthTyrol(lng, lat)) return 'it-bz-ortho';
    if (inTyrol(lng, lat)) return 'at-tirol-ortho';
    if (inAustria(lng, lat)) return 'at-ortho';
    if (inFrance(lng, lat)) return 'fr-ortho';
    return 'esri-imagery';
  }

  if (mode === 'winter') {
    if (inSwitzerland(lng, lat)) return 'ch-map-winter';
    if (hasMapyKey) return 'mapy-winter';
    return resolveAutoBase('topo', lng, lat, false);
  }

  // mode === 'topo'
  if (inSwitzerland(lng, lat)) return 'ch-map';
  if (inSouthTyrol(lng, lat)) return 'it-bz-topo';
  if (inAustria(lng, lat)) return 'at-ok50';
  if (inFrance(lng, lat)) return 'fr-plan';
  if (inBavaria(lng, lat)) return 'de-by-dtk25';
  if (inCzechia(lng, lat) && hasMapyKey) return 'mapy-outdoor';
  if (inGermany(lng, lat)) return 'de-topplus';
  if (pointInBox(lng, lat, REGION.NO)) return 'no-topo';
  if (pointInBox(lng, lat, REGION.SE)) return 'se-topo';
  if (pointInBox(lng, lat, REGION.US)) return 'us-topo';
  if (pointInBox(lng, lat, REGION.JP)) return 'jp-gsi';
  return hasMapyKey ? 'mapy-outdoor' : 'opentopo';
}
