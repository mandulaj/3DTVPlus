import { describe, expect, it } from 'vitest';
import { formatLimit, limitToMetres, sortVerticalStack } from '../src/layers/airspace';

describe('airspace vertical stack helpers', () => {
  it('converts OpenAIP altitude limits (m, ft, FL, AGL/AMSL) to metres', () => {
    expect(limitToMetres({ value: 0, unit: 0, referenceDatum: 0 }, 1200)).toBe(1200);
    expect(limitToMetres({ value: 2500, unit: 0, referenceDatum: 1 }, 1200)).toBe(2500);
    expect(limitToMetres({ value: 10000, unit: 1, referenceDatum: 1 }, 0)).toBe(3048);
    expect(limitToMetres({ value: 100, unit: 6, referenceDatum: 2 }, 0)).toBe(3048);
  });

  it('formats limits readably', () => {
    expect(formatLimit({ value: 0, unit: 0, referenceDatum: 0 })).toBe('GND');
    expect(formatLimit({ value: 115, unit: 6, referenceDatum: 2 })).toBe('FL115');
    expect(formatLimit({ value: 4500, unit: 1, referenceDatum: 1 })).toBe('4500 ft AMSL');
    expect(formatLimit({ value: 600, unit: 0, referenceDatum: 0 })).toBe('600 m AGL');
  });

  it('sorts vertical stack lowest-first and computes flyable clearance above ground', () => {
    const { entries, clearanceM } = sortVerticalStack(
      [
        { name: 'TMA Upper', category: '7', floorM: 3000, ceilingM: 5000, floorLabel: '3000 m', ceilingLabel: '5000 m' },
        { name: 'TMA Lower', category: '7', floorM: 2200, ceilingM: 3000, floorLabel: '2200 m', ceilingLabel: '3000 m' },
      ],
      1650,
    );
    expect(entries.map((e) => e.name)).toEqual(['TMA Lower', 'TMA Upper']);
    expect(clearanceM).toBe(550);
  });
});
