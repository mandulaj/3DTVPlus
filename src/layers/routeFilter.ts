// Filtering routes on the map by difficulty and by height gain.

/** Grade scales, easiest first. A grade may carry "+" or "-" (WS+, T4-). */
export const SCALES = {
  hiking: ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'],
  alpine: ['L', 'WS', 'ZS', 'S', 'SS', 'AS', 'EX'], // SAC mountaineering and ski touring
  snowshoe: ['WT1', 'WT2', 'WT3', 'WT4', 'WT5', 'WT6'],
  ferrata: ['K1', 'K2', 'K3', 'K4', 'K5', 'K6'],
  french: ['F', 'PD', 'AD', 'D', 'TD', 'ED'], // Camptocamp's overall grade
} as const;
export type Scale = keyof typeof SCALES;

export interface RouteFilter {
  /** Index into the scale of the easiest and hardest grade wanted; null = no limit. */
  gradeMin: number | null;
  gradeMax: number | null;
  /** Metres of ascent. */
  upMin: number | null;
  upMax: number | null;
}

export const NO_FILTER: RouteFilter = { gradeMin: null, gradeMax: null, upMin: null, upMax: null };
export const filtersGrade = (f: RouteFilter) => f.gradeMin !== null || f.gradeMax !== null;
export const filtersClimb = (f: RouteFilter) => f.upMin !== null || f.upMax !== null;
export const isActive = (f: RouteFilter | undefined): f is RouteFilter => !!f && (filtersGrade(f) || filtersClimb(f));

/**
 * Where a grade sits on its scale: the grade's index, a third higher or lower for "+" and "-"
 * ("WS+" lies between WS and ZS). A span such as "K3-4" counts as its easier end. Null if the
 * text is not a grade of this scale.
 */
export function gradeRank(scale: Scale, text: string | null | undefined): number | null {
  if (!text) return null;
  const grade = text.trim().toUpperCase();
  // Longest name first: "WS" before "S", "SS" before "S".
  const names = [...SCALES[scale]].map((name, index) => ({ name, index })).sort((a, b) => b.name.length - a.name.length);
  const hit = names.find(({ name }) => grade.startsWith(name));
  if (!hit) return null;
  const rest = grade.slice(hit.name.length);
  return hit.index + (rest === '+' ? 1 / 3 : rest === '-' ? -1 / 3 : 0);
}

/**
 * Whether a route is shown. `rank` and `up` are null when the route has no such value (then a
 * limit on it hides the route) and undefined while the value is still being looked up (shown
 * for now).
 */
export function passes(filter: RouteFilter, rank: number | null | undefined, up: number | null | undefined): boolean {
  if (filtersGrade(filter) && rank !== undefined) {
    if (rank === null) return false;
    // "+" and "-" belong to their grade: WS+ passes "up to WS".
    if (filter.gradeMin !== null && rank < filter.gradeMin - 0.4) return false;
    if (filter.gradeMax !== null && rank > filter.gradeMax + 0.4) return false;
  }
  if (filtersClimb(filter) && up !== undefined) {
    if (up === null) return false;
    if (filter.upMin !== null && up < filter.upMin) return false;
    if (filter.upMax !== null && up > filter.upMax) return false;
  }
  return true;
}

/** "1~3~500~" (grade from, grade to, ascent from, ascent to; empty = no limit) for the page address. */
export function encodeFilter(f: RouteFilter): string {
  return [f.gradeMin, f.gradeMax, f.upMin, f.upMax].map((v) => (v === null ? '' : String(v))).join('~');
}

export function decodeFilter(text: string): RouteFilter {
  const [gradeMin, gradeMax, upMin, upMax] = text.split('~').map((part) => (part === '' || part === undefined || !Number.isFinite(Number(part)) ? null : Number(part)));
  return { gradeMin: gradeMin ?? null, gradeMax: gradeMax ?? null, upMin: upMin ?? null, upMax: upMax ?? null };
}

/** How the lines of one kind of route are coloured. */
export type RouteColourMode = 'default' | 'difficulty' | 'elevation' | 'ascent';
export type SacColourMode = RouteColourMode;

export const DIFFICULTY_PALETTE = ['#2563eb', '#16a34a', '#eab308', '#f97316', '#dc2626', '#7f1d1d'] as const;

/** Colour a route grade on a 6-step ramp (blue → green → yellow → orange → red → deep red), or null if unrated. */
export function difficultyColour(scale: Scale, text: string | null | undefined): string | null {
  return rankColour(scale, gradeRank(scale, text));
}

/** The same ramp for a grade already turned into its rank on the scale. */
export function rankColour(scale: Scale, rank: number | null | undefined): string | null {
  if (rank === null || rank === undefined || !Number.isFinite(rank)) return null;
  if (scale === 'alpine') {
    if (rank < 0.5) return DIFFICULTY_PALETTE[0]; // L
    if (rank < 1.2) return DIFFICULTY_PALETTE[1]; // WS-, WS
    if (rank < 1.85) return DIFFICULTY_PALETTE[2]; // WS+, ZS-
    if (rank < 2.5) return DIFFICULTY_PALETTE[3]; // ZS, ZS+
    if (rank < 3.5) return DIFFICULTY_PALETTE[4]; // S-, S, S+
    return DIFFICULTY_PALETTE[5]; // SS, AS, EX
  }
  const idx = Math.max(0, Math.min(DIFFICULTY_PALETTE.length - 1, Math.round(rank)));
  return DIFFICULTY_PALETTE[idx];
}

export const ELEVATION_STEPS: [upTo: number, color: string, label: string][] = [
  [1500, '#3b82f6', '<1500 m'],
  [2000, '#10b981', '1500–2000 m'],
  [2500, '#eab308', '2000–2500 m'],
  [3000, '#f97316', '2500–3000 m'],
  [3500, '#ef4444', '3000–3500 m'],
  [Infinity, '#7c3aed', '>3500 m'],
];

export const ASCENT_STEPS: [upTo: number, color: string, label: string][] = [
  [500, '#2563eb', '<500 m'],
  [900, '#16a34a', '500–900 m'],
  [1300, '#eab308', '900–1300 m'],
  [1700, '#f97316', '1300–1700 m'],
  [Infinity, '#dc2626', '>1700 m'],
];

export function elevationColour(metres: number | null | undefined): string | null {
  if (metres == null || !Number.isFinite(metres)) return null;
  return ELEVATION_STEPS.find(([upTo]) => metres < upTo)![1];
}

export function ascentColour(metres: number | null | undefined): string | null {
  if (metres == null || !Number.isFinite(metres)) return null;
  return ASCENT_STEPS.find(([upTo]) => metres < upTo)![1];
}

export function difficultyLegendEntries(scale: Scale): { color: string; label: string }[] {
  if (scale === 'alpine') {
    return [
      { color: DIFFICULTY_PALETTE[0], label: 'L' },
      { color: DIFFICULTY_PALETTE[1], label: 'WS' },
      { color: DIFFICULTY_PALETTE[2], label: 'WS+ / ZS−' },
      { color: DIFFICULTY_PALETTE[3], label: 'ZS' },
      { color: DIFFICULTY_PALETTE[4], label: 'S' },
      { color: DIFFICULTY_PALETTE[5], label: 'SS+' },
    ];
  }
  return SCALES[scale].slice(0, DIFFICULTY_PALETTE.length).map((label, i) => ({ color: DIFFICULTY_PALETTE[i], label }));
}
