// Live 0-MB global outdoor route & condition APIs:
// - New Zealand DOC Tracks (ArcGIS REST GeoJSON, CC BY 4.0)
// - Camptocamp live /outings condition reports (FR/CH/IT/ES, CC BY-SA)
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { interaction } from '../interaction';
import { SLOT } from '../map';
import { groundBounds } from '../viewport';
import { h } from '../ui/dom';
import { formatLastUpdate } from './gipfelbuch';

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const DOC_SOURCE = 'nz-doc-tracks';
const DOC_LINE = 'nz-doc-tracks-line';
const DOC_API = 'https://services1.arcgis.com/3JjYDyG3oajxU6HO/arcgis/rest/services/DOC_Tracks/FeatureServer/0/query';

export class NzDocTracks {
  enabled = false;
  onError: (message: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};
  private timer: number | undefined;
  private request = 0;
  private abort: AbortController | null = null;
  private bound = false;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {
    map.on('moveend', () => {
      if (this.enabled) this.schedule();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      clearTimeout(this.timer);
      this.abort?.abort();
      this.onHint(null);
      (this.map.getSource(DOC_SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    this.ensureLayers();
    this.schedule(0);
  }

  private schedule(delay = 350): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.load(), delay);
  }

  private ensureLayers(): void {
    if (this.map.getSource(DOC_SOURCE)) return;
    this.map.addSource(DOC_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: '© <a href="https://www.doc.govt.nz" target="_blank">Department of Conservation NZ</a> (CC BY 4.0)' });
    this.map.addLayer(
      { id: DOC_LINE, type: 'line', source: DOC_SOURCE, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#15803d', 'line-width': 2.5 } },
      SLOT.line,
    );
    if (!this.bound) {
      this.bound = true;
      this.map.on('click', DOC_LINE, (e) => {
        const f = e.features?.[0];
        if (!f || interaction.drawing) return;
        const p = f.properties ?? {};
        this.popup
          .setLngLat(e.lngLat)
          .setHTML(`<div class="popup"><h3>${escapeHtml(p.DESCRIPTION ?? p.OBJECTID ?? 'DOC Track')}</h3><div class="muted">${escapeHtml(p.TRACK_CATEGORY ?? '')}</div><div class="muted">Source: NZ Department of Conservation</div></div>`)
          .addTo(this.map);
      });
      this.map.on('mouseenter', DOC_LINE, () => interaction.setHover(this.map, DOC_LINE, true));
      this.map.on('mouseleave', DOC_LINE, () => interaction.setHover(this.map, DOC_LINE, false));
    }
  }

  private async load(): Promise<void> {
    if (!this.enabled) return;
    if (this.map.getZoom() < 9) {
      this.onHint('Zoom in over New Zealand to load DOC tracks.');
      return;
    }
    const b = groundBounds(this.map, 60);
    if (b.east < 165 || b.west > 180 || b.north < -48 || b.south > -33) {
      this.onHint('Pan to New Zealand to see DOC tracks.');
      return;
    }
    const token = ++this.request;
    this.abort?.abort();
    const controller = (this.abort = new AbortController());
    this.onHint('Loading NZ DOC tracks…');
    try {
      const q = new URLSearchParams({
        where: '1=1',
        geometry: `${b.west.toFixed(4)},${b.south.toFixed(4)},${b.east.toFixed(4)},${b.north.toFixed(4)}`,
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
        outFields: 'OBJECTID,DESCRIPTION,TRACK_CATEGORY',
        resultRecordCount: '250',
        f: 'geojson',
      });
      const res = await fetch(`${DOC_API}?${q}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) });
      if (!res.ok) throw new Error(`NZ DOC: HTTP ${res.status}`);
      const data = await res.json();
      if (token !== this.request || !this.enabled) return;
      (this.map.getSource(DOC_SOURCE) as GeoJSONSource | undefined)?.setData(data);
      this.onHint(data.features?.length ? null : 'No DOC tracks in view.');
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }
}

const R = 6378137;
const toMerc = (lng: number, lat: number) => [
  Math.round((lng * Math.PI * R) / 180),
  Math.round(R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))),
];
const fromMerc = ([x, y]: [number, number]): [number, number] => [
  (x / R) * (180 / Math.PI),
  (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
];

export class CamptocampOutings {
  enabled = false;
  onError: (message: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};
  private markers = new Map<number, maplibregl.Marker>();
  private timer: number | undefined;
  private request = 0;
  private abort: AbortController | null = null;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {
    map.on('moveend', () => {
      if (this.enabled) this.schedule();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      clearTimeout(this.timer);
      this.abort?.abort();
      for (const m of this.markers.values()) m.remove();
      this.markers.clear();
      this.onHint(null);
      return;
    }
    this.schedule(0);
  }

  private schedule(delay = 350): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.load(), delay);
  }

  private async load(): Promise<void> {
    if (!this.enabled) return;
    if (this.map.getZoom() < 9) {
      this.onHint('Zoom in to see recent Camptocamp outings.');
      return;
    }
    const b = groundBounds(this.map, 60);
    const bbox = [...toMerc(b.west, b.south), ...toMerc(b.east, b.north)].join(',');
    const token = ++this.request;
    this.abort?.abort();
    const controller = (this.abort = new AbortController());
    this.onHint('Loading recent Camptocamp outings…');
    try {
      const res = await fetch(`https://api.camptocamp.org/outings?bbox=${bbox}&limit=40&pl=en`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      });
      if (!res.ok) throw new Error(`Camptocamp outings: HTTP ${res.status}`);
      const data = await res.json();
      if (token !== this.request || !this.enabled) return;
      const docs = (data.documents ?? []) as any[];
      const keep = new Set<number>();
      for (const d of docs) {
        if (!d.geometry?.geom) continue;
        const parsed = JSON.parse(d.geometry.geom);
        if (!Array.isArray(parsed?.coordinates)) continue;
        const [lng, lat] = fromMerc(parsed.coordinates);
        const id = Number(d.document_id);
        keep.add(id);
        if (this.markers.has(id)) continue;
        const title = d.locales?.[0]?.title ?? 'Outing';
        const date = String(d.date_end ?? d.date_start ?? '');
        const cond = String(d.condition_rating ?? '');
        const el = h('div', { class: 'c2c-outing-pin', title: `${title} (${date})` }, 'C');
        el.addEventListener('click', (ev) => {
          if (interaction.drawing) return;
          ev.stopPropagation();
          this.popup
            .setLngLat([lng, lat])
            .setHTML(
              `<div class="popup"><h3>${escapeHtml(title)}</h3><div class="muted">${escapeHtml(date)}${cond ? ` · conditions: ${escapeHtml(cond)}` : ''}</div><div class="popup-links"><a class="button" href="https://www.camptocamp.org/outings/${id}" target="_blank" rel="noopener">Open outing on Camptocamp</a></div><div class="muted">Source: Camptocamp (CC BY-SA)</div></div>`,
            )
            .addTo(this.map);
        });
        this.markers.set(id, new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(this.map));
      }
      for (const [id, marker] of this.markers) {
        if (!keep.has(id)) {
          marker.remove();
          this.markers.delete(id);
        }
      }
      const stamp = formatLastUpdate(Date.now());
      this.onHint(
        keep.size
          ? `${keep.size} Camptocamp outing${keep.size === 1 ? '' : 's'} in view · last update ${stamp}`
          : `No recent Camptocamp outings in view · last update ${stamp}`,
      );
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }
}
