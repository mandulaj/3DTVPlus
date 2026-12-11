import { describe, expect, it } from 'vitest';
import { drawingBottom, heightAt, offsetRange, placeSection, plateScale, shiftCurtainLine } from '../src/layers/sectionPlacement';

describe('placing a cross-section', () => {
  // A plate at 2 px per printed point, 1:25000: one px is 4.41 m. Section 15 km long from px 240.
  const metresPerPx = (25000 * 0.0254) / 72 / 2;
  const width = 15000 / metresPerPx;
  const rowOf = (height: number) => 1000 - height / metresPerPx; // sea level on row 1000

  it('finds scale and heights from the two ground points', () => {
    const placed = placeSection({ x: 240, y: rowOf(820) }, { x: 240 + width, y: rowOf(2400) }, 15000, 820, 2400)!;
    expect(placed.flipped).toBe(false);
    expect(placed.metresAcross).toBeCloseTo(metresPerPx, 6);
    expect(heightAt(placed, 1000)).toBeCloseTo(0, 3);
    expect(heightAt(placed, rowOf(3000))).toBeCloseTo(3000, 3);
    expect(placed.mismatch).toBeLessThan(1e-6);
    expect(plateScale(placed, 2)).toBe(25000);
  });
  it('turns the line round when its first point is the right end, whichever point is clicked first', () => {
    const placed = placeSection({ x: 240 + width, y: rowOf(2400) }, { x: 240, y: rowOf(820) }, 15000, 2400, 820)!;
    expect(placed.flipped).toBe(true);
    expect(placed.left.x).toBe(240);
    expect(heightAt(placed, 1000)).toBeCloseTo(0, 3);
  });
  it('reports how badly the two ends disagree', () => {
    const placed = placeSection({ x: 240, y: rowOf(820) + 40 }, { x: 240 + width, y: rowOf(2400) }, 15000, 820, 2400)!;
    expect(placed.mismatch).toBeCloseTo(40 * metresPerPx, 3);
  });
  it('accounts for exaggerated heights and refuses two points on top of each other', () => {
    expect(placeSection({ x: 0, y: 0 }, { x: 1000, y: 0 }, 10000, 500, 500, 2)!.metresUp).toBe(5);
    expect(placeSection({ x: 10, y: 0 }, { x: 11, y: 5 }, 10000, 500, 500)).toBeNull();
  });
  it('ends the drawing at the blank band above the legend', () => {
    const blankRows = (y: number) => (y >= 320 && y < 345) || y >= 600;
    expect(drawingBottom(blankRows, 200, 700, 12)).toBe(320);
    expect(drawingBottom(() => false, 200, 700, 12)).toBe(700);
  });

  it('slides a bent curtain line left or right while keeping its bend and full width', () => {
    const pts: [number, number][] = [[8.0, 46.5], [8.1, 46.5], [8.1, 46.6]];
    const along = [0, 5000, 10000];

    // Zero offset keeps original points and u in [0, 1].
    const base = shiftCurtainLine(pts, along, false, 0);
    expect(base).toEqual([
      { at: [8.0, 46.5], u: 0 },
      { at: [8.1, 46.5], u: 0.5 },
      { at: [8.1, 46.6], u: 1 },
    ]);

    // Positive offset (+500 m) slides the image toward the right end and extends past the last vertex.
    const right = shiftCurtainLine(pts, along, false, 500);
    expect(right).toHaveLength(4);
    expect(right[0].u).toBe(0);
    expect(right[0].at[0]).toBeCloseTo(8.01, 6);
    expect(right[0].at[1]).toBeCloseTo(46.5, 6);
    expect(right[1]).toEqual({ at: [8.1, 46.5], u: 0.45 });
    expect(right[2]).toEqual({ at: [8.1, 46.6], u: 0.95 });
    expect(right[3].u).toBe(1);
    expect(right[3].at[0]).toBeCloseTo(8.1, 6);
    expect(right[3].at[1]).toBeCloseTo(46.61, 6);

    // Negative offset (-500 m) extends before the first vertex and stops 500 m short of the last.
    const left = shiftCurtainLine(pts, along, false, -500);
    expect(left).toHaveLength(4);
    expect(left[0].u).toBe(0);
    expect(left[0].at[0]).toBeCloseTo(7.99, 6);
    expect(left[0].at[1]).toBeCloseTo(46.5, 6);
    expect(left[1]).toEqual({ at: [8.0, 46.5], u: 0.05 });
    expect(left[2]).toEqual({ at: [8.1, 46.5], u: 0.55 });
    expect(left[3].u).toBe(1);
    expect(left[3].at[0]).toBeCloseTo(8.1, 6);
    expect(left[3].at[1]).toBeCloseTo(46.59, 6);
  });

  it('orients flipped sections so positive offset still slides toward the plate right end', () => {
    // Line runs East -> West, flipped so plate-left (u=0) is West (8.0) and plate-right (u=1) is East (8.2).
    const pts: [number, number][] = [[8.2, 46.5], [8.0, 46.5]];
    const along = [0, 10000];
    const shifted = shiftCurtainLine(pts, along, true, 1000);
    expect(shifted[0].u).toBe(0);
    expect(shifted[0].at[0]).toBeCloseTo(8.02, 6);
    expect(shifted[shifted.length - 1].u).toBe(1);
    expect(shifted[shifted.length - 1].at[0]).toBeCloseTo(8.22, 6);
  });

  it('picks sensible offset slider bounds for short, medium and long sections', () => {
    expect(offsetRange(1200)).toEqual({ max: 250, step: 5 });
    expect(offsetRange(10000)).toEqual({ max: 1000, step: 10 });
    expect(offsetRange(40000)).toEqual({ max: 2500, step: 10 });
  });
});
