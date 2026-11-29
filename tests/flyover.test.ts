import { describe, expect, it } from 'vitest';
import { bearingBetween, lerpAngle, sampleAlongRoute } from '../src/flyover';

describe('flyover helpers', () => {
  it('samples smoothly by distance and handles out-of-range fractions and duplicate points', () => {
    const coords: [number, number][] = [
      [8.0, 46.5],
      [8.0, 46.5], // duplicate
      [8.0, 46.51],
    ];
    const cumDist = [0, 0, 1113.2];
    const start = sampleAlongRoute(coords, cumDist, -0.5, 200);
    expect(start.pos).toEqual([8.0, 46.5]);
    expect(start.lookAt[1]).toBeGreaterThan(46.5);

    const mid = sampleAlongRoute(coords, cumDist, 0.5, 200);
    expect(mid.pos[1]).toBeCloseTo(46.505, 5);

    const end = sampleAlongRoute(coords, cumDist, 1.5, 200);
    expect(end.pos).toEqual([8.0, 46.51]);
  });

  it('keeps previous bearing when two points are identical', () => {
    const b = bearingBetween([8.0, 46.5], [8.0, 46.5]);
    expect(Number.isNaN(b)).toBe(true);
    expect(lerpAngle(120, b, 0.5)).toBe(120);
  });
});
