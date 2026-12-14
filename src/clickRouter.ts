// One click on the map, one answer. Many layers listen for clicks and all write to the same popup;
// without an arbiter the last (or slowest) one wins. Here each layer *offers* to handle a click with
// a rank; after all listeners for that click have run, only the best offer is carried out. An offer
// that turns out to have nothing to show (a lookup that finds no route) passes the click on.
//
// The same idea for the Escape key: the steps registered here are tried in order and the first one
// that does something ends it, so one press closes one thing.
import { isTyping } from './interaction';

/** Lower runs first. Within a rank, the earlier offer wins. */
export const RANK = {
  /** Editing tools: a click on the route being edited. */
  tool: 0,
  /** Pins and other point symbols. */
  pin: 1,
  /** Name labels (peaks): under the pins drawn over them, such as condition reports. */
  label: 1.5,
  /** Vector route lines; live ones before stored copies of the same routes. */
  liveLine: 2,
  line: 2.1,
  /** Map pictures that must be asked what lies under the click. */
  lookup: 3,
  /** Areas covering much of the map: airspace, bulletin regions. */
  area: 4,
  wideArea: 4.1,
} as const;

interface Offer {
  rank: number;
  order: number;
  /** `pass` hands the click to the next offer (nothing to show here after all). */
  run: (pass: () => void) => void;
}

const pending = new Map<object, Offer[]>();
let counter = 0;
let generation = 0;

/**
 * Offer to handle a map click. `event` is the MapLibre event (its `originalEvent` identifies the
 * click across listeners).
 */
export function offer(event: { originalEvent?: unknown }, rank: number, run: (pass: () => void) => void): void {
  const key = (event.originalEvent as object | undefined) ?? event;
  const offers = pending.get(key);
  if (offers) {
    offers.push({ rank, order: counter++, run });
    return;
  }
  pending.set(key, [{ rank, order: counter++, run }]);
  queueMicrotask(() => {
    const all = (pending.get(key) ?? []).sort((a, b) => a.rank - b.rank || a.order - b.order);
    pending.delete(key);
    generation++;
    const next = (i: number): void => {
      const chosen = all[i];
      if (!chosen) return;
      let passed = false;
      chosen.run(() => {
        if (passed) return;
        passed = true;
        next(i + 1);
      });
    };
    next(0);
  });
}

/**
 * For answers that arrive later (a fetch): take a ticket when the click is handled, and before
 * showing the answer check that no other click (or popup owner) has come since.
 */
export function ticket(): () => boolean {
  const mine = generation;
  return () => mine === generation;
}

/** Something else took over the popup (right-click menu, a marker's own click): late answers are void. */
export function supersede(): void {
  generation++;
}

// ── Escape ──

const steps: { order: number; act: () => boolean }[] = [];

/** Order of the things one Escape press may close; the first that acts is the only one. */
export const ESC = { bubble: 0, tool: 1, drawing: 2, card: 3, selection: 4, popup: 5 } as const;

/** `act` returns whether it did something. */
export function onEscape(order: number, act: () => boolean): void {
  steps.push({ order, act });
  steps.sort((a, b) => a.order - b.order);
}

/** Runs the steps; exported for tests. */
export function escape(): boolean {
  return steps.some((step) => step.act());
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || isTyping(event.target)) return;
    if (escape()) event.preventDefault();
  });
}
