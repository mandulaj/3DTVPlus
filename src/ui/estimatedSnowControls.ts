// Progressive-disclosure sidebar controls for the computed "Estimated snow (3D terrain)" layer.
import type * as maplibregl from 'maplibre-gl';
import type { LayerManager } from '../layers/manager';
import { inSwitzerland, intersectsViewport, REGION } from '../layers/regions';
import {
  DEFAULT_SNOW_STATE,
  hasCustomAdvancedSnow,
  matchingSnowPreset,
  SNOW_PRESETS,
  type EstimatedSnowState,
  type SnowLiveSource,
  type SnowMode,
  type SnowStyle,
  type WindDir,
} from '../snow/snowModel';
import { h, info, slider } from './dom';

const AERIAL_BASES = new Set(['ch-ortho', 'at-ortho', 'fr-ortho', 'it-bz-ortho', 'esri-imagery', 's2cloudless', 'gibs-hls']);

export function bestAerialFor(map: maplibregl.Map): string {
  const c = map.getCenter();
  if (inSwitzerland(c.lng, c.lat)) return 'ch-ortho';
  const pt = { west: c.lng, east: c.lng, south: c.lat, north: c.lat };
  if (intersectsViewport(REGION.IT_BZ, pt, 0)) return 'it-bz-ortho';
  if (intersectsViewport(REGION.AT, pt, 0)) return 'at-ortho';
  if (intersectsViewport(REGION.FR, pt, 0)) return 'fr-ortho';
  return 'esri-imagery';
}

export interface EstimatedSnowUi {
  root: HTMLElement;
  masterBox: HTMLInputElement;
  sync: (state: EstimatedSnowState, liveSummary: string, liveBusy: boolean) => void;
  syncBase: () => void;
}

export function buildEstimatedSnowControls(
  map: maplibregl.Map,
  layers: LayerManager,
  initial: EstimatedSnowState,
  callbacks: {
    onChange: (patch: Partial<EstimatedSnowState>, opts?: { refreshLive?: boolean }) => void;
    onRefreshLive: () => void;
    onSwitchBase: (baseId: string) => void;
  },
): EstimatedSnowUi {
  let current: EstimatedSnowState = { ...initial };

  const masterBox = h('input', {
    type: 'checkbox',
    checked: current.enabled,
    onchange: () => callbacks.onChange({ enabled: masterBox.checked }),
  });

  // Contextual 1-line aerial nudge (only shown when active over a non-aerial basemap)
  const aerialBtn = h(
    'button',
    {
      type: 'button',
      class: 'snow-aerial-btn',
      onclick: () => callbacks.onSwitchBase(bestAerialFor(map)),
    },
    'Switch to aerial',
  );
  const aerialNudge = h('div', { class: 'snow-aerial-nudge' }, h('span', {}, 'Best on aerial imagery · '), aerialBtn);

  // Mode segmented toggle: Manual | Live model
  const manualModeBtn = h('button', { type: 'button', onclick: () => callbacks.onChange({ mode: 'manual' }) }, 'Manual');
  const liveModeBtn = h('button', { type: 'button', onclick: () => callbacks.onChange({ mode: 'live' }) }, '📡 Live model');
  const modeGroup = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Snow estimation mode' }, manualModeBtn, liveModeBtn);

  // ── Manual controls ──
  const presetButtons = new Map<string, HTMLButtonElement>();
  const presetBar = h(
    'div',
    { class: 'segmented snow-presets', role: 'group', 'aria-label': 'Snow presets' },
    ...SNOW_PRESETS.map((p) => {
      const btn = h(
        'button',
        {
          type: 'button',
          title: `${p.label}: ${p.amount}% snow, ${p.snowlineM} m line`,
          onclick: () =>
            callbacks.onChange({
              mode: 'manual',
              amount: p.amount,
              snowlineM: p.snowlineM,
              solarMeltPct: p.solarMeltPct,
              cliffAngleDeg: p.cliffAngleDeg,
              gullyFillPct: p.gullyFillPct,
            }),
        },
        p.label,
      );
      presetButtons.set(p.id, btn);
      return btn;
    }),
  );

  const amountVal = h('span', { class: 'value' }, `${current.amount}%`);
  const amountSlider = slider(current.amount, 0, 100, 1, (v) => {
    amountVal.textContent = `${Math.round(v)}%`;
    callbacks.onChange({ amount: Math.round(v) });
  }, 'Snow amount');
  amountSlider.classList.add('wide');

  const snowlineVal = h('span', { class: 'value' }, `${current.snowlineM} m`);
  const snowlineSlider = slider(current.snowlineM, 0, 3500, 50, (v) => {
    snowlineVal.textContent = `${Math.round(v)} m`;
    callbacks.onChange({ snowlineM: Math.round(v) });
  }, 'Base snowline elevation');
  snowlineSlider.classList.add('wide');

  const manualBox = h(
    'div',
    { class: 'snow-mode-pane' },
    presetBar,
    h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Snow amount'), amountVal),
    amountSlider,
    h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Snowline'), snowlineVal),
    snowlineSlider,
  );

  // ── Live model controls ──
  const sourceSelect = h(
    'select',
    {
      class: 'wide',
      'aria-label': 'Live snow model source',
      onchange: () => callbacks.onChange({ source: sourceSelect.value as SnowLiveSource }),
    },
    h('option', { value: 'auto' }, 'Auto (SLF · SNOWGRID · Open-Meteo)'),
    h('option', { value: 'slf' }, 'SLF Snow Depth (CH)'),
    h('option', { value: 'snowgrid' }, 'GeoSphere SNOWGRID (AT)'),
    h('option', { value: 'openmeteo' }, 'Open-Meteo Snow & Weather (Global)'),
  );
  sourceSelect.value = current.source;

  const liveReadout = h('span', { class: 'muted snow-live-text' }, 'Not synced yet');
  const refreshBtn = h(
    'button',
    {
      type: 'button',
      class: 'icon-btn',
      title: 'Refresh live snow model for current view',
      onclick: () => callbacks.onRefreshLive(),
    },
    '↻',
  );
  const liveBar = h('div', { class: 'snow-live-bar' }, liveReadout, refreshBtn);

  const fmtSigned = (v: number, unit: string) => (v === 0 ? `±0${unit}` : `${v > 0 ? '+' : ''}${v}${unit}`);
  const adjVal = h(
    'span',
    {
      class: 'value',
      title: 'Click to reset to ±0%',
      onclick: () => callbacks.onChange({ liveAdjustPct: 0 }),
    },
    fmtSigned(current.liveAdjustPct, '%'),
  );
  const adjSlider = slider(current.liveAdjustPct, -50, 100, 5, (v) => {
    adjVal.textContent = fmtSigned(Math.round(v), '%');
    callbacks.onChange({ liveAdjustPct: Math.round(v) });
  }, 'Snow adjustment relative to live model');
  adjSlider.classList.add('wide');

  const shiftVal = h(
    'span',
    {
      class: 'value',
      title: 'Click to reset to ±0 m',
      onclick: () => callbacks.onChange({ liveSnowlineShiftM: 0 }),
    },
    fmtSigned(current.liveSnowlineShiftM, ' m'),
  );
  const shiftSlider = slider(current.liveSnowlineShiftM, -600, 600, 50, (v) => {
    shiftVal.textContent = fmtSigned(Math.round(v), ' m');
    callbacks.onChange({ liveSnowlineShiftM: Math.round(v) });
  }, 'Snowline shift relative to live model');
  shiftSlider.classList.add('wide');

  const liveBox = h(
    'div',
    { class: 'snow-mode-pane' },
    sourceSelect,
    liveBar,
    h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Snow adjustment'), adjVal),
    adjSlider,
    h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Snowline shift'), shiftVal),
    shiftSlider,
  );

  // ── Advanced tuning (collapsible, excluded from section badge counts via .sub-controls) ──
  const cliffVal = h('span', { class: 'value' }, `${current.cliffAngleDeg}°`);
  const cliffSlider = slider(current.cliffAngleDeg, 30, 70, 1, (v) => {
    cliffVal.textContent = `${Math.round(v)}°`;
    callbacks.onChange({ cliffAngleDeg: Math.round(v) });
  }, 'Slope angle where cliffs shed snow');
  cliffSlider.classList.add('wide');

  const solarVal = h('span', { class: 'value' }, `${current.solarMeltPct}%`);
  const solarSlider = slider(current.solarMeltPct, 0, 100, 5, (v) => {
    solarVal.textContent = `${Math.round(v)}%`;
    callbacks.onChange({ solarMeltPct: Math.round(v) });
  }, 'Sun & aspect melt contrast');
  solarSlider.classList.add('wide');

  const gullyVal = h('span', { class: 'value' }, `${current.gullyFillPct}%`);
  const gullySlider = slider(current.gullyFillPct, 0, 100, 5, (v) => {
    gullyVal.textContent = `${Math.round(v)}%`;
    callbacks.onChange({ gullyFillPct: Math.round(v) });
  }, 'Gully accumulation & ridge scouring');
  gullySlider.classList.add('wide');

  const windSelect = h(
    'select',
    {
      onchange: () => callbacks.onChange({ windDir: windSelect.value as WindDir }),
    },
    h('option', { value: 'off' }, 'Off'),
    h('option', { value: 'auto' }, 'Auto (700 hPa)'),
    ...(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const).map((d) => h('option', { value: d }, `From ${d}`)),
  );
  windSelect.value = current.windDir;

  const opacityVal = h('span', { class: 'value' }, `${Math.round(current.opacity * 100)}%`);
  const opacitySlider = slider(current.opacity, 0.2, 1, 0.05, (v) => {
    opacityVal.textContent = `${Math.round(v * 100)}%`;
    callbacks.onChange({ opacity: Number(v.toFixed(2)) });
  }, 'Snow layer opacity');
  opacitySlider.classList.add('wide');

  const styleRealBtn = h('button', { type: 'button', onclick: () => callbacks.onChange({ style: 'realistic' }) }, 'Realistic');
  const styleDepthBtn = h('button', { type: 'button', onclick: () => callbacks.onChange({ style: 'depth' }) }, 'Depth tint');
  const styleGroup = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Snow rendering style' }, styleRealBtn, styleDepthBtn);

  const weatherBox = h('input', {
    type: 'checkbox',
    checked: current.factorWeather,
    onchange: () => callbacks.onChange({ factorWeather: weatherBox.checked }),
  });

  const resetBtn = h(
    'button',
    {
      type: 'button',
      class: 'filter-reset-btn snow-reset-btn',
      onclick: () =>
        callbacks.onChange({
          cliffAngleDeg: DEFAULT_SNOW_STATE.cliffAngleDeg,
          solarMeltPct: DEFAULT_SNOW_STATE.solarMeltPct,
          gullyFillPct: DEFAULT_SNOW_STATE.gullyFillPct,
          windDir: DEFAULT_SNOW_STATE.windDir,
          opacity: DEFAULT_SNOW_STATE.opacity,
          style: DEFAULT_SNOW_STATE.style,
          factorWeather: DEFAULT_SNOW_STATE.factorWeather,
        }),
    },
    '↺ Reset tuning',
  );

  const advDot = h('span', { class: 'snow-adv-dot', hidden: true }, ' •');
  const advDetails = h(
    'details',
    { class: 'snow-advanced sub-controls' },
    h('summary', {}, 'Advanced tuning', advDot),
    h(
      'div',
      { class: 'snow-advanced-body' },
      h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Rock / cliff shedding'), cliffVal),
      cliffSlider,
      h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Sun / aspect melt'), solarVal),
      solarSlider,
      h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Gully fill & ridge scour'), gullyVal),
      gullySlider,
      h('div', { class: 'row snow-inline-ctrl' }, h('span', {}, 'Wind drift'), windSelect),
      h('div', { class: 'row snow-slider-head' }, h('span', {}, 'Intensity / opacity'), opacityVal),
      opacitySlider,
      h('div', { class: 'row snow-inline-ctrl' }, h('span', {}, 'Style'), styleGroup),
      h(
        'label',
        { class: 'row', title: 'Blend Open-Meteo freezing level & recent 72 h snowfall into Live mode' },
        weatherBox,
        h('span', {}, 'Factor in weather forecast'),
      ),
      resetBtn,
    ),
  );

  const extra = h('div', { class: 'row-extra snow-sim-extra', hidden: !current.enabled }, aerialNudge, modeGroup, manualBox, liveBox, advDetails);

  const root = h(
    'div',
    { class: 'snow-sim-block' },
    h(
      'label',
      { class: 'row' },
      masterBox,
      h('span', {}, 'Estimated snow (3D terrain)'),
      info(
        'Synthesizes realistic winter snow cover from high-resolution 3D topography: elevation snowline, steep cliff shedding, gully/couloir filling, sun-shaded melt, and optional wind drift. Can fuse live SLF, GeoSphere SNOWGRID, or Open-Meteo snow models. Best over high-res aerial imagery (SWISSIMAGE 10 cm, Austria 30 cm, Esri).',
      ),
    ),
    extra,
  );

  const syncBase = () => {
    aerialNudge.hidden = !current.enabled || (layers.baseId !== null && AERIAL_BASES.has(layers.baseId));
  };

  const sync = (state: EstimatedSnowState, liveSummary: string, liveBusy: boolean) => {
    current = { ...state };
    masterBox.checked = state.enabled;
    extra.hidden = !state.enabled;

    manualModeBtn.classList.toggle('on', state.mode === 'manual');
    liveModeBtn.classList.toggle('on', state.mode === 'live');
    manualBox.hidden = state.mode !== 'manual';
    liveBox.hidden = state.mode !== 'live';

    const matched = matchingSnowPreset(state);
    for (const [id, btn] of presetButtons) btn.classList.toggle('on', id === matched);

    amountSlider.value = String(state.amount);
    amountVal.textContent = `${state.amount}%`;
    snowlineSlider.value = String(state.snowlineM);
    snowlineVal.textContent = `${state.snowlineM} m`;

    sourceSelect.value = state.source;
    liveReadout.textContent = liveSummary;
    refreshBtn.disabled = liveBusy;
    adjSlider.value = String(state.liveAdjustPct);
    adjVal.textContent = fmtSigned(state.liveAdjustPct, '%');
    adjVal.classList.toggle('snow-val-reset', state.liveAdjustPct !== 0);
    shiftSlider.value = String(state.liveSnowlineShiftM);
    shiftVal.textContent = fmtSigned(state.liveSnowlineShiftM, ' m');
    shiftVal.classList.toggle('snow-val-reset', state.liveSnowlineShiftM !== 0);

    cliffSlider.value = String(state.cliffAngleDeg);
    cliffVal.textContent = `${state.cliffAngleDeg}°`;
    solarSlider.value = String(state.solarMeltPct);
    solarVal.textContent = `${state.solarMeltPct}%`;
    gullySlider.value = String(state.gullyFillPct);
    gullyVal.textContent = `${state.gullyFillPct}%`;
    windSelect.value = state.windDir;
    opacitySlider.value = String(state.opacity);
    opacityVal.textContent = `${Math.round(state.opacity * 100)}%`;
    styleRealBtn.classList.toggle('on', state.style === 'realistic');
    styleDepthBtn.classList.toggle('on', state.style === 'depth');
    weatherBox.checked = state.factorWeather;

    const customized = hasCustomAdvancedSnow(state);
    advDot.hidden = !customized;
    resetBtn.hidden = !customized;

    syncBase();
  };

  sync(initial, 'Not synced yet', false);
  return { root, masterBox, sync, syncBase };
}
