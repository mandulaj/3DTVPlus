// "Home": the map set for the season (ski touring in winter, mountaineering in summer) over the
// user's country. The country is guessed in the browser, with no permission asked: the time zone
// first (it follows where the device is), then the region in the browser's languages; Switzerland
// when neither says.
import type { BBox } from './layers/regions';

/** Country bounding boxes [west, south, east, north]. */
const COUNTRIES: Record<string, BBox> = {
  CH: [5.95, 45.82, 10.49, 47.81],
  LI: [9.47, 47.05, 9.64, 47.27],
  AT: [9.53, 46.37, 17.16, 49.02],
  DE: [5.87, 47.27, 15.04, 55.06],
  FR: [-5.14, 42.33, 8.23, 51.09],
  IT: [6.63, 36.65, 18.52, 47.09],
  SI: [13.38, 45.42, 16.6, 46.88],
  ES: [-9.3, 36.0, 3.32, 43.79],
  AD: [1.41, 42.43, 1.79, 42.66],
  NO: [4.65, 57.98, 31.1, 71.18],
  SE: [11.1, 55.34, 24.17, 69.06],
  FI: [20.55, 59.81, 31.59, 70.09],
  PL: [14.12, 49.0, 24.15, 54.84],
  CZ: [12.09, 48.55, 18.86, 51.06],
  SK: [16.83, 47.73, 22.57, 49.61],
  GB: [-8.18, 49.96, 1.77, 58.67],
  US: [-124.8, 24.5, -66.9, 49.4],
  CA: [-141, 41.7, -52.6, 70],
  NZ: [166.4, -47.3, 178.6, -34.4],
  JP: [129.4, 31.0, 145.6, 45.6],
};

const ZONES: Record<string, string> = {
  'Europe/Zurich': 'CH',
  'Europe/Vaduz': 'LI',
  'Europe/Vienna': 'AT',
  'Europe/Berlin': 'DE',
  'Europe/Busingen': 'DE',
  'Europe/Paris': 'FR',
  'Europe/Monaco': 'FR',
  'Europe/Rome': 'IT',
  'Europe/San_Marino': 'IT',
  'Europe/Vatican': 'IT',
  'Europe/Ljubljana': 'SI',
  'Europe/Madrid': 'ES',
  'Europe/Andorra': 'AD',
  'Europe/Oslo': 'NO',
  'Europe/Stockholm': 'SE',
  'Europe/Helsinki': 'FI',
  'Europe/Warsaw': 'PL',
  'Europe/Prague': 'CZ',
  'Europe/Bratislava': 'SK',
  'Europe/London': 'GB',
  'Pacific/Auckland': 'NZ',
  'Asia/Tokyo': 'JP',
};

/** The country to show: from the time zone, then the languages' regions; Switzerland otherwise. */
export function homeCountry(zone = Intl.DateTimeFormat().resolvedOptions().timeZone, languages: readonly string[] = typeof navigator === 'undefined' ? [] : navigator.languages ?? []): string {
  const byZone = ZONES[zone];
  if (byZone) return byZone;
  if (zone?.startsWith('America/')) {
    // Most of the American zones are US or Canadian ones; the language region tells them apart.
    const region = languages.map((l) => l.split('-')[1]?.toUpperCase()).find((r) => r === 'US' || r === 'CA');
    if (region) return region;
  }
  for (const language of languages) {
    const region = language.split('-')[1]?.toUpperCase();
    if (region && COUNTRIES[region]) return region;
  }
  return 'CH';
}

export function countryBounds(code: string): BBox {
  return COUNTRIES[code] ?? COUNTRIES.CH;
}

/** Winter (ski touring) from December to April, in the southern hemisphere June to October. */
export function isWinter(date = new Date(), southern = false): boolean {
  const month = date.getMonth(); // 0 = January
  return southern ? month >= 5 && month <= 9 : month >= 11 || month <= 3;
}

/** The preset for the season. */
export function seasonPreset(date = new Date(), southern = false): 'ski-touring-ch' | 'mountaineering-ch' {
  return isWinter(date, southern) ? 'ski-touring-ch' : 'mountaineering-ch';
}
