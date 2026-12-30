// Geographic coverage bounding boxes, menu themes, and pure filtering helpers
// for the sidebar layer menu.
import type { Bounds } from '../viewport';

/** Geographic bounding box [west, south, east, north] in WGS84 degrees. */
export type BBox = readonly [west: number, south: number, east: number, north: number];

export const REGION = {
  /** Switzerland & immediate borderlands (Liechtenstein, Chamonix, Aosta, Vorarlberg). */
  CH: [5.7, 45.6, 10.7, 47.95] as BBox,
  /** Greater Alpine arc (FR, CH, IT, AT, DE, SI). */
  ALPS: [4.5, 43.5, 16.5, 48.5] as BBox,
  /** Austria. */
  AT: [9.4, 46.3, 17.2, 49.1] as BBox,
  /** Tyrol (North & East Tyrol, Land Tirol / TIRIS). */
  AT_TIROL: [10.08, 46.65, 12.97, 47.75] as BBox,
  /** Austria + Northern Italy (EAWS / AINEVA / TAWES / South Tyrol). */
  AT_IT: [6.5, 44.0, 17.2, 49.1] as BBox,
  /** Austria, Bavaria & South Tyrol (ÖAV/DAV/AVS). */
  AT_BY_BZ: [9.3, 46.1, 17.2, 49.1] as BBox,
  /** Metropolitan France (incl. Corsica). */
  FR: [-5.5, 41.3, 9.8, 51.2] as BBox,
  /** French Alps & Pyrenees. */
  FR_ALPS_PYR: [-2.0, 42.3, 7.9, 46.5] as BBox,
  /** Germany. */
  DE: [5.8, 47.2, 15.1, 55.1] as BBox,
  /** Bavaria. */
  DE_BY: [8.9, 47.2, 13.9, 50.6] as BBox,
  /** South Tyrol (Alto Adige). */
  IT_BZ: [10.3, 46.2, 12.5, 47.1] as BBox,
  /** Norway (incl. Svalbard). */
  NO: [4.0, 57.8, 31.5, 80.8] as BBox,
  /** Sweden. */
  SE: [10.9, 55.3, 24.2, 69.1] as BBox,
  /** Europe (Copernicus HR-S&I, EAWS, etc.). */
  EU: [-25.0, 34.0, 45.0, 72.0] as BBox,
  /** United States (CONUS + Alaska + Hawaii). */
  US: [-179.0, 18.5, -66.5, 71.5] as BBox,
  /** Canada. */
  CA: [-141.0, 41.5, -52.5, 83.2] as BBox,
  /** Japan. */
  JP: [122.5, 24.0, 146.0, 45.8] as BBox,
  /** New Zealand. */
  NZ: [166.0, -47.5, 179.0, -34.0] as BBox,
  /** Spain (mainland, Balearics, Canaries). */
  ES: [-18.2, 27.6, 4.4, 43.9] as BBox,
  /** Veneto (Dolomites, Cortina). */
  IT_VENETO: [10.6, 44.7, 13.1, 46.7] as BBox,
  /** Lombardy (Bormio, Valtellina, Livigno). */
  IT_LOMBARDY: [8.5, 44.65, 11.45, 46.65] as BBox,
  /** Great Britain. */
  GB: [-10.8, 49.8, 2.0, 61.0] as BBox,
  /** Finland. */
  FI: [19.0, 59.4, 31.6, 70.1] as BBox,
  /** Denmark. */
  DK: [8.0, 54.5, 15.2, 57.8] as BBox,
} as const;

/** The country a regional box belongs to (ISO 3166 code), for the flag beside national layers. Areas across borders have none. */
export const REGION_COUNTRY = new Map<BBox, string>([
  [REGION.CH, 'CH'], [REGION.AT, 'AT'], [REGION.AT_TIROL, 'AT'], [REGION.FR, 'FR'], [REGION.FR_ALPS_PYR, 'FR'],
  [REGION.DE, 'DE'], [REGION.DE_BY, 'DE'], [REGION.IT_BZ, 'IT'], [REGION.IT_VENETO, 'IT'], [REGION.IT_LOMBARDY, 'IT'],
  [REGION.NO, 'NO'], [REGION.SE, 'SE'], [REGION.US, 'US'], [REGION.CA, 'CA'], [REGION.JP, 'JP'], [REGION.NZ, 'NZ'],
  [REGION.ES, 'ES'], [REGION.GB, 'GB'], [REGION.FI, 'FI'], [REGION.DK, 'DK'],
]);

/** A country's flag as an emoji, from its two-letter ISO code ('' for anything else). */
export function flagOf(code: string | undefined): string {
  if (!code || !/^[A-Z]{2}$/.test(code)) return '';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

// Rough outline of Switzerland (lng, lat), for choices that hold inside the country only, not in
// the borderlands the CH box takes in (Swiss aerial pictures end at the border).
const SWISS_OUTLINE: [number, number][] = [
  [5.96, 46.13], [6.07, 46.42], [6.14, 46.6], [6.45, 46.77], [6.43, 46.93], [6.87, 47.1], [7.03, 47.37], [7.4, 47.5], [7.6, 47.6], [8.4, 47.6],
  [8.6, 47.81], [8.9, 47.66], [9.55, 47.55], [9.67, 47.38], [9.53, 47.07], [9.88, 47.02], [10.1, 46.85], [10.49, 46.94], [10.47, 46.55], [10.13, 46.61],
  [10.06, 46.23], [9.55, 46.3], [9.3, 46.5], [9.25, 46.23], [9.0, 45.82], [8.45, 46.25], [8.44, 46.46], [7.87, 45.92], [7.04, 45.93], [6.8, 46.14],
  [6.78, 46.42], [6.25, 46.32], [6.3, 46.25],
];

/** Whether a point lies in Switzerland (to a few kilometres at the border). */
export function inSwitzerland(lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = SWISS_OUTLINE.length - 1; i < SWISS_OUTLINE.length; j = i++) {
    const [xi, yi] = SWISS_OUTLINE[i];
    const [xj, yj] = SWISS_OUTLINE[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export type MenuTheme = 'ski' | 'hiking' | 'mountaineering' | 'cycling' | 'paragliding' | 'geology';

export const MENU_THEMES: readonly { id: MenuTheme; icon: string; label: string; colour: string }[] = [
  { id: 'ski', icon: '⛷️', label: 'Ski touring', colour: '#0033ff' },
  { id: 'hiking', icon: '🥾', label: 'Hiking', colour: '#237100' },
  { id: 'mountaineering', icon: '🧗', label: 'Mountaineering', colour: '#9b40de' },
  { id: 'cycling', icon: '🚲', label: 'Cycling', colour: '#e67e00' },
  { id: 'paragliding', icon: '🪂', label: 'Paragliding', colour: '#008a79' },
  { id: 'geology', icon: '🪨', label: 'Geology', colour: '#64748b' },
];

export const THEME_COLOURS: Record<MenuTheme, string> = {
  ski: '#0033ff',
  hiking: '#237100',
  mountaineering: '#9b40de',
  cycling: '#e67e00',
  paragliding: '#008a79',
  geology: '#64748b',
};

/**
 * Returns true if a layer's geographic coverage overlaps the current map viewport.
 * Layers with no coverage (`undefined`) are global and always intersect.
 * A small margin (~0.15°) avoids flickering right on national borders.
 */
export function intersectsViewport(coverage: BBox | undefined, view: Bounds | null, marginDeg = 0.15): boolean {
  if (!coverage || !view) return true;
  const [west, south, east, north] = coverage;
  return (
    east + marginDeg >= view.west &&
    west - marginDeg <= view.east &&
    north + marginDeg >= view.south &&
    south - marginDeg <= view.north
  );
}

/**
 * Multi-select theme union filter:
 * - When no theme pills are active, everything matches.
 * - When 1+ themes are active, an item matches if it shares at least one theme with
 *   `activeThemes`. Untagged items do not match here; the menu keeps them visible itself
 *   (they are the core controls that belong to every activity).
 */
export function matchesThemes(itemThemes: readonly MenuTheme[] | undefined, activeThemes: ReadonlySet<MenuTheme>): boolean {
  if (activeThemes.size === 0) return true;
  if (!itemThemes || itemThemes.length === 0) return false;
  for (const t of itemThemes) if (activeThemes.has(t)) return true;
  return false;
}

/** Thematic keywords that map a search token directly to one or more MenuThemes. */
const THEME_SYNONYMS: Record<MenuTheme, readonly string[]> = {
  ski: ['ski', 'skiing', 'skitour', 'skitouring', 'skitouren', 'backcountry', 'freeride', 'snowshoe', 'winter', 'avalanche', 'lawine', 'powder', 'piste'],
  hiking: ['hike', 'hiking', 'trail', 'trails', 'walk', 'walking', 'trek', 'trekking', 'wander', 'wanderweg'],
  mountaineering: ['mountain', 'mountaineering', 'alpine', 'alpinism', 'climb', 'climbing', 'ferrata', 'glacier', 'summit', 'ridge'],
  cycling: ['cycle', 'cycling', 'bike', 'biking', 'bicycle', 'mtb', 'velo', 'gravel'],
  paragliding: ['para', 'paragliding', 'paraglide', 'fly', 'flying', 'thermal', 'thermals', 'airspace', 'glider', 'soar', 'aviation', 'xc'],
  geology: ['geo', 'geology', 'rock', 'rocks', 'stone', 'lithology', 'granite', 'limestone', 'basalt', 'gneiss', 'fault', 'formation', 'mineral'],
};

function tokenMatchesThemes(token: string, itemThemes: readonly MenuTheme[] | undefined): boolean {
  if (!itemThemes || itemThemes.length === 0 || token.length < 2) return false;
  for (const theme of itemThemes) {
    for (const syn of THEME_SYNONYMS[theme]) {
      if (syn.startsWith(token) || token.startsWith(syn)) return true;
    }
  }
  return false;
}

/**
 * Token-based thematic search: every whitespace-separated token in `query`
 * must match either `searchableText` (layer name + section + keywords) OR
 * one of the item's assigned `MenuTheme`s via thematic synonyms.
 */
export function matchesQuery(query: string, searchableText: string, itemThemes?: readonly MenuTheme[]): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  const hay = searchableText.toLowerCase();
  for (const tok of tokens) {
    if (!hay.includes(tok) && !tokenMatchesThemes(tok, itemThemes)) return false;
  }
  return true;
}
