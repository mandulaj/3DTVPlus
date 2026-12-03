import { describe, expect, it } from 'vitest';
import { shadePixel, sunLight } from '../src/sun/light';

/** Brightness left of a white ground under the overlay at full strength. */
function brightness(altDeg: number, cast: number, incidence: number): number {
  const out = new Uint8ClampedArray(4);
  shadePixel(sunLight(altDeg), cast, incidence, 0.5, out, 0);
  const alpha = out[3] / 255;
  const luminance = (0.299 * out[0] + 0.587 * out[1] + 0.114 * out[2]) / 255;
  return 1 - alpha + alpha * luminance;
}

describe('sun light model', () => {
  it('never gets brighter as the sun goes down, in sun or in shadow', () => {
    for (const [cast, incidence] of [[0, 0.8], [0, 0.1], [1, 0.8], [0.5, 0.4]]) {
      let before = Infinity;
      for (let alt = 40; alt >= -14; alt -= 0.5) {
        const now = brightness(alt, cast, incidence);
        expect(now, `altitude ${alt}, cast ${cast}`).toBeLessThanOrEqual(before + 0.004);
        before = now;
      }
    }
  });
  it('leaves sunlit ground clear by day, keeps shadows lit by the sky, and ends dark', () => {
    expect(brightness(40, 0, 0.9)).toBeGreaterThan(0.93);
    expect(brightness(40, 1, 0.9)).toBeGreaterThan(0.2);
    expect(brightness(40, 1, 0.9)).toBeLessThan(0.5);
    expect(brightness(-12, 0, 0.9)).toBeLessThan(0.1);
  });
  it('lights everything alike once the sun is down', () => {
    expect(brightness(-3, 0, 0.9)).toBeCloseTo(brightness(-3, 1, 0.9), 2);
  });
});
