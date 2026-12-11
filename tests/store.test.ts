import { beforeEach, describe, expect, it } from 'vitest';
import { idbGet, idbPut } from '../src/storage';
import { idbGetMigrated, KEYS, LEGACY_KEYS, readJson, readText, writeJson, writeText } from '../src/util/store';

describe('readJson / writeJson', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips values and falls back when missing or damaged', () => {
    expect(readJson(KEYS.panel, { open: {} })).toEqual({ open: {} });
    expect(writeJson(KEYS.panel, { collapsed: true })).toBe(true);
    expect(readJson(KEYS.panel, {})).toEqual({ collapsed: true });
    localStorage.setItem(KEYS.panel, '{not json');
    expect(readJson(KEYS.panel, 'fallback')).toBe('fallback');
    localStorage.setItem(KEYS.panel, 'null');
    expect(readJson(KEYS.panel, 7)).toBe(7);
  });

  it('removes text keys for empty values', () => {
    writeText(KEYS.corsProxy, 'https://proxy.example/');
    expect(readText(KEYS.corsProxy)).toBe('https://proxy.example/');
    writeText(KEYS.corsProxy, '');
    expect(localStorage.getItem(KEYS.corsProxy)).toBeNull();
  });

  it('keeps every key under the app prefix', () => {
    for (const key of Object.values(KEYS)) expect(key.startsWith('terrain-viewer.')).toBe(true);
  });
});

describe('idbGetMigrated', () => {
  it('moves the planner draft from its old key once', async () => {
    const draft = { name: 'Old route', coords: [[8, 46], [8.01, 46.01]] };
    await idbPut('kv', LEGACY_KEYS.plannerDraft, draft);
    expect(await idbGetMigrated(KEYS.plannerDraft, LEGACY_KEYS.plannerDraft)).toEqual(draft);
    expect(await idbGet('kv', LEGACY_KEYS.plannerDraft)).toBeUndefined();
    expect(await idbGet('kv', KEYS.plannerDraft)).toEqual(draft);
    expect(await idbGetMigrated('terrain-viewer.nothing', 'nothing')).toBeUndefined();
  });
});
