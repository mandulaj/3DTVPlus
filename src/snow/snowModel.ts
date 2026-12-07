// Pure physics-informed 3D terrain snow cover model & state types.
// Shared between the WebGL2 shader uniforms, unit tests, URL state, and right-click point readouts.

export type SnowMode = 'manual' | 'live';
export type SnowLiveSource = 'auto' | 'slf' | 'snowgrid' | 'openmeteo';
export type SnowStyle = 'realistic' | 'depth';
export type WindDir = 'off' | 'auto' | 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';
export type SnowPresetId = 'dusting' | 'winter' | 'deep' | 'spring';

export interface EstimatedSnowState {
  enabled: boolean;
  mode: SnowMode;
  /** Manual snowpack richness / saturation (0–100%). */
  amount: number;
  /** Manual base snowline elevation in metres (0–3500 m). */
  snowlineM: number;
  /** Live model data source. */
  source: SnowLiveSource;
  /** Live mode snow amount adjustment (-50% to +100%). */
  liveAdjustPct: number;
  /** Live mode snowline elevation shift (-600 m to +600 m). */
  liveSnowlineShiftM: number;
  /** Base cliff shedding slope angle in degrees (30°–70°). */
  cliffAngleDeg: number;
  /** Sun / aspect & horizon-shadow melt contrast (0–100%). */
  solarMeltPct: number;
  /** Gully filling & ridge scouring curvature strength (0–100%). */
  gullyFillPct: number;
  /** Prevailing wind direction for Winstral upwind shelter redistribution. */
  windDir: WindDir;
  /** Layer visual opacity (0.2–1.0). */
  opacity: number;
  /** Rendering style: natural snow over aerials vs. depth-tinted visualization. */
  style: SnowStyle;
  /** Factor in Open-Meteo freezing level & recent 72 h snowfall. */
  factorWeather: boolean;
}

export const DEFAULT_SNOW_STATE: EstimatedSnowState = {
  enabled: false,
  mode: 'manual',
  amount: 55,
  snowlineM: 1500,
  source: 'auto',
  liveAdjustPct: 0,
  liveSnowlineShiftM: 0,
  cliffAngleDeg: 52,
  solarMeltPct: 40,
  gullyFillPct: 50,
  windDir: 'off',
  opacity: 0.9,
  style: 'realistic',
  factorWeather: true,
};

export interface SnowPreset {
  id: SnowPresetId;
  label: string;
  amount: number;
  snowlineM: number;
  solarMeltPct: number;
  cliffAngleDeg: number;
  gullyFillPct: number;
}

export const SNOW_PRESETS: readonly SnowPreset[] = [
  { id: 'dusting', label: 'Dusting', amount: 25, snowlineM: 2000, solarMeltPct: 60, cliffAngleDeg: 46, gullyFillPct: 60 },
  { id: 'winter', label: 'Winter', amount: 55, snowlineM: 1500, solarMeltPct: 40, cliffAngleDeg: 52, gullyFillPct: 50 },
  { id: 'deep', label: 'Deep', amount: 85, snowlineM: 900, solarMeltPct: 25, cliffAngleDeg: 58, gullyFillPct: 45 },
  { id: 'spring', label: 'Spring', amount: 50, snowlineM: 2100, solarMeltPct: 80, cliffAngleDeg: 48, gullyFillPct: 65 },
];

export function matchingSnowPreset(state: EstimatedSnowState): SnowPresetId | null {
  if (state.mode !== 'manual') return null;
  for (const p of SNOW_PRESETS) {
    if (
      state.amount === p.amount &&
      state.snowlineM === p.snowlineM &&
      state.solarMeltPct === p.solarMeltPct &&
      state.cliffAngleDeg === p.cliffAngleDeg
    ) {
      return p.id;
    }
  }
  return null;
}

export function hasCustomAdvancedSnow(state: EstimatedSnowState): boolean {
  return (
    state.cliffAngleDeg !== DEFAULT_SNOW_STATE.cliffAngleDeg ||
    state.solarMeltPct !== DEFAULT_SNOW_STATE.solarMeltPct ||
    state.gullyFillPct !== DEFAULT_SNOW_STATE.gullyFillPct ||
    state.windDir !== DEFAULT_SNOW_STATE.windDir ||
    Math.abs(state.opacity - DEFAULT_SNOW_STATE.opacity) > 0.005 ||
    state.style !== DEFAULT_SNOW_STATE.style ||
    state.factorWeather !== DEFAULT_SNOW_STATE.factorWeather
  );
}

const COMPASS_DEG: Record<Exclude<WindDir, 'off' | 'auto'>, number> = {
  N: 0,
  NE: 45,
  E: 90,
  SE: 135,
  S: 180,
  SW: 225,
  W: 270,
  NW: 315,
};

/** Prevailing wind direction in degrees (meteorological "coming from", 0 = N, 90 = E), or null if off. */
export function resolveWindDeg(dir: WindDir, autoWindDeg: number | null): number | null {
  if (dir === 'off') return null;
  if (dir === 'auto') return autoWindDeg !== null && Number.isFinite(autoWindDeg) ? ((autoWindDeg % 360) + 360) % 360 : null;
  return COMPASS_DEG[dir];
}

export interface SnowDepthCurve {
  /** Snow depth lapse gradient (cm per 100 m above local snowline). */
  gradientCmPer100m: number;
  /** Extra base snow depth boost right at the snowline (cm). */
  baseBoostCm: number;
  /** Half-saturation depth for exponential visual coverage transition (cm). */
  halfCoverCm: number;
  /** Maximum snow cover opacity multiplier before user opacity. */
  maxAlpha: number;
}

/** Map the intuitive 0–100% snow amount slider into physical snowpack depth parameters. */
export function snowAmountToCurve(amountPct: number): SnowDepthCurve {
  const a = Math.max(0, Math.min(100, amountPct)) / 100;
  if (a <= 0.001) {
    return { gradientCmPer100m: 0, baseBoostCm: -100, halfCoverCm: 16, maxAlpha: 0 };
  }
  // At 25% (Dusting): ~7.5 cm/100m, thinner patchy cover.
  // At 55% (Winter): ~15 cm/100m, crisp continuous alpine cover above snowline.
  // At 85–100% (Deep): ~25–30 cm/100m + heavy base loading filling high gullies & ledges.
  return {
    gradientCmPer100m: 3 + a * 27,
    baseBoostCm: -10 + a * 32,
    halfCoverCm: 14 - a * 6,
    maxAlpha: Math.min(0.96, 0.84 + a * 0.12),
  };
}

/** Physical snowline offsets (metres) corresponding to UI slider percentages. */
export function snowPhysicsWeights(state: EstimatedSnowState): {
  solarOffsetM: number;
  curvOffsetM: number;
  windOffsetM: number;
} {
  return {
    // 40% -> 180 m N-S offset; 80% (Spring) -> 360 m; 100% -> 450 m (literature: 150–450 m)
    solarOffsetM: (Math.max(0, Math.min(100, state.solarMeltPct)) / 100) * 450,
    // 50% -> 160 m gully retention / ridge scour; 100% -> 320 m
    curvOffsetM: (Math.max(0, Math.min(100, state.gullyFillPct)) / 100) * 320,
    // Fixed moderate Winstral Sx loading (~110 m effective shift when enabled)
    windOffsetM: state.windDir === 'off' ? 0 : 110,
  };
}

export interface SolarSample {
  /** Unit vector toward sun in map-local frame: +x east, +y south, +z up. */
  dx: number;
  dy: number;
  dz: number;
  /** Afternoon-biased thermal weight (sums to 1). */
  weight: number;
}

const RAD = Math.PI / 180;
const SOLAR_HOURS = [-4, -2, 0, 2, 3.5] as const;
const SOLAR_WEIGHTS = [0.14, 0.2, 0.24, 0.24, 0.18] as const;

/**
 * Five representative daylight sun vectors for a given latitude and day of year (1–365).
 * Automatically handles Northern & Southern Hemispheres (south-facing slopes receive more sun in NH,
 * north-facing slopes in SH) and applies afternoon-biased thermal weights (SW melt > SE melt in NH).
 */
export function solarArcVectors(latDeg: number, dayOfYear = 80): SolarSample[] {
  const lat = Math.max(-80, Math.min(80, latDeg)) * RAD;
  // Approximate solar declination in radians (day 80 ≈ March equinox, day 15 ≈ mid-Jan, day 110 ≈ late April)
  const decl = 23.44 * RAD * Math.sin((2 * Math.PI * (dayOfYear - 81)) / 365);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinDecl = Math.sin(decl);
  const cosDecl = Math.cos(decl);

  return SOLAR_HOURS.map((hourOffset, idx) => {
    const H = hourOffset * 15 * RAD; // hour angle: negative morning (east), positive afternoon (west)
    const sinAlt = Math.max(0.06, sinLat * sinDecl + cosLat * cosDecl * Math.cos(H));
    const cosAlt = Math.sqrt(Math.max(1e-6, 1 - sinAlt * sinAlt));
    // Standard horizontal sun components:
    // East component: -cos(decl) * sin(H)
    // North component: (sin(decl) * cos(lat) - cos(decl) * sin(lat) * cos(H))
    // Map coordinates use +x = east, +y = south (= -north), +z = up.
    const rawEast = -cosDecl * Math.sin(H);
    const rawSouth = -(sinDecl * cosLat - cosDecl * sinLat * Math.cos(H));
    const horizLen = Math.hypot(rawEast, rawSouth) || 1;
    const dx = (rawEast / horizLen) * cosAlt;
    const dy = (rawSouth / horizLen) * cosAlt;
    return { dx, dy, dz: sinAlt, weight: SOLAR_WEIGHTS[idx] };
  });
}

/** Day of year (1–365) from a Date, defaulting to spring-equinox melt season if unspecified. */
export function dayOfYearOf(date: Date = new Date()): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const current = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.max(1, Math.min(365, Math.floor((current - start) / 86400_000)));
}

export interface TerrainPointSample {
  elevationM: number;
  /** Effective slope angle in degrees (0–90). */
  slopeDeg: number;
  /** Multi-scale TPI concavity in [-1, 1] (+ = gully/bowl, - = ridge/rib). */
  concavity: number;
  /** Solar insolation melt anomaly in [-1, 1] (+ = sun-exposed, - = shaded). */
  solarAnomaly: number;
  /** Winstral upwind shelter in [-1, 1] (+ = leeward drift, - = windward scour). */
  windShelter: number;
  /** Optional live model prior at this point. */
  priorDepthCm?: number | null;
  priorElevationM?: number | null;
  /** True for coarse NWP priors needing elevation downscaling; false for high-res observed rasters (SLF 250 m / SNOWGRID 1 km). */
  priorUseEleDownscale?: boolean;
  /** Snow depth lapse rate (cm per 100 m) for live prior downscaling & snowline shifts. */
  priorLapseCmPer100m?: number;
}

export interface SnowEvaluation {
  depthCm: number;
  /** Visual fractional snow cover [0, 1] before global layer opacity. */
  coverage: number;
  /** Slope retention factor [0, 1] after Bernhardt & Schulz / Gruber cliff shedding. */
  retention: number;
  /** Local effective snowline elevation in metres. */
  effectiveSnowlineM: number;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Pure CPU mirror of the GPU Pass-2 snow physics equation.
 * Used for automated unit tests and right-click context menu snow depth readouts.
 */
export function evaluateSnowCover(sample: TerrainPointSample, state: EstimatedSnowState): SnowEvaluation {
  const { solarOffsetM, curvOffsetM, windOffsetM } = snowPhysicsWeights(state);
  const topoShiftM = solarOffsetM * sample.solarAnomaly - curvOffsetM * sample.concavity - windOffsetM * sample.windShelter;

  let potentialDepthCm = 0;
  let effectiveSnowlineM = state.snowlineM + topoShiftM;
  let halfCoverCm = 16;
  let maxAlpha = 0.93;

  const hasPrior =
    state.mode === 'live' &&
    sample.priorDepthCm !== undefined &&
    sample.priorDepthCm !== null &&
    Number.isFinite(sample.priorDepthCm);

  if (hasPrior) {
    const useEle = sample.priorUseEleDownscale ?? true;
    const priorEle = sample.priorElevationM ?? sample.elevationM;
    const gradient = sample.priorLapseCmPer100m ?? (useEle ? 10 : 7);
    const adjFactor = Math.max(0, 1 + state.liveAdjustPct / 100);
    const eleDeltaM = useEle ? sample.elevationM - priorEle : 0;
    const topoWeight = useEle ? 1 : smoothstep(0.5, 12, sample.priorDepthCm!) * 0.45;
    const downscaled =
      sample.priorDepthCm! * adjFactor +
      gradient * ((eleDeltaM - state.liveSnowlineShiftM - topoShiftM * topoWeight) / 100);
    potentialDepthCm = downscaled;
    effectiveSnowlineM =
      (useEle ? priorEle : sample.elevationM) +
      state.liveSnowlineShiftM +
      topoShiftM * topoWeight -
      (sample.priorDepthCm! * adjFactor * 100) / gradient;
    halfCoverCm = 10;
    maxAlpha = 0.94;
  } else {
    const curve = snowAmountToCurve(state.mode === 'live' ? Math.max(0, Math.min(100, 55 + state.liveAdjustPct * 0.5)) : state.amount);
    const baseLine = state.mode === 'live' ? state.snowlineM + state.liveSnowlineShiftM : state.snowlineM;
    effectiveSnowlineM = baseLine + topoShiftM;
    potentialDepthCm = curve.baseBoostCm + curve.gradientCmPer100m * ((sample.elevationM - effectiveSnowlineM) / 100);
    halfCoverCm = curve.halfCoverCm;
    maxAlpha = curve.maxAlpha;
  }

  // Bernhardt & Schulz / Gruber cliff shedding: concave couloirs hold snow up to +7° steeper;
  // convex rock ribs shed snow -7° earlier; deep fresh snowpack anchors ~3° steeper.
  const depthSlopeBonus = Math.min(4, Math.max(0, potentialDepthCm / 80));
  const critSlope = state.cliffAngleDeg + 7 * sample.concavity + depthSlopeBonus;
  const retention = 1 - smoothstep(critSlope - 7, critSlope + 6, sample.slopeDeg);

  // Micro-ledge retention on very steep rough faces (>55°) when deep snow is present (Sommer et al. 2015)
  const microLedge = sample.concavity > 0.15 ? 0.12 * sample.concavity * smoothstep(30, 120, potentialDepthCm) : 0;
  const effectiveRetention = Math.min(1, retention + microLedge * (1 - retention));

  const depthCm = Math.max(0, potentialDepthCm) * effectiveRetention;
  let coverage = 0;
  if (depthCm > 1.5 && maxAlpha > 0) {
    const edge = smoothstep(1.5, Math.max(6.5, halfCoverCm * 1.15), depthCm);
    const rich = 1 - Math.exp(-Math.pow(depthCm / Math.max(3.5, halfCoverCm * 0.75), 1.65));
    coverage = maxAlpha * (edge * 0.65 + rich * 0.35);
  }

  return { depthCm, coverage, retention: effectiveRetention, effectiveSnowlineM };
}
