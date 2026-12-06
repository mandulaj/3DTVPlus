import { describe, expect, it } from 'vitest';
import { parseSnowgridGeoJson, rasterizeSnowgrid, sampleSnowgrid, snowgridColor } from '../src/layers/snowgrid';

describe('GeoSphere Austria SNOWGRID parser & rasterizer', () => {
  it('parses MultiPoint GeoJSON and normalizes snow_depth metres to cm', () => {
    const mockGeoJson = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'MultiPoint',
            coordinates: [
              [11.0, 47.0],
              [11.5, 47.0],
              [11.0, 47.5],
              [11.5, 47.5],
            ],
          },
          properties: {
            parameters: {
              snow_depth: {
                name: 'Snow depth',
                unit: 'm',
                data: [0.45, 1.2, null, 0.8],
              },
            },
          },
        },
      ],
    };
    const pts = parseSnowgridGeoJson(mockGeoJson, 'snow_depth');
    expect(pts).toHaveLength(3);
    expect(pts[0]).toEqual({ lng: 11.0, lat: 47.0, value: 45 });
    expect(pts[1]).toEqual({ lng: 11.5, lat: 47.0, value: 120 });
    expect(pts[2]).toEqual({ lng: 11.5, lat: 47.5, value: 80 });
  });

  it('rasterizes and bilinearly samples snow depth inside the Austrian grid', () => {
    const pts = [
      { lng: 11.0, lat: 47.0, value: 40 },
      { lng: 12.0, lat: 47.0, value: 80 },
      { lng: 11.0, lat: 48.0, value: 60 },
      { lng: 12.0, lat: 48.0, value: 100 },
    ];
    const grid = rasterizeSnowgrid(pts, 'snow_depth', '2026-02-15', [47.0, 11.0, 48.0, 12.0], 2, 2);
    const mid = sampleSnowgrid(grid, 11.5, 47.5);
    expect(mid).not.toBeNull();
    expect(mid!).toBeCloseTo(70, 1);
    expect(sampleSnowgrid(grid, 9.0, 47.5)).toBeNull();
  });

  it('returns transparent below 2 cm and valid alpine colours above threshold', () => {
    expect(snowgridColor('snow_depth', 0.5)).toBeNull();
    expect(snowgridColor('snow_depth', 120)?.hex).toBe('#1d5fd6');
    expect(snowgridColor('swe_tot', 350)?.hex).toBe('#0277bd');
  });
});
