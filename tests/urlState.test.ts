import { describe, expect, it } from 'vitest';
import { formatSlfHash, formatTerrainHash, parseSlfHash, parseTerrainHash } from '../src/urlState';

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
  it('returns null for default terrain state', () => {
    expect(formatTerrainHash(parseTerrainHash(null))).toBeNull();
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
  });
});
