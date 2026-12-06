import { describe, expect, it } from 'vitest';
import { deduplicateStations, parseEuregioStations, parseSiagStations } from '../src/layers/alpineStations';

describe('alpineStations Euregio & SIAG live snow depth parsing', () => {
  it('parses Euregio avalanche.report GeoJSON with live HS snow depth', () => {
    const geo = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [11.39, 47.12, 2450] },
          properties: { id: 'AT-07-01', name: 'Stubai Gamsgarten', HS: 148, LT: -4.2, WG: 18, WG_BOE: 32 },
        },
      ],
    };
    const res = parseEuregioStations(geo);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({
      name: 'Stubai Gamsgarten',
      source: 'euregio',
      eleM: 2450,
      snowCm: 148,
      tempC: -4.2,
      windKmh: 18,
      gustKmh: 32,
    });
  });

  it('parses South Tyrol SIAG API v2 stations with live hs', () => {
    const raw = {
      rows: [
        { id: 'BZ-1', name: { en: 'Sulden Madritsch' }, latitude: 46.51, longitude: 10.59, altitude: 2825, t: -6.5, hs: 192, wg: 22 },
      ],
    };
    const res = parseSiagStations(raw);
    expect(res).toHaveLength(1);
    expect(res[0].snowCm).toBe(192);
    expect(res[0].eleM).toBe(2825);
  });

  it('deduplicates co-located stations while preserving snow depth', () => {
    const merged = deduplicateStations([
      { id: 'odh-1', name: 'Sulden', source: 'southtyrol', at: [10.59, 46.51], eleM: 2825, tempC: -6, windKmh: null, gustKmh: null, snowCm: null, href: '' },
      { id: 'siag-1', name: 'Sulden Madritsch', source: 'southtyrol', at: [10.591, 46.511], eleM: 2825, tempC: -6.5, windKmh: 20, gustKmh: null, snowCm: 192, href: '' },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].snowCm).toBe(192);
    expect(merged[0].windKmh).toBe(20);
  });
});
