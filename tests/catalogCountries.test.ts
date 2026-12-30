import { describe, expect, it } from 'vitest';
import { CATALOG, countryOf } from '../src/layers/catalog';
import { flagOf } from '../src/layers/regions';

describe('national maps', () => {
  it('every national base map has a country and a flag', () => {
    const national = CATALOG.filter((def) => def.role === 'base' && def.group === 'National maps');
    expect(national.length).toBeGreaterThan(20);
    for (const def of national) {
      const code = countryOf(def);
      expect(code, def.id).toMatch(/^[A-Z]{2}$/);
      expect(flagOf(code), def.id).toHaveLength(4); // two regional-indicator symbols
    }
  });
  it('global layers have no flag', () => {
    expect(countryOf(CATALOG.find((def) => def.id === 'esri-imagery')!)).toBeUndefined();
    expect(flagOf(undefined)).toBe('');
    expect(flagOf('CH')).toBe('🇨🇭');
  });
});
