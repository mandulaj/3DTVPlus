import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SNOW_STATE,
  evaluateSnowCover,
  matchingSnowPreset,
  resolveWindDeg,
  SNOW_PRESETS,
  solarArcVectors,
  type EstimatedSnowState,
  type TerrainPointSample,
} from '../src/snow/snowModel';

const basePoint: TerrainPointSample = {
  elevationM: 2200,
  slopeDeg: 25,
  concavity: 0,
  solarAnomaly: 0,
  windShelter: 0,
};

describe('snowModel physics', () => {
  it('increases snow depth and coverage monotonically with snow amount and elevation', () => {
    const lowAmt = evaluateSnowCover(basePoint, { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, amount: 20, snowlineM: 1600 });
    const highAmt = evaluateSnowCover(basePoint, { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, amount: 85, snowlineM: 1600 });
    expect(highAmt.depthCm).toBeGreaterThan(lowAmt.depthCm);
    expect(highAmt.coverage).toBeGreaterThan(lowAmt.coverage);

    const lowEle = evaluateSnowCover({ ...basePoint, elevationM: 1200 }, { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, snowlineM: 1600 });
    const highEle = evaluateSnowCover({ ...basePoint, elevationM: 2600 }, { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, snowlineM: 1600 });
    expect(lowEle.coverage).toBeLessThan(0.1);
    expect(highEle.coverage).toBeGreaterThan(0.8);
  });

  it('sheds snow on steep cliffs while retaining cover on moderate slopes (Bernhardt & Schulz / Gruber)', () => {
    const state: EstimatedSnowState = { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, amount: 65, snowlineM: 1500, cliffAngleDeg: 50 };
    const gentle = evaluateSnowCover({ ...basePoint, slopeDeg: 25 }, state);
    const steep = evaluateSnowCover({ ...basePoint, slopeDeg: 48 }, state);
    const cliff = evaluateSnowCover({ ...basePoint, slopeDeg: 64 }, state);

    expect(gentle.retention).toBe(1);
    expect(steep.retention).toBeGreaterThan(0.2);
    expect(steep.retention).toBeLessThan(0.95);
    expect(cliff.retention).toBeLessThan(0.05);
    expect(cliff.coverage).toBeLessThan(0.05);
  });

  it('fills concave gullies and scours convex ridges', () => {
    const state: EstimatedSnowState = { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, amount: 50, snowlineM: 2100, gullyFillPct: 70 };
    const gully = evaluateSnowCover({ ...basePoint, elevationM: 2050, concavity: 0.7 }, state);
    const flat = evaluateSnowCover({ ...basePoint, elevationM: 2050, concavity: 0 }, state);
    const ridge = evaluateSnowCover({ ...basePoint, elevationM: 2050, concavity: -0.7 }, state);

    expect(gully.depthCm).toBeGreaterThan(flat.depthCm);
    expect(flat.depthCm).toBeGreaterThanOrEqual(ridge.depthCm);
    expect(gully.effectiveSnowlineM).toBeLessThan(ridge.effectiveSnowlineM);
  });

  it('melts sun-exposed slopes faster than shaded aspects', () => {
    const state: EstimatedSnowState = { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, amount: 50, snowlineM: 2000, solarMeltPct: 80 };
    const shaded = evaluateSnowCover({ ...basePoint, elevationM: 2050, solarAnomaly: -0.6 }, state);
    const sunny = evaluateSnowCover({ ...basePoint, elevationM: 2050, solarAnomaly: 0.6 }, state);

    expect(shaded.depthCm).toBeGreaterThan(sunny.depthCm);
    expect(sunny.effectiveSnowlineM - shaded.effectiveSnowlineM).toBeGreaterThan(250);
  });

  it('applies Winstral wind drift when wind direction is enabled', () => {
    const state: EstimatedSnowState = { ...DEFAULT_SNOW_STATE, mode: 'manual', enabled: true, amount: 55, snowlineM: 1800, windDir: 'NW' };
    const lee = evaluateSnowCover({ ...basePoint, elevationM: 1850, windShelter: 0.8 }, state);
    const windward = evaluateSnowCover({ ...basePoint, elevationM: 1850, windShelter: -0.8 }, state);
    expect(lee.depthCm).toBeGreaterThan(windward.depthCm);
    expect(resolveWindDeg('NW', null)).toBe(315);
    expect(resolveWindDeg('auto', 240)).toBe(240);
    expect(resolveWindDeg('off', 240)).toBeNull();
  });

  it('downscales live model priors across DEM elevation differences and responds to live bias controls', () => {
    const state: EstimatedSnowState = {
      ...DEFAULT_SNOW_STATE,
      enabled: true,
      mode: 'live',
      liveAdjustPct: 0,
      liveSnowlineShiftM: 0,
    };
    const atModelEle = evaluateSnowCover({ ...basePoint, elevationM: 2000, priorDepthCm: 80, priorElevationM: 2000 }, state);
    const higherSummit = evaluateSnowCover({ ...basePoint, elevationM: 2600, priorDepthCm: 80, priorElevationM: 2000 }, state);
    const boosted = evaluateSnowCover(
      { ...basePoint, elevationM: 2000, priorDepthCm: 80, priorElevationM: 2000 },
      { ...state, liveAdjustPct: 50 },
    );

    expect(higherSummit.depthCm).toBeGreaterThan(atModelEle.depthCm);
    expect(boosted.depthCm).toBeGreaterThan(atModelEle.depthCm);
  });

  it('preserves high-resolution observed valley snow (SLF 250 m / SNOWGRID 1 km) and keeps 0 cm valleys bare', () => {
    const state: EstimatedSnowState = {
      ...DEFAULT_SNOW_STATE,
      enabled: true,
      mode: 'live',
      liveAdjustPct: 0,
      liveSnowlineShiftM: 0,
    };
    const valleySnow = evaluateSnowCover(
      {
        ...basePoint,
        elevationM: 1400,
        solarAnomaly: 0.4,
        priorDepthCm: 45,
        priorElevationM: null,
        priorUseEleDownscale: false,
        priorLapseCmPer100m: 7,
      },
      state,
    );
    const bareValley = evaluateSnowCover(
      {
        ...basePoint,
        elevationM: 780,
        concavity: 0.6,
        solarAnomaly: -0.6,
        priorDepthCm: 0,
        priorElevationM: null,
        priorUseEleDownscale: false,
        priorLapseCmPer100m: 7,
      },
      state,
    );
    expect(valleySnow.depthCm).toBeGreaterThan(35);
    expect(valleySnow.coverage).toBeGreaterThan(0.85);
    expect(bareValley.depthCm).toBe(0);
    expect(bareValley.coverage).toBe(0);
  });

  it('flips solar arc north-south direction between Northern and Southern Hemispheres', () => {
    const nhNoon = solarArcVectors(46.5, 80)[2]; // solar noon in Alps (+y = south)
    const shNoon = solarArcVectors(-45.0, 80)[2]; // solar noon in New Zealand
    expect(nhNoon.dy).toBeGreaterThan(0); // sun sits to the south in NH
    expect(shNoon.dy).toBeLessThan(0); // sun sits to the north in SH
  });

  it('matches built-in manual presets accurately', () => {
    const spring = SNOW_PRESETS.find((p) => p.id === 'spring')!;
    const state: EstimatedSnowState = {
      ...DEFAULT_SNOW_STATE,
      enabled: true,
      mode: 'manual',
      amount: spring.amount,
      snowlineM: spring.snowlineM,
      solarMeltPct: spring.solarMeltPct,
      cliffAngleDeg: spring.cliffAngleDeg,
    };
    expect(matchingSnowPreset(state)).toBe('spring');
    expect(matchingSnowPreset({ ...state, amount: spring.amount + 3 })).toBeNull();
  });
});
