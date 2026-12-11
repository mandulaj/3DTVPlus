import { describe, expect, it } from 'vitest';
import { lngLatToMerc, mercToLngLat, metresBetween } from '../src/geo';

describe('metresBetween', () => {
  it('measures great-circle distance', () => {
    expect(metresBetween([8, 46], [8, 46])).toBe(0);
    // One degree of latitude on the mean sphere.
    expect(metresBetween([8, 46], [8, 47])).toBeCloseTo((6371008 * Math.PI) / 180, 3);
    // Zurich → Geneva, about 224 km.
    expect(metresBetween([8.5417, 47.3769], [6.1432, 46.2044]) / 1000).toBeCloseTo(224, 0);
  });
});

describe('Web Mercator', () => {
  it('matches EPSG:3857 and round-trips', () => {
    const [x, y] = lngLatToMerc(180, 0);
    expect(x).toBeCloseTo(20037508.34, 1);
    expect(y).toBeCloseTo(0, 6);
    for (const p of [[7.66, 45.98], [-122.4, 37.8], [174.8, -41.3]] as [number, number][]) {
      const [lng, lat] = mercToLngLat(...lngLatToMerc(...p));
      expect(lng).toBeCloseTo(p[0], 9);
      expect(lat).toBeCloseTo(p[1], 9);
    }
  });
});
