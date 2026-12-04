import { describe, expect, it } from 'vitest';
import { inSwitzerland } from '../src/layers/regions';

describe('inSwitzerland', () => {
  it('holds for places in the country', () => {
    for (const [lng, lat] of [[7.45, 46.95], [8.54, 47.37], [6.14, 46.2], [7.75, 46.02], [9.84, 46.5], [8.95, 46.0], [9.38, 47.42], [10.3, 46.75]]) expect(inSwitzerland(lng, lat), `${lng},${lat}`).toBe(true);
  });
  it('fails for places across the border', () => {
    for (const [lng, lat] of [[6.87, 45.92], [11.4, 47.27], [9.19, 45.46], [7.33, 45.74], [7.85, 48.0], [9.75, 47.5], [6.02, 46.6], [10.6, 46.3]]) expect(inSwitzerland(lng, lat), `${lng},${lat}`).toBe(false);
  });
});
