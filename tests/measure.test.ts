import { describe, expect, it } from 'vitest';
import { measureLine, samplePoints } from '../src/measure';
import { metresBetween } from '../src/geo';

describe('tape measure', () => {
  it('samples evenly from end to end', () => {
    const pts = samplePoints([7, 46], [7.1, 46.1], 4);
    expect(pts).toHaveLength(5);
    expect(pts[0]).toEqual([7, 46]);
    expect(pts[4]).toEqual([7.1, 46.1]);
    expect(pts[2][0]).toBeCloseTo(7.05, 9);
  });

  it('works out flat, straight, ground distance, rise and angle', () => {
    const pts = samplePoints([7, 46], [7.01, 46], 2);
    const flat = metresBetween(pts[0], pts[2]);
    // Up a constant slope: the ground is the straight line.
    const even = measureLine(pts, [1000, 1000 + flat / 2, 1000 + flat]);
    expect(even.flat).toBeCloseTo(flat, 6);
    expect(even.rise).toBeCloseTo(flat, 6);
    expect(even.angle).toBeCloseTo(45, 6);
    expect(even.straight).toBeCloseTo(Math.SQRT2 * flat, 6);
    expect(even.ground).toBeCloseTo(even.straight, 6);
    // A bump in the middle: same ends, longer over the ground.
    const bump = measureLine(pts, [1000, 1400, 1000]);
    expect(bump.rise).toBe(0);
    expect(bump.angle).toBe(0);
    expect(bump.straight).toBeCloseTo(flat, 6);
    expect(bump.ground).toBeGreaterThan(flat);
  });
});

describe('tape ticks', () => {
  it('numbers whole kilometres only, with minor ticks between', async () => {
    const { tickSteps } = await import('../src/measure');
    expect(tickSteps(800)).toEqual({ major: null, minor: 100 });
    expect(tickSteps(4470)).toEqual({ major: 1000, minor: 100 });
    expect(tickSteps(9000)).toEqual({ major: 1000, minor: 200 });
    expect(tickSteps(42000)).toEqual({ major: 5000, minor: 1000 });
    expect(tickSteps(95000)).toEqual({ major: 10000, minor: 2000 });
  });
});
