// On a phone the column of map buttons is taller than the screen. It keeps zoom and compass, "where
// am I" and 👁; the quick terrain tools fold into one button that opens them as a list, and the rest
// (globe, terrain, full screen, search, help) go into a "⋯" menu. The original buttons stay where
// they are (hidden by the style sheet) and the menu clicks them, so their own state and handlers
// are untouched and turning the phone back to a wide screen needs nothing undone.
import type * as maplibregl from 'maplibre-gl';
import { ESC, onEscape } from '../clickRouter';
import { h } from './dom';
import { isPhone, onViewportModeChange } from './viewportMode';

/** The buttons that move into the ⋯ menu; `on` names the class the button has while switched on. */
const OVERFLOW: { selector: string; label: string; icon: string; on?: string }[] = [
  { selector: '.maplibregl-ctrl-globe, .maplibregl-ctrl-globe-enabled', label: 'Globe', icon: '🌐', on: 'maplibregl-ctrl-globe-enabled' },
  { selector: '.maplibregl-ctrl-terrain, .maplibregl-ctrl-terrain-enabled', label: '3D terrain', icon: '⛰', on: 'maplibregl-ctrl-terrain-enabled' },
  { selector: '.maplibregl-ctrl-fullscreen, .maplibregl-ctrl-shrink', label: 'Full screen', icon: '⛶', on: 'maplibregl-ctrl-shrink' },
  { selector: '.search-button', label: 'Search for a peak or place', icon: '🔍' },
  { selector: '.help-button', label: 'Controls and help', icon: '?' },
];

const LAYERS_SVG =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2.5 8 12 13l9.5-5z"/><path d="m2.5 12 9.5 5 9.5-5"/><path d="m2.5 16 9.5 5 9.5-5"/></svg>';

export function enablePhoneControls(map: maplibregl.Map): void {
  const corner = map.getContainer().querySelector<HTMLElement>('.maplibregl-ctrl-top-right');
  if (!corner) return;
  const entries = OVERFLOW.flatMap((item) => {
    const button = corner.querySelector<HTMLButtonElement>(item.selector);
    const group = button?.closest<HTMLElement>('.maplibregl-ctrl-group');
    if (!button || !group) return [];
    group.classList.add('phone-overflow');
    return [{ ...item, button, group }];
  });
  const tools = corner.querySelector<HTMLElement>('.quick-layers-ctrl');

  const menu = h('div', { class: 'phone-menu', role: 'menu', hidden: true });
  document.body.append(menu);

  const layersButton = h('button', {
    type: 'button',
    class: 'phone-layers-button',
    title: 'Terrain tools: base map, slope, aspect, contours, snow',
    'aria-label': 'Terrain tools',
    'aria-expanded': 'false',
    onclick: (event: Event) => {
      event.stopPropagation();
      if (document.body.classList.contains('ql-open')) closeAll();
      else openTools();
    },
  });
  layersButton.innerHTML = LAYERS_SVG;
  const moreButton = h(
    'button',
    {
      type: 'button',
      class: 'phone-more-button',
      title: 'More map buttons',
      'aria-label': 'More map buttons',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: (event: Event) => {
        event.stopPropagation();
        if (menu.hidden) openMenu();
        else closeAll();
      },
    },
    '⋯',
  );
  const group = h('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group phone-ctrl' }, tools ? layersButton : null, moreButton);
  map.addControl({ onAdd: () => group, onRemove: () => group.remove() }, 'top-right');

  /** Lines a popover up with the button that opened it, inside the screen. */
  const place = (el: HTMLElement, anchor: HTMLElement) => {
    const r = anchor.getBoundingClientRect();
    const most = window.innerHeight - el.offsetHeight - 8;
    el.style.setProperty('--pop-top', `${Math.round(Math.max(8, Math.min(r.top, most)))}px`);
  };

  function openMenu(): void {
    closeAll();
    menu.replaceChildren(
      ...entries
        .filter((e) => e.group.style.display !== 'none' && !e.button.disabled)
        .map((e) => {
          const on = e.on ? e.button.classList.contains(e.on) : false;
          return h(
            'button',
            {
              type: 'button',
              role: e.on ? 'menuitemcheckbox' : 'menuitem',
              class: on ? 'on' : '',
              title: e.button.title,
              'aria-checked': e.on ? String(on) : null,
              onclick: () => {
                closeAll();
                e.button.click();
              },
            },
            h('span', { class: 'phone-menu-icon', 'aria-hidden': 'true' }, e.icon),
            e.label,
          );
        }),
    );
    menu.hidden = false;
    moreButton.setAttribute('aria-expanded', 'true');
    place(menu, moreButton);
  }

  function openTools(): void {
    closeAll();
    if (!tools) return;
    document.body.classList.add('ql-open');
    layersButton.setAttribute('aria-expanded', 'true');
    // The list starts level with the button, as high as the screen allows.
    tools.style.setProperty('--pop-top', `${Math.round(Math.max(8, layersButton.getBoundingClientRect().top - 120))}px`);
  }

  function closeAll(): boolean {
    const open = !menu.hidden || document.body.classList.contains('ql-open');
    menu.hidden = true;
    document.body.classList.remove('ql-open');
    moreButton.setAttribute('aria-expanded', 'false');
    layersButton.setAttribute('aria-expanded', 'false');
    return open;
  }

  document.addEventListener('pointerdown', (event) => {
    const t = event.target as Node;
    if (menu.contains(t) || group.contains(t) || tools?.contains(t)) return;
    closeAll();
  });
  map.on('movestart', () => {
    if (isPhone()) closeAll();
  });
  onEscape(ESC.bubble, closeAll);
  onViewportModeChange(() => {
    if (!isPhone()) closeAll();
  });
}
