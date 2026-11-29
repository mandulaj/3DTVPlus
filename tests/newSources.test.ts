import { describe, expect, it } from 'vitest';
import { conditionLinksFor } from '../src/layers/conditionLinks';
import { parseAvCanMin, parseRegobsObs } from '../src/layers/fieldConditions';
import { parseGeoSphereTawes, parseSouthTyrolStations } from '../src/layers/alpineStations';
import { isSteepToponeige, skitourPinColour } from '../src/layers/skitour';

describe('region-aware steep & condition deep-links', () => {
  it('returns La Chamoniarde + Skitour + Bivouak + UKC for Mont Blanc', () => {
    const links = conditionLinksFor(6.865, 45.833, 'Mont Blanc');
    const labels = links.map((l) => l.label);
    expect(labels).toContain('La Chamoniarde Fil info');
    expect(labels).toContain('Skitour.fr');
    expect(labels).toContain('Bivouak.net');
    expect(labels).toContain('UKClimbing Alpine');
  });

  it('returns Gipfeltreffen, Tourentipp, PowderGuide for Tyrol / Austria', () => {
    const links = conditionLinksFor(11.4, 47.2, 'Patscherkofel');
    const labels = links.map((l) => l.label);
    expect(labels).toContain('Gipfeltreffen.at');
    expect(labels).toContain('Tourentipp.com');
    expect(labels).toContain('PowderGuide');
  });

  it('returns On-Ice.it and TheTop.it for Italian Alps', () => {
    const links = conditionLinksFor(11.85, 46.44, 'Marmolada');
    const labels = links.map((l) => l.label);
    expect(labels).toContain('On-Ice.it');
    expect(labels).toContain('TheTop.it');
  });

  it('returns PowderProject for North America', () => {
    const links = conditionLinksFor(-110.95, 43.5, 'Teton Pass');
    expect(links.map((l) => l.label)).toEqual(['PowderProject']);
  });
});

describe('field observations & alpine station parsers', () => {
  it('parses Regobs v5 observations and detects danger signs', () => {
    const obs = parseRegobsObs([
      {
        RegId: 12345,
        DtObsTime: '2026-02-10T10:00:00Z',
        ObsLocation: { Latitude: 69.5, Longitude: 20.1, LocationName: 'Lyngen' },
        Summaries: [{ RegistrationName: 'Avalanche danger sign' }],
      },
    ]);
    expect(obs).toHaveLength(1);
    expect(obs[0].dangerSign).toBe(true);
    expect(obs[0].href).toContain('12345');
  });

  it('parses Avalanche Canada MIN submissions', () => {
    const obs = parseAvCanMin({
      items: [{ id: 'abc', title: 'Rogers Pass', datetime: '2026-02-11T12:00:00Z', lnglat: [-117.5, 51.3], obsTypes: ['snowpack', 'avalanche'] }],
    });
    expect(obs).toHaveLength(1);
    expect(obs[0].dangerSign).toBe(true);
    expect(obs[0].at).toEqual([-117.5, 51.3]);
  });

  it('parses GeoSphere Austria TAWES and South Tyrol stations', () => {
    const meta = new Map([['11343', { name: 'Sonnblick', ele: 3109 }]]);
    const at = parseGeoSphereTawes(
      {
        features: [
          {
            geometry: { coordinates: [12.95, 47.05] },
            properties: { station: '11343', parameters: { TL: { data: [-8.2] }, FF: { data: [10] }, FFX: { data: [15] }, SCHNEE: { data: [240] } } },
          },
        ],
      },
      meta,
    );
    expect(at[0].name).toBe('Sonnblick');
    expect(at[0].windKmh).toBe(36);
    expect(at[0].snowCm).toBe(240);

    const bz = parseSouthTyrolStations({ Stationdata: [{ Id: '1', CityName: 'Sulden', Latitude: 46.52, Longitude: 10.59, Altitude: 1900, t: -3.5 }] });
    expect(bz[0].name).toBe('Sulden');
    expect(bz[0].tempC).toBe(-3.5);
  });

  it('classifies Toponeige steep skiing (>=4.1) and age-faded Skitour pin colours', () => {
    expect(isSteepToponeige('4.1')).toBe(true);
    expect(isSteepToponeige('5.2')).toBe(true);
    expect(isSteepToponeige('3.3')).toBe(false);
    expect(skitourPinColour(0, true)).toBe('#7e22ce');
    expect(skitourPinColour(0, false)).toBe('#1d4ed8');
  });
});
