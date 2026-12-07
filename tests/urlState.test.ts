import { describe, expect, it } from 'vitest';
import {
  formatEstSnowHash,
  formatSlfHash,
  formatSnowgridHash,
  formatTerrainHash,
  parseEstSnowHash,
  parseSlfHash,
  parseSnowgridHash,
  parseTerrainHash,
} from '../src/urlState';
import { DEFAULT_SNOW_STATE } from '../src/snow/snowModel';

describe('urlState SLF hash codec', () => {
  it('round-trips SLF layers cleanly', () => {
    const state = parseSlfHash('hs~2026-02-15,b,s~SNOW_HEIGHT,a,g');
    expect(state.snow).toBe('hs');
    expect(state.snowDate).toBe('2026-02-15');
    expect(state.bulletin).toBe(true);
    expect(state.stations).toBe('SNOW_HEIGHT');
    expect(state.avalanches).toBe(true);
    expect(state.guru).toBe(true);
    expect(formatSlfHash(state)).toBe('hs~2026-02-15,b,s~SNOW_HEIGHT,a,g');
  });

  it('ignores unknown keys and returns null when empty', () => {
    const state = parseSlfHash('unknown,s~NOPE');
    expect(formatSlfHash(state)).toBeNull();
  });
});

describe('urlState terrain hash codec', () => {
  it('uses toned-down defaults and returns null for default terrain state', () => {
    const def = parseTerrainHash(null);
    expect(def).toEqual({
      exaggeration: 1,
      hillshade: 0.15,
      colorRelief: false,
      colorReliefOpacity: 0.5,
      water: false,
      peaks: false,
    });
    expect(formatTerrainHash(def)).toBeNull();
  });

  it('round-trips customized terrain settings', () => {
    const state = parseTerrainHash('2~0.5~1~0~1~0.8');
    expect(state).toEqual({
      exaggeration: 2,
      hillshade: 0.5,
      colorRelief: true,
      water: false,
      peaks: true,
      colorReliefOpacity: 0.8,
    });
    expect(formatTerrainHash(state)).toBe('2~0.5~1~0~1~0.8');

    const withWater = parseTerrainHash('1~0.35~1~1~0~0.5');
    expect(withWater.water).toBe(true);
    expect(formatTerrainHash(withWater)).toBe('1~0.35~1~1~0~0.5');
  });
});

describe('urlState Estimated Snow & SNOWGRID codecs', () => {
  it('returns null when Estimated Snow is disabled and round-trips compact manual defaults', () => {
    expect(formatEstSnowHash(DEFAULT_SNOW_STATE)).toBeNull();
    const parsed = parseEstSnowHash('m~70~1800');
    expect(parsed.enabled).toBe(true);
    expect(parsed.mode).toBe('manual');
    expect(parsed.amount).toBe(70);
    expect(parsed.snowlineM).toBe(1800);
    expect(formatEstSnowHash(parsed)).toBe('m~70~1800');
  });

  it('round-trips live mode with custom advanced physics tuning', () => {
    const raw = 'l~snowgrid~25~-150~48~75~65~85~NW~d~0';
    const parsed = parseEstSnowHash(raw);
    expect(parsed).toMatchObject({
      enabled: true,
      mode: 'live',
      source: 'snowgrid',
      liveAdjustPct: 25,
      liveSnowlineShiftM: -150,
      cliffAngleDeg: 48,
      solarMeltPct: 75,
      gullyFillPct: 65,
      opacity: 0.85,
      windDir: 'NW',
      style: 'depth',
      factorWeather: false,
    });
    expect(formatEstSnowHash(parsed)).toBe(raw);
  });

  it('round-trips GeoSphere SNOWGRID hash state', () => {
    expect(parseSnowgridHash(null)).toEqual({ product: '', date: '' });
    expect(parseSnowgridHash('snow_depth~2026-02-10')).toEqual({ product: 'snow_depth', date: '2026-02-10' });
    expect(formatSnowgridHash('swe_tot', '2026-02-10')).toBe('swe_tot~2026-02-10');
    expect(formatSnowgridHash('', '')).toBeNull();
  });
});
