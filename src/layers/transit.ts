// Public transport trailhead stops (Swiss transport.opendata.ch) with live departures, SBB timetable links, and route snapping.
import * as maplibregl from 'maplibre-gl';
import { interaction } from '../interaction';
import { h } from '../ui/dom';

const MIN_ZOOM = 11;
const API = 'https://transport.opendata.ch/v1';

interface Station {
  id: string;
  name: string;
  lng: number;
  lat: number;
}

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class TransitStops {
  enabled = false;
  onError: (message: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};
  onStartRoute: (at: [number, number]) => void = () => {};
  private markers = new Map<string, maplibregl.Marker>();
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
      this.onHint('Zoom in to see transit stops.');
      return;
    }
    const { lng, lat } = this.map.getCenter();
    const token = ++this.request;
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    try {
      const res = await fetch(`${API}/locations?x=${lat.toFixed(4)}&y=${lng.toFixed(4)}&type=station`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      });
      if (!res.ok) throw new Error(`Transit API: HTTP ${res.status}`);
      const data = await res.json();
      if (token !== this.request || !this.enabled) return;
      const stations: Station[] = ((data.stations ?? []) as any[])
        .filter((s) => s.id && Number.isFinite(s.coordinate?.x) && Number.isFinite(s.coordinate?.y))
        .slice(0, 30)
        .map((s) => ({ id: String(s.id), name: String(s.name), lat: Number(s.coordinate.x), lng: Number(s.coordinate.y) }));
      this.render(stations);
      this.onHint(stations.length ? null : 'No Swiss transit stops near map centre.');
    } catch (err) {
      if (token !== this.request || (err as Error).name === 'AbortError') return;
      this.onHint(null);
      this.onError((err as Error).message);
    }
  }

  private render(stations: Station[]): void {
    const keep = new Set(stations.map((s) => s.id));
    for (const [id, marker] of this.markers) {
      if (!keep.has(id)) {
        marker.remove();
        this.markers.delete(id);
      }
    }
    for (const s of stations) {
      if (this.markers.has(s.id)) continue;
      const el = h('div', { class: 'transit-pin', title: s.name }, '🚆');
      el.addEventListener('click', (ev) => {
        if (interaction.drawing) return;
        ev.stopPropagation();
        void this.openPopup(s);
      });
      this.markers.set(s.id, new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(this.map));
    }
  }

  private async openPopup(station: Station): Promise<void> {
    const sbbUrl = `https://www.sbb.ch/en?stops=${encodeURIComponent(JSON.stringify([{ label: station.name, value: station.id }]))}`;
    const body = h(
      'div',
      { class: 'popup' },
      h('h3', {}, station.name),
      h('div', { class: 'muted', 'data-deps': '1' }, 'Loading next departures…'),
      h(
        'div',
        { class: 'popup-links' },
        h('a', { class: 'button', href: sbbUrl, target: '_blank', rel: 'noopener' }, 'SBB timetable'),
        h('button', { type: 'button', class: 'button', onclick: () => { this.popup.remove(); this.onStartRoute([station.lng, station.lat]); } }, 'Plan from here'),
      ),
    );
    this.popup.setLngLat([station.lng, station.lat]).setDOMContent(body).addTo(this.map);
    try {
      const res = await fetch(`${API}/stationboard?id=${encodeURIComponent(station.id)}&limit=5`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return;
      const data = await res.json();
      const deps = ((data.stationboard ?? []) as any[]).map((d) => {
        const t = d.stop?.departure ? new Date(d.stop.departure).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        return `<tr><td><b>${escapeHtml(t)}</b></td><td>${escapeHtml(`${d.category ?? ''}${d.number ?? ''}`)} → ${escapeHtml(d.to ?? '')}</td></tr>`;
      });
      const slot = body.querySelector('[data-deps]');
      if (slot) slot.innerHTML = deps.length ? `<table>${deps.join('')}</table>` : 'No upcoming departures listed.';
    } catch {
      /* keep popup open */
    }
  }
}
