import { describe, expect, it } from 'vitest';
import { MODES } from '../src/routeMath';

describe('activity speed models', () => {
  it('mountaineering caps the climb rate and slows down on steep descents', () => {
    const f = MODES.mountaineering.factor;
    expect(f(0)).toBe(1);
    // About 300 m of climb per hour at 3.5 km/h on the flat, on a 40 % slope.
    const climbPerHour = 3500 * f(0.4) * 0.4;
    expect(climbPerHour).toBeGreaterThan(250);
    expect(climbPerHour).toBeLessThan(330);
    expect(f(-0.05)).toBeGreaterThan(1);
    expect(f(-0.5)).toBeLessThan(1);
  });

  it('biking slows on climbs, speeds up downhill and brakes on very steep ground', () => {
    const f = MODES.biking.factor;
    expect(f(0)).toBe(1);
    expect(f(0.1)).toBeCloseTo(1 / 2.2, 6);
    expect(f(0.5)).toBe(0.22); // pushing
    expect(f(-0.2)).toBeCloseTo(1.8, 6);
    expect(f(-0.4)).toBeLessThan(f(-0.2));
  });

  it('every activity has a sane flat speed', () => {
    for (const mode of Object.values(MODES)) {
      expect(mode.flat).toBeGreaterThan(0);
      expect(mode.factor(0)).toBeCloseTo(1, 6);
    }
  });
});
