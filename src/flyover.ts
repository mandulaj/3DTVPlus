// 3D Route Flyover camera controller.
import type * as maplibregl from 'maplibre-gl';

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
