import { describe, expect, it } from 'vitest';
import { formatAutoBaseParam, parseAutoBaseParam, resolveAutoBase } from '../src/layers/autoBase';

describe('resolveAutoBase region-aware base map selection', () => {
  it('picks highest-resolution regional aerials and falls back to Esri globally', () => {
    expect(resolveAutoBase('aerial', 7.75, 46.02, false)).toBe('ch-ortho'); // Zermatt (CH)
    expect(resolveAutoBase('aerial', 11.39, 47.27, false)).toBe('at-tirol-ortho'); // Innsbruck (Tyrol 20 cm)
    expect(resolveAutoBase('aerial', 13.05, 47.8, false)).toBe('at-ortho'); // Salzburg (AT 30 cm)
    expect(resolveAutoBase('aerial', 6.87, 45.92, false)).toBe('fr-ortho'); // Chamonix (FR)
    expect(resolveAutoBase('aerial', 6.93, 45.98, false)).toBe('fr-ortho'); // Argentière (FR)
    expect(resolveAutoBase('aerial', 6.94, 46.0, false)).toBe('fr-ortho'); // Le Tour / Col de Balme (FR)
    expect(resolveAutoBase('aerial', 6.71, 46.18, false)).toBe('fr-ortho'); // Morzine / Avoriaz (FR)
    expect(resolveAutoBase('aerial', 6.98, 45.45, false)).toBe('fr-ortho'); // Val d'Isère (FR)
    expect(resolveAutoBase('aerial', 9.9, 47.06, false)).toBe('at-ortho'); // Montafon / Vorarlberg (AT)
    expect(resolveAutoBase('aerial', 11.35, 46.5, false)).toBe('it-bz-ortho'); // Bolzano / South Tyrol
    expect(resolveAutoBase('aerial', 14.42, 50.08, true)).toBe('esri-imagery'); // Prague (CZ)
    expect(resolveAutoBase('aerial', -119.53, 37.74, false)).toBe('esri-imagery'); // Yosemite (US)
  });

  it('picks dedicated national topos, preferring Mapy.com in Czechia and global fallback when enabled', () => {
    expect(resolveAutoBase('topo', 7.75, 46.02, true)).toBe('ch-map'); // Zermatt (CH)
    expect(resolveAutoBase('topo', 11.39, 47.27, true)).toBe('at-ok50'); // Innsbruck (AT)
    expect(resolveAutoBase('topo', 6.87, 45.92, true)).toBe('fr-scan25'); // Chamonix (FR)
    expect(resolveAutoBase('topo', 6.87, 45.92, true, 5)).toBe('fr-plan'); // France zoomed out (no SCAN 25 tiles)
    expect(resolveAutoBase('topo', 11.35, 46.5, true)).toBe('it-bz-topo'); // South Tyrol
    expect(resolveAutoBase('topo', 11.09, 47.49, true)).toBe('de-by-dtk25'); // Garmisch (Bavaria)
    expect(resolveAutoBase('topo', 15.61, 50.73, true)).toBe('mapy-outdoor'); // Krkonoše (CZ, Mapy on)
    expect(resolveAutoBase('topo', 15.61, 50.73, false)).toBe('opentopo'); // Krkonoše (CZ, Mapy off)
    expect(resolveAutoBase('topo', 13.4, 52.52, true)).toBe('de-topplus'); // Berlin (DE)
    expect(resolveAutoBase('topo', 18.95, 69.65, false)).toBe('no-topo'); // Tromsø (NO)
    expect(resolveAutoBase('topo', -119.53, 37.74, false)).toBe('us-topo'); // Yosemite (US)
    expect(resolveAutoBase('topo', 141.35, 43.06, false)).toBe('jp-gsi'); // Sapporo (JP)
    expect(resolveAutoBase('topo', 7.32, 45.73, true)).toBe('mapy-outdoor'); // Aosta / Italy (Mapy on)
    expect(resolveAutoBase('topo', 7.32, 45.73, false)).toBe('opentopo'); // Aosta / Italy (Mapy off)
  });

  it('picks the newer national maps, keyed ones only with a key', () => {
    const none = () => false;
    const all = () => true;
    expect(resolveAutoBase('topo', 12.13, 46.54, none)).toBe('it-veneto-ctr'); // Cortina (Veneto)
    expect(resolveAutoBase('topo', 10.37, 46.47, none)).toBe('it-lombardia-ctr'); // Bormio (Lombardy)
    expect(resolveAutoBase('topo', 11.12, 46.07, none)).toBe('opentopo'); // Trento (between the two)
    expect(resolveAutoBase('topo', 0.0, 42.65, none)).toBe('es-mtn'); // Pyrenees (ES side)
    expect(resolveAutoBase('topo', -8.0, 40.0, none)).toBe('opentopo'); // Portugal
    expect(resolveAutoBase('topo', -5.0, 56.8, none)).toBe('opentopo'); // Ben Nevis, no OS key
    expect(resolveAutoBase('topo', -5.0, 56.8, all)).toBe('gb-os-outdoor'); // Ben Nevis, OS key
    expect(resolveAutoBase('topo', -6.26, 53.35, all)).toBe('mapy-outdoor'); // Dublin: not OS
    expect(resolveAutoBase('topo', 24.8, 68.0, none)).toBe('opentopo'); // Lapland (FI), no MML key
    expect(resolveAutoBase('topo', 24.8, 68.0, all)).toBe('fi-mml'); // Lapland (FI), MML key
    expect(resolveAutoBase('topo', 18.6, 68.35, none)).toBe('se-topo'); // Abisko (SE), not Norway
    expect(resolveAutoBase('topo', 18.95, 69.65, none)).toBe('no-topo'); // Tromsø (NO)
    expect(resolveAutoBase('topo', -115.57, 51.18, none)).toBe('ca-toporama'); // Banff (CA)
    expect(resolveAutoBase('topo', -123.1, 49.28, none)).toBe('ca-toporama'); // Vancouver (CA)
    expect(resolveAutoBase('topo', -121.76, 46.85, none)).toBe('us-topo'); // Mount Rainier (US)
    expect(resolveAutoBase('topo', -71.3, 44.27, none)).toBe('us-topo'); // Mount Washington (US)
    expect(resolveAutoBase('topo', -73.6, 45.5, none)).toBe('ca-toporama'); // Montréal (CA)
  });

  it('picks swisstopo winter in CH and Mapy winter elsewhere when enabled, with topo fallback', () => {
    expect(resolveAutoBase('winter', 7.75, 46.02, true)).toBe('ch-map-winter'); // Zermatt (CH)
    expect(resolveAutoBase('winter', 7.75, 46.02, false)).toBe('ch-map-winter'); // Zermatt (CH, no Mapy)
    expect(resolveAutoBase('winter', 15.61, 50.73, true)).toBe('mapy-winter'); // Czechia (Mapy on)
    expect(resolveAutoBase('winter', 11.39, 47.27, true)).toBe('mapy-winter'); // Austria (Mapy on)
    expect(resolveAutoBase('winter', 11.39, 47.27, false)).toBe('at-ok50'); // Austria (Mapy off -> AT topo)
    expect(resolveAutoBase('winter', 15.61, 50.73, false)).toBe('opentopo'); // Czechia (Mapy off -> OpenTopoMap)
  });

  it('round-trips auto base hash parameters', () => {
    for (const mode of ['aerial', 'topo', 'winter'] as const) {
      expect(parseAutoBaseParam(formatAutoBaseParam(mode))).toBe(mode);
    }
    expect(parseAutoBaseParam('ch-map')).toBeNull();
    expect(parseAutoBaseParam(null)).toBeNull();
  });
});
