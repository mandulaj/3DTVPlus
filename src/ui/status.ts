// A small line on the map itself for "working on it" and "zoom in to see …" messages: the layers'
// short state notes are shown here (not in the panel, which is closed on phones and usually folded),
// so a layer that needs a closer zoom does not just look broken.

interface Entry {
  text: string;
  busy: boolean;
  timer?: number;
  shown: boolean;
}

const entries = new Map<string, Entry>();
/** Notes tapped away: each stays hidden until its text changes or it is cleared and comes back. */
const dismissed = new Map<string, string>();
let element: HTMLElement | null = null;

/** A tap or click on the line hides the standing notes in it (work in progress stays). */
function dismiss(): void {
  let changed = false;
  for (const [key, entry] of entries) {
    if (entry.busy) continue;
    dismissed.set(key, entry.text);
    entries.delete(key);
    changed = true;
  }
  if (changed) render();
}
/** Work shorter than this is not announced: it would only flicker. */
const BUSY_DELAY = 400;

function render(): void {
  if (typeof document === 'undefined') return;
  if (!element) {
    element = document.createElement('div');
    element.id = 'status';
    element.setAttribute('role', 'status');
    element.setAttribute('aria-live', 'polite');
    element.title = 'Tap to dismiss';
    element.addEventListener('click', dismiss);
    document.body.append(element);
  }
  const shown = [...entries.values()].filter((entry) => entry.shown);
  element.hidden = !shown.length;
  element.classList.toggle('busy', shown.some((entry) => entry.busy));
  // Work in progress first; at most three lines.
  const lines = [...shown.filter((entry) => entry.busy), ...shown.filter((entry) => !entry.busy)].slice(0, 3);
  element.replaceChildren(
    ...lines.map((entry) => {
      const line = document.createElement('div');
      line.textContent = entry.text;
      if (entry.busy) line.className = 'working';
      return line;
    }),
  );
}

function set(key: string, text: string | null, busy: boolean): void {
  const old = entries.get(key);
  if (!text) {
    dismissed.delete(key);
    if (!old) return;
    clearTimeout(old.timer);
    entries.delete(key);
    if (old.shown) render();
    return;
  }
  if (old && old.text === text && old.busy === busy) return;
  if (!busy && dismissed.get(key) === text) return; // tapped away: not again until it changes
  dismissed.delete(key);
  clearTimeout(old?.timer);
  const entry: Entry = { text, busy, shown: old?.shown ?? !busy };
  entries.set(key, entry);
  if (!entry.shown) {
    entry.timer = setTimeout(() => {
      entry.shown = true;
      render();
    }, BUSY_DELAY) as unknown as number;
  } else render();
}

export const status = {
  /** Something is being computed or loaded (`null`: finished). */
  busy: (key: string, text: string | null): void => set(key, text, true),
  /** A standing note, such as "Zoom in to see huts" (`null`: no longer applies). */
  hint: (key: string, text: string | null): void => set(key, text, false),
  /** Shows `text` while the promise is pending. */
  async track<T>(key: string, text: string, work: Promise<T>): Promise<T> {
    set(key, text, true);
    try {
      return await work;
    } finally {
      set(key, null, true);
    }
  },
  /** What is shown right now (for tests). */
  lines: (): string[] => [...entries.values()].filter((entry) => entry.shown).map((entry) => entry.text),
  /** Hides the standing notes, as a tap on the line does. */
  dismiss,
};
