// Shared geodesy: great-circle distance and Web Mercator (EPSG:3857) ↔ WGS84.

export type Point = [lng: number, lat: number];
export const RAD = Math.PI / 180;
/** Mean earth radius, metres. */
export const EARTH_R = 6371008;
/** Web Mercator sphere radius, metres. */
export const MERC_R = 6378137;

/** Haversine distance between two [lng, lat] points, metres. */
export function metresBetween(a: Point, b: Point): number {
  const s = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** WGS84 → Web Mercator metres. */
export const lngLatToMerc = (lng: number, lat: number): [number, number] => [lng * RAD * MERC_R, MERC_R * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2))];

/** Web Mercator metres → WGS84 [lng, lat]. */
export const mercToLngLat = (x: number, y: number): Point => [x / MERC_R / RAD, (2 * Math.atan(Math.exp(y / MERC_R)) - Math.PI / 2) / RAD];
