import { describe, expect, it } from 'vitest';
import { ConditionsRegistry, RoutableNetworkRegistry } from '../src/layers/registries';

describe('RoutableNetworkRegistry', () => {
  it('combines lines across providers and filters by activity', () => {
    const reg = new RoutableNetworkRegistry();
    const skiLines: [number, number][][] = [[[7, 46], [7.1, 46.1]]];
    const hikeLines: [number, number][][] = [[[8, 47], [8.1, 47.1]]];
    reg.register('stg-ch', 'ski', () => skiLines);
    reg.register('osm-hike', 'hiking', () => hikeLines);

    expect(reg.lines()).toHaveLength(2);
    expect(reg.lines(['ski'])).toBe(skiLines);
    expect(reg.lines(['hiking'])).toBe(hikeLines);
    reg.unregister('stg-ch');
    expect(reg.lines()).toBe(hikeLines);
  });
});

describe('ConditionsRegistry', () => {
  it('returns first active provider sampler and delegates requests', () => {
    const reg = new ConditionsRegistry();
    let requested = 0;
    reg.register({
      id: 'slf',
      snowSampler: () => ({ name: 'Snow depth', unit: 'cm', shown: true, at: () => ({ value: 80, colour: '#00f' }) }),
      requestSnow: () => {
        requested++;
      },
    });
    expect(reg.snowSampler()?.name).toBe('Snow depth');
    reg.requestSnow();
    expect(requested).toBe(1);
    reg.unregister('slf');
    expect(reg.snowSampler()).toBeNull();
  });
});

