// On a phone the column of map buttons is taller than the screen. It keeps zoom and compass, "where
// am I" and the quick terrain tools; the rest (look around, globe, terrain, full screen, search,
// help) go into a "⋯" menu. The original buttons stay where
// they are (hidden by the style sheet) and the menu clicks them, so their own state and handlers
// are untouched and turning the phone back to a wide screen needs nothing undone.
import type * as maplibregl from 'maplibre-gl';
import { ESC, onEscape } from '../clickRouter';
import { h } from './dom';
import { isPhone, onViewportModeChange } from './viewportMode';

/** The buttons that move into the ⋯ menu; `on` names the class the button has while switched on. */
const OVERFLOW: { selector: string; label: string; icon: string; on?: string }[] = [
  { selector: '.look-mode', label: 'Look around', icon: '👁', on: 'on' },
  { selector: '.maplibregl-ctrl-globe, .maplibregl-ctrl-globe-enabled', label: 'Globe', icon: '🌐', on: 'maplibregl-ctrl-globe-enabled' },
  { selector: '.maplibregl-ctrl-terrain, .maplibregl-ctrl-terrain-enabled', label: '3D terrain', icon: '⛰', on: 'maplibregl-ctrl-terrain-enabled' },
  { selector: '.maplibregl-ctrl-fullscreen, .maplibregl-ctrl-shrink', label: 'Full screen', icon: '⛶', on: 'maplibregl-ctrl-shrink' },
  { selector: '.search-button', label: 'Search for a peak or place', icon: '🔍' },
  { selector: '.help-button', label: 'Controls and help', icon: '?' },
];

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

  const menu = h('div', { class: 'phone-menu', role: 'menu', hidden: true });
  document.body.append(menu);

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
  const group = h('div', { class: 'maplibregl-ctrl maplibregl-ctrl-group phone-ctrl' }, moreButton);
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

  function closeAll(): boolean {
    const open = !menu.hidden;
    menu.hidden = true;
    moreButton.setAttribute('aria-expanded', 'false');
    return open;
  }

  document.addEventListener('pointerdown', (event) => {
    const t = event.target as Node;
    if (menu.contains(t) || group.contains(t)) return;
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
