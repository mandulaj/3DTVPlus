import { describe, expect, it } from 'vitest';
import { drawingBottom, heightAt, placeSection, plateScale } from '../src/layers/sectionPlacement';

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
});
