// Browser storage keys in one place, and localStorage access that never throws
// (private mode, blocked site data, quota): reads fall back, writes report failure.
import { idbDelete, idbGet, idbPut } from '../storage';

export const KEYS = {
  /** Legacy localStorage copy of saved tracks; now IndexedDB 'kv' under the same key. */
  tracks: 'terrain-viewer.tracks',
  lastView: 'terrain-viewer.lastView',
  unofficial: 'terrain-viewer.unofficial',
  corsProxy: 'terrain-viewer.corsProxy',
  /** + provider name. */
  apiKeyPrefix: 'terrain-viewer.apiKey.',
  sections: 'terrain-viewer.sections',
  helpSeen: 'terrain-viewer.helpSeen',
  /** '0': the frosted-glass look is off. */
  glass: 'terrain-viewer.glass',
  panel: 'terrain-viewer.panel',
  plannerSpeeds: 'terrain-viewer.planner.speeds',
  plannerPrefs: 'terrain-viewer.planner.prefs',
  /** IndexedDB 'kv': the route being drawn but not saved yet. */
  plannerDraft: 'terrain-viewer.planner-draft',
} as const;

/** Keys used by earlier versions, read once and dropped. */
export const LEGACY_KEYS = {
  plannerDraft: 'planner-draft',
} as const;

export function readText(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Stores `value`, or removes the key for null / ''. False if storage is unavailable. */
export function writeText(key: string, value: string | null): boolean {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Parsed JSON under `key`, or `fallback` if missing, damaged or unreadable. */
export function readJson<T>(key: string, fallback: T): T {
  const raw = readText(key);
  if (raw === null) return fallback;
  try {
    const value = JSON.parse(raw);
    return value === null || value === undefined ? fallback : (value as T);
  } catch {
    return fallback;
  }
}

export function writeJson(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Reads an IndexedDB 'kv' entry, moving it over from `legacy` the first time. */
export async function idbGetMigrated<T>(key: string, legacy: string): Promise<T | undefined> {
  const current = await idbGet<T>('kv', key);
  if (current !== undefined) return current;
  const old = await idbGet<T>('kv', legacy);
  if (old === undefined) return undefined;
  await idbPut('kv', key, old);
  await idbDelete('kv', legacy);
  return old;
}
