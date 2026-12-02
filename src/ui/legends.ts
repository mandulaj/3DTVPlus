// Unified map legend renderer (extracted from panel.ts).
import type { Legend } from '../layers/slf';
import { h } from './dom';

export function renderLegendBox(
  box: HTMLElement,
  legends: Map<string, Legend>,
  open: boolean,
  onToggle: (open: boolean) => void,
): void {
  box.replaceChildren();
  box.hidden = legends.size === 0;
  if (legends.size === 0) return;

  const entryEl = (e: { color: string; label: string; shape?: 'swatch' | 'pill' | 'dot' }) =>
    h('div', { class: 'legend-entry' }, h('i', { class: e.shape ?? 'swatch', style: `background:${e.color}` }), e.label);

  const items = [...legends.values()].map((legend) => {
    const visual = legend.svg ? (() => { const wrap = h('div', { class: 'legend-svg' }); wrap.innerHTML = legend.svg; return wrap; })() : null;
    const rows = legend.rows
      ? legend.rows.map((row) =>
          h(
            'div',
            { class: 'legend-entries' },
            row.heading ? h('span', { class: 'muted legend-row-heading' }, row.heading) : null,
            ...row.entries.map(entryEl),
          ),
        )
      : legend.entries.length
        ? [h('div', { class: 'legend-entries' }, ...legend.entries.map(entryEl))]
        : [];
    return h(
      'div',
      { class: 'legend-item' },
      h('div', { class: 'legend-title' }, legend.title + (legend.unit ? ` (${legend.unit})` : '')),
      legend.subtitle ? h('div', { class: 'muted' }, legend.subtitle) : null,
      visual,
      ...rows,
    );
  });

  const win = h(
    'details',
    {
      class: 'section',
      open,
      ontoggle: (e: Event) => onToggle((e.target as HTMLDetailsElement).open),
    },
    h('summary', { 'data-on': String(legends.size) }, h('span', { class: 'section-icon', 'aria-hidden': 'true' }, '🏷️'), 'Legend'),
    h('div', { class: 'section-body legend-window-body' }, ...items),
  );
  box.append(win);
}
