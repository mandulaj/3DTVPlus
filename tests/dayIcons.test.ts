import { describe, expect, it } from 'vitest';
import { severity, typicalWeather } from '../src/weather';

describe('day row weather', () => {
  it('orders weather codes from clear to thunderstorm', () => {
    expect([95, 0, 71, 3, 61, 45, 80].sort((a, b) => severity(a) - severity(b))).toEqual([0, 3, 45, 80, 61, 71, 95]);
  });
  it('picks the middle point, leaning to the better one on a tie, with best and worst', () => {
    expect(typicalWeather([61, 0, 2])).toEqual({ typical: 2, best: 0, worst: 61 });
    expect(typicalWeather([3, 0, 71, 1])).toEqual({ typical: 1, best: 0, worst: 71 });
    expect(typicalWeather([])).toBeNull();
    expect(typicalWeather([undefined as unknown as number, 2])).toEqual({ typical: 2, best: 2, worst: 2 });
  });
});
