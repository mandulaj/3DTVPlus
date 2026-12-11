// 3D extruded airspace volumes & vertical stack inspector (OpenAIP API, user-supplied free key).
import { RANK, offer, ticket } from '../clickRouter';
import type * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { elevations } from '../elevation';
import { interaction } from '../interaction';
import { SLOT } from '../map';
import { groundBounds } from '../viewport';
import { withTimeout } from '../net';

const SOURCE = 'openaip-airspace';
const EXTRUSION = 'openaip-airspace-3d';
const OUTLINE = 'openaip-airspace-outline';
const MIN_ZOOM = 7;

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface AirspaceLimit {
  value: number;
  unit: number; // OpenAIP: 0=m, 1=ft, 6=FL
  referenceDatum: number; // 0=GND/AGL, 1=MSL, 2=STD
}

/** Convert an OpenAIP altitude limit to approximate metres AMSL. */
export function limitToMetres(limit: AirspaceLimit | undefined, groundMetres = 0): number {
  if (!limit || !Number.isFinite(limit.value)) return 0;
  let m = limit.value;
  if (limit.unit === 1) m = limit.value * 0.3048; // feet
  else if (limit.unit === 6) m = limit.value * 30.48; // flight level (100 ft)
  if (limit.referenceDatum === 0) m += groundMetres; // AGL
  return Math.max(0, Math.round(m));
}

export function formatLimit(limit: AirspaceLimit | undefined): string {
  if (!limit || !Number.isFinite(limit.value)) return 'GND';
  if (limit.value === 0 && limit.referenceDatum === 0) return 'GND';
  const ref = limit.referenceDatum === 0 ? 'AGL' : limit.referenceDatum === 2 ? 'STD' : 'AMSL';
  if (limit.unit === 6) return `FL${Math.round(limit.value)}`;
  if (limit.unit === 1) return `${Math.round(limit.value)} ft ${ref}`;
  return `${Math.round(limit.value)} m ${ref}`;
}

export interface VerticalAirspaceEntry {
  name: string;
  category: string;
  floorM: number;
  ceilingM: number;
  floorLabel: string;
  ceilingLabel: string;
}

/** Sort a vertical airspace stack from lowest floor to highest and compute flyable clearance above ground. */
export function sortVerticalStack(entries: VerticalAirspaceEntry[], groundM: number): { entries: VerticalAirspaceEntry[]; clearanceM: number | null } {
  const sorted = [...entries].sort((a, b) => a.floorM - b.floorM || a.ceilingM - b.ceilingM);
  const lowestAbove = sorted.find((e) => e.ceilingM > groundM);
  const clearanceM = lowestAbove ? Math.max(0, Math.round(lowestAbove.floorM - groundM)) : null;
  return { entries: sorted, clearanceM };
}

const AIRSPACE_COLOUR = (type: number): string => {
  if (type === 4 || type === 1) return '#ef4444'; // CTR / Restricted
  if (type === 2 || type === 3) return '#dc2626'; // Danger / Prohibited
  if (type === 7) return '#2563eb'; // TMA
  if (type === 21 || type === 26) return '#16a34a'; // Gliding / Wave
  return '#f59e0b';
};

export class AirspaceLayer {
  enabled = false;
  onError: (message: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};
  private bound = false;
  private timer: number | undefined;
  private request = 0;
  private lastKey = '';
  private controller: AbortController | null = null;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
    private getKey: () => string,
  ) {
    map.on('moveend', () => {
      if (this.enabled) this.schedule();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      clearTimeout(this.timer);
      this.controller?.abort();
      this.onHint(null);
      this.lastKey = '';
      (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    this.ensureLayers();
    this.schedule(0);
  }

  refresh(): void {
    this.lastKey = '';
    if (this.enabled) this.schedule(0);
  }

  private schedule(delay = 350): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.load(), delay);
  }

  private ensureLayers(): void {
    if (this.map.getSource(SOURCE)) return;
    this.map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: '© <a href="https://www.openaip.net" target="_blank">OpenAIP</a>' });
    this.map.addLayer(
      {
        id: EXTRUSION,
        type: 'fill-extrusion',
        source: SOURCE,
        paint: {
          'fill-extrusion-color': ['coalesce', ['get', 'colour'], '#f59e0b'],
          'fill-extrusion-base': ['coalesce', ['get', 'floorM'], 0],
          'fill-extrusion-height': ['coalesce', ['get', 'ceilingM'], 3000],
          'fill-extrusion-opacity': 0.24,
        },
      },
      SLOT.area,
    );
    this.map.addLayer(
      {
        id: OUTLINE,
        type: 'line',
        source: SOURCE,
        paint: { 'line-color': ['coalesce', ['get', 'colour'], '#f59e0b'], 'line-width': 1.5, 'line-opacity': 0.75 },
      },
      SLOT.line,
    );
    if (!this.bound) {
      this.bound = true;
      this.map.on('click', EXTRUSION, (e) => {
        if (interaction.drawing || !e.features?.length) return;
        const { x, y } = e.point;
        const hits = this.map.queryRenderedFeatures([x, y], { layers: [EXTRUSION] });
        if (hits.length) offer(e, RANK.area, () => void show(e, hits));
      });
      const show = async (e: maplibregl.MapMouseEvent, hits: maplibregl.MapGeoJSONFeature[]): Promise<void> => {
        const current = ticket();
        const ground = (await elevations([[e.lngLat.lng, e.lngLat.lat]]).catch(() => [0]))[0] ?? 0;
        const seen = new Set<string>();
        const entries: VerticalAirspaceEntry[] = [];
        for (const f of hits) {
          const p = f.properties ?? {};
          const key = `${p.name}|${p.floorLabel}|${p.ceilingLabel}`;
          if (seen.has(key)) continue;
          seen.add(key);
          entries.push({
            name: String(p.name ?? 'Airspace'),
            category: String(p.category ?? ''),
            floorM: Number(p.floorM ?? 0),
            ceilingM: Number(p.ceilingM ?? 0),
            floorLabel: String(p.floorLabel ?? ''),
            ceilingLabel: String(p.ceilingLabel ?? ''),
          });
        }
        if (!current()) return; // another click was answered while the ground height was looked up
        const { entries: sorted, clearanceM } = sortVerticalStack(entries, ground);
        const rows = sorted
          .map((a) => `<tr><td><b>${escapeHtml(a.name)}</b></td><td>${escapeHtml(a.floorLabel)} → ${escapeHtml(a.ceilingLabel)}</td></tr>`)
          .join('');
        const aglNote = clearanceM !== null ? `<div class="muted">Ground ~${Math.round(ground)} m · Flyable below lowest: ~${clearanceM} m AGL</div>` : `<div class="muted">Ground ~${Math.round(ground)} m</div>`;
        this.popup
          .setLngLat(e.lngLat)
          .setHTML(`<div class="popup"><h3>Airspace stack</h3>${aglNote}<table>${rows}</table><div class="muted">Source: OpenAIP (verify official charts)</div></div>`)
          .addTo(this.map);
      };
      this.map.on('mouseenter', EXTRUSION, () => interaction.setHover(this.map, EXTRUSION, true));
      this.map.on('mouseleave', EXTRUSION, () => interaction.setHover(this.map, EXTRUSION, false));
    }
  }

  private async load(): Promise<void> {
    if (!this.enabled) return;
    const key = this.getKey().trim();
    if (!key) {
      this.onHint('3D Airspace needs a free OpenAIP API key (enter under Settings).');
      return;
    }
    if (this.map.getZoom() < MIN_ZOOM) {
      this.onHint('Zoom in to load 3D airspace.');
      return;
    }
    const b = groundBounds(this.map, 90);
    const bbox = [b.west, b.south, b.east, b.north].map((v) => v.toFixed(2)).join(',');
    if (bbox === this.lastKey) return;
    const token = ++this.request;
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    this.onHint('Loading 3D airspace…');
    try {
      const url = `https://api.core.openaip.net/api/airspaces?bbox=${encodeURIComponent(bbox)}&limit=100`;
      const res = await fetch(url, { headers: { 'x-openaip-api-key': key }, signal: withTimeout(controller.signal, 15000) });
      if (!res.ok) throw new Error(`OpenAIP: HTTP ${res.status}`);
      const json = await res.json();
      if (token !== this.request || !this.enabled) return;
      this.lastKey = bbox;
      const items = (json.items ?? []) as any[];
      const features: GeoJSON.Feature[] = items
        .filter((a) => a.geometry && (a.geometry.type === 'Polygon' || a.geometry.type === 'MultiPolygon'))
        .map((a) => {
          const floorM = limitToMetres(a.lowerLimit);
          const ceilingM = Math.max(floorM + 150, Math.min(6000, limitToMetres(a.upperLimit)));
          return {
            type: 'Feature',
            properties: {
              name: a.name ?? 'Airspace',
              category: String(a.type ?? ''),
              colour: AIRSPACE_COLOUR(Number(a.type ?? 0)),
              floorM,
              ceilingM,
              floorLabel: formatLimit(a.lowerLimit),
              ceilingLabel: formatLimit(a.upperLimit),
            },
            geometry: a.geometry,
          };
        });
      (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
      this.onHint(features.length ? null : 'No airspace in view.');
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }
}
