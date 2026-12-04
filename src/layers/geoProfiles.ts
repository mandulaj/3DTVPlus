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
import { h } from '../ui/dom';
import { status } from '../ui/status';
import { elevations } from '../elevation';
import { joinLines, linesOf } from '../trackStats';
import { SectionCurtain, type CurtainPoint } from './sectionCurtain';
import { drawingBottom, heightAt, placeSection, plateScale, type PlatePoint } from './sectionPlacement';
import type { Plate } from './sectionPlate';

const LAYER = 'ch.swisstopo.geologie-geologischer_atlas_profile';
const API = 'https://api3.geo.admin.ch/rest/services/all/MapServer/identify';
const SWITZERLAND = '5.8,45.7,10.6,47.9';
const PAGE = 200;
const SOURCE = 'geo-profiles';
const LINE = 'geo-profiles-line';
const CASING = 'geo-profiles-casing';
const MARKED = 'geo-profiles-marked';
const COLOUR = '#c026d3';
const PLACED_KEY = 'terrain-viewer.sections'; // where the ends of sections were set on their plates, by section id

type Point = [number, number];
const RAD = Math.PI / 180;
const metresBetween = (a: Point, b: Point): number => {
  const h = Math.sin(((b[1] - a[1]) * RAD) / 2) ** 2 + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.sin(((b[0] - a[0]) * RAD) / 2) ** 2;
  return 2 * 6371008 * Math.asin(Math.sqrt(h));
};

function storedPoints(id: string): [PlatePoint, PlatePoint] | null {
  try {
    const hit = JSON.parse(localStorage.getItem(PLACED_KEY) ?? '{}')[id];
    return Array.isArray(hit) && hit.length === 4 && hit.every(Number.isFinite) ? [{ x: hit[0], y: hit[1] }, { x: hit[2], y: hit[3] }] : null;
  } catch {
    return null;
  }
}

function storePoints(id: string, points: [PlatePoint, PlatePoint] | null): void {
  try {
    const all = JSON.parse(localStorage.getItem(PLACED_KEY) ?? '{}');
    if (points) all[id] = [points[0].x, points[0].y, points[1].x, points[1].y].map((v) => Math.round(v * 10) / 10);
    else delete all[id];
    localStorage.setItem(PLACED_KEY, JSON.stringify(all));
  } catch {
    /* this visit only */
  }
}

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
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
    const body = profile.pdf
      ? // The plate is a PDF, shown by the browser's own viewer (zoom and pan inside it). Its first page is a
        // cover sheet with the section's details; the drawing is on the second.
        h('iframe', { class: 'section-card-plate', src: `${profile.pdf}#page=2&view=FitH&toolbar=0`, title: profileTitle(profile), loading: 'lazy' })
      : h('div', { class: 'muted section-card-note' }, 'This section has no plate online.');
    this.fill(profile, body, false);
  }

  /** The card: heading, links and whatever is shown under them. `compact` leaves the map free (the section stands in it). */
  private fill(profile: Profile, body: HTMLElement, compact: boolean, note = ''): void {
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
      h('header', {}, h('div', {}, h('b', {}, profileTitle(profile)), h('div', { class: 'muted' }, note || profileFacts(profile))), links, close),
      body,
      h('div', { class: 'muted section-card-source' }, 'Geological Atlas of Switzerland 1:25000 © swisstopo'),
    );
    this.card.classList.toggle('compact', compact);
    this.card.hidden = false;
    document.body.classList.add('section-open');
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
    const known = again ? null : storedPoints(profile.id);
    if (known) void this.stand(profile, plate, known);
    else this.askForEnds(profile, plate);
  }

  /** The plate with the request to mark where its two ends meet the ground. */
  private askForEnds(profile: Profile, plate: Plate): void {
    this.curtain.hide();
    const picked: PlatePoint[] = [];
    const steps = ['Click where the LEFT end of the section meets the ground.', 'Now click where the RIGHT end meets the ground.'];
    const hint = h('div', { class: 'section-place-hint' }, steps[0]);
    const view = h('div', { class: 'section-place' });
    plate.canvas.className = 'section-place-plate';
    const marks = h('div', { class: 'section-place-marks' });
    const sheet = h('div', { class: 'section-place-sheet' }, plate.canvas, marks);
    // Shown as wide as the card at first; the buttons enlarge it for a precise click.
    let zoom = 1;
    const resize = (factor: number) => {
      zoom = Math.min(6, Math.max(1, zoom * factor));
      sheet.style.width = `${zoom * 100}%`;
    };
    const tools = h(
      'span',
      { class: 'section-place-tools' },
      h('button', { type: 'button', title: 'Enlarge the plate', onclick: () => resize(1.6) }, '+'),
      h('button', { type: 'button', title: 'Shrink the plate', onclick: () => resize(1 / 1.6) }, '−'),
    );
    sheet.addEventListener('click', (event) => {
      const box = plate.canvas.getBoundingClientRect();
      const point = { x: ((event.clientX - box.left) / box.width) * plate.canvas.width, y: ((event.clientY - box.top) / box.height) * plate.canvas.height };
      picked.push(point);
      const dot = h('i', {});
      dot.style.left = `${(point.x / plate.canvas.width) * 100}%`;
      dot.style.top = `${(point.y / plate.canvas.height) * 100}%`;
      marks.append(dot);
      if (picked.length < 2) hint.firstChild!.textContent = steps[1];
      else void this.stand(profile, plate, [picked[0], picked[1]]);
    });
    hint.append(tools);
    view.append(hint, sheet);
    this.fill(profile, view, false);
  }

  /** Works out where the plate stands from its two marked ends and shows it in the terrain. */
  private async stand(profile: Profile, plate: Plate, ends: [PlatePoint, PlatePoint]): Promise<void> {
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
    storePoints(profile.id, ends);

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

    const line: CurtainPoint[] = path.points.map((at, i) => ({ at, u: placed.flipped ? 1 - path.along[i] / length : path.along[i] / length }));
    this.curtain.show(picture, line, heightAt(placed, 0), heightAt(placed, bottom));

    const scale = plateScale(placed, plate.pxPerPoint);
    const expected = Number(/1:(\d+)/.exec(profile.scale)?.[1]) || null;
    const off = expected ? Math.abs(scale / expected - 1) : 0;
    const doubt = placed.mismatch > 150 || off > 0.08;
    const note = `Placed from the two ends: plate scale 1:${Math.round(scale / 100) * 100}${expected ? ` (printed ${profile.scale})` : ''}, ends agree to ${Math.round(placed.mismatch / 10) * 10} m.${doubt ? ' That is far off: “Set again” to mark the ends anew.' : ''}`;
    this.fill(profile, h('div', {}), true, note);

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
    (this.map.getSource(MARKED) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
  }
}
