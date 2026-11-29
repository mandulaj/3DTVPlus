// 3D Route Flyover & Live GPS Breadcrumb tracker.
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { SLOT } from './map';
import { h, toast } from './ui/dom';

type Point = [lng: number, lat: number];
const RAD = Math.PI / 180;

function bearingBetween(a: Point, b: Point): number {
  const dLng = (b[0] - a[0]) * RAD;
  const lat1 = a[1] * RAD;
  const lat2 = b[1] * RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) / RAD) + 360) % 360;
}

function lerpAngle(a: number, b: number, t: number): number {
  const diff = ((((b - a) % 360) + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

export class FlyoverController {
  private raf = 0;
  private active = false;
  private speed = 1;
  private progress = 0;
  private lastTs = 0;
  private smoothBearing = 0;
  private coords: Point[] = [];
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
    this.onStep = onStep;
    this.onState = onState;
    this.progress = 0;
    this.active = true;
    this.lastTs = performance.now();
    this.smoothBearing = bearingBetween(coords[0], coords[Math.min(coords.length - 1, 5)]);
    this.onState(true, this.speed);
    this.tick(this.lastTs);
  }

  stop(): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.onState(false, this.speed);
  }

  private tick(ts: number): void {
    if (!this.active) return;
    const dt = Math.min(0.1, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    // Complete full route in ~35 s at 1x speed.
    this.progress = Math.min(1, this.progress + (dt * this.speed) / 35);
    const maxIdx = this.coords.length - 1;
    const fIdx = this.progress * maxIdx;
    const i0 = Math.min(maxIdx - 1, Math.floor(fIdx));
    const frac = fIdx - i0;
    const a = this.coords[i0];
    const b = this.coords[i0 + 1];
    const pos: Point = [a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac];
    const lookIdx = Math.min(maxIdx, i0 + Math.max(2, Math.floor(this.coords.length * 0.03)));
    const targetBearing = bearingBetween(pos, this.coords[lookIdx]);
    this.smoothBearing = lerpAngle(this.smoothBearing, targetBearing, Math.min(1, dt * 3));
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
