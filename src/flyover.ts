// 3D Route Flyover & Live GPS Breadcrumb tracker.
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { SLOT } from './map';
import { h, toast } from './ui/dom';

type Point = [lng: number, lat: number];
const RAD = Math.PI / 180;

export function bearingBetween(a: Point, b: Point): number {
  const dLng = (b[0] - a[0]) * RAD;
  const lat1 = a[1] * RAD;
  const lat2 = b[1] * RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  if (x === 0 && y === 0) return NaN;
  return ((Math.atan2(y, x) / RAD) + 360) % 360;
}

export function lerpAngle(a: number, b: number, t: number): number {
  if (!Number.isFinite(b)) return a;
  const diff = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

/** Sample position and look-ahead point along a polyline by normalized distance fraction [0, 1]. */
export function sampleAlongRoute(
  coords: Point[],
  cumDist: number[],
  fraction: number,
  lookAheadM = 280,
): { pos: Point; lookAt: Point } {
  const f = Math.max(0, Math.min(1, fraction));
  const total = cumDist[cumDist.length - 1] || 0;
  const atDist = (target: number): Point => {
    const d = Math.max(0, Math.min(total, target));
    let lo = 0;
    let hi = cumDist.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cumDist[mid] <= d) lo = mid;
      else hi = mid;
    }
    const span = cumDist[hi] - cumDist[lo];
    const t = span > 0 ? (d - cumDist[lo]) / span : 0;
    const a = coords[lo];
    const b = coords[hi];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const d = f * total;
  return { pos: atDist(d), lookAt: atDist(Math.min(total, d + lookAheadM)) };
}

export class FlyoverController {
  private raf = 0;
  private active = false;
  private speed = 1;
  private progress = 0;
  private lastTs = 0;
  private smoothBearing = 0;
  private coords: Point[] = [];
  private cumDist: number[] = [];
  private onStep: (coord: Point, fraction: number) => void = () => {};
  private onState: (playing: boolean, speed: number) => void = () => {};

  constructor(private map: maplibregl.Map) {
    const cancel = () => {
      if (this.active) this.stop();
    };
    map.on('dragstart', cancel);
    map.on('wheel', cancel);
  }

  get isPlaying(): boolean {
    return this.active;
  }

  cycleSpeed(): number {
    this.speed = this.speed === 1 ? 2 : this.speed === 2 ? 4 : 1;
    this.onState(this.active, this.speed);
    return this.speed;
  }

  start(coords: Point[], onStep: (coord: Point, fraction: number) => void, onState: (playing: boolean, speed: number) => void): void {
    if (coords.length < 2) return;
    this.stop();
    this.coords = coords;
    this.cumDist = [0];
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1];
      const b = coords[i];
      const dx = (b[0] - a[0]) * 111320 * Math.cos(((a[1] + b[1]) * 0.5) * RAD);
      const dy = (b[1] - a[1]) * 111320;
      this.cumDist.push(this.cumDist[i - 1] + Math.hypot(dx, dy));
    }
    this.onStep = onStep;
    this.onState = onState;
    this.progress = 0;
    this.active = true;
    this.lastTs = 0;
    const init = sampleAlongRoute(this.coords, this.cumDist, 0, 300);
    const b0 = bearingBetween(init.pos, init.lookAt);
    this.smoothBearing = Number.isFinite(b0) ? b0 : this.map.getBearing();
    this.onState(true, this.speed);
    this.raf = requestAnimationFrame((ts) => this.tick(ts));
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.onState(false, this.speed);
  }

  private tick(ts: number): void {
    if (!this.active) return;
    // Use rAF's own clock so dt is never negative (performance.now() can lead vsync timestamps).
    const dt = this.lastTs > 0 ? Math.max(0, Math.min(0.1, (ts - this.lastTs) / 1000)) : 0;
    this.lastTs = ts;
    // Complete full route in ~35 s at 1x speed.
    this.progress = Math.max(0, Math.min(1, this.progress + (dt * this.speed) / 35));
    const { pos, lookAt } = sampleAlongRoute(this.coords, this.cumDist, this.progress, 280);
    const targetBearing = bearingBetween(pos, lookAt);
    this.smoothBearing = lerpAngle(this.smoothBearing, targetBearing, Math.min(1, Math.max(0.05, dt * 3)));
    this.map.jumpTo({ center: pos, zoom: Math.max(13.5, Math.min(15.5, this.map.getZoom())), pitch: 65, bearing: this.smoothBearing });
    this.onStep(pos, this.progress);
    if (this.progress >= 1) {
      this.stop();
      return;
    }
    this.raf = requestAnimationFrame((next) => this.tick(next));
  }
}

const GPS_SOURCE = 'live-gps';
const GPS_LINE = 'live-gps-line';

export class LiveGps {
  private watchId: number | null = null;
  private breadcrumb: Point[] = [];
  private marker: maplibregl.Marker | null = null;
  private pill = h('div', { class: 'gps-pill', hidden: true });
  readonly button: HTMLButtonElement;

  constructor(
    private map: maplibregl.Map,
    private getRoute: () => Point[],
  ) {
    this.button = h(
      'button',
      {
        type: 'button',
        class: 'gps-toggle',
        title: 'Live GPS position & breadcrumb trail',
        onclick: () => (this.watchId === null ? this.start() : this.stop()),
      },
      '📍',
    );
    document.body.append(this.button, this.pill);
  }

  private start(): void {
    if (!('geolocation' in navigator)) return toast('Geolocation is not supported in this browser.');
    this.button.classList.add('on');
    this.pill.hidden = false;
    this.pill.textContent = 'GPS: locating…';
    let centered = false;
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const pt: Point = [pos.coords.longitude, pos.coords.latitude];
        if (!this.marker) {
          this.marker = new maplibregl.Marker({ element: h('div', { class: 'gps-dot' }) }).setLngLat(pt).addTo(this.map);
        } else {
          this.marker.setLngLat(pt);
        }
        if (!centered) {
          centered = true;
          this.map.easeTo({ center: pt, zoom: Math.max(14, this.map.getZoom()), duration: 700 });
        }
        const prev = this.breadcrumb[this.breadcrumb.length - 1];
        if (!prev || Math.hypot((pt[0] - prev[0]) * 76000, (pt[1] - prev[1]) * 111320) >= 8) {
          this.breadcrumb.push(pt);
          this.updateLine();
        }
        const alt = pos.coords.altitude != null ? `${Math.round(pos.coords.altitude)} m` : '';
        const acc = `±${Math.round(pos.coords.accuracy)} m`;
        const route = this.getRoute();
        let remText = '';
        if (route.length >= 2) {
          const end = route[route.length - 1];
          const kmToEnd = Math.hypot((end[0] - pt[0]) * 76, (end[1] - pt[1]) * 111.32);
          remText = ` · ${kmToEnd.toFixed(1)} km to finish`;
        }
        this.pill.textContent = `GPS ${alt ? `${alt} · ` : ''}${acc}${remText}`;
      },
      (err) => {
        toast(`GPS unavailable: ${err.message}`);
        this.stop();
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  }

  private updateLine(): void {
    const data: GeoJSON.Feature = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.breadcrumb } };
    const src = this.map.getSource(GPS_SOURCE) as GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      return;
    }
    this.map.addSource(GPS_SOURCE, { type: 'geojson', data });
    this.map.addLayer(
      { id: GPS_LINE, type: 'line', source: GPS_SOURCE, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#2563eb', 'line-width': 3.5, 'line-opacity': 0.85 } },
      SLOT.line,
    );
  }

  stop(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.button.classList.remove('on');
    this.pill.hidden = true;
    this.marker?.remove();
    this.marker = null;
  }
}
