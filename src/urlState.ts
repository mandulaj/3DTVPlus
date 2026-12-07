// Pure URL hash serializers & parsers extracted from main.ts for fast unit testing.
import { SNOW_PRODUCTS, STATION_TYPES, type SnowProduct, type StationType } from './layers/slf';
import { SNOWGRID_PRODUCTS, type SnowgridProduct } from './layers/snowgrid';
import {
  DEFAULT_SNOW_STATE,
  hasCustomAdvancedSnow,
  type EstimatedSnowState,
  type SnowLiveSource,
  type SnowStyle,
  type WindDir,
} from './snow/snowModel';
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

export const DEFAULT_HILLSHADE = 0.15;
export const RELIEF_ONLY_HILLSHADE = 0.35;

export function parseTerrainHash(raw: string | null): TerrainState {
  const state: TerrainState = {
    exaggeration: 1,
    hillshade: DEFAULT_HILLSHADE,
    colorRelief: false,
    colorReliefOpacity: 0.5,
    water: false,
    peaks: false,
  };
  const [exaggeration, hillshade, relief, water, peakLabels, reliefOpacity] = (raw ?? '').split('~');
  if (Number(exaggeration) >= 1 && Number(exaggeration) <= 3) state.exaggeration = Number(exaggeration);
  if (hillshade !== undefined && hillshade !== '' && Number(hillshade) >= 0 && Number(hillshade) <= 1) state.hillshade = Number(hillshade);
  state.colorRelief = relief === '1';
  state.water = water === '1';
  state.peaks = peakLabels === '1';
  if (Number(reliefOpacity) >= 0.1 && Number(reliefOpacity) <= 1) state.colorReliefOpacity = Number(reliefOpacity);
  return state;
}

export function formatTerrainHash(state: TerrainState): string | null {
  if (
    state.exaggeration === 1 &&
    state.hillshade === DEFAULT_HILLSHADE &&
    !state.colorRelief &&
    !state.water &&
    !state.peaks &&
    state.colorReliefOpacity === 0.5
  ) {
    return null;
  }
  return `${state.exaggeration}~${state.hillshade}~${state.colorRelief ? 1 : 0}~${state.water ? 1 : 0}~${state.peaks ? 1 : 0}~${state.colorReliefOpacity}`;
}

const VALID_SOURCES = new Set<SnowLiveSource>(['auto', 'slf', 'snowgrid', 'openmeteo']);
const VALID_WINDS = new Set<WindDir>(['off', 'auto', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']);

/**
 * Parse compact `es=` URL hash state for Estimated Snow:
 * - Manual: `m~<amount>~<snowlineM>[~<cliff>~<solar>~<gully>~<opacityPct>~<wind>~<style>~<wx>]`
 * - Live:   `l~<source>~<adjustPct>~<shiftM>[~<cliff>~<solar>~<gully>~<opacityPct>~<wind>~<style>~<wx>]`
 */
export function parseEstSnowHash(raw: string | null): EstimatedSnowState {
  const state: EstimatedSnowState = { ...DEFAULT_SNOW_STATE };
  if (!raw) return state;
  const parts = raw.split('~');
  const tag = parts[0];
  if (tag !== 'm' && tag !== 'l') return state;
  state.enabled = true;

  let advIdx = 3;
  if (tag === 'm') {
    state.mode = 'manual';
    const amt = Number(parts[1]);
    const line = Number(parts[2]);
    if (Number.isFinite(amt) && amt >= 0 && amt <= 100) state.amount = Math.round(amt);
    if (Number.isFinite(line) && line >= 0 && line <= 3500) state.snowlineM = Math.round(line);
  } else {
    state.mode = 'live';
    const src = parts[1] as SnowLiveSource;
    if (VALID_SOURCES.has(src)) state.source = src;
    const adj = Number(parts[2]);
    const shift = Number(parts[3]);
    if (Number.isFinite(adj) && adj >= -50 && adj <= 100) state.liveAdjustPct = Math.round(adj);
    if (Number.isFinite(shift) && shift >= -600 && shift <= 600) state.liveSnowlineShiftM = Math.round(shift);
    advIdx = 4;
  }

  if (parts.length > advIdx) {
    const cliff = Number(parts[advIdx]);
    const solar = Number(parts[advIdx + 1]);
    const gully = Number(parts[advIdx + 2]);
    const opPct = Number(parts[advIdx + 3]);
    const wind = parts[advIdx + 4] as WindDir;
    const style = parts[advIdx + 5];
    const wx = parts[advIdx + 6];
    if (Number.isFinite(cliff) && cliff >= 30 && cliff <= 70) state.cliffAngleDeg = Math.round(cliff);
    if (Number.isFinite(solar) && solar >= 0 && solar <= 100) state.solarMeltPct = Math.round(solar);
    if (Number.isFinite(gully) && gully >= 0 && gully <= 100) state.gullyFillPct = Math.round(gully);
    if (Number.isFinite(opPct) && opPct >= 20 && opPct <= 100) state.opacity = Number((opPct / 100).toFixed(2));
    if (VALID_WINDS.has(wind)) state.windDir = wind;
    if (style === 'd' || style === 'r') state.style = (style === 'd' ? 'depth' : 'realistic') as SnowStyle;
    if (wx === '0' || wx === '1') state.factorWeather = wx === '1';
  }
  return state;
}

export function formatEstSnowHash(state: EstimatedSnowState): string | null {
  if (!state.enabled) return null;
  const head =
    state.mode === 'manual'
      ? `m~${Math.round(state.amount)}~${Math.round(state.snowlineM)}`
      : `l~${state.source}~${Math.round(state.liveAdjustPct)}~${Math.round(state.liveSnowlineShiftM)}`;
  if (!hasCustomAdvancedSnow(state)) return head;
  const styleCode = state.style === 'depth' ? 'd' : 'r';
  return `${head}~${Math.round(state.cliffAngleDeg)}~${Math.round(state.solarMeltPct)}~${Math.round(state.gullyFillPct)}~${Math.round(state.opacity * 100)}~${state.windDir}~${styleCode}~${state.factorWeather ? 1 : 0}`;
}

export function parseSnowgridHash(raw: string | null): { product: SnowgridProduct | ''; date: string } {
  if (!raw) return { product: '', date: '' };
  const [p, date] = raw.split('~');
  if (p in SNOWGRID_PRODUCTS) return { product: p as SnowgridProduct, date: date ?? '' };
  return { product: '', date: '' };
}

export function formatSnowgridHash(product: SnowgridProduct | '', date: string): string | null {
  if (!product) return null;
  return date ? `${product}~${date}` : product;
}
