// Live region-aware Auto Base Map resolver:
// Automatically picks the highest-resolution base map for any location across
// Aerial Auto, Topo Auto, and Winter Auto modes (preferring Mapy.com when configured).
import type { KeyProvider } from './catalog';
import { inSwitzerland, REGION, type BBox } from './regions';

export type AutoBaseMode = 'aerial' | 'topo' | 'winter';

const AERIAL_IDS = new Set(['ch-ortho', 'at-tirol-ortho', 'at-ortho', 'fr-ortho', 'it-bz-ortho', 'esri-imagery', 's2cloudless', 'gibs-hls']);

export function isAerialBase(baseId: string | null): boolean {
  return baseId !== null && AERIAL_IDS.has(baseId);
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
  // Drei Zinnen, Fanes, Sella: the Dolomites border, so Cortina (Veneto) stays out.
  [12.15, 47.09], [12.48, 46.72], [12.3, 46.63], [12.05, 46.6], [11.85, 46.5], [11.65, 46.36],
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

// Rough outlines for the newer national maps, where a bounding box would take in a neighbour
// (Trentino between Veneto and Lombardy, Sweden inside Norway's box, Canada inside the US box).
const VENETO_OUTLINE: Ring = [
  [10.62, 45.6], [10.9, 45.85], [11.15, 45.98], [11.6, 45.98], [11.9, 46.12], [11.85, 46.5], [12.2, 46.65],
  [12.7, 46.65], [12.75, 46.2], [12.45, 45.95], [13.1, 45.65], [12.6, 45.4], [12.3, 45.0], [12.5, 44.85],
  [11.4, 44.95], [11.0, 45.1], [10.62, 45.3],
];
const LOMBARDY_OUTLINE: Ring = [
  [8.55, 45.2], [8.6, 45.95], [8.85, 46.1], [9.05, 46.45], [9.3, 46.5], [9.55, 46.3], [10.05, 46.25],
  [10.15, 46.6], [10.45, 46.55], [10.6, 46.35], [10.55, 46.0], [10.5, 45.7], [10.65, 45.45], [10.5, 45.0],
  [11.4, 44.95], [10.0, 45.0], [9.3, 44.7], [8.95, 45.05],
];
const SWEDEN_OUTLINE: Ring = [
  [11.1, 58.9], [11.8, 59.9], [12.5, 60.5], [12.2, 61.0], [12.9, 61.4], [12.1, 62.0], [12.0, 63.3], [13.9, 64.0],
  [14.1, 64.5], [13.6, 64.6], [14.5, 65.3], [14.6, 66.1], [15.5, 66.3], [16.4, 67.5], [17.9, 68.0], [18.2, 68.5],
  [20.0, 69.06], [20.55, 69.06], [22.0, 68.5], [23.6, 67.9], [23.9, 66.8], [23.6, 66.4], [24.15, 65.8], [22.3, 65.5],
  [21.2, 64.4], [19.0, 63.2], [17.6, 62.4], [17.1, 61.0], [18.9, 60.1], [18.2, 59.0], [16.7, 57.6], [16.4, 56.5],
  [14.5, 55.9], [12.9, 55.4], [12.5, 56.2], [11.7, 57.7],
];
const FINLAND_OUTLINE: Ring = [
  [20.55, 69.06], [21.6, 69.3], [22.4, 68.7], [23.7, 68.7], [25.0, 69.0], [25.8, 69.6], [27.0, 69.9], [28.9, 69.05],
  [28.4, 68.5], [30.0, 67.7], [29.1, 66.9], [30.1, 65.7], [29.6, 64.9], [30.6, 64.2], [29.9, 63.6], [31.6, 62.9],
  [29.0, 61.2], [27.7, 60.5], [26.0, 60.25], [22.9, 59.8], [21.3, 60.3], [21.4, 61.2], [21.1, 62.6], [22.0, 63.4],
  [24.4, 64.6], [25.2, 65.5], [24.15, 65.8], [23.6, 66.4], [23.9, 66.8], [23.6, 67.9], [22.0, 68.5],
];
/** The Canada–US border (south of it is the US), as latitude by longitude, west to east. */
const CANADA_SOUTH: [number, number][] = [
  [-141, 49], [-95.2, 49], [-89.6, 48.0], [-84.5, 46.5], [-82.4, 45.3], [-82.5, 42.0], [-79.0, 42.8], [-79.0, 43.4],
  [-76.3, 43.6], [-74.7, 45.0], [-71.5, 45.0], [-70.0, 46.4], [-67.8, 47.1], [-67.4, 45.1], [-66.5, 44.5], [-52, 44.5],
];

export const inVeneto = (lng: number, lat: number): boolean => pointInRing(lng, lat, VENETO_OUTLINE);
export const inLombardy = (lng: number, lat: number): boolean => pointInRing(lng, lat, LOMBARDY_OUTLINE);
export const inSweden = (lng: number, lat: number): boolean => pointInRing(lng, lat, SWEDEN_OUTLINE);
export const inFinland = (lng: number, lat: number): boolean => pointInRing(lng, lat, FINLAND_OUTLINE);
/** Spain without Portugal (the box takes it in). */
export const inSpain = (lng: number, lat: number): boolean => pointInBox(lng, lat, REGION.ES) && !(lng < -6.9 && lat > 36.9 && lat < 42.15);
/** Great Britain without the island of Ireland (OS maps cover Great Britain only). */
export const inBritain = (lng: number, lat: number): boolean => pointInBox(lng, lat, REGION.GB) && !(lng < -5.45 && lat > 51.3 && lat < 55.45);
export function inCanada(lng: number, lat: number): boolean {
  if (lng <= -141 || lng >= -52 || lat >= 84) return false;
  for (let i = 1; i < CANADA_SOUTH.length; i++) {
    const [x0, y0] = CANADA_SOUTH[i - 1];
    const [x1, y1] = CANADA_SOUTH[i];
    if (lng >= x0 && lng <= x1) return lat > y0 + ((y1 - y0) * (lng - x0)) / (x1 - x0 || 1);
  }
  return false;
}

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
 * - Topo Auto: dedicated national topos (CH, South Tyrol, AT, FR, Bavaria, DE, Veneto, Lombardy, ES,
 *   SE, NO, CA, US, JP; GB and FI once the user's own key is set),
 *   preferring Mapy.com Outdoor in Czechia and wherever no dedicated national topo exists,
 *   falling back to OpenTopoMap when no Mapy key is configured.
 * - Winter Auto: swisstopo winter in CH -> Mapy.com winter (when enabled) everywhere else ->
 *   regional topo / OpenTopoMap fallback when Mapy is not enabled.
 */
export function resolveAutoBase(mode: AutoBaseMode, lng: number, lat: number, keys: boolean | ((provider: KeyProvider) => boolean), zoom = 12): string {
  // `keys`: which personal keys are set (a plain boolean: just the Mapy.com one, as the tests use it).
  const hasKey = typeof keys === 'function' ? keys : (provider: KeyProvider) => provider === 'mapy' && keys;
  const hasMapyKey = hasKey('mapy');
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
    return resolveAutoBase('topo', lng, lat, (provider) => provider !== 'mapy' && hasKey(provider), zoom);
  }

  // mode === 'topo'
  if (inSwitzerland(lng, lat)) return 'ch-map';
  if (inSouthTyrol(lng, lat)) return 'it-bz-topo';
  if (inAustria(lng, lat)) return 'at-ok50';
  // IGN's SCAN 25 has no tiles below zoom 6: IGN Plan there.
  if (inFrance(lng, lat)) return zoom >= 6 ? 'fr-scan25' : 'fr-plan';
  if (inBavaria(lng, lat)) return 'de-by-dtk25';
  if (inCzechia(lng, lat) && hasMapyKey) return 'mapy-outdoor';
  if (inGermany(lng, lat)) return 'de-topplus';
  if (inVeneto(lng, lat)) return 'it-veneto-ctr';
  if (inLombardy(lng, lat)) return 'it-lombardia-ctr';
  if (inSpain(lng, lat)) return 'es-mtn';
  if (inBritain(lng, lat) && hasKey('os') && zoom >= 7) return 'gb-os-outdoor';
  if (inFinland(lng, lat) && hasKey('mml')) return 'fi-mml';
  if (inSweden(lng, lat)) return 'se-topo';
  if (pointInBox(lng, lat, REGION.NO) && !inFinland(lng, lat)) return 'no-topo';
  if (inCanada(lng, lat)) return 'ca-toporama';
  if (pointInBox(lng, lat, REGION.US)) return 'us-topo';
  if (pointInBox(lng, lat, REGION.JP)) return 'jp-gsi';
  return hasMapyKey ? 'mapy-outdoor' : 'opentopo';
}
