import { describe, expect, it } from 'vitest';
import { countryBounds, homeCountry, isWinter, seasonPreset } from '../src/home';

describe('home', () => {
  it('guesses the country from the time zone, then the languages, else Switzerland', () => {
    expect(homeCountry('Europe/Zurich', ['en-GB'])).toBe('CH');
    expect(homeCountry('Europe/Vienna', [])).toBe('AT');
    expect(homeCountry('America/Denver', ['en-US'])).toBe('US');
    expect(homeCountry('America/Toronto', ['fr-CA'])).toBe('CA');
    expect(homeCountry('Asia/Kathmandu', ['de-AT'])).toBe('AT');
    expect(homeCountry('Asia/Kathmandu', ['en'])).toBe('CH');
    expect(countryBounds('XX')).toEqual(countryBounds('CH'));
  });

  it('ski touring in winter, mountaineering in summer (flipped south of the equator)', () => {
    expect(isWinter(new Date(2026, 0, 15))).toBe(true);
    expect(isWinter(new Date(2026, 3, 20))).toBe(true);
    expect(isWinter(new Date(2026, 6, 1))).toBe(false);
    expect(isWinter(new Date(2026, 11, 14))).toBe(true);
    expect(seasonPreset(new Date(2026, 7, 1))).toBe('mountaineering-ch');
    expect(seasonPreset(new Date(2026, 7, 1), true)).toBe('ski-touring-ch');
  });
});
