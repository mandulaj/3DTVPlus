import { describe, expect, it } from 'vitest';
import { CLOUD_LEVELS, estimateCloudBaseM, resolveCloudProfile, sampleCloudVolume, sortSlicesBackToFront, type Cloud3DVolume } from '../src/layers/cloud3d';
import { computeSliceEndpoints, sliceDistanceKm } from '../src/layers/cloudSlice';
import { sampleCloudAtAlt } from '../src/weatherCard';

describe('3D cloud profile & meteogram helpers', () => {
  it('resolves direct pressure-level cloud cover and interpolates missing intermediate levels', () => {
    const hourly = {
      cloud_cover_925hPa: [80],
      cloud_cover_850hPa: [40],
      cloud_cover_700hPa: [0],
      cloud_cover_500hPa: [60],
      cloud_cover_300hPa: [20],
    };
    const profile = resolveCloudProfile(hourly, 0);
    expect(profile).toHaveLength(CLOUD_LEVELS.length);
    // 950 hPa extrapolates from 925 hPa
    expect(profile[0]).toBe(80);
    expect(profile[1]).toBe(80);
    // 900 hPa (990 m) is between 925 hPa (760 m, 80%) and 850 hPa (1460 m, 40%)
    expect(profile[2]).toBeGreaterThan(60);
    expect(profile[2]).toBeLessThan(75);
    expect(profile[3]).toBe(40);
    expect(profile[5]).toBe(0);
    expect(profile[7]).toBe(60);
    expect(profile[9]).toBe(20);
  });

  it('falls back to low/mid/high cloud bands when pressure levels are unavailable', () => {
    const profile = resolveCloudProfile(
      {
        cloud_cover_low: [90],
        cloud_cover_mid: [30],
        cloud_cover_high: [10],
      },
      0,
    );
    expect(profile[0]).toBe(90); // 540 m (low)
    expect(profile[4]).toBe(90); // 1950 m (low)
    expect(profile[5]).toBe(30); // 3010 m (mid)
    expect(profile[9]).toBe(10); // 9160 m (high)
  });

  it('estimates LCL cloud base from temperature and dew point', () => {
    expect(estimateCloudBaseM(10, 2, 1000)).toBe(2000); // 1000 + 125 * 8
    expect(estimateCloudBaseM(5, 5, 1500)).toBe(1500); // fog on ground
    expect(estimateCloudBaseM(null, 2, 1000)).toBeNull();
  });

  it('sorts cloud slices back-to-front relative to camera altitude', () => {
    const alts = [1000, 2000, 3000, 5000, 8000];
    // Camera at 4000 m: above slices (8000 -> 5000), below slices (1000 -> 2000 -> 3000)
    const order = sortSlicesBackToFront(alts, 4000);
    expect(order.map((i) => alts[i])).toEqual([8000, 5000, 1000, 2000, 3000]);
  });

  it('samples vertical cloud profile smoothly at arbitrary altitudes', () => {
    const profile = CLOUD_LEVELS.map((l) => (l.hpa === 850 ? 100 : 0));
    expect(sampleCloudAtAlt(profile, 1460)).toBeCloseTo(100, 5);
    expect(sampleCloudAtAlt(profile, 1225)).toBeGreaterThan(40);
    expect(sampleCloudAtAlt(profile, 1225)).toBeLessThan(60);
    expect(sampleCloudAtAlt(profile, 9500)).toBe(0);
  });

  it('bilinearly samples a 3D Cloud3DVolume in space and altitude', () => {
    const levels = CLOUD_LEVELS.map((l) => {
      const arr = new Float32Array(4); // 2×2 grid
      if (l.hpa === 700) arr.set([0, 100, 0, 100]); // 0% on west edge, 100% on east edge
      return arr;
    });
    const vol: Cloud3DVolume = { bounds: [7, 46, 9, 47], gridSize: 2, levels };
    // At midpoint lng=8, lat=46.5, alt=3010m (700 hPa) -> 50%
    expect(sampleCloudVolume(vol, 8, 46.5, 3010)).toBeCloseTo(50, 3);
    // East edge at 3010 m -> 100%
    expect(sampleCloudVolume(vol, 9, 46.5, 3010)).toBeCloseTo(100, 3);
    // Outside bounds -> 0%
    expect(sampleCloudVolume(vol, 10, 46.5, 3010)).toBe(0);
  });

  it('computes slice endpoints, length, and perpendicular scrub offset accurately', () => {
    const { a, b } = computeSliceEndpoints([8.0, 46.5], 90, 10, 0);
    expect(a[1]).toBeCloseTo(46.5, 5);
    expect(b[1]).toBeCloseTo(46.5, 5);
    expect(sliceDistanceKm(a, b)).toBeCloseTo(20, 1);

    // Offset by +5 km along normal of a W-E slice (southward) shifts latitude by ~5 km
    const shifted = computeSliceEndpoints([8.0, 46.5], 90, 10, 5);
    expect(sliceDistanceKm([8.0, 46.5], [(shifted.a[0] + shifted.b[0]) / 2, (shifted.a[1] + shifted.b[1]) / 2])).toBeCloseTo(5, 1);
  });
});
