// "How do I …": every mouse, touch and keyboard control in one place. Opened with the ? key, the
// ? button among the map buttons, or from Settings. Several of these (the right-click menu, clicking
// a peak name) are not visible anywhere on the screen, so a first visit gets a one-line pointer.
import type * as maplibregl from 'maplibre-gl';
import { ESC, onEscape } from '../clickRouter';
import { isTyping } from '../interaction';
import { h, toast } from './dom';

const SEEN_KEY = 'terrain-viewer.helpSeen';

/** [what you do, what happens]; exported for the README-style listing in tests. */
export const HELP: { title: string; rows: [string, string][] }[] = [
  {
    title: 'Moving around',
    rows: [
      ['Drag', 'Move the map'],
      ['Wheel · pinch', 'Zoom'],
      ['Right-drag · Ctrl+drag · two-finger drag', 'Turn and tilt around the screen centre'],
      ['Shift+drag · middle-drag · 👁 button then drag', 'Look around from where the camera is (up a face from the valley)'],
      ['Ctrl+middle-drag', 'Swing around the point under the cursor'],
      ['Shift+wheel', 'Move forward and back'],
      ['W A S D · Q E · R F', 'Move · turn · tilt (Shift: faster)'],
      ['N · double middle-click', 'North up'],
      ['L', 'Look mode on and off'],
    ],
  },
  {
    title: 'Finding and asking',
    rows: [
      ['Ctrl+F · / · 🔍', 'Search for a peak, town, hut or lake'],
      ['Right-click · long press', 'What is here: height, coordinates, snow, bulletin, weather; start a route; view from here'],
      ['Click a pin, a route line or a region', 'Details in a popup. A route also opens its profile below'],
      ['Click a peak name', 'Fly onto the summit'],
      ['Esc', 'Close the topmost thing: bubble, drawing, card, selection, popup'],
      ['?', 'This help'],
    ],
  },
  {
    title: 'Sunlight',
    rows: [
      ['☀ Sunlight', 'Shadows for the chosen date and time'],
      ['Alt+wheel', 'Move the time of day (Alt+Shift: by minutes)'],
    ],
  },
  {
    title: 'Planning a route',
    rows: [
      ['Click on the map', 'Add a point; legs follow paths and routes where you click on one'],
      ['Double-click · Enter · Esc', 'Finish drawing'],
      ['Click the last point again', 'Remove it'],
      ['Drag a point · click the line', 'Move it · add a point there'],
      ['Right-click a point · tap it', 'Delete it'],
      ['Ctrl+Z · Ctrl+Y', 'Undo · redo'],
    ],
  },
  {
    title: 'Profile',
    rows: [
      ['Drag across the chart', 'Select a stretch (statistics for it; shown on the map)'],
      ['Wheel · pinch', 'Zoom the chart'],
      ['Middle-drag', 'Pan the chart'],
      ['Double-click', 'Whole route again'],
    ],
  },
  {
    title: 'Files',
    rows: [['Drop a GPX, TCX, FIT, KML, KMZ, GeoJSON or GeoTIFF file on the map', 'Show it as a track or a layer']],
  },
];

let root: HTMLElement | null = null;

export function openHelp(): void {
  if (!root) {
    const close = h('button', { type: 'button', class: 'help-close', title: 'Close (Esc)', 'aria-label': 'Close help', onclick: closeHelp }, '✕');
    root = h(
      'div',
      { class: 'help', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Controls', hidden: true, onclick: (event: Event) => event.target === root && closeHelp() },
      h(
        'div',
        { class: 'help-sheet' },
        h('div', { class: 'help-head' }, h('h2', {}, 'Controls'), close),
        h(
          'div',
          { class: 'help-body' },
          ...HELP.map((group) => h('section', {}, h('h3', {}, group.title), h('dl', {}, ...group.rows.flatMap(([keys, effect]) => [h('dt', {}, keys), h('dd', {}, effect)])))),
        ),
      ),
    );
    document.body.append(root);
    onEscape(ESC.bubble, () => {
      if (!root || root.hidden) return false;
      closeHelp();
      return true;
    });
  }
  root.hidden = false;
  root.querySelector<HTMLElement>('.help-close')?.focus();
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* shown again next time */
  }
}

export function closeHelp(): void {
  if (root) root.hidden = true;
}

export function enableHelp(map: maplibregl.Map): void {
  window.addEventListener('keydown', (event) => {
    if (event.key !== '?' || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
    event.preventDefault();
    if (root && !root.hidden) closeHelp();
    else openHelp();
  });
  const button = h('button', { type: 'button', class: 'help-button', title: 'Controls and shortcuts (?)', 'aria-label': 'Controls and shortcuts', onclick: openHelp }, '?');
  const group = h('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group' }, button);
  map.addControl({ onAdd: () => group, onRemove: () => group.remove() }, 'top-right');
  // Once: the two things nobody finds on their own.
  let seen = true;
  try {
    seen = localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    /* no storage: no pointer either, rather than one on every visit */
  }
  if (!seen) {
    window.setTimeout(() => {
      const touch = window.matchMedia('(pointer: coarse)').matches;
      toast(`${touch ? 'Long-press' : 'Right-click'} the map for height, snow and weather at a spot.`, 'info', { label: 'All controls', run: openHelp });
      try {
        localStorage.setItem(SEEN_KEY, '1');
      } catch {
        /* ignore */
      }
    }, 4000);
  }
}
