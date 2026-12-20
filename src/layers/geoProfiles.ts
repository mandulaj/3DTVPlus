// Geological cross-sections of the Geological Atlas of Switzerland 1:25000 (swisstopo): where each
// section runs is drawn as a line; a click opens the section itself, the atlas's own plate (a PDF),
// in a card over the map.
//
// The lines are read from swisstopo's API when the layer is first switched on (about 900 of them,
// in pages); nothing is stored with the site.
import type * as maplibregl from 'maplibre-gl';
import { LngLatBounds as maplibreglBounds } from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { ESC, RANK, offer, onEscape } from '../clickRouter';
import { interaction } from '../interaction';
import { SLOT } from '../map';
import { h, info, slider } from '../ui/dom';
import { registerSheet, sheetClosed, sheetOpened } from '../ui/sheetHost';
import { isPhone } from '../ui/viewportMode';
import { status } from '../ui/status';
import { elevations } from '../elevation';
import { joinLines, linesOf } from '../trackStats';
import { metresBetween, RAD, type Point } from '../geo';
import { SectionCurtain } from './sectionCurtain';
import { drawingBottom, heightAt, offsetRange, placeSection, plateScale, shiftCurtainLine, VERTICAL_OFFSET, type PlatePoint } from './sectionPlacement';
import type { Plate } from './sectionPlate';
import { KEYS, readJson, writeJson } from '../util/store';

const LAYER = 'ch.swisstopo.geologie-geologischer_atlas_profile';
const API = 'https://api3.geo.admin.ch/rest/services/all/MapServer/identify';
const SWITZERLAND = '5.8,45.7,10.6,47.9';
const PAGE = 200;
const SOURCE = 'geo-profiles';
const LINE = 'geo-profiles-line';
const CASING = 'geo-profiles-casing';
const MARKED = 'geo-profiles-marked';
const COLOUR = '#c026d3';
const MAX_PLACED = 200;

interface StoredPlacement {
  ends: [PlatePoint, PlatePoint];
  offsetX: number;
  offsetY: number;
  flip: boolean;
}

function storedPlacement(id: string): StoredPlacement | null {
  // Where the ends of sections were set on their plates, by section id.
  const hit = readJson<Record<string, unknown>>(KEYS.sections, {})[id];
  if (!Array.isArray(hit) || ![4, 5, 7].includes(hit.length) || !hit.every(Number.isFinite)) return null;
  return {
    ends: [{ x: hit[0], y: hit[1] }, { x: hit[2], y: hit[3] }],
    offsetX: hit.length >= 5 ? hit[4] : 0,
    offsetY: hit.length === 7 ? hit[5] : 0,
    flip: hit.length === 7 ? hit[6] !== 0 : false,
  };
}

function storePlacement(id: string, points: [PlatePoint, PlatePoint] | null, offsetX = 0, offsetY = 0, flip = false): void {
  const all = readJson<Record<string, number[]>>(KEYS.sections, {});
  if (points) {
    const coords = [points[0].x, points[0].y, points[1].x, points[1].y].map((v) => Math.round(v * 10) / 10);
    delete all[id]; // re-insert: the newest placements come last
    all[id] = offsetX || offsetY || flip ? [...coords, Math.round(offsetX), Math.round(offsetY), flip ? 1 : 0] : coords;
    // Keep the most recent ones only (key order is insertion order, apart from integer-like ids).
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_PLACED))) delete all[old];
  } else delete all[id];
  writeJson(KEYS.sections, all); // else this visit only
}

/** Only swisstopo's own addresses are opened or embedded. */
const trusted = (url: unknown): string | null => (typeof url === 'string' && /^https:\/\/([a-z0-9-]+\.)*(geo\.admin\.ch|swisstopo\.admin\.ch|swissgeol\.ch)\//.test(url) ? url : null);

export interface Profile {
  id: string;
  /** Atlas sheet, e.g. "Elm (LK 1174)". */
  sheet: string;
  plate: string;
  section: string;
  kind: string;
  author: string;
  edition: number | null;
  scale: string;
  exaggeration: number | null;
  pdf: string | null;
  viewer: string | null;
}

/** What the menu and the card say about a section, from swisstopo's attributes. */
export function describeProfile(id: string, a: Record<string, unknown>): Profile {
  const number = (value: unknown) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(value) : null);
  return {
    id,
    sheet: String(a.ga25_name ?? 'Geological atlas'),
    plate: String(a.plate_no ?? ''),
    section: String(a.section_no ?? ''),
    kind: String(a.section_type_en ?? ''),
    author: String(a.author ?? ''),
    edition: number(a.ga25_edition),
    scale: String(a.scale ?? ''),
    exaggeration: number(a.vert_exag),
    pdf: trusted(a.link_original),
    viewer: trusted(a.swissgeol_link_en),
  };
}

export const profileTitle = (p: Profile): string => `${p.sheet}${p.section ? `, section ${p.section}` : ''}${p.plate ? ` (plate ${p.plate})` : ''}`;
export const profileFacts = (p: Profile): string =>
  [p.kind, p.scale, p.exaggeration && p.exaggeration !== 1 ? `heights ×${p.exaggeration}` : '', p.author, p.edition ? String(p.edition) : ''].filter(Boolean).join(' · ');

export class GeoProfiles {
  enabled = false;
  onError: (message: string) => void = () => {};
  private loading: Promise<GeoJSON.Feature[]> | null = null;
  private card = h('div', { class: 'section-card', hidden: true });
  private curtain: SectionCurtain;
  private plates = new Map<string, Promise<Plate>>();
  private current: Profile | null = null;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {
    document.body.append(this.card);
    this.curtain = new SectionCurtain(map);
    onEscape(ESC.card, () => {
      if (this.card.hidden) return false;
      this.close();
      return true;
    });
    registerSheet('section', { close: () => this.close() });
  }

  async setEnabled(on: boolean): Promise<void> {
    this.enabled = on;
    if (!on) {
      for (const id of [LINE, CASING, MARKED]) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', 'none');
      this.close();
      return;
    }
    this.mount();
    for (const id of [LINE, CASING, MARKED]) this.map.setLayoutProperty(id, 'visibility', 'visible');
    try {
      this.loading ??= status.track('geo-profiles', 'Loading geological cross-sections…', this.fetchAll());
      const features = await this.loading;
      (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
    } catch (error) {
      this.loading = null; // try again next time it is switched on
      this.onError(`Geological cross-sections could not be loaded: ${(error as Error).message}`);
    }
  }

  private async fetchAll(): Promise<GeoJSON.Feature[]> {
    const features: GeoJSON.Feature[] = [];
    for (let offset = 0; offset < 5000; offset += PAGE) {
      const query = new URLSearchParams({
        geometryType: 'esriGeometryEnvelope',
        geometry: SWITZERLAND,
        mapExtent: SWITZERLAND,
        imageDisplay: '500,500,96',
        sr: '4326',
        tolerance: '0',
        layers: `all:${LAYER}`,
        returnGeometry: 'true',
        geometryFormat: 'geojson',
        lang: 'en',
        limit: String(PAGE),
        offset: String(offset),
      });
      const response = await fetch(`${API}?${query}`, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const results: any[] = (await response.json()).results ?? [];
      for (const result of results) {
        if (!result.geometry) continue;
        // Only what the card shows travels with the line (nested values do not survive the map's tiles).
        features.push({ type: 'Feature', geometry: result.geometry, properties: describeProfile(String(result.featureId ?? result.id), result.properties ?? result.attributes ?? {}) as unknown as GeoJSON.GeoJsonProperties });
      }
      if (results.length < PAGE) break;
    }
    return features;
  }

  private mount(): void {
    const map = this.map;
    if (map.getSource(SOURCE)) return;
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    map.addSource(SOURCE, { type: 'geojson', data: empty, attribution: 'Cross-sections © <a href="https://www.swisstopo.admin.ch" target="_blank">swisstopo</a> (Geological Atlas 1:25000)' });
    map.addSource(MARKED, { type: 'geojson', data: empty });
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    map.addLayer({ id: MARKED, type: 'line', source: MARKED, layout: round, paint: { 'line-color': '#00d5ff', 'line-width': 12, 'line-opacity': 0.9 } }, SLOT.lineHighlight);
    map.addLayer({ id: CASING, type: 'line', source: SOURCE, layout: round, paint: { 'line-color': '#ffffff', 'line-opacity': 0.8, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 2.5, 13, 6] } }, SLOT.line);
    map.addLayer({ id: LINE, type: 'line', source: SOURCE, layout: round, paint: { 'line-color': COLOUR, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 1.2, 13, 3], 'line-dasharray': [3, 1.2] } }, SLOT.line);
    map.on('click', (event) => {
      if (!this.enabled || interaction.drawing) return;
      const { x, y } = event.point;
      const hits = map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: [CASING] });
      const seen = new Set<string>();
      const profiles = hits.map((f) => f.properties as unknown as Profile).filter((p) => !seen.has(p.id) && seen.add(p.id));
      if (!profiles.length) return;
      offer(event, RANK.line, () => {
        // One section under the click opens at once; where several cross, the popup lets one be picked.
        if (profiles.length === 1) return this.open(profiles[0]);
        const list = h('div', { class: 'popup' }, h('h3', {}, 'Geological cross-sections here'));
        for (const profile of profiles) {
          list.append(h('div', { class: 'popup-links' }, h('button', { type: 'button', class: 'button', onclick: () => { this.popup.remove(); this.open(profile); } }, profileTitle(profile))));
        }
        this.popup.setLngLat(event.lngLat).setDOMContent(list).addTo(map);
      });
    });
    map.on('mouseenter', CASING, () => interaction.setHover(map, LINE, true));
    map.on('mouseleave', CASING, () => interaction.setHover(map, LINE, false));
  }

  /** Shows a section in the card and marks its line. */
  private async open(profile: Profile): Promise<void> {
    this.current = profile;
    this.curtain.hide();
    const all = (await this.loading?.catch(() => [])) ?? [];
    (this.map.getSource(MARKED) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: all.filter((f) => (f.properties as unknown as Profile).id === profile.id) });
    // Phone browsers show no PDF inside a page (a blank frame or only the cover): a link there.
    const inline = !isPhone();
    const body = !profile.pdf
      ? h('div', { class: 'muted section-card-note' }, 'No plate online')
      : inline
        ? // The plate is a PDF, shown by the browser's own viewer (zoom and pan inside it). Its first page is a
          // cover sheet with the section's details; the drawing is on the second.
          h('iframe', { class: 'section-card-plate', src: `${profile.pdf}#page=2&view=FitH&toolbar=0`, title: profileTitle(profile), loading: 'lazy' })
        : h(
            'div',
            { class: 'section-card-note' },
            h('a', { class: 'section-card-open', href: profile.pdf, target: '_blank', rel: 'noopener' }, 'Open plate (PDF) ↗'),
            h('div', { class: 'muted' }, 'The drawing is on page 2. ⛰ Show in 3D stands it up in the terrain.'),
          );
    this.fill(profile, body, !inline && Boolean(profile.pdf));
  }

  /** The card: heading, links and whatever is shown under them. `compact` leaves the map free (the section stands in it). */
  private fill(profile: Profile, body: HTMLElement, compact: boolean, placement?: { note: string; warn: string }): void {
    const links = h('span', { class: 'section-card-links' });
    if (profile.pdf) {
      links.append(
        this.curtain.shown
          ? h('button', { type: 'button', onclick: () => void this.open(profile) }, 'Back to the plate')
          : h('button', { type: 'button', class: 'primary', title: 'Stand the section up in the terrain, along its line', onclick: () => void this.showIn3d(profile) }, '⛰ Show in 3D'),
      );
      if (this.curtain.shown) links.append(h('button', { type: 'button', title: 'Mark the two ends on the plate again', onclick: () => void this.showIn3d(profile, true) }, 'Set again'));
      links.append(h('a', { href: profile.pdf, target: '_blank', rel: 'noopener' }, 'Open full size'));
    }
    if (profile.viewer) links.append(h('a', { href: profile.viewer, target: '_blank', rel: 'noopener', title: 'swisstopo\'s 3D geology viewer' }, 'swissgeol.ch'));
    const close = h('button', { type: 'button', class: 'weather-card-close', title: 'Close (Esc)', onclick: () => this.close() }, '×');
    this.card.replaceChildren(
      h(
        'header',
        {},
        h(
          'div',
          {},
          h('b', {}, profileTitle(profile)),
          ' ',
          info(`${placement ? `${placement.note} ` : ''}Source: Geological Atlas of Switzerland 1:25000 © swisstopo.`, [{ label: 'swisstopo', href: 'https://www.swisstopo.admin.ch/en/geological-atlas-of-switzerland-1-25000' }]),
          h('div', { class: 'muted' }, profileFacts(profile), placement?.warn ? h('span', { class: 'badge section-card-warn' }, placement.warn) : null),
        ),
        links,
        close,
      ),
      body,
    );
    this.card.classList.toggle('compact', compact);
    // Marking the ends: on a phone the card takes most of the screen.
    this.card.classList.toggle('picking', body.classList.contains('section-place'));
    this.card.hidden = false;
    document.body.classList.add('section-open');
    sheetOpened('section');
  }

  /** The section's line as one path from end to end, with the distance in metres to each of its points. */
  private async pathOf(profile: Profile): Promise<{ points: Point[]; along: number[] } | null> {
    const all = (await this.loading?.catch(() => [])) ?? [];
    const feature = all.find((f) => (f.properties as unknown as Profile).id === profile.id);
    if (!feature) return null;
    // The API gives a bent section as pieces in no order: joined, the longest run is the section.
    const points = joinLines(linesOf(feature.geometry) as Point[][]).sort((a, b) => b.length - a.length)[0];
    if (!points || points.length < 2) return null;
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + metresBetween(points[i - 1], points[i]));
    return { points, along };
  }

  /**
   * Stands the section up in the terrain. The plate does not say where it stands, so the first
   * time its two ends are marked on it by hand (remembered afterwards); `again` asks anew.
   */
  private async showIn3d(profile: Profile, again = false): Promise<void> {
    if (!profile.pdf) return;
    this.fill(profile, h('div', { class: 'muted section-card-note' }, 'Drawing the plate…'), false);
    let plate: Plate;
    try {
      let rendering = this.plates.get(profile.id);
      if (!rendering) {
        const pdf = profile.pdf;
        rendering = status.track('section-plate', 'Drawing the cross-section…', import('./sectionPlate').then((module) => module.renderPlate(pdf)));
        this.plates.set(profile.id, rendering);
        if (this.plates.size > 4) this.plates.delete(this.plates.keys().next().value!);
      }
      plate = await rendering;
    } catch (error) {
      this.plates.delete(profile.id);
      this.onError(`The plate could not be drawn: ${(error as Error).message}`);
      void this.open(profile);
      return;
    }
    if (this.current !== profile) return; // another section was opened meanwhile
    const known = again ? null : storedPlacement(profile.id);
    if (known) void this.stand(profile, plate, known.ends, known.offsetX, known.offsetY, known.flip);
    else this.askForEnds(profile, plate);
  }

  /**
   * The plate with the request to mark where its two ends meet the ground. The plate zooms on its own
   * (pinch, ctrl + wheel or the buttons; drag to pan), since the page itself does not: the zoom is only
   * for marking and goes once the section is placed. A tap marks an end; the marks can be dragged, and
   * nothing happens until "Place" confirms them.
   */
  private askForEnds(profile: Profile, plate: Plate): void {
    this.curtain.hide();
    const picked: PlatePoint[] = [];
    const verb = matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
    const step = h('span', { class: 'section-place-step' });
    const stage = h('div', { class: 'section-place-stage' });
    plate.canvas.className = 'section-place-plate';
    const marks = h('div', { class: 'section-place-marks' });
    const sheet = h('div', { class: 'section-place-sheet' }, plate.canvas, marks);
    stage.append(sheet);

    // ── Zoom: the plate's width is `zoom` times the stage's; scrolling the stage pans it. ──
    const MAX_ZOOM = 10;
    let zoom = 1;
    /** Sets the zoom keeping the plate point under (cx, cy) on screen under (toX, toY). */
    const zoomAt = (next: number, cx: number, cy: number, from = { zoom, left: stage.scrollLeft, top: stage.scrollTop }, toX = cx, toY = cy) => {
      const box = stage.getBoundingClientRect();
      const ux = (cx - box.left + from.left) / from.zoom;
      const uy = (cy - box.top + from.top) / from.zoom;
      zoom = Math.min(MAX_ZOOM, Math.max(1, next));
      sheet.style.width = `${zoom * 100}%`;
      stage.scrollLeft = ux * zoom - (toX - box.left);
      stage.scrollTop = uy * zoom - (toY - box.top);
    };
    const zoomCentre = (factor: number) => {
      const box = stage.getBoundingClientRect();
      zoomAt(zoom * factor, box.left + box.width / 2, box.top + box.height / 2);
    };
    stage.addEventListener(
      'wheel',
      (event) => {
        if (!event.ctrlKey) return; // a plain wheel scrolls; ctrl + wheel (and a trackpad pinch) zooms
        event.preventDefault();
        zoomAt(zoom * Math.exp(-event.deltaY * 0.01), event.clientX, event.clientY);
      },
      { passive: false },
    );

    // ── The marks ──
    const toPlate = (clientX: number, clientY: number): PlatePoint => {
      const box = plate.canvas.getBoundingClientRect();
      return {
        x: Math.min(plate.canvas.width, Math.max(0, ((clientX - box.left) / box.width) * plate.canvas.width)),
        y: Math.min(plate.canvas.height, Math.max(0, ((clientY - box.top) / box.height) * plate.canvas.height)),
      };
    };
    const undo = h('button', { type: 'button', title: 'Take the last mark back', onclick: () => { picked.pop(); render(); } }, '↶');
    const place = h('button', { type: 'button', class: 'primary', title: 'Stand the section up between the two marks', onclick: () => {
      if (picked.length === 2) void this.stand(profile, plate, [picked[0], picked[1]]);
    } }, 'Place ✓');
    const render = () => {
      step.textContent = [`${verb} the LEFT end of the section, where it meets the ground`, `${verb} the RIGHT end`, 'Drag a mark to adjust it, then Place'][picked.length];
      undo.disabled = picked.length === 0;
      place.disabled = picked.length < 2;
      marks.replaceChildren(
        ...picked.map((point, index) => {
          const dot = h('i', { title: 'Drag to move', 'data-label': index ? 'R' : 'L' });
          dot.style.left = `${(point.x / plate.canvas.width) * 100}%`;
          dot.style.top = `${(point.y / plate.canvas.height) * 100}%`;
          dot.addEventListener('pointerdown', (event) => {
            event.stopPropagation();
            dot.setPointerCapture(event.pointerId);
            dot.classList.add('dragging');
          });
          dot.addEventListener('pointermove', (event) => {
            if (!dot.hasPointerCapture(event.pointerId)) return;
            picked[index] = toPlate(event.clientX, event.clientY);
            dot.style.left = `${(picked[index].x / plate.canvas.width) * 100}%`;
            dot.style.top = `${(picked[index].y / plate.canvas.height) * 100}%`;
          });
          const drop = () => dot.classList.remove('dragging');
          dot.addEventListener('pointerup', drop);
          dot.addEventListener('pointercancel', drop);
          return dot;
        }),
      );
    };

    // ── Touch and mouse on the plate: one finger pans (or marks, if it did not move), two pinch. ──
    const pointers = new Map<number, { x: number; y: number }>();
    let pan: { x: number; y: number; left: number; top: number; moved: boolean } | null = null;
    let pinch: { distance: number; zoom: number; left: number; top: number; mx: number; my: number } | null = null;
    const midpoint = () => {
      const [a, b] = [...pointers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
    };
    stage.addEventListener('pointerdown', (event) => {
      if (event.button > 0) return;
      stage.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 1) {
        pan = { x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop, moved: false };
      } else if (pointers.size === 2) {
        const m = midpoint();
        pinch = { distance: m.distance, zoom, left: stage.scrollLeft, top: stage.scrollTop, mx: m.x, my: m.y };
        if (pan) pan.moved = true; // a pinch never marks
      }
    });
    stage.addEventListener('pointermove', (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && pointers.size >= 2) {
        const m = midpoint();
        zoomAt(pinch.zoom * (m.distance / pinch.distance), pinch.mx, pinch.my, { zoom: pinch.zoom, left: pinch.left, top: pinch.top }, m.x, m.y);
      } else if (pan) {
        const dx = event.clientX - pan.x;
        const dy = event.clientY - pan.y;
        if (!pan.moved && Math.hypot(dx, dy) < 8) return;
        pan.moved = true;
        stage.classList.add('panning');
        stage.scrollLeft = pan.left - dx;
        stage.scrollTop = pan.top - dy;
      }
    });
    const lift = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) {
        // The finger left on the plate goes on panning from where it is.
        const [rest] = [...pointers.values()];
        pan = { x: rest.x, y: rest.y, left: stage.scrollLeft, top: stage.scrollTop, moved: true };
        return;
      }
      const tapped = pan && !pan.moved && event.type === 'pointerup';
      pan = null;
      stage.classList.remove('panning');
      if (tapped && picked.length < 2) {
        picked.push(toPlate(event.clientX, event.clientY));
        render();
      }
    };
    stage.addEventListener('pointerup', lift);
    stage.addEventListener('pointercancel', lift);

    const hint = h(
      'div',
      { class: 'section-place-hint' },
      step,
      info('Mark where the LEFT end of the section meets the ground on the plate, then where the RIGHT end does, and Place. Pinch (or ctrl + wheel, or + and −) to enlarge the plate for a precise mark; drag to move around it. The marks can be dragged. The placement is remembered; "Set again" marks the ends anew.'),
      h(
        'span',
        { class: 'section-place-tools' },
        undo,
        h('button', { type: 'button', title: 'Shrink the plate', onclick: () => zoomCentre(1 / 1.6) }, '−'),
        h('button', { type: 'button', title: 'Enlarge the plate', onclick: () => zoomCentre(1.6) }, '+'),
        h('button', { type: 'button', title: 'Whole plate', onclick: () => zoomAt(1, 0, 0) }, '⤢'),
        place,
      ),
    );
    const view = h('div', { class: 'section-place' }, hint, stage);
    render();
    this.fill(profile, view, false);
    // On a phone the plate (wide, low) starts as high as the stage, at its left end, where the first mark goes.
    if (isPhone()) {
      requestAnimationFrame(() => {
        const fit = stage.clientHeight / Math.max(1, sheet.offsetHeight);
        if (fit > 1.05) {
          zoomAt(Math.min(4, fit), stage.getBoundingClientRect().left, stage.getBoundingClientRect().top);
          stage.scrollLeft = 0;
        }
      });
    }
  }

  /** Works out where the plate stands from its two marked ends and shows it in the terrain. */
  private async stand(profile: Profile, plate: Plate, ends: [PlatePoint, PlatePoint], initialOffsetX = 0, initialOffsetY = 0, initialFlip = false): Promise<void> {
    const path = await this.pathOf(profile);
    if (!path || this.current !== profile) return;
    const length = path.along[path.along.length - 1];
    let heights: number[];
    try {
      heights = await elevations([path.points[0], path.points[path.points.length - 1]]);
    } catch {
      this.onError('The terrain height at the section\'s ends could not be read.');
      return;
    }
    const placed = placeSection(ends[0], ends[1], length, heights[0], heights[1], profile.exaggeration ?? 1);
    if (!placed) {
      this.onError('The two points are too close together: mark the two ends of the section.');
      this.askForEnds(profile, plate);
      return;
    }
    const rangeX = offsetRange(length);
    let offsetX = Math.max(-rangeX.max, Math.min(rangeX.max, initialOffsetX));
    let offsetY = Math.max(-VERTICAL_OFFSET.max, Math.min(VERTICAL_OFFSET.max, initialOffsetY));
    let flip = initialFlip;
    storePlacement(profile.id, ends, offsetX, offsetY, flip);

    // The part of the plate between the ends, from its top down to where the drawing stops.
    const { canvas } = plate;
    const x0 = Math.max(0, Math.floor(placed.left.x));
    const x1 = Math.min(canvas.width, Math.ceil(placed.right.x));
    const from = Math.min(canvas.height - 1, Math.round(Math.max(placed.left.y, placed.right.y) + 6 * plate.pxPerPoint));
    const band = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(x0, from, x1 - x0, canvas.height - from).data;
    const blank = (y: number) => {
      const row = (y - from) * (x1 - x0) * 4;
      for (let x = 0; x < x1 - x0; x += 6) if (band[row + x * 4] < 235 || band[row + x * 4 + 1] < 235 || band[row + x * 4 + 2] < 235) return false;
      return true;
    };
    const bottom = drawingBottom(blank, from, canvas.height, Math.round(12 * plate.pxPerPoint));
    const picture = document.createElement('canvas');
    picture.width = x1 - x0;
    picture.height = bottom;
    picture.getContext('2d')!.drawImage(canvas, x0, 0, x1 - x0, bottom, 0, 0, x1 - x0, bottom);

    const baseTop = heightAt(placed, 0);
    const baseBottom = heightAt(placed, bottom);
    const effectiveFlipped = () => placed.flipped !== flip;
    const line = shiftCurtainLine(path.points, path.along, effectiveFlipped(), offsetX);
    this.curtain.show(picture, line, baseTop + offsetY, baseBottom + offsetY);

    const formatOffset = (m: number) => (m === 0 ? '0 m' : `${m > 0 ? '+' : '−'}${Math.abs(Math.round(m))} m`);
    const readoutX = h('span', { class: 'section-card-offset-val' }, formatOffset(offsetX));
    const readoutY = h('span', { class: 'section-card-offset-val' }, formatOffset(offsetY));
    const flipBtn = h('button', { type: 'button', class: flip ? 'active' : '', 'aria-pressed': String(flip), title: 'Flip the cross-section left-to-right along its line' }, '⇄ Flip');
    const reset = h('button', { type: 'button', title: 'Reset horizontal and vertical offsets to 0 m', disabled: offsetX === 0 && offsetY === 0 }, 'Reset');

    const applyTransform = (save: boolean) => {
      readoutX.textContent = formatOffset(offsetX);
      readoutY.textContent = formatOffset(offsetY);
      reset.disabled = offsetX === 0 && offsetY === 0;
      flipBtn.classList.toggle('active', flip);
      flipBtn.setAttribute('aria-pressed', String(flip));
      this.curtain.setLine(shiftCurtainLine(path.points, path.along, effectiveFlipped(), offsetX), baseTop + offsetY, baseBottom + offsetY);
      if (save) storePlacement(profile.id, ends, offsetX, offsetY, flip);
    };

    const inputX = slider(offsetX, -rangeX.max, rangeX.max, rangeX.step, (value) => { offsetX = value; applyTransform(false); }, 'Slide the cross-section left or right along its line (double-click to reset)');
    inputX.setAttribute('aria-label', 'Horizontal offset');
    inputX.addEventListener('change', () => storePlacement(profile.id, ends, offsetX, offsetY, flip));
    inputX.addEventListener('dblclick', () => { inputX.value = '0'; offsetX = 0; applyTransform(true); });

    const inputY = slider(offsetY, -VERTICAL_OFFSET.max, VERTICAL_OFFSET.max, VERTICAL_OFFSET.step, (value) => { offsetY = value; applyTransform(false); }, 'Shift the cross-section up or down in elevation (double-click to reset)');
    inputY.setAttribute('aria-label', 'Vertical offset');
    inputY.addEventListener('change', () => storePlacement(profile.id, ends, offsetX, offsetY, flip));
    inputY.addEventListener('dblclick', () => { inputY.value = '0'; offsetY = 0; applyTransform(true); });

    flipBtn.addEventListener('click', () => {
      flip = !flip;
      applyTransform(true);
    });
    reset.addEventListener('click', () => {
      inputX.value = '0';
      inputY.value = '0';
      offsetX = 0;
      offsetY = 0;
      applyTransform(true);
    });

    const controls = h(
      'div',
      { class: 'section-card-offset' },
      h(
        'div',
        { class: 'section-card-offset-group' },
        h('span', { class: 'section-card-offset-label', title: 'Slide left or right along the section line' }, '↔'),
        inputX,
        readoutX,
      ),
      h(
        'div',
        { class: 'section-card-offset-group' },
        h('span', { class: 'section-card-offset-label', title: 'Shift up or down in elevation' }, '↕'),
        inputY,
        readoutY,
      ),
      h('div', { class: 'section-card-offset-actions' }, flipBtn, reset),
    );

    const scale = plateScale(placed, plate.pxPerPoint);
    const expected = Number(/1:(\d+)/.exec(profile.scale)?.[1]) || null;
    const off = expected ? Math.abs(scale / expected - 1) : 0;
    const doubt = placed.mismatch > 150 || off > 0.08;
    const agree = Math.round(placed.mismatch / 10) * 10;
    const note = `Placed from the two ends: plate scale 1:${Math.round(scale / 100) * 100}${expected ? ` (printed ${profile.scale})` : ''}, ends agree to ${agree} m.${doubt ? ' That is far off: “Set again” to mark the ends anew.' : ''}`;
    this.fill(profile, controls, true, { note, warn: !doubt ? '' : placed.mismatch > 150 ? `⚠ ends off by ${agree} m` : '⚠ scale off' });

    // Seen from the side, the whole section in view.
    const first = path.points[0];
    const last = path.points[path.points.length - 1];
    const heading = (Math.atan2((last[0] - first[0]) * Math.cos(first[1] * RAD), last[1] - first[1]) / RAD + 360) % 360;
    const sides = [heading + 90, heading - 90].map((b) => ((b % 360) + 360) % 360);
    const turn = (b: number) => Math.abs(((b - this.map.getBearing() + 540) % 360) - 180);
    const bounds = path.points.reduce((box, at) => box.extend(at), new maplibreglBounds(first, first));
    this.map.fitBounds(bounds, { bearing: turn(sides[0]) <= turn(sides[1]) ? sides[0] : sides[1], pitch: 62, padding: { top: 90, bottom: 120, left: 360, right: 80 }, duration: 1400 });
  }

  private close(): void {
    this.current = null;
    this.curtain.hide();
    this.card.hidden = true;
    this.card.replaceChildren(); // lets go of the PDF
    document.body.classList.remove('section-open');
    sheetClosed('section');
    (this.map.getSource(MARKED) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
  }
}
