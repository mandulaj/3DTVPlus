// Tape measure between two points on the terrain: horizontal (2D) distance, straight-line 3D
// distance, distance over the ground, height difference and mean slope angle. On a touch screen,
// two fingers held still on the map for a moment lay it between them; with a mouse, "Measure from
// here" in the right-click bubble starts it and the next click ends it. The ends can be dragged.
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { ESC, onEscape } from './clickRouter';
import { elevations } from './elevation';
import { metresBetween, RAD, type Point } from './geo';
import { SLOT } from './map';
import { h } from './ui/dom';

const SOURCE = 'measure-tape';
const SAMPLES = 64;
const HOLD_MS = 450;
const STILL_PX = 12;

export interface Measurement {
  /** Horizontal distance, metres. */
  flat: number;
  /** Straight line between the two ends in 3D, metres. */
  straight: number;
  /** Along the ground between them, metres. */
  ground: number;
  /** Height of the second end minus the first, metres. */
  rise: number;
  /** Mean slope between the ends, degrees. */
  angle: number;
  /** Ground heights of the ends, metres. */
  from: number;
  to: number;
}

/** Evenly spaced points from `a` to `b` (both included). */
export function samplePoints(a: Point, b: Point, n = SAMPLES): Point[] {
  return Array.from({ length: n + 1 }, (_, i): Point => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}

/** The figures for a line sampled at `points` with ground `heights` (same length, first and last are the ends). */
export function measureLine(points: Point[], heights: number[]): Measurement {
  const flat = metresBetween(points[0], points[points.length - 1]);
  const from = heights[0];
  const to = heights[heights.length - 1];
  const rise = to - from;
  let ground = 0;
  for (let i = 1; i < points.length; i++) ground += Math.hypot(metresBetween(points[i - 1], points[i]), heights[i] - heights[i - 1]);
  return { flat, straight: Math.hypot(flat, rise), ground, rise, angle: flat > 0 ? Math.atan(Math.abs(rise) / flat) / RAD : 0, from, to };
}

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`);

export class MeasureTape {
  private ends: [maplibregl.Marker, maplibregl.Marker] | null = null;
  private label: maplibregl.Marker | null = null;
  private pending: maplibregl.Marker | null = null;
  private token = 0;

  constructor(private map: maplibregl.Map) {
    this.touchGesture();
    map.on('click', (event) => {
      if (!this.pending) return;
      const start = this.pending.getLngLat();
      this.pending.remove();
      this.pending = null;
      map.getCanvas().style.cursor = '';
      this.measure([start.lng, start.lat], [event.lngLat.lng, event.lngLat.lat]);
    });
    onEscape(ESC.drawing, () => {
      if (this.pending) {
        this.pending.remove();
        this.pending = null;
        map.getCanvas().style.cursor = '';
        return true;
      }
      if (this.ends) {
        this.clear();
        return true;
      }
      return false;
    });
  }

  /** Mouse: the first end is here; the next click on the map is the second. */
  startAt(at: Point): void {
    this.clear();
    this.pending = new maplibregl.Marker({ element: this.dot(), anchor: 'center' }).setLngLat(at).addTo(this.map);
    this.map.getCanvas().style.cursor = 'crosshair';
  }

  /** Lays the tape from `a` to `b` and works out the figures. */
  measure(a: Point, b: Point): void {
    this.clear();
    const ends = [a, b].map((at) => new maplibregl.Marker({ element: this.dot(), anchor: 'center', draggable: true }).setLngLat(at).addTo(this.map)) as [maplibregl.Marker, maplibregl.Marker];
    this.ends = ends;
    const update = () => void this.update();
    for (const end of ends) {
      end.on('drag', () => this.draw());
      end.on('dragend', update);
    }
    this.label = new maplibregl.Marker({ element: h('div', { class: 'measure-label' }), anchor: 'bottom', offset: [0, -8] }).setLngLat(a).addTo(this.map);
    this.draw();
    update();
  }

  clear(): void {
    this.token++;
    this.ends?.forEach((end) => end.remove());
    this.ends = null;
    this.label?.remove();
    this.label = null;
    (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
  }

  private points(): [Point, Point] | null {
    if (!this.ends) return null;
    const [a, b] = this.ends.map((end) => end.getLngLat());
    return [
      [a.lng, a.lat],
      [b.lng, b.lat],
    ];
  }

  /** The tape on the map (draped over the terrain) and its label at the middle. */
  private draw(): void {
    const ends = this.points();
    if (!ends) return;
    const data: GeoJSON.Feature = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: samplePoints(ends[0], ends[1], 16) } };
    const source = this.map.getSource(SOURCE) as GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      this.map.addSource(SOURCE, { type: 'geojson', data });
      this.map.addLayer({ id: `${SOURCE}-casing`, type: 'line', source: SOURCE, paint: { 'line-color': '#fff', 'line-width': 6, 'line-opacity': 0.9 }, layout: { 'line-cap': 'round' } }, SLOT.plan);
      this.map.addLayer({ id: SOURCE, type: 'line', source: SOURCE, paint: { 'line-color': '#f59e0b', 'line-width': 3, 'line-dasharray': [2, 1.2] }, layout: { 'line-cap': 'round' } }, SLOT.plan);
    }
    this.label?.setLngLat([(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2]);
  }

  private async update(): Promise<void> {
    const ends = this.points();
    const label = this.label?.getElement();
    if (!ends || !label) return;
    const token = ++this.token;
    const flat = metresBetween(ends[0], ends[1]);
    label.replaceChildren(this.close(), h('b', {}, km(flat)), h('span', { class: 'muted' }, ' · heights…'));
    const points = samplePoints(ends[0], ends[1]);
    let heights: number[];
    try {
      heights = await elevations(points);
    } catch {
      if (token === this.token) label.replaceChildren(this.close(), h('b', {}, km(flat)), h('span', { class: 'muted' }, ' · no heights'));
      return;
    }
    if (token !== this.token) return;
    const m = measureLine(points, heights);
    const sign = m.rise >= 0 ? '↑' : '↓';
    label.replaceChildren(
      this.close(),
      h('div', { class: 'measure-main' }, h('b', {}, km(m.flat)), h('span', {}, ` ${sign} ${Math.round(Math.abs(m.rise))} m · ${Math.round(m.angle)}°`)),
      h(
        'div',
        { class: 'measure-more' },
        h('span', { title: 'Straight line between the two points in 3D' }, `3D ${km(m.straight)}`),
        h('span', { title: 'Following the ground between them' }, ` · ground ${km(m.ground)}`),
      ),
      h('div', { class: 'measure-more' }, `${Math.round(m.from)} m → ${Math.round(m.to)} m`),
    );
  }

  private close(): HTMLElement {
    return h('button', { type: 'button', class: 'measure-close', title: 'Remove the tape (Esc)', onclick: () => this.clear() }, '×');
  }

  private dot(): HTMLElement {
    return h('div', { class: 'measure-end' });
  }

  /** Two fingers held still on the map for a moment: the tape between them. Moving them is a pinch as usual. */
  private touchGesture(): void {
    const canvas = this.map.getCanvas();
    let start: { x: number; y: number }[] | null = null;
    let timer: number | undefined;
    const cancel = () => {
      clearTimeout(timer);
      start = null;
    };
    canvas.addEventListener(
      'touchstart',
      (event) => {
        cancel();
        if (event.touches.length !== 2) return;
        const fingers = [...event.touches].map((t) => ({ x: t.clientX, y: t.clientY }));
        start = fingers;
        timer = window.setTimeout(() => {
          if (start !== fingers) return;
          const box = canvas.getBoundingClientRect();
          const [a, b] = fingers.map((f) => this.map.unproject([f.x - box.left, f.y - box.top]));
          cancel();
          navigator.vibrate?.(20);
          this.measure([a.lng, a.lat], [b.lng, b.lat]);
        }, HOLD_MS);
      },
      { passive: true },
    );
    canvas.addEventListener(
      'touchmove',
      (event) => {
        if (!start) return;
        const moved = [...event.touches].some((t, i) => start![i] && Math.hypot(t.clientX - start![i].x, t.clientY - start![i].y) > STILL_PX);
        if (moved || event.touches.length !== 2) cancel();
      },
      { passive: true },
    );
    canvas.addEventListener('touchend', cancel);
    canvas.addEventListener('touchcancel', cancel);
  }
}
