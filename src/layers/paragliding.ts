// Paragliding take-off & landing sites from OpenStreetMap (sport=free_flying).
import * as maplibregl from 'maplibre-gl';
import { interaction } from '../interaction';
import { groundBounds } from '../viewport';
import { h } from '../ui/dom';

const MIN_ZOOM = 10;
const OVERPASS = 'https://overpass-api.de/api/interpreter';

interface Site {
  id: number;
  lat: number;
  lng: number;
  name: string;
  kind: 'takeoff' | 'landing';
  ele?: string;
  orientations?: string;
}

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class ParaglidingSites {
  enabled = false;
  onError: (message: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};
  private markers = new Map<number, maplibregl.Marker>();
  private cache = new Map<string, Site[]>();
  private timer: number | undefined;
  private request = 0;
  private controller: AbortController | null = null;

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
      this.controller?.abort();
      this.clearMarkers();
      this.onHint(null);
      return;
    }
    this.schedule(0);
  }

  private clearMarkers(): void {
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
  }

  private schedule(delay = 350): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.load(), delay);
  }

  private async load(): Promise<void> {
    if (!this.enabled) return;
    if (this.map.getZoom() < MIN_ZOOM) {
      this.clearMarkers();
      this.onHint('Zoom in to see launch & landing sites.');
      return;
    }
    const b = groundBounds(this.map, 45);
    const key = [b.south, b.west, b.north, b.east].map((v) => (Math.round(v * 10) / 10).toFixed(1)).join(',');
    const cached = this.cache.get(key);
    if (cached) {
      this.render(cached);
      this.onHint(null);
      return;
    }
    const token = ++this.request;
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    this.onHint('Loading launch & landing sites…');
    const query = `[out:json][timeout:15];(node["sport"="free_flying"](${b.south.toFixed(3)},${b.west.toFixed(3)},${b.north.toFixed(3)},${b.east.toFixed(3)});node["free_flying:site"](${b.south.toFixed(3)},${b.west.toFixed(3)},${b.north.toFixed(3)},${b.east.toFixed(3)}););out body 120;`;
    try {
      const res = await fetch(OVERPASS, { method: 'POST', body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
      if (!res.ok) throw new Error(`OSM launches: HTTP ${res.status}`);
      const data = await res.json();
      if (token !== this.request || !this.enabled) return;
      const sites: Site[] = ((data.elements ?? []) as any[])
        .filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lon))
        .map((e) => {
          const t = e.tags ?? {};
          const isLanding = t['free_flying:site'] === 'landing' || t.aeroway === 'landing' || /land/i.test(String(t.name ?? ''));
          const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].filter((d) => t[`free_flying:site_orientation:${d}`] === 'yes' || t[`free_flying:site_orientation:${d.toLowerCase()}`] === 'yes');
          return {
            id: Number(e.id),
            lat: Number(e.lat),
            lng: Number(e.lon),
            name: String(t.name ?? (isLanding ? 'Landing' : 'Launch')),
            kind: isLanding ? 'landing' : 'takeoff',
            ele: t.ele ? String(t.ele) : undefined,
            orientations: dirs.length ? dirs.join(' · ') : t['free_flying:site_orientation'] ? String(t['free_flying:site_orientation']) : undefined,
          };
        });
      this.cache.set(key, sites);
      if (this.cache.size > 30) this.cache.delete(this.cache.keys().next().value!);
      this.render(sites);
      this.onHint(sites.length ? null : 'No OSM launch/landing sites in view.');
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }

  private render(sites: Site[]): void {
    const keep = new Set(sites.map((s) => s.id));
    for (const [id, marker] of this.markers) {
      if (!keep.has(id)) {
        marker.remove();
        this.markers.delete(id);
      }
    }
    for (const s of sites) {
      if (this.markers.has(s.id)) continue;
      const el = h('div', { class: `pg-pin ${s.kind}`, title: `${s.name} (${s.kind})` }, s.kind === 'takeoff' ? '🪂' : 'L');
      el.addEventListener('click', (ev) => {
        if (interaction.drawing) return;
        ev.stopPropagation();
        const rows = [
          ['Type', s.kind === 'takeoff' ? 'Take-off' : 'Landing'],
          ['Elevation', s.ele ? `${s.ele} m` : ''],
          ['Wind directions', s.orientations ?? ''],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => `<tr><td class="muted">${k}</td><td>${escapeHtml(v)}</td></tr>`)
          .join('');
        this.popup
          .setLngLat([s.lng, s.lat])
          .setHTML(`<div class="popup"><h3>${escapeHtml(s.name)}</h3><table>${rows}</table><div class="muted">Source: OpenStreetMap</div></div>`)
          .addTo(this.map);
      });
      this.markers.set(s.id, new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(this.map));
    }
  }
}
