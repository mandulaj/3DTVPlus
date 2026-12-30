import { describe, expect, it } from 'vitest';
import { snowDepthSourcesFor } from '../src/layers/snowDepthAuto';

const around = (lng: number, lat: number, r = 0.2) => ({ west: lng - r, east: lng + r, south: lat - r, north: lat + r });

describe('snowDepthSourcesFor', () => {
  it('picks the measured source for the region', () => {
    expect(snowDepthSourcesFor(around(7.75, 46.02))).toEqual(['slf']); // Zermatt
    expect(snowDepthSourcesFor(around(11.4, 47.26))).toEqual(['snowgrid']); // Innsbruck
    expect(snowDepthSourcesFor(around(18.95, 69.65))).toEqual(['no-senorge-depth']); // Tromsø
    expect(snowDepthSourcesFor(around(-106.0, 39.5))).toEqual(['us-snodas-depth']); // Colorado
  });
  it('shows both sources on a border', () => {
    expect(snowDepthSourcesFor(around(9.6, 47.0, 0.5)).sort()).toEqual(['slf', 'snowgrid']); // Rätikon
  });
  it('falls back to satellite snow cover elsewhere', () => {
    expect(snowDepthSourcesFor(around(6.87, 45.92, 0.05))).toEqual(['gibs-modis-8day']); // Chamonix
  });
});
