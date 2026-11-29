// Skitour.fr recent ski-touring & pente raide (steep skiing) outings as Gipfelbuch-style pins.
// Data is refreshed via scripts/fetch-skitour.mjs (GitHub Action snapshot, CC BY-SA 4.0 / CC BY-NC-ND 4.0)
// and every pin links directly back to skitour.fr.
import * as maplibregl from 'maplibre-gl';
import { interaction } from '../interaction';
import { groundBounds } from '../viewport';
import { h } from '../ui/dom';
import { ageInDays, formatLastUpdate, pinForeground } from './gipfelbuch';
import type { Legend } from './slf';

const DATA = './data/skitour.json';
const MAX_SHOWN = 120;

export interface SkitourOuting {
  id: number;
  topoId?: number;
  title: string;
  massif: string;
  /** YYYY-MM-DD */
  date: string;
  /** Toponeige ski rating, e.g. '3.2', '4.3', '5.1' */
  ski?: string;
  /** Exposition, e.g. 'E2', 'E3' */
  expo?: string;
  /** Vertical gain in metres */
  dplus?: number;
  /** Skiability 1..5 */
  skiability?: number;
  text: string;
  author?: string;
  at: [number, number];
}

const AGE_COLOURS = ['#1d4ed8', '#3b82f6', '#7cb3f0', '#b6d4f7', '#e1effe'] as const;
const STEEP_COLOURS = ['#7e22ce', '#9333ea', '#c084fc', '#d8b4fe', '#f3e8ff'] as const;
const AGE_STEPS = [1, 3, 7, 14, Infinity] as const;

const SKIABILITY_DOTS: Record<number, { label: string; colour: string }> = {
  5: { label: '5/5 excellent', colour: '#16a34a' },
  4: { label: '4/5 good', colour: '#84cc16' },
  3: { label: '3/5 fair', colour: '#eab308' },
  2: { label: '2/5 poor', colour: '#f97316' },
  1: { label: '1/5 very poor', colour: '#ef4444' },
};

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** True if Toponeige ski rating is steep skiing (4.1 or higher). */
export function isSteepToponeige(ski?: string): boolean {
  if (!ski) return false;
  const n = parseFloat(ski.replace(',', '.'));
  return Number.isFinite(n) && n >= 4.1;
}

export function skitourPinColour(days: number, steep: boolean): string {
  const step = AGE_STEPS.findIndex((upTo) => days <= upTo);
  const idx = step === -1 ? AGE_STEPS.length - 1 : step;
  return (steep ? STEEP_COLOURS : AGE_COLOURS)[idx];
}

export function skitourLegend(): Legend {
  return {
    title: 'Skitour.fr outings',
    subtitle: 'Vivid = recent · purple = steep ≥4.1',
    entries: [],
    rows: [
      {
        entries: [
          { color: 'linear-gradient(90deg,#1d4ed8,#7cb3f0,#e1effe)', label: 'Classic', shape: 'pill' },
          { color: 'linear-gradient(90deg,#7e22ce,#c084fc,#f3e8ff)', label: 'Steep ≥4.1', shape: 'pill' },
        ],
      },
      {
        heading: 'Skiability dot:',
        entries: [5, 4, 3, 2, 1].map((n) => ({ color: SKIABILITY_DOTS[n].colour, label: `${n}/5`, shape: 'dot' as const })),
      },
    ],
  };
}

export class SkitourReports {
  enabled = false;
  days = 14;
  steepOnly = false;
  onError: (message: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};

  private outings: SkitourOuting[] | null = null;
  private updated = '';
  private markers = new Map<string, maplibregl.Marker>();
  private loading: Promise<void> | null = null;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {
    map.on('moveend', () => {
      if (this.enabled && this.outings) this.render();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.clear();
      this.onHint(null);
      return;
    }
    void this.ensureLoaded().then(() => {
      if (this.enabled) this.render();
    });
  }

  setDays(days: number): void {
    this.days = days;
    if (this.enabled && this.outings) this.render();
  }

  setSteepOnly(steep: boolean): void {
    this.steepOnly = steep;
    if (this.enabled && this.outings) this.render();
  }

  private clear(): void {
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
  }

  private async ensureLoaded(): Promise<void> {
    if (this.outings) return;
    if (!this.loading) {
      this.loading = fetch(DATA, { signal: AbortSignal.timeout(10000) })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          this.outings = Array.isArray(data.outings) ? data.outings : [];
          this.updated = String(data.updated ?? '');
        })
        .catch(() => {
          this.outings = [];
          this.updated = '';
        });
    }
    await this.loading;
  }

  private render(): void {
    this.clear();
    const list = this.outings ?? [];
    if (!list.length) {
      this.onHint('No Skitour.fr snapshot yet — set SKITOUR_API_KEY in GitHub Secrets to enable scheduled sync.');
      return;
    }
    const b = groundBounds(this.map, 90);
    const filtered = list
      .filter((o) => ageInDays(o.date) <= this.days)
      .filter((o) => !this.steepOnly || isSteepToponeige(o.ski))
      .filter((o) => o.at[0] >= b.west && o.at[0] <= b.east && o.at[1] >= b.south && o.at[1] <= b.north);

    // Group outings at the same summit/spot.
    const groups = new Map<string, SkitourOuting[]>();
    for (const o of filtered) {
      const key = `${o.at[0].toFixed(3)},${o.at[1].toFixed(3)}`;
      const g = groups.get(key) ?? [];
      g.push(o);
      groups.set(key, g);
    }

    const sortedGroups = [...groups.entries()]
      .sort((a, b2) => (b2[1][0].date > a[1][0].date ? 1 : -1))
      .slice(0, MAX_SHOWN);

    for (const [key, items] of sortedGroups) {
      items.sort((a, b2) => (b2.date > a.date ? 1 : -1));
      const latest = items[0];
      const age = ageInDays(latest.date);
      const steep = items.some((x) => isSteepToponeige(x.ski));
      const btn = h(
        'button',
        {
          type: 'button',
          class: steep ? 'report-pin skitour-pin steep' : 'report-pin skitour-pin',
          title: `Skitour.fr: ${latest.title}${latest.ski ? ` (${latest.ski})` : ''} · ${latest.date}`,
          onclick: (e: Event) => {
            e.stopPropagation();
            if (interaction.drawing) return;
            this.openPopup(items);
          },
        },
        '🎿',
      );
      btn.style.setProperty('--pin-bg', skitourPinColour(age, steep));
      btn.style.setProperty('--pin-fg', pinForeground(age));
      const dot = latest.skiability ? SKIABILITY_DOTS[Math.round(latest.skiability)] : undefined;
      if (dot) {
        const badge = h('span', { class: 'report-verdict', title: `Skiability ${dot.label}` });
        badge.style.background = dot.colour;
        btn.append(badge);
      }
      if (items.length > 1) btn.append(h('span', { class: 'report-count' }, String(items.length)));
      this.markers.set(key, new maplibregl.Marker({ element: btn }).setLngLat(latest.at).addTo(this.map));
    }

    const stamp = this.updated ? formatLastUpdate(this.updated) : '';
    this.onHint(`${filtered.length} Skitour.fr outing${filtered.length === 1 ? '' : 's'} in view${stamp ? ` · last update ${stamp}` : ''}`);
  }

  private openPopup(items: SkitourOuting[]): void {
    const html = items
      .map((o) => {
        const dot = o.skiability ? SKIABILITY_DOTS[Math.round(o.skiability)] : undefined;
        const meta = [
          o.date,
          o.ski ? `Toponeige ${o.ski}${o.expo ? ` / ${o.expo}` : ''}` : '',
          o.dplus ? `+${o.dplus} m` : '',
          o.massif,
        ]
          .filter(Boolean)
          .join(' · ');
        const verdict = dot
          ? ` <span class="report-verdict-inline"><i style="background:${dot.colour}"></i>${escapeHtml(dot.label)}</span>`
          : '';
        const sortieUrl = `https://skitour.fr/sorties/${encodeURIComponent(String(o.id))}`;
        const topoLink = o.topoId
          ? ` · <a href="https://skitour.fr/topos/${encodeURIComponent(String(o.topoId))}" target="_blank" rel="noopener">Topo ↗</a>`
          : '';
        return (
          `<div class="report">` +
          `<h3>${escapeHtml(o.title)}</h3>` +
          `<div class="muted">${escapeHtml(meta)}${verdict}</div>` +
          (o.text ? `<div class="report-text">${escapeHtml(o.text)}</div>` : '') +
          `<a href="${sortieUrl}" target="_blank" rel="noopener">Read outing on Skitour.fr ↗</a>${topoLink}` +
          `</div>`
        );
      })
      .join('');
    this.popup.setLngLat(items[0].at).setHTML(`<div class="popup reports">${html}</div>`).addTo(this.map);
  }
}
