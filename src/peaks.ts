// Peak labels: WebGL symbol markers over each summit in view with name, altitude and distance
// from the camera. Click one to stand on that summit and look around (Shift+drag).
import * as maplibregl from 'maplibre-gl';
import { vectorLayers } from './map';
import { ensurePeakSprite, SymbolPointLayer, type SymbolPointItem } from './layers/symbolLayer';
import type { LookAround } from './lookAround';

const SOURCE = 'water'; // OpenFreeMap vector tiles (map.ts): they also carry OpenStreetMap peaks
const PROBE = 'peaks-probe'; // invisible layer: keeps the peak data loaded
const MAX_LABELS = 48;
const SUMMIT_EYE_HEIGHT = 25; // metres above the summit: clear of the terrain mesh
const RAD = Math.PI / 180;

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
  private timer: number | undefined;

  constructor(
    private map: maplibregl.Map,
    private look: LookAround,
  ) {
    this.symbols = new SymbolPointLayer<Peak>(map, {
      id: 'peaks-symbols',
      anchor: 'bottom',
      allowOverlap: false,
      padding: 4,
      onClick: (peak) => {
        const exaggeration = this.map.getTerrain()?.exaggeration ?? 1;
        this.look.flyTo(peak.lngLat, peak.ele * exaggeration + SUMMIT_EYE_HEIGHT, 82);
      },
    });
    const later = () => this.schedule();
    map.on('moveend', later);
    map.on('sourcedata', (event) => {
      if (this.enabled && event.sourceId === SOURCE && event.isSourceLoaded) later();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on && !this.map.getLayer(PROBE)) {
      this.map.addLayer({ id: PROBE, type: 'circle', source: SOURCE, 'source-layer': vectorLayers.peak, paint: { 'circle-radius': 1, 'circle-opacity': 0 } });
    }
    if (this.map.getLayer(PROBE)) this.map.setLayoutProperty(PROBE, 'visibility', on ? 'visible' : 'none');
    if (on) this.schedule(0);
    else this.clear();
  }

  private schedule(delay = 200): void {
    if (!this.enabled) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.update(), delay);
  }

  private clear(): void {
    this.symbols.clear();
    for (const id of this.activeIcons) {
      if (this.map.hasImage(id)) this.map.removeImage(id);
    }
    this.activeIcons.clear();
  }

  private update(): void {
    if (!this.enabled) return;
    const map = this.map;
    const { clientWidth: width, clientHeight: height } = map.getCanvas();
    const camera = this.look.position();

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
      if (x < 0 || y < 0 || x > width || y > height) continue;
      found.set(key, { key, name, ele, lngLat, x, y });
    }

    // Keep the highest peaks; MapLibre handles exact WebGL label collision via allowOverlap: false.
    const kept = [...found.values()].sort((a, b) => b.ele - a.ele).slice(0, MAX_LABELS);

    const nextIcons = new Set<string>();
    const items: SymbolPointItem<Peak>[] = [];
    for (const peak of kept) {
      const distText = formatDistance(distance(camera, peak));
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
    for (const oldId of this.activeIcons) {
      if (!nextIcons.has(oldId) && map.hasImage(oldId)) map.removeImage(oldId);
    }
    this.activeIcons = nextIcons;
  }
}

function distance(camera: { lngLat: maplibregl.LngLat; altitude: number }, peak: Peak): number {
  const lat1 = camera.lngLat.lat * RAD;
  const lat2 = peak.lngLat[1] * RAD;
  const a = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(((peak.lngLat[0] - camera.lngLat.lng) * RAD) / 2) ** 2;
  const ground = 2 * 6371008 * Math.asin(Math.sqrt(a));
  return Math.hypot(ground, camera.altitude - peak.ele);
}

function formatDistance(metres: number): string {
  return metres < 1000 ? ` · ${Math.round(metres / 10) * 10} m` : ` · ${(metres / 1000).toFixed(metres < 20000 ? 1 : 0)} km`;
}
