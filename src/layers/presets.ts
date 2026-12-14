// One-click layer combinations. Ids refer to catalog.ts and the SLF layers.
import type { SacDiscipline } from './sac';
import type { SnowProduct, StationType } from './slf';
import type { AutoBaseMode } from './autoBase';
import { THEME_COLOURS, type MenuTheme } from './regions';
import type { ReportTheme } from './gipfelbuch';
import type { EstimatedSnowState } from '../snow/snowModel';

export interface Preset {
  id: string;
  name: string;
  base: string;
  /** Optional region-aware auto base mode (overrides `base` when set). */
  autoBase?: AutoBaseMode;
  /** Base map used instead when the map is centred outside Switzerland (for presets that work anywhere). */
  baseElsewhere?: string;
  overlays: { id: string; opacity?: number }[];
  /** SAC route portal disciplines to draw. */
  sac?: SacDiscipline[];
  /** Stored route collections to draw (ids from routeSources.ts). */
  routes?: string[];
  /** Mountain huts (refuges.info). */
  huts?: boolean;
  /** Recent condition reports of this kind of tour for the region in view: gipfelbuch.ch around Switzerland, for snow also Skitour.fr in the French Alps and Pyrenees. */
  reports?: ReportTheme;
  /** Summit weather pills. */
  weather?: boolean;
  /** Webcams. */
  webcams?: boolean;
  /** Theme buttons pressed with the preset, narrowing the menu to its activity (none: the whole menu). */
  themes?: MenuTheme[];
  /** Menu section the preset belongs to: opened when it is applied. */
  topic?: string;
  slf?: { snow?: SnowProduct; snowOpacity?: number; bulletin?: boolean; bulletinOpacity?: number; stations?: StationType; avalanches?: boolean };
  /** Optional computed 3D Estimated Snow state. */
  estimatedSnow?: Partial<EstimatedSnowState>;
  /** Relief shading strength (0–1). Defaults to 0.1 when omitted; 0 disables double-shading on shaded winter/aerial maps. */
  hillshade?: number;
}

/** A preset switches on everything that belongs to its activity, and everything else off. */
export const PRESETS: Preset[] = [
  {
    id: 'winter-aerial', themes: ['ski'],
    name: '❄️ Winter aerial (Estimated snow)',
    base: 'ch-ortho',
    autoBase: 'aerial',
    baseElsewhere: 'esri-imagery',
    overlays: [],
    topic: 'snow',
    hillshade: 0,
    estimatedSnow: { enabled: true, mode: 'live', source: 'auto' },
  },
  {
    id: 'ski-touring-ch', reports: 'snow', weather: true, themes: ['ski'],
    name: '⛷️ Ski touring',
    base: 'ch-map-winter',
    // No swisstopo >30° picture: the computed slope angle is one tap away on the quick tools.
    overlays: [{ id: 'ch-wildlife' }, { id: 'ch-skitouren' }],
    sac: ['ski_tour'],
    routes: ['stg-ch', 'stg-at', 'stg-fr', 'c2c'],
    huts: true,
    topic: 'ski',
    hillshade: 0,
    slf: { snow: 'hs', snowOpacity: 0.5, bulletin: true, bulletinOpacity: 0.05 },
  },
  {
    id: 'snowshoe-ch', reports: 'snow', weather: true, themes: ['ski'],
    name: '❄️ Snowshoe',
    base: 'ch-map-winter',
    overlays: [{ id: 'ch-slope30', opacity: 0.5 }, { id: 'ch-wildlife' }],
    sac: ['snowshoe_tour'],
    routes: ['ch-snowshoe'],
    topic: 'ski',
    hillshade: 0,
    slf: { snow: 'hs', snowOpacity: 0.4, bulletin: true, bulletinOpacity: 0.15 },
  },
  {
    id: 'avalanche-terrain-ch', themes: ['ski', 'mountaineering'],
    name: '⚠️ Avalanche terrain',
    base: 'ch-map-winter',
    overlays: [{ id: 'ch-slope-classes', opacity: 0.6 }, { id: 'ch-protect-forest' }],
    topic: 'snow',
    hillshade: 0,
    slf: { bulletin: true, avalanches: true },
  },
  {
    id: 'snow-conditions-ch', webcams: true, themes: ['ski'],
    name: '🌨️ Snow conditions',
    base: 'ch-map-grey',
    overlays: [],
    topic: 'snow',
    hillshade: 0,
    slf: { snow: 'hs', stations: 'SNOW_HEIGHT', bulletin: true },
  },
  { id: 'mountaineering-ch', reports: 'climbing', weather: true, themes: ['mountaineering'], name: '🧗 Mountaineering', base: 'ch-map', overlays: [{ id: 'ch-hiking' }], sac: ['mountain_hiking', 'alpine_tour', 'via_ferrata', 'climbing'], huts: true, topic: 'hiking' },
  { id: 'hiking-ch', reports: 'hiking', weather: true, themes: ['hiking'], name: '🥾 Hiking', base: 'ch-map', overlays: [{ id: 'ch-hiking' }, { id: 'ch-wanderland' }, { id: 'wmt-hiking', opacity: 0.7 }], sac: ['mountain_hiking'], huts: true, topic: 'hiking' },
  { id: 'biking-ch', themes: ['cycling'], name: '🚲 Biking', base: 'ch-map', overlays: [{ id: 'ch-veloland' }, { id: 'ch-mtbland' }, { id: 'wmt-cycling', opacity: 0.7 }, { id: 'wmt-mtb', opacity: 0.7 }], topic: 'cycling' },
  { id: 'paragliding-ch', themes: ['paragliding'], name: '🪂 Paragliding', base: 'ch-map', overlays: [{ id: 'ch-glider', opacity: 0.75 }, { id: 'ch-obstacles' }, { id: 'kk7-skyways', opacity: 0.7 }, { id: 'kk7-thermals', opacity: 0.65 }], topic: 'paragliding' },
  { id: 'geology-ch', themes: ['geology'], name: '🪨 Geology (CH)', base: 'ch-map-grey', overlays: [{ id: 'ch-geology', opacity: 0.7 }], topic: 'geology', hillshade: 0.1 },
  { id: 'geology-world', themes: ['geology'], name: '🪨 Geology (World & US)', base: 'opentopo', overlays: [{ id: 'global-geology', opacity: 0.7 }], topic: 'geology', hillshade: 0.1 },
  { id: 'pistes', themes: ['ski'], name: '🎿 Ski pistes (worldwide)', base: 'opentopo', overlays: [{ id: 'osm-pistes' }], topic: 'ski', hillshade: 0 },
  { id: 'aerial-ch', name: '🛰️ Aerial picture only (Auto)', base: 'ch-ortho', autoBase: 'aerial', baseElsewhere: 'esri-imagery', overlays: [], hillshade: 0 },
  { id: 'historic-photos-ch', name: '🕰️ Historic photos CH (1946)', base: 'ch-map', overlays: [{ id: 'ch-photos' }], topic: 'more', hillshade: 0 },
];

/**
 * The route layers a theme button switches on along with filtering the menu: map overlays (catalog.ts),
 * stored route collections (routeSources.ts) and SAC portal disciplines. Layers that cover another
 * part of the world than the one in view are left alone.
 */
export const THEME_ROUTES: Record<MenuTheme, { overlays?: string[]; routes?: string[]; sac?: SacDiscipline[] }> = {
  ski: { overlays: ['ch-skitouren'], routes: ['stg-ch', 'stg-at', 'stg-fr', 'c2c'], sac: ['ski_tour'] },
  hiking: { overlays: ['ch-hiking', 'wmt-hiking'], sac: ['mountain_hiking'] },
  mountaineering: { overlays: ['ch-hiking'], sac: ['mountain_hiking', 'alpine_tour', 'via_ferrata', 'climbing'] },
  cycling: { overlays: ['ch-veloland', 'ch-mtbland', 'wmt-cycling', 'wmt-mtb'] },
  paragliding: { overlays: ['kk7-skyways'] },
  geology: {},
};

/**
 * The preset a theme button brings when it is the first thing switched on: the activity's map and
 * conditions. These are Swiss maps, so only with Switzerland in view (geology has one for elsewhere).
 */
export const THEME_PRESETS: Record<MenuTheme, { swiss: string; elsewhere?: string }> = {
  ski: { swiss: 'ski-touring-ch' },
  hiking: { swiss: 'hiking-ch' },
  mountaineering: { swiss: 'mountaineering-ch' },
  cycling: { swiss: 'biking-ch' },
  paragliding: { swiss: 'paragliding-ch' },
  geology: { swiss: 'geology-ch', elsewhere: 'geology-world' },
};

/** The kind of tour whose condition reports a theme button switches on with it. */
export const THEME_REPORTS: Partial<Record<MenuTheme, ReportTheme>> = { ski: 'snow', hiking: 'hiking', mountaineering: 'climbing' };

/** Presets whose colour is not simply their first theme's. */
const PRESET_COLOURS: Record<string, string> = {
  'winter-aerial': '#38bdf8',
  'snowshoe-ch': '#008a79', // the SAC snowshoe colour
  'avalanche-terrain-ch': '#e11d48',
  'snow-conditions-ch': '#0891b2',
  'aerial-ch': '#4d7c0f',
  'historic-photos-ch': '#a16207',
};

/** The colour a preset is shown in: its activity's colour in the menu. */
export function presetColour(preset: Preset): string {
  return PRESET_COLOURS[preset.id] ?? (preset.themes?.[0] ? THEME_COLOURS[preset.themes[0]] : '#64748b');
}
