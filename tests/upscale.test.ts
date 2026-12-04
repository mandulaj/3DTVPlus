import { describe, expect, it } from 'vitest';
import { quadrant } from '../src/map';

describe('part of a coarser tile', () => {
  it('is the quarter the tile lies in, one zoom up', () => {
    expect(quadrant(10, 7, 1, 256)).toEqual({ left: 0, top: 128, side: 128 });
    expect(quadrant(11, 6, 1, 256)).toEqual({ left: 128, top: 0, side: 128 });
  });
  it('shrinks with every further zoom', () => {
    expect(quadrant(13, 6, 3, 256)).toEqual({ left: 160, top: 192, side: 32 });
    expect(quadrant(13, 6, 3, 512)).toEqual({ left: 320, top: 384, side: 64 });
  });
});
