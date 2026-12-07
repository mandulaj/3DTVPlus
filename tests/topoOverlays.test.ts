import { describe, expect, it } from 'vitest';
import { contourIntervals, contourRgba, SLOPE_BANDS, SLOPE_LEGEND, slopeRgba } from '../src/layers/topoOverlays';

describe('topoOverlays 5-degree slope granularity (30°–55°+)', () => {
  it('returns null below 30° and for non-finite values', () => {
    expect(slopeRgba(0)).toBeNull();
    expect(slopeRgba(29.99)).toBeNull();
    expect(slopeRgba(Number.NaN)).toBeNull();
  });

  it('maps each 5° increment from 30° to 55°+ to a distinct RGBA band', () => {
    const samples = [30, 35, 40, 45, 50, 55, 72];
    const cols = samples.map((deg) => slopeRgba(deg));
    expect(cols[0]).toEqual(SLOPE_BANDS[0].rgba); // 30-35
    expect(cols[1]).toEqual(SLOPE_BANDS[1].rgba); // 35-40
    expect(cols[2]).toEqual(SLOPE_BANDS[2].rgba); // 40-45
    expect(cols[3]).toEqual(SLOPE_BANDS[3].rgba); // 45-50
    expect(cols[4]).toEqual(SLOPE_BANDS[4].rgba); // 50-55
    expect(cols[5]).toEqual(SLOPE_BANDS[5].rgba); // 55+
    expect(cols[6]).toEqual(SLOPE_BANDS[5].rgba); // 72 -> 55+

    const unique = new Set(cols.slice(0, 6).map((c) => c!.join(',')));
    expect(unique.size).toBe(6);
  });

  it('publishes all six 5° legend bands', () => {
    expect(SLOPE_LEGEND.entries.map((e) => e.label)).toEqual([
      '30–35°',
      '35–40°',
      '40–45°',
      '45–50°',
      '50–55°',
      '55°+',
    ]);
  });
});

describe('topoOverlays DEM contour lines', () => {
  it('uses finer contour intervals as zoom increases', () => {
    expect(contourIntervals(11)).toEqual({ minor: 100, major: 500 });
    expect(contourIntervals(12)).toEqual({ minor: 50, major: 250 });
    expect(contourIntervals(13)).toEqual({ minor: 20, major: 100 });
    expect(contourIntervals(14)).toEqual({ minor: 10, major: 50 });
  });

  it('draws major index contours darker than minor contours and leaves mid-band transparent', () => {
    const major = contourRgba(2000, 1.5, 10, 50);
    const minor = contourRgba(2010, 1.5, 10, 50);
    const mid = contourRgba(2005, 1.5, 10, 50);
    expect(major).not.toBeNull();
    expect(minor).not.toBeNull();
    expect(major![3]).toBeGreaterThan(minor![3]);
    expect(mid).toBeNull();
  });
});
