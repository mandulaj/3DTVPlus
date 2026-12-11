// Generic CAAMLv6 / EAWS Avalanche Bulletin provider (e.g. Tyrol / South Tyrol / Trentino via lawinen.report).
// Renders colour-coded danger polygons, click popups, and provides a DangerSampler for ConditionsRegistry.
import type * as maplibregl from 'maplibre-gl';
import { SLOT } from '../map';
import { aspectRoseSvg, type DangerSampler, type Legend } from './slf';
import { withTimeout } from '../net';

const SOURCE = 'eaws-bulletin';
const FILL = 'eaws-bulletin';
const LINE = 'eaws-bulletin-line';
const EAWS_FEEDS = [
  'https://static.avalanche.report/bulletins/latest/EUREGIO_en_CAAMLv6.geojson',
  'https://bollettini.aineva.it/albina_files/latest/AINEVA_en_CAAMLv6.geojson',
];

const DANGER: Record<string, { level: number; color: string }> = {
  low: { level: 1, color: '#ccff66' },
  moderate: { level: 2, color: '#ffff00' },
  considerable: { level: 3, color: '#ff9900' },
  high: { level: 4, color: '#ff0000' },
  very_high: { level: 5, color: '#a00000' },
};

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pretty = (s: unknown) => String(s ?? '').replace(/_/g, ' ').toLowerCase();

export interface EawsRegion {
  box: number[];
  rings: number[][][][];
  maxValue: string;
  name: string;
  bands: { from: number; to: number }[];
  core: { aspects: number; above: number };
  problems?: { type: string; aspects: string[]; lower?: number; upper?: number }[];
}

/** Extract max danger rating key ('low'..'very_high') from CAAMLv6 feature properties. */
export function maxDangerValue(props: Record<string, any>): string | null {
  const ratings = (props.dangerRatings ?? []) as { mainValue?: string }[];
  let best: string | null = null;
  let bestLevel = 0;
  for (const r of ratings) {
    const d = r.mainValue ? DANGER[r.mainValue] : undefined;
    if (d && d.level > bestLevel) {
      bestLevel = d.level;
      best = r.mainValue!;
    }
  }
  return best;
}

export function parseEawsRegions(data: { features?: any[] }): EawsRegion[] {
  const out: EawsRegion[] = [];
  for (const f of data.features ?? []) {
    if (f.geometry?.type !== 'Polygon' && f.geometry?.type !== 'MultiPolygon') continue;
    const props = f.properties ?? {};
    const maxValue = maxDangerValue(props);
    if (!maxValue) continue;
    const rings: number[][][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of rings) {
      for (const [x, y] of poly[0] ?? []) {
        if (x < box[0]) box[0] = x;
        if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      }
    }
    const name = ((props.regions ?? []) as any[]).map((r) => r.name).filter(Boolean).join(', ') || 'EAWS region';
    const problems = (props.avalancheProblems ?? []) as any[];
    const bands = problems
      .map((a) => ({ from: Number(a.elevation?.lowerBound), to: Number(a.elevation?.upperBound) }))
      .map((b) => ({ from: Number.isFinite(b.from) ? b.from : -Infinity, to: Number.isFinite(b.to) ? b.to : Infinity }))
      .filter((b) => Number.isFinite(b.from) || Number.isFinite(b.to));
    const main = problems[0];
    const sectors = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const listed = ((main?.aspects ?? []) as string[]).reduce((bits, s) => bits | (sectors.includes(s) ? 1 << sectors.indexOf(s) : 0), 0);
    const lower = Number(main?.elevation?.lowerBound);
    const problemSummaries = problems.map((a) => ({
      type: String(a.problemType ?? ''),
      aspects: Array.isArray(a.aspects) ? (a.aspects as string[]) : [],
      lower: Number.isFinite(Number(a.elevation?.lowerBound)) ? Number(a.elevation.lowerBound) : undefined,
      upper: Number.isFinite(Number(a.elevation?.upperBound)) ? Number(a.elevation.upperBound) : undefined,
    }));
    out.push({ box, rings, maxValue, name, bands, core: { aspects: listed || 255, above: Number.isFinite(lower) ? lower : -1 }, problems: problemSummaries });
  }
  return out;
}

function insideRegion(region: EawsRegion, lng: number, lat: number): boolean {
  const [minX, minY, maxX, maxY] = region.box;
  if (lng < minX || lng > maxX || lat < minY || lat > maxY) return false;
  return region.rings.some((poly) => {
    let hit = false;
    for (const ring of poly) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
      }
    }
    return hit;
  });
}

export class EawsBulletin {
  enabled = false;
  onError: (message: string) => void = () => {};
  onLegend: (key: string, legend: Legend | null) => void = () => {};
  onChange: () => void = () => {};

  private regions: EawsRegion[] | null = null;
  private token = 0;
  private abort: AbortController | null = null;

  constructor(
    private map: maplibregl.Map,
    _popup?: maplibregl.Popup,
  ) {}

  /** Compact EAWS avalanche overview for the right-click location dialogue (if loaded and covering point). */
  bulletinSummaryAt(lng: number, lat: number): string | null {
    const region = this.regions?.find((r) => insideRegion(r, lng, lat));
    if (!region) return null;
    const d = DANGER[region.maxValue];
    const chip = d ? `<span class="danger-chip" style="background:${d.color}">${d.level} ${escapeHtml(pretty(region.maxValue))}</span>` : '<span class="muted">No rating</span>';
    const problems = (region.problems ?? [])
      .map((a) => {
        const elev = [a.lower && `above ${a.lower} m`, a.upper && `below ${a.upper} m`].filter(Boolean).join(', ');
        const rose = a.aspects.length ? aspectRoseSvg(a.aspects) : '';
        return `<div class="problem-head">${rose}<div class="problem-info"><b>${escapeHtml(pretty(a.type))}</b>${elev ? `<div class="muted">${escapeHtml(elev)}</div>` : ''}</div></div>`;
      })
      .join('');
    return (
      `<div class="context-avy-head"><span class="muted">Avalanche bulletin · ${escapeHtml(region.name)}</span></div>` +
      `<div class="context-avy-ratings">${chip}</div>` +
      (problems ? `<div class="context-avy-problems">${problems}</div>` : '') +
      `<details class="context-avy-details"><summary>Full bulletin details</summary>` +
      `<div class="popup-links" style="margin-top:6px"><a class="button" href="https://avalanche.report/bulletin/latest" target="_blank" rel="noopener">Avalanche.report ↗</a></div>` +
      `<div class="muted">Source: EAWS / Avalanche.report (CC BY 4.0)</div></details>`
    );
  }

  dangerSampler(): DangerSampler | null {
    const regions = this.regions;
    if (!regions?.length) return null;
    return {
      at: (lng, lat) => {
        const region = regions.find((r) => insideRegion(r, lng, lat));
        if (!region) return null;
        const d = DANGER[region.maxValue];
        if (!d) return null;
        return { level: d.level, name: pretty(region.maxValue), colour: d.color, region: region.name, bands: region.bands, core: region.core };
      },
    };
  }

  async setEnabled(on: boolean, opacity = 0.4): Promise<void> {
    this.enabled = on;
    const tok = ++this.token;
    this.abort?.abort();
    this.abort = null;
    for (const id of [LINE, FILL]) if (this.map.getLayer(id)) this.map.removeLayer(id);
    if (this.map.getSource(SOURCE)) this.map.removeSource(SOURCE);
    this.onLegend('eaws', null);
    if (!on) return;

    const controller = (this.abort = new AbortController());
    try {
      const results = await Promise.allSettled(
        EAWS_FEEDS.map(async (url) => {
          const res = await fetch(url, { signal: withTimeout(controller.signal, 15000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.json()) as { features?: any[] };
        }),
      );
      if (tok !== this.token || !this.enabled) return;
      const features: any[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled' && Array.isArray(r.value.features)) features.push(...r.value.features);
      }
      if (!features.length) throw new Error('EAWS / AINEVA bulletins unavailable (possibly out of season)');
      const data = { type: 'FeatureCollection' as const, features };
      for (const f of data.features) {
        const val = maxDangerValue(f.properties ?? {});
        if (!f.properties) f.properties = {};
        f.properties._fill = val ? DANGER[val].color : 'rgba(0,0,0,0)';
      }
      this.regions = parseEawsRegions(data);
      this.onChange();
      this.map.addSource(SOURCE, { type: 'geojson', data, attribution: '© <a href="https://avalanche.report" target="_blank">Avalanche.report</a> &amp; <a href="https://aineva.it" target="_blank">AINEVA</a> (EAWS / CC BY 4.0)' });
      this.map.addLayer(
        { id: FILL, type: 'fill', source: SOURCE, paint: { 'fill-color': ['coalesce', ['get', '_fill'], 'rgba(0,0,0,0)'], 'fill-opacity': opacity } },
        SLOT.area,
      );
      this.map.addLayer(
        { id: LINE, type: 'line', source: SOURCE, paint: { 'line-color': '#333', 'line-width': 0.7, 'line-opacity': 0.6 } },
        SLOT.area,
      );
      this.onLegend('eaws', {
        title: 'EAWS Avalanche danger (AT/IT)',
        entries: Object.entries(DANGER).map(([name, d]) => ({ color: d.color, label: `${d.level} ${pretty(name)}` })),
      });
    } catch (err) {
      if (tok !== this.token || (err as Error).name === 'AbortError') return;
      this.onError((err as Error).message);
    }
  }
}
