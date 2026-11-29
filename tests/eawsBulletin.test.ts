import { describe, expect, it } from 'vitest';
import { maxDangerValue, parseEawsRegions } from '../src/layers/eawsBulletin';

describe('eawsBulletin CAAMLv6 parser', () => {
  it('picks the highest danger rating across elevation bands', () => {
    expect(maxDangerValue({ dangerRatings: [{ mainValue: 'moderate' }, { mainValue: 'considerable' }] })).toBe('considerable');
    expect(maxDangerValue({ dangerRatings: [] })).toBeNull();
  });

  it('parses CAAMLv6 GeoJSON polygons and computes bounding boxes and aspect bits', () => {
    const regions = parseEawsRegions({
      features: [
        {
          type: 'Feature',
          properties: {
            regions: [{ name: 'Stubaier Alps' }],
            dangerRatings: [{ mainValue: 'considerable' }],
            avalancheProblems: [{ aspects: ['N', 'NE'], elevation: { lowerBound: '2200' } }],
          },
          geometry: { type: 'Polygon', coordinates: [[[11.0, 47.0], [11.5, 47.0], [11.5, 47.3], [11.0, 47.3], [11.0, 47.0]]] },
        },
      ],
    });
    expect(regions).toHaveLength(1);
    expect(regions[0].name).toBe('Stubaier Alps');
    expect(regions[0].maxValue).toBe('considerable');
    expect(regions[0].core).toEqual({ aspects: 0b11, above: 2200 });
  });
});
