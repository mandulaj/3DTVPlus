import { describe, expect, it } from 'vitest';
import { CLOUD_LEVELS, estimateCloudBaseM, resolveCloudProfile, sortSlicesBackToFront } from '../src/layers/cloud3d';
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
});
