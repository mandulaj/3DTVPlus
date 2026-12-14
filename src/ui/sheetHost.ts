// On a phone the cards along the bottom (weather, cross-section, cloud slice, planner, the layer
// sheet) would pile up on each other: there one is shown at a time. Opening one closes the cards
// and folds the layer sheet; the planner is only hidden, since closing it would drop the route,
// and comes back when the card over it closes. The phone's back gesture closes the top one: a
// history entry is pushed while something is open (only ever one).
// On a wide screen this only keeps track; nothing is closed and history is left alone.
import { escape } from '../clickRouter';
import { isPhone, onViewportModeChange } from './viewportMode';

export interface Sheet {
  /** Closes it (or folds it away); it then reports `sheetClosed`. */
  close(): void;
  /** Hidden and shown again instead of closed. */
  cover?(covered: boolean): void;
  /** The back gesture with this one on top; false when it does nothing. Default: close(). */
  back?(): boolean;
}

const sheets = new Map<string, Sheet>();
/** Open sheets, the last on top. */
let open: string[] = [];
const covered = new Set<string>();
let opening = false;

export function registerSheet(id: string, sheet: Sheet): void {
  sheets.set(id, sheet);
}

export function sheetOpened(id: string): void {
  open = open.filter((o) => o !== id);
  if (covered.delete(id)) sheets.get(id)?.cover?.(false);
  if (isPhone()) {
    opening = true;
    for (const other of [...open]) {
      const sheet = sheets.get(other);
      if (!sheet) continue;
      if (sheet.cover) {
        if (!covered.has(other)) {
          covered.add(other);
          sheet.cover(true);
        }
      } else {
        sheet.close();
        open = open.filter((o) => o !== other); // in case it did not say so
      }
    }
    opening = false;
  }
  open.push(id);
  if (isPhone()) pushEntry();
}

export function sheetClosed(id: string): void {
  if (!open.includes(id)) return;
  open = open.filter((o) => o !== id);
  if (covered.delete(id)) sheets.get(id)?.cover?.(false);
  // The one underneath comes back (not while making room for another).
  if (opening) return;
  const top = open.at(-1);
  if (top && covered.delete(top)) sheets.get(top)?.cover?.(false);
  if (!open.length) dropEntry();
}

/** Exported for tests. */
export function openSheets(): string[] {
  return [...open];
}

// ── Back gesture ──

let pushed = false;
/** Our own history.back() is on its way: its popstate is not a gesture. */
let selfPop = false;
/** The newest address: MapLibre and writeHash keep replacing it while the entry is up. */
let latest = '';
let replace: History['replaceState'] | null = null;
let quietHash = false;

function hookHistory(): void {
  if (replace) return;
  replace = history.replaceState.bind(history);
  const original = replace;
  history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => {
    original(data, unused, url);
    latest = location.href;
  };
  window.addEventListener('popstate', onPop);
  // The entry below carries an older map position: going back must not move the map there.
  window.addEventListener(
    'hashchange',
    (event) => {
      if (!quietHash) return;
      quietHash = false;
      event.stopImmediatePropagation();
    },
    true,
  );
}

function pushEntry(): void {
  if (pushed) return;
  hookHistory();
  history.pushState({ sheet: true }, '');
  latest = location.href;
  pushed = true;
}

function dropEntry(): void {
  if (!pushed) return;
  pushed = false;
  selfPop = true;
  history.back();
}

/** The address as it was just before going back. */
function restore(): void {
  if (!replace || !latest || location.href === latest) return;
  quietHash = true;
  window.setTimeout(() => (quietHash = false), 200);
  replace(history.state, '', latest);
}

function onPop(): void {
  if (selfPop) {
    selfPop = false;
    restore();
    return;
  }
  if (!pushed) return;
  pushed = false;
  restore();
  if (back() && open.length && isPhone()) pushEntry();
}

/** One step back: what Escape would close first, else the top sheet. */
function back(): boolean {
  if (escape()) return true;
  const top = open.at(-1);
  const sheet = top ? sheets.get(top) : undefined;
  if (!sheet) return false;
  if (sheet.back) return sheet.back();
  sheet.close();
  return true;
}

if (typeof window !== 'undefined') {
  // Back on a wide screen: everything shows again.
  onViewportModeChange(() => {
    if (isPhone()) return;
    for (const id of covered) sheets.get(id)?.cover?.(false);
    covered.clear();
  });
}
