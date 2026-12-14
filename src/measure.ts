// Tape measure between two points on the terrain: horizontal (2D) distance, straight-line 3D
// distance, distance over the ground, height difference and mean slope angle. On a touch screen,
// two fingers held still on the map for a moment lay it between them; with a mouse, "Measure from
// here" in the right-click bubble starts it and the next click ends it. The ends can be dragged; a
// tap or click elsewhere on the map puts it away.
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

/**
 * Tick marks along a tape of `metres`: numbered major ticks every whole 1, 2, 5, 10, … km (at most ten;
 * none on a tape under 1 km) and small unnumbered minor ticks between them (at most fifty).
 */
export function tickSteps(metres: number): { major: number | null; minor: number } {
  let major: number | null = null;
  if (metres >= 1000) for (const step of [1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000]) if (metres / step <= 10) {
    major = step;
    break;
  }
  let minor = 100;
  for (const step of [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000]) {
    minor = step;
    if (metres / step <= 50 && (!major || major % step === 0)) break;
  }
  if (major && minor >= major) minor = major / 5;
  return { major, minor };
}

/** A circle of `radius` metres around `centre`, as a ring of points (for the dashed radius while dragging). */
function circle(centre: Point, radius: number, n = 96): Point[] {
  const dLat = radius / 111320;
  const dLng = dLat / Math.cos(centre[1] * RAD);
  return Array.from({ length: n + 1 }, (_, i): Point => {
    const a = (2 * Math.PI * i) / n;
    return [centre[0] + dLng * Math.cos(a), centre[1] + dLat * Math.sin(a)];
  });
}

const km = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2)} km` : `${Math.round(m)} m`);

export class MeasureTape {
  private ends: [maplibregl.Marker, maplibregl.Marker] | null = null;
  private label: maplibregl.Marker | null = null;
  private pending: maplibregl.Marker | null = null;
  private ticks: maplibregl.Marker[] = [];
  private arrows: maplibregl.Marker[] = [];
  /** Upright "1 km", "2 km", … beside the major ticks (on the ground they would be squashed flat). */
  private numbers: maplibregl.Marker[] = [];
  private token = 0;
  /** While an end is dragged: the other end, centre of the dashed radius circle. */
  private pivot: Point | null = null;
  private busy = false;
  private again = false;

  constructor(private map: maplibregl.Map) {
    this.touchGesture();
    map.on('click', (event) => {
      // A temporary tool: a tap or click elsewhere on the map puts the tape away.
      if (!this.pending) {
        if (this.ends) this.clear();
        return;
      }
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
    this.pending = new maplibregl.Marker({ element: this.dot('A'), anchor: 'center' }).setLngLat(at).addTo(this.map);
    this.map.getCanvas().style.cursor = 'crosshair';
  }

  /** Lays the tape from `a` to `b` and works out the figures. */
  measure(a: Point, b: Point): void {
    this.clear();
    const ends = [a, b].map((at, i) => new maplibregl.Marker({ element: this.dot(i ? 'B' : 'A'), anchor: 'center', draggable: true }).setLngLat(at).addTo(this.map)) as [maplibregl.Marker, maplibregl.Marker];
    this.ends = ends;
    const update = () => void this.update();
    ends.forEach((end, i) => {
      end.on('dragstart', () => {
        const other = ends[1 - i].getLngLat();
        this.pivot = [other.lng, other.lat];
      });
      // Live while dragging: the line, circle and ticks at once, the heights as fast as they come.
      end.on('drag', () => {
        this.draw();
        update();
      });
      end.on('dragend', () => {
        this.pivot = null;
        this.draw();
        update();
      });
    });
    this.label = new maplibregl.Marker({ element: h('div', { class: 'measure-label' }), anchor: 'bottom', offset: [0, -22] }).setLngLat(a).addTo(this.map);
    this.draw();
    update();
  }

  clear(): void {
    this.token++;
    this.ends?.forEach((end) => end.remove());
    this.ends = null;
    this.label?.remove();
    this.label = null;
    for (const tick of this.ticks) tick.remove();
    this.ticks = [];
    for (const arrow of this.arrows) arrow.remove();
    this.arrows = [];
    for (const number of this.numbers) number.remove();
    this.numbers = [];
    this.pivot = null;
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
    const features: GeoJSON.Feature[] = [{ type: 'Feature', properties: { kind: 'tape' }, geometry: { type: 'LineString', coordinates: samplePoints(ends[0], ends[1], 16) } }];
    const flat = metresBetween(ends[0], ends[1]);
    if (this.pivot) features.push({ type: 'Feature', properties: { kind: 'radius' }, geometry: { type: 'LineString', coordinates: circle(this.pivot, flat) } });
    const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
    const source = this.map.getSource(SOURCE) as GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      this.map.addSource(SOURCE, { type: 'geojson', data });
      const tape = ['==', ['get', 'kind'], 'tape'] as maplibregl.FilterSpecification;
      this.map.addLayer({ id: `${SOURCE}-radius`, type: 'line', source: SOURCE, filter: ['==', ['get', 'kind'], 'radius'], paint: { 'line-color': '#f59e0b', 'line-width': 2, 'line-opacity': 0.85, 'line-dasharray': [1, 2] } }, SLOT.plan);
      this.map.addLayer({ id: `${SOURCE}-casing`, type: 'line', source: SOURCE, filter: tape, paint: { 'line-color': '#fff', 'line-width': 6, 'line-opacity': 0.9 }, layout: { 'line-cap': 'round' } }, SLOT.plan);
      this.map.addLayer({ id: SOURCE, type: 'line', source: SOURCE, filter: tape, paint: { 'line-color': '#f59e0b', 'line-width': 3, 'line-dasharray': [2, 1.2] }, layout: { 'line-cap': 'round' } }, SLOT.plan);
    }
    this.label?.setLngLat([(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2]);
    this.drawTicks(ends, flat);
  }

  /** Tick marks lying on the ground across the tape (minor small, major longer and numbered in km),
   *  and arrows between them pointing from A to B: the way the rise is measured. */
  private drawTicks(ends: [Point, Point], flat: number): void {
    const { major, minor } = tickSteps(flat);
    const at = (t: number): Point => [ends[0][0] + (ends[1][0] - ends[0][0]) * t, ends[0][1] + (ends[1][1] - ends[0][1]) * t];
    const bearing = (Math.atan2((ends[1][0] - ends[0][0]) * Math.cos(ends[0][1] * RAD), ends[1][1] - ends[0][1]) * 180) / Math.PI;
    const wanted: { d: number; major: boolean }[] = [];
    for (let d = minor; d < flat - minor * 0.3; d += minor) wanted.push({ d, major: major !== null && Math.abs(d / major - Math.round(d / major)) < 1e-6 });
    while (this.ticks.length > wanted.length) this.ticks.pop()!.remove();
    while (this.ticks.length < wanted.length) {
      const el = h('div', { class: 'measure-tick' }, h('i'));
      this.ticks.push(new maplibregl.Marker({ element: el, anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat(ends[0]).addTo(this.map));
    }
    this.ticks.forEach((tick, i) => {
      const { d, major: big } = wanted[i];
      tick.setLngLat(at(d / flat)).setRotation(bearing);
      tick.getElement().classList.toggle('major', big);
    });
    const majors = wanted.filter((w) => w.major);
    while (this.numbers.length > majors.length) this.numbers.pop()!.remove();
    while (this.numbers.length < majors.length) this.numbers.push(new maplibregl.Marker({ element: h('div', { class: 'measure-km' }), anchor: 'left', offset: [11, 0] }).setLngLat(ends[0]).addTo(this.map));
    this.numbers.forEach((number, i) => {
      number.setLngLat(at(majors[i].d / flat));
      number.getElement().textContent = `${majors[i].d / 1000} km`;
    });
    // A few arrows, halfway between ticks, spread along the tape.
    const marks = [0, ...wanted.map((w) => w.d / flat), 1];
    const halves = marks.slice(1).map((t, i) => (t + marks[i]) / 2);
    const every = Math.max(1, Math.ceil(halves.length / 5));
    const mids = halves.filter((_, i) => i % every === Math.floor(every / 2));
    while (this.arrows.length > mids.length) this.arrows.pop()!.remove();
    while (this.arrows.length < mids.length) this.arrows.push(new maplibregl.Marker({ element: h('div', { class: 'measure-arrow' }), anchor: 'center', pitchAlignment: 'map', rotationAlignment: 'map' }).setLngLat(ends[0]).addTo(this.map));
    this.arrows.forEach((arrow, i) => arrow.setLngLat(at(mids[i])).setRotation(bearing));
  }

  /** Works the figures out again; while one lookup is running, only the latest position waits for the next. */
  private async update(): Promise<void> {
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      await this.compute();
    } finally {
      this.busy = false;
    }
    if (this.again) {
      this.again = false;
      void this.update();
    }
  }

  private async compute(): Promise<void> {
    const ends = this.points();
    const label = this.label?.getElement();
    if (!ends || !label) return;
    const token = ++this.token;
    const flat = metresBetween(ends[0], ends[1]);
    // Keep the last figures while dragging (no flicker); only the very first time say they are coming.
    if (!label.childElementCount) label.replaceChildren(this.close(), h('b', {}, km(flat)), h('span', { class: 'muted' }, ' · heights…'));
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
      h('div', { class: 'measure-main' }, h('b', {}, km(m.flat)), h('span', { title: 'Height difference from A to B, and the mean slope' }, ` ${sign} ${Math.round(Math.abs(m.rise))} m · ${Math.round(m.angle)}°`)),
      h(
        'div',
        { class: 'measure-more' },
        h('span', { title: 'Straight line between the two points in 3D' }, `3D ${km(m.straight)}`),
        h('span', { title: 'Following the ground between them' }, ` · ground ${km(m.ground)}`),
      ),
      h('div', { class: 'measure-more' }, `A ${Math.round(m.from)} m → B ${Math.round(m.to)} m`),
    );
  }

  private close(): HTMLElement {
    return h('button', { type: 'button', class: 'measure-close', title: 'Remove the tape (Esc)', onclick: () => this.clear() }, '×');
  }

  /** An end of the tape: A, where it is measured from, and B, where to (rise is B minus A). */
  private dot(name?: 'A' | 'B'): HTMLElement {
    return h('div', { class: `measure-end${name === 'B' ? ' finish' : ''}`, title: name === 'B' ? 'Finish (B): drag to move' : 'Start (A): drag to move' }, name ?? '');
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
