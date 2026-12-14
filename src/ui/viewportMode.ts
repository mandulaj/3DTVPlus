// Phone or not, finger or mouse: read live, since a phone turns and a window is resized. The body
// carries `phone` and `coarse` classes so the style sheet and the code agree on the same widths.

export const PHONE_QUERY = '(max-width: 700px)';
const COARSE_QUERY = '(pointer: coarse)';

const listeners: (() => void)[] = [];
let phoneMq: MediaQueryList | null = null;
let coarseMq: MediaQueryList | null = null;

function media(): void {
  if (phoneMq || typeof window === 'undefined' || !window.matchMedia) return;
  phoneMq = window.matchMedia(PHONE_QUERY);
  coarseMq = window.matchMedia(COARSE_QUERY);
  const changed = () => {
    apply();
    for (const cb of listeners) cb();
  };
  phoneMq.addEventListener?.('change', changed);
  coarseMq.addEventListener?.('change', changed);
  apply();
}

function apply(): void {
  document.body?.classList.toggle('phone', isPhone());
  document.body?.classList.toggle('coarse', isCoarse());
}

/** At most 700px wide: the phone layout. */
export function isPhone(): boolean {
  media();
  return phoneMq?.matches ?? false;
}

/** A finger is the main pointer. */
export function isCoarse(): boolean {
  media();
  return coarseMq?.matches ?? false;
}

/** Called after the phone or the finger state changes. */
export function onViewportModeChange(cb: () => void): void {
  media();
  listeners.push(cb);
}

/** Sets the body classes now (call once the body exists). */
export function initViewportMode(): void {
  media();
  apply();
}
