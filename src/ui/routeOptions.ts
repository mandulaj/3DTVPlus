// The "Options" fold under a kind of route: how its lines are coloured, and the grade/ascent
// filter. One button opens it; the button is lit while either is set.
import { ASCENT_STEPS, ELEVATION_STEPS, difficultyLegendEntries, type RouteColourMode, type Scale } from '../layers/routeFilter';
import type { Legend } from '../layers/slf';
import { h } from './dom';
import type { RouteFilterUi } from './routeFilterUi';

export interface RouteOptionsUi {
  toggle: HTMLButtonElement;
  body: HTMLElement;
  /** Show another colouring (e.g. restored from a link, or reset by a preset). */
  setColour(mode: RouteColourMode): void;
  /** The fold is only offered while its routes are switched on. */
  setEnabled(on: boolean): void;
  /** The filter changed: the button's light follows. */
  filterChanged(active: boolean): void;
}

const MODES: [RouteColourMode, string][] = [
  ['default', 'One colour'],
  ['difficulty', 'Difficulty'],
  ['elevation', 'Highest point'],
  ['ascent', 'Ascent'],
];

export function routeOptionsUi(filter: RouteFilterUi, initial: RouteColourMode, enabled: boolean, onColour: (mode: RouteColourMode) => void): RouteOptionsUi {
  let open = false;
  let on = enabled;
  let filtered = false;
  const select = h(
    'select',
    {
      title: 'How these routes are coloured on the map',
      onchange: () => {
        show();
        onColour(select.value as RouteColourMode);
      },
    },
    ...MODES.map(([value, name]) => h('option', { value }, name)),
  );
  select.value = initial;
  const body = h('div', { class: 'route-options' }, h('div', { class: 'route-options-colour' }, h('span', { class: 'muted' }, 'Colour by'), select), filter.body);
  const toggle = h(
    'button',
    {
      type: 'button',
      class: 'route-options-toggle',
      title: 'Colouring and filter for these routes',
      onclick: () => {
        open = !open;
        show();
      },
    },
    '',
  );
  function show(): void {
    toggle.hidden = !on;
    body.hidden = !on || !open;
    toggle.textContent = `Options ${open ? '▾' : '▸'}`;
    toggle.classList.toggle('on', filtered || select.value !== 'default');
  }
  show();
  return {
    toggle,
    body,
    setColour(mode) {
      select.value = mode;
      show();
    },
    setEnabled(value) {
      on = value;
      if (!on) open = false;
      show();
    },
    filterChanged(active) {
      filtered = active;
      show();
    },
  };
}

/** The legend for a colouring of one kind of route; null for the plain colour. */
export function routeColourLegend(name: string, mode: RouteColourMode, scale: Scale): Legend | null {
  if (mode === 'default') return null;
  const entries =
    mode === 'difficulty' ? difficultyLegendEntries(scale) : (mode === 'elevation' ? ELEVATION_STEPS : ASCENT_STEPS).map(([, color, label]) => ({ color, label }));
  return { title: name, subtitle: mode === 'difficulty' ? 'by difficulty' : mode === 'elevation' ? 'by highest point' : 'by ascent', entries };
}
