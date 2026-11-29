import { describe, expect, it } from 'vitest';
import { ascentColour, decodeFilter, difficultyColour, DIFFICULTY_PALETTE, elevationColour, encodeFilter, gradeRank, isActive, NO_FILTER, passes } from '../src/layers/routeFilter';

describe('gradeRank', () => {
  it('orders grades with their plus and minus', () => {
    const order = ['L', 'WS-', 'WS', 'WS+', 'ZS-', 'ZS', 'S', 'SS', 'AS'].map((g) => gradeRank('alpine', g)!);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(gradeRank('alpine', 'SS')).toBe(4);
    expect(gradeRank('alpine', 'S+')).toBeCloseTo(3.33, 1);
  });
  it('reads the other scales', () => {
    expect(gradeRank('hiking', 'T4+')).toBeCloseTo(3.33, 1);
    expect(gradeRank('snowshoe', 'WT3-')).toBeCloseTo(1.67, 1);
    expect(gradeRank('ferrata', 'K3-4')).toBe(2);
    expect(gradeRank('french', 'PD+')).toBeCloseTo(1.33, 1);
    expect(gradeRank('french', 'TD-')).toBeCloseTo(3.67, 1);
  });
  it('knows what is not a grade', () => {
    expect(gradeRank('hiking', '6b+')).toBeNull();
    expect(gradeRank('alpine', null)).toBeNull();
  });
});

describe('passes', () => {
  const upToWs = { ...NO_FILTER, gradeMax: 1 };
  it('counts plus and minus to their grade', () => {
    expect(passes(upToWs, gradeRank('alpine', 'WS+'), 800)).toBe(true);
    expect(passes(upToWs, gradeRank('alpine', 'ZS-'), 800)).toBe(false);
    expect(passes({ ...NO_FILTER, gradeMin: 2 }, gradeRank('alpine', 'ZS-'), 800)).toBe(true);
    expect(passes({ ...NO_FILTER, gradeMin: 2 }, gradeRank('alpine', 'WS+'), 800)).toBe(false);
  });
  it('limits the ascent', () => {
    const climb = { ...NO_FILTER, upMin: 500, upMax: 1200 };
    expect(passes(climb, null, 900)).toBe(true);
    expect(passes(climb, null, 1500)).toBe(false);
    expect(passes(climb, null, 300)).toBe(false);
  });
  it('hides routes without the value, shows those still being looked up', () => {
    expect(passes(upToWs, null, 800)).toBe(false);
    expect(passes(upToWs, undefined, 800)).toBe(true);
    expect(passes({ ...NO_FILTER, upMax: 1000 }, 1, null)).toBe(false);
    expect(passes({ ...NO_FILTER, upMax: 1000 }, 1, undefined)).toBe(true);
    expect(passes(NO_FILTER, null, null)).toBe(true);
  });
});

describe('address form', () => {
  it('round-trips', () => {
    const f = { gradeMin: 1, gradeMax: 3, upMin: null, upMax: 1500 };
    expect(encodeFilter(f)).toBe('1~3~~1500');
    expect(decodeFilter('1~3~~1500')).toEqual(f);
    expect(isActive(decodeFilter('~~~'))).toBe(false);
  });
});

describe('route colouring scales', () => {
  it('colours alpine/ski grades from L (blue) to SS+ (deep red)', () => {
    expect(difficultyColour('alpine', 'L')).toBe(DIFFICULTY_PALETTE[0]);
    expect(difficultyColour('alpine', 'WS')).toBe(DIFFICULTY_PALETTE[1]);
    expect(difficultyColour('alpine', 'WS+')).toBe(DIFFICULTY_PALETTE[2]);
    expect(difficultyColour('alpine', 'ZS-')).toBe(DIFFICULTY_PALETTE[2]);
    expect(difficultyColour('alpine', 'ZS')).toBe(DIFFICULTY_PALETTE[3]);
    expect(difficultyColour('alpine', 'S')).toBe(DIFFICULTY_PALETTE[4]);
    expect(difficultyColour('alpine', 'SS')).toBe(DIFFICULTY_PALETTE[5]);
    expect(difficultyColour('alpine', 'EX')).toBe(DIFFICULTY_PALETTE[5]);
    expect(difficultyColour('alpine', null)).toBeNull();
  });

  it('colours 6-step scales (hiking, snowshoe, ferrata)', () => {
    expect(difficultyColour('hiking', 'T1')).toBe(DIFFICULTY_PALETTE[0]);
    expect(difficultyColour('hiking', 'T3')).toBe(DIFFICULTY_PALETTE[2]);
    expect(difficultyColour('hiking', 'T6')).toBe(DIFFICULTY_PALETTE[5]);
    expect(difficultyColour('snowshoe', 'WT4')).toBe(DIFFICULTY_PALETTE[3]);
    expect(difficultyColour('ferrata', 'K5')).toBe(DIFFICULTY_PALETTE[4]);
    expect(difficultyColour('hiking', '')).toBeNull();
  });

  it('colours elevation and ascent thresholds cleanly', () => {
    expect(elevationColour(1200)).toBe('#3b82f6');
    expect(elevationColour(2700)).toBe('#f97316');
    expect(elevationColour(3800)).toBe('#7c3aed');
    expect(elevationColour(null)).toBeNull();
    expect(ascentColour(350)).toBe('#2563eb');
    expect(ascentColour(1100)).toBe('#eab308');
    expect(ascentColour(2100)).toBe('#dc2626');
    expect(ascentColour(undefined)).toBeNull();
  });
});
