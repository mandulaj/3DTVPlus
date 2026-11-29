// Pure URL hash serializers & parsers extracted from main.ts for fast unit testing.
import { SNOW_PRODUCTS, STATION_TYPES, type SnowProduct, type StationType } from './layers/slf';
import type { SlfState, TerrainState } from './ui/panel';

export function parseSlfHash(raw: string | null): SlfState {
  const state: SlfState = {
    snow: '',
    snowDate: '',
    snowOpacity: 0.75,
    bulletin: false,
    bulletinOpacity: 0.3,
    stations: '',
    avalanches: false,
    guru: false,
  };
  for (const part of (raw ?? '').split(',').filter(Boolean)) {
    const [key, value] = part.split('~');
    if (key === 'b') state.bulletin = true;
    else if (key === 'a') state.avalanches = true;
    else if (key === 'g') state.guru = true;
    else if (key === 's' && value in STATION_TYPES) state.stations = value as StationType;
    else if (key in SNOW_PRODUCTS) {
      state.snow = key as SnowProduct;
      state.snowDate = value ?? '';
    }
  }
  return state;
}

export function formatSlfHash(state: SlfState): string | null {
  const parts = [
    state.snow && (state.snowDate ? `${state.snow}~${state.snowDate}` : state.snow),
    state.bulletin && 'b',
    state.stations && `s~${state.stations}`,
    state.avalanches && 'a',
    state.guru && 'g',
  ].filter(Boolean);
  return parts.length ? parts.join(',') : null;
}

export function parseTerrainHash(raw: string | null): TerrainState {
  const state: TerrainState = {
    exaggeration: 1,
    hillshade: 0.35,
    colorRelief: false,
    colorReliefOpacity: 0.5,
    water: true,
    peaks: false,
  };
  const [exaggeration, hillshade, relief, water, peakLabels, reliefOpacity] = (raw ?? '').split('~');
  if (Number(exaggeration) >= 1 && Number(exaggeration) <= 3) state.exaggeration = Number(exaggeration);
  if (hillshade !== undefined && hillshade !== '' && Number(hillshade) >= 0 && Number(hillshade) <= 1) state.hillshade = Number(hillshade);
  state.colorRelief = relief === '1';
  state.water = water !== '0';
  state.peaks = peakLabels === '1';
  if (Number(reliefOpacity) >= 0.1 && Number(reliefOpacity) <= 1) state.colorReliefOpacity = Number(reliefOpacity);
  return state;
}

export function formatTerrainHash(state: TerrainState): string | null {
  if (
    state.exaggeration === 1 &&
    state.hillshade === 0.35 &&
    !state.colorRelief &&
    state.water &&
    !state.peaks &&
    state.colorReliefOpacity === 0.5
  ) {
    return null;
  }
  return `${state.exaggeration}~${state.hillshade}~${state.colorRelief ? 1 : 0}~${state.water ? 1 : 0}~${state.peaks ? 1 : 0}~${state.colorReliefOpacity}`;
}
