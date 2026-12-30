// "Snow depth" in the avalanche quick tool: one switch that shows the best measured snow-depth map
// for wherever the map is, instead of a list of providers. Each source draws only inside its own
// area, so where several meet (a view over a border) they are all shown.
import type { Bounds } from '../viewport';
import { inAustria } from './autoBase';
import { inSwitzerland, REGION, type BBox } from './regions';

export type SnowDepthSource = 'slf' | 'snowgrid' | 'no-senorge-depth' | 'us-snodas-depth' | 'gibs-modis-8day';

const inBox = ([west, south, east, north]: BBox) => (lng: number, lat: number) => lng >= west && lng <= east && lat >= south && lat <= north;

/** Measured snow depth, by area (outlines where a bounding box would reach into the neighbours). SNODAS covers the US and southern Canada. */
const REGIONAL: { source: SnowDepthSource; covers: (lng: number, lat: number) => boolean }[] = [
  { source: 'slf', covers: inSwitzerland },
  { source: 'snowgrid', covers: inAustria },
  { source: 'no-senorge-depth', covers: inBox(REGION.NO) },
  { source: 'us-snodas-depth', covers: inBox([-125, 24, -66.5, 53]) },
];

/** Everywhere else: satellite snow extent (cloud-reduced 8-day MODIS). It shows where snow lies, not how deep. */
export const SNOW_DEPTH_FALLBACK: SnowDepthSource = 'gibs-modis-8day';

export const SNOW_DEPTH_SOURCES: readonly SnowDepthSource[] = [...REGIONAL.map((r) => r.source), SNOW_DEPTH_FALLBACK];

/** The sources to show for a view (tested on a 5 × 5 grid of points over it); never empty. */
export function snowDepthSourcesFor(view: Bounds | null): SnowDepthSource[] {
  if (!view) return [SNOW_DEPTH_FALLBACK];
  const points: [number, number][] = [];
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) points.push([view.west + ((view.east - view.west) * i) / 4, view.south + ((view.north - view.south) * j) / 4]);
  }
  const hits = REGIONAL.filter((r) => points.some(([lng, lat]) => r.covers(lng, lat))).map((r) => r.source);
  return hits.length ? hits : [SNOW_DEPTH_FALLBACK];
}
