// Peak labels: WebGL symbol markers over each summit in view with name, altitude and distance
// from the camera. Click one for a bubble with its height, distance and "View from the summit".
import * as maplibregl from 'maplibre-gl';
import { vectorLayers } from './map';
import { ensurePeakSprite, SymbolPointLayer, type SymbolPointItem } from './layers/symbolLayer';
import type { LookAround } from './lookAround';
import { metresBetween, RAD } from './geo';
import { h } from './ui/dom';

const SOURCE = 'water'; // OpenFreeMap vector tiles (map.ts): they also carry OpenStreetMap peaks
const PROBE = 'peaks-probe'; // invisible layer: keeps the peak data loaded
const MAX_LABELS = 48;
// Room a weather pill and a peak label take around their common anchor, in px: no label nearer than this to a pill.
const CLEAR_X = 170;
const CLEAR_Y = 42;
const SUMMIT_EYE_HEIGHT = 25; // metres above the summit: clear of the terrain mesh

interface Peak {
  key: string;
  name: string;
  ele: number;
  lngLat: [number, number];
}

export class PeakLabels {
  enabled = false;
  private symbols: SymbolPointLayer<Peak>;
  private activeIcons = new Set<string>();
  /** Sprites the previous update replaced; removed on the next one. */
  private retiredIcons: string[] = [];
  private cachedDistances = new Map<string, string>();
  private lastCamera: { lng: number; lat: number; alt: number } | null = null;
  private timer: number | undefined;
  /** Set by the app: places on the map (weather pills) whose labels the peak names keep clear of. */
  avoid: () => [number, number][] = () => [];

  constructor(
    private map: maplibregl.Map,
    private look: LookAround,
  ) {
    this.symbols = new SymbolPointLayer<Peak>(map, {
      id: 'peaks-symbols',
      anchor: 'bottom',
      allowOverlap: false,
      padding: 4,
      onClick: (peak) => this.openBubble(peak),
    });
    map.on('moveend', () => this.schedule(250, true));
    map.on('sourcedata', (event) => {
      if (this.enabled && event.sourceId === SOURCE && event.isSourceLoaded) this.schedule(300, false);
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on && !this.map.getLayer(PROBE)) {
      this.map.addLayer({ id: PROBE, type: 'circle', source: SOURCE, 'source-layer': vectorLayers.peak, paint: { 'circle-radius': 1, 'circle-opacity': 0 } });
    }
    if (this.map.getLayer(PROBE)) this.map.setLayoutProperty(PROBE, 'visibility', on ? 'visible' : 'none');
    if (on) {
      this.lastCamera = null;
      this.cachedDistances.clear();
      this.schedule(0, true);
    } else {
      this.clear();
    }
  }

  private bubble: maplibregl.Popup | null = null;

  /** A bubble over the summit: name, height, distance, and a button to stand on it and look around. */
  private openBubble(peak: Peak): void {
    this.bubble?.remove();
    const camera = this.look.position()?.lngLat;
    const km = camera ? metresBetween([camera.lng, camera.lat], peak.lngLat) / 1000 : null;
    const view = h(
      'button',
      {
        type: 'button',
        class: 'primary',
        onclick: () => {
          this.bubble?.remove();
          const exaggeration = this.map.getTerrain()?.exaggeration ?? 1;
          this.look.flyTo(peak.lngLat, peak.ele * exaggeration + SUMMIT_EYE_HEIGHT, 82);
        },
      },
      '👁 View from the summit',
    );
    const content = h(
      'div',
      { class: 'popup peak-popup' },
      h('h3', {}, peak.name),
      h('div', { class: 'muted' }, `${Math.round(peak.ele).toLocaleString()} m${km === null ? '' : ` · ${km < 10 ? km.toFixed(1) : Math.round(km)} km away`}`),
      h('div', { class: 'popup-links' }, view),
    );
    this.bubble = new maplibregl.Popup({ offset: 30, maxWidth: '260px', focusAfterOpen: false }).setLngLat(peak.lngLat).setDOMContent(content).addTo(this.map);
  }

  /** What is to be kept clear of has changed. */
  refresh(): void {
    this.schedule(50, false);
  }

  private schedule(delay = 250, checkCameraMoved = false): void {
    if (!this.enabled) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.update(checkCameraMoved), delay);
  }

  private clear(): void {
    this.symbols.clear();
    for (const id of [...this.activeIcons, ...this.retiredIcons]) {
      if (this.map.hasImage(id)) this.map.removeImage(id);
    }
    this.activeIcons.clear();
    this.retiredIcons = [];
    this.cachedDistances.clear();
    this.lastCamera = null;
  }

  private cameraMoved(camera: { lngLat: maplibregl.LngLat; altitude: number }): boolean {
    if (!this.lastCamera) return true;
    const dLat = (camera.lngLat.lat - this.lastCamera.lat) * 111_320;
    const dLng = (camera.lngLat.lng - this.lastCamera.lng) * 111_320 * Math.cos(camera.lngLat.lat * RAD);
    const dAlt = Math.abs(camera.altitude - this.lastCamera.alt);
    return Math.hypot(dLat, dLng) > 25 || dAlt > 15;
  }

  private update(checkCameraMoved = false): void {
    if (!this.enabled) return;
    const map = this.map;
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const camera = this.look.position();

    if (checkCameraMoved && this.cameraMoved(camera)) {
      this.cachedDistances.clear();
      this.lastCamera = { lng: camera.lngLat.lng, lat: camera.lngLat.lat, alt: camera.altitude };
    }

    // Weather pills stand where a peak label would (a summit's pill names the summit itself): no label under or beside one.
    const taken = this.avoid().map((at) => map.project(at));
    const clashes = (x: number, y: number) => taken.some((pill) => Math.abs(x - pill.x) < CLEAR_X && Math.abs(y - pill.y) < CLEAR_Y);

    // Peaks in view, highest first; the same peak arrives once per tile it was loaded in.
    const found = new Map<string, Peak & { x: number; y: number }>();
    for (const feature of map.querySourceFeatures(SOURCE, { sourceLayer: vectorLayers.peak })) {
      const p = feature.properties ?? {};
      const name = p['name:latin'] ?? p.name;
      const ele = Number(p.ele);
      if (!name || !Number.isFinite(ele) || feature.geometry.type !== 'Point') continue;
      const lngLat = feature.geometry.coordinates as [number, number];
      const key = `${name}@${lngLat[0].toFixed(3)},${lngLat[1].toFixed(3)}`;
      if (found.has(key)) continue;
      const { x, y } = map.project(lngLat);
      if (x < 0 || y < 0 || x > width || y > height || clashes(x, y)) continue;
      found.set(key, { key, name, ele, lngLat, x, y });
    }

    // Keep the highest peaks; MapLibre handles exact WebGL label collision via allowOverlap: false.
    const kept = [...found.values()].sort((a, b) => b.ele - a.ele).slice(0, MAX_LABELS);

    const nextIcons = new Set<string>();
    const items: SymbolPointItem<Peak>[] = [];
    for (const peak of kept) {
      let distText = this.cachedDistances.get(peak.key);
      if (distText === undefined) {
        distText = formatDistance(distance(camera, peak));
        this.cachedDistances.set(peak.key, distText);
      }
      const iconId = `peak:${peak.key}:${distText}`;
      ensurePeakSprite(map, { id: iconId, name: peak.name, ele: peak.ele, distance: distText });
      nextIcons.add(iconId);
      items.push({
        id: peak.key,
        at: peak.lngLat,
        icon: iconId,
        sortKey: -peak.ele,
        data: peak,
      });
    }

    this.symbols.setItems(items);
    // setData reaches the tiles a moment later and until then they still ask for the previous
    // sprites ("could not be loaded" warnings): those go one update later.
    for (const oldId of this.retiredIcons) {
      if (!nextIcons.has(oldId) && map.hasImage(oldId)) map.removeImage(oldId);
    }
    this.retiredIcons = [...this.activeIcons].filter((id) => !nextIcons.has(id));
    this.activeIcons = nextIcons;
  }
}

function distance(camera: { lngLat: maplibregl.LngLat; altitude: number }, peak: Peak): number {
  const ground = metresBetween([camera.lngLat.lng, camera.lngLat.lat], peak.lngLat);
  return Math.hypot(ground, camera.altitude - peak.ele);
}

function formatDistance(metres: number): string {
  if (metres < 1000) return ` · ${Math.round(metres / 50) * 50} m`;
  if (metres < 10000) return ` · ${(Math.round(metres / 200) * 0.2).toFixed(1)} km`;
  return ` · ${Math.round(metres / 1000)} km`;
}
