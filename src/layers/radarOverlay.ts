// Interactive Precipitation Radar timeline (RainViewer global radar composite: past ~2 h + nowcast).
import type * as maplibregl from 'maplibre-gl';
import type { RasterTileSource } from 'maplibre-gl';
import { SLOT } from '../map';

const SOURCE_ID = 'rainviewer-radar';
const LAYER_ID = 'rainviewer-radar';
const API = 'https://api.rainviewer.com/public/weather-maps.json';

export interface RadarFrame {
  time: number; // unix seconds
  path: string;
  forecast: boolean;
}

export class RadarOverlay {
  enabled = false;
  frames: RadarFrame[] = [];
  index = 0;
  opacity = 0.7;
  onError: (message: string) => void = () => {};
  onFrames: (frames: RadarFrame[], index: number) => void = () => {};

  private host = 'https://tilecache.rainviewer.com';
  private playTimer: number | undefined;
  private token = 0;

  constructor(private map: maplibregl.Map) {}

  get isPlaying(): boolean {
    return this.playTimer !== undefined;
  }

  async setEnabled(on: boolean): Promise<void> {
    this.enabled = on;
    this.stop();
    const tok = ++this.token;
    if (!on) {
      if (this.map.getLayer(LAYER_ID)) this.map.setLayoutProperty(LAYER_ID, 'visibility', 'none');
      return;
    }
    try {
      const res = await fetch(API, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(`RainViewer: HTTP ${res.status}`);
      const info = await res.json();
      if (tok !== this.token || !this.enabled) return;
      this.host = String(info.host || this.host);
      const past: RadarFrame[] = ((info.radar?.past ?? []) as any[]).map((f) => ({ time: Number(f.time), path: String(f.path), forecast: false }));
      const nowcast: RadarFrame[] = ((info.radar?.nowcast ?? []) as any[]).map((f) => ({ time: Number(f.time), path: String(f.path), forecast: true }));
      this.frames = [...past, ...nowcast];
      if (!this.frames.length) throw new Error('No radar frames available');
      // Default to the latest observed frame (just before nowcast).
      this.index = Math.max(0, past.length - 1);
      this.showFrame(this.index);
    } catch (err) {
      if (tok === this.token) this.onError((err as Error).message);
    }
  }

  setFrame(index: number): void {
    if (!this.frames.length) return;
    this.index = Math.max(0, Math.min(this.frames.length - 1, index));
    this.showFrame(this.index);
  }

  setOpacity(opacity: number): void {
    this.opacity = opacity;
    if (this.map.getLayer(LAYER_ID)) this.map.setPaintProperty(LAYER_ID, 'raster-opacity', opacity);
  }

  togglePlay(onTick?: (playing: boolean) => void): void {
    if (this.playTimer !== undefined) {
      this.stop();
      onTick?.(false);
      return;
    }
    if (!this.frames.length) return;
    onTick?.(true);
    this.playTimer = window.setInterval(() => {
      if (!this.enabled || !this.frames.length) {
        this.stop();
        onTick?.(false);
        return;
      }
      this.setFrame((this.index + 1) % this.frames.length);
    }, 550);
  }

  stop(): void {
    clearInterval(this.playTimer);
    this.playTimer = undefined;
  }

  private showFrame(index: number): void {
    const frame = this.frames[index];
    if (!frame) return;
    const url = `${this.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`;
    if (!this.map.getSource(SOURCE_ID)) {
      this.map.addSource(SOURCE_ID, {
        type: 'raster',
        tiles: [url],
        tileSize: 256,
        maxzoom: 7,
        attribution: '<a href="https://www.rainviewer.com" target="_blank">RainViewer</a>',
      });
      this.map.addLayer(
        { id: LAYER_ID, type: 'raster', source: SOURCE_ID, paint: { 'raster-opacity': this.opacity, 'raster-fade-duration': 0 } },
        SLOT.overlay,
      );
    } else {
      (this.map.getSource(SOURCE_ID) as RasterTileSource).setTiles([url]);
      this.map.setLayoutProperty(LAYER_ID, 'visibility', 'visible');
    }
    this.onFrames(this.frames, index);
  }
}
