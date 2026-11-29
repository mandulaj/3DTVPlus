import { describe, expect, it } from 'vitest';
import { analyzeRouteSamples, aspectFromGradient, computeDailySunHours, solarIncidence } from '../src/routeAnalysis';

describe('routeAnalysis', () => {
  it('computes compass aspect from terrain gradient', () => {
    // Rising toward south (dzdy < 0) means slope faces north (0°).
    expect(aspectFromGradient(0, -1).sector).toBe('N');
    // Rising toward north (dzdy > 0) means slope faces south (180°).
    expect(aspectFromGradient(0, 1).sector).toBe('S');
    // Rising toward west (dzdx < 0) means slope faces east (90°).
    expect(aspectFromGradient(-1, 0).sector).toBe('E');
  });

  it('distinguishes sunlit south-facing vs shaded north-facing winter slopes at midday', () => {
    const winterNoon = new Date('2026-01-15T11:30:00Z');
    const southFacing = solarIncidence(7.8, 46.5, 0, 0.8, winterNoon);
    const northFacing = solarIncidence(7.8, 46.5, 0, -0.8, winterNoon);
    expect(southFacing).toBeGreaterThan(0.5);
    expect(northFacing).toBeLessThan(0.05);
  });

  it('summarizes steep terrain distance, crux aspects, and sunlit share', () => {
    const summary = analyzeRouteSamples(
      [0, 100, 300, 500, 1000],
      [20, 32, 37, 42, 15],
      ['S', 'N', 'N', 'NW', 'S'],
      [true, false, false, false, true],
    );
    expect(summary.steep30m).toBe(100);
    expect(summary.steep35m).toBe(200);
    expect(summary.steep40m).toBe(200);
    expect(summary.cruxAspects).toEqual(['N', 'NW']);
    expect(summary.sunlitPct).toBe(50);
  });

  it('integrates daily sun hours across a winter day (south-facing gets much more sun than steep north-facing)', async () => {
    const winterDay = new Date('2026-12-21T12:00:00Z');
    const flatDem = async (pts: [number, number][]) => pts.map(() => 2000);
    const hours = await computeDailySunHours(
      [[7.8, 46.5], [7.81, 46.5]],
      [2000, 2000],
      [0, 0],
      [0.6, -1.2], // point 0 faces south, point 1 faces steep north
      winterDay,
      flatDem,
    );
    expect(hours[0]).toBeGreaterThan(6);
    expect(hours[1]).toBe(0);
  });
});
