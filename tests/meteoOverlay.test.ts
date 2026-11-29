import { describe, expect, it } from 'vitest';
import { meteoColorHex, meteoColorRgba, meteoLegend } from '../src/layers/meteoOverlay';
import { cumulativeTimes } from '../src/routeMath';

describe('meteoOverlay colour ramps & legend', () => {
  it('interpolates temperature, wind, and precipitation colours cleanly', () => {
    expect(meteoColorRgba('precipitation', 0)[3]).toBe(0); // transparent when dry
    expect(meteoColorRgba('precipitation', 5)[3]).toBeGreaterThan(150);
    expect(meteoColorHex('temperature_2m', -15)).toMatch(/^#[0-9a-f]{6}$/);
    expect(meteoColorHex('wind_speed_10m', 60)).toMatch(/^#[0-9a-f]{6}$/);
    const leg = meteoLegend('temperature_2m', 'ecmwf_ifs025', 'Mon 12:00');
    expect(leg.title).toContain('ECMWF IFS');
    expect(leg.entries.length).toBeGreaterThanOrEqual(5);
  });

  it('computes monotonic pace-aware cumulative travel times', () => {
    const dist = [0, 500, 1000, 1500];
    const flat = [1000, 1000, 1000, 1000];
    const steepUp = [1000, 1150, 1300, 1450];
    const tFlat = cumulativeTimes(dist, flat, 'hiking', 4.5);
    const tUp = cumulativeTimes(dist, steepUp, 'hiking', 4.5);
    expect(tFlat[0]).toBe(0);
    expect(tFlat[3]).toBeGreaterThan(1000);
    expect(tUp[3]).toBeGreaterThan(tFlat[3] * 1.5);
  });
});
