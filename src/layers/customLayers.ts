// User-imported custom map layers (GeoJSON, KML, KMZ, GeoTIFF, georeferenced rasters) stored in browser IndexedDB.
import { viewPadding } from '../ui/layout';
import { RANK, offer } from '../clickRouter';
import * as maplibregl from 'maplibre-gl';
import { interaction } from '../interaction';
import { SLOT } from '../map';
import { idbDelete, idbGetAll, idbPut } from '../storage';
import { parseCustomLayerFile, type BBox } from './customLayerFiles';
import { toast } from '../ui/dom';

const saveFailed = (): void => toast('Could not save custom layers to browser storage.');

export interface CustomLayerRecord {
  id: string;
  name: string;
  kind: 'vector' | 'raster';
  enabled: boolean;
  colour: string;
  opacity: number;
  width: number;
  bounds: BBox;
  data?: GeoJSON.FeatureCollection;
  imageUrl?: string;
  featureCount?: number;
  heatmap?: boolean;
  /** The layer can be drawn in heat colours (it was imported so), even while a plain colour is chosen. */
  heatCapable?: boolean;
}

const PALETTE = ['#ff4d00', '#0077ff', '#e02475', '#159947', '#8b5cf6', '#f59e0b', '#06b6d4'];

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class CustomLayers {
  readonly layers: CustomLayerRecord[] = [];
  onChange: () => void = () => {};
  onError: (message: string) => void = () => {};
  private boundLayers = new Map<string, { click: (e: maplibregl.MapLayerMouseEvent) => void; enter: () => void; leave: () => void }>();
  private persistTimers = new Map<string, number>();

  private persistSoon(rec: CustomLayerRecord): void {
    const prev = this.persistTimers.get(rec.id);
    if (prev !== undefined) clearTimeout(prev);
    this.persistTimers.set(
      rec.id,
      window.setTimeout(() => {
        this.persistTimers.delete(rec.id);
        idbPut('customLayers', rec.id, rec).catch(saveFailed);
      }, 350),
    );
  }

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {}

  async restore(): Promise<void> {
    try {
      const stored = await idbGetAll<CustomLayerRecord>('customLayers');
      for (const rec of stored) {
        if (!rec?.id || !rec.name || !rec.bounds) continue;
        this.layers.push(rec);
        if (rec.enabled) this.mount(rec);
      }
      this.onChange();
    } catch {
      /* storage unavailable */
    }
  }

  async importFile(file: File): Promise<CustomLayerRecord | null> {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = await parseCustomLayerFile(file.name, bytes);
      const colour = PALETTE[this.layers.length % PALETTE.length];
      const rec: CustomLayerRecord =
        parsed.kind === 'vector'
          ? {
              id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: parsed.name,
              kind: 'vector',
              enabled: true,
              colour,
              opacity: 0.9,
              width: 3,
              bounds: parsed.bounds,
              data: parsed.data,
              featureCount: parsed.featureCount,
              heatmap: parsed.heatmap,
            }
          : {
              id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: parsed.name,
              kind: 'raster',
              enabled: true,
              colour,
              opacity: 0.75,
              width: 3,
              bounds: parsed.bounds,
              imageUrl: parsed.imageUrl,
            };
      this.layers.push(rec);
      this.mount(rec);
      this.fit(rec.id);
      await idbPut('customLayers', rec.id, rec);
      this.onChange();
      return rec;
    } catch (err) {
      this.onError(`${file.name}: ${(err as Error).message}`);
      return null;
    }
  }

  setEnabled(id: string, on: boolean): void {
    const rec = this.layers.find((l) => l.id === id);
    if (!rec) return;
    rec.enabled = on;
    if (on) this.mount(rec);
    else this.unmount(rec);
    idbPut('customLayers', rec.id, rec).catch(saveFailed);
    this.onChange();
  }

  /** Heat colours (by how many lines overlap) or one plain colour, for layers that came with heat colours. */
  setHeatmap(id: string, on: boolean): void {
    const rec = this.layers.find((l) => l.id === id);
    if (!rec || rec.kind !== 'vector' || Boolean(rec.heatmap) === on) return;
    rec.heatmap = on;
    rec.heatCapable = true;
    if (rec.enabled) {
      this.unmount(rec);
      this.mount(rec);
    }
    idbPut('customLayers', rec.id, rec).catch(saveFailed);
    this.onChange();
  }

  setColour(id: string, colour: string): void {
    const rec = this.layers.find((l) => l.id === id);
    if (!rec || rec.kind !== 'vector') return;
    rec.colour = colour;
    if (!rec.heatmap) {
      if (this.map.getLayer(`${id}-fill`)) this.map.setPaintProperty(`${id}-fill`, 'fill-color', colour);
      if (this.map.getLayer(`${id}-line`)) this.map.setPaintProperty(`${id}-line`, 'line-color', colour);
      if (this.map.getLayer(`${id}-point`)) this.map.setPaintProperty(`${id}-point`, 'circle-color', colour);
    }
    this.persistSoon(rec);
  }

  setOpacity(id: string, opacity: number): void {
    const rec = this.layers.find((l) => l.id === id);
    if (!rec) return;
    rec.opacity = opacity;
    if (rec.kind === 'raster') {
      if (this.map.getLayer(id)) this.map.setPaintProperty(id, 'raster-opacity', opacity);
    } else if (rec.heatmap) {
      if (this.map.getLayer(`${id}-glow`)) this.map.setPaintProperty(`${id}-glow`, 'line-opacity', ['interpolate', ['linear'], ['coalesce', ['get', 'heat'], 0], 0, opacity * 0.16, 1, opacity * 0.55] as never);
      if (this.map.getLayer(`${id}-line`)) this.map.setPaintProperty(`${id}-line`, 'line-opacity', ['interpolate', ['linear'], ['coalesce', ['get', 'heat'], 0], 0, opacity * 0.55, 1, opacity] as never);
    } else {
      if (this.map.getLayer(`${id}-fill`)) this.map.setPaintProperty(`${id}-fill`, 'fill-opacity', opacity * 0.35);
      if (this.map.getLayer(`${id}-line`)) this.map.setPaintProperty(`${id}-line`, 'line-opacity', opacity);
      if (this.map.getLayer(`${id}-point`)) this.map.setPaintProperty(`${id}-point`, 'circle-opacity', opacity);
    }
    this.persistSoon(rec);
  }

  setWidth(id: string, width: number): void {
    const rec = this.layers.find((l) => l.id === id);
    if (!rec || rec.kind !== 'vector') return;
    rec.width = width;
    if (rec.heatmap) {
      if (this.map.getLayer(`${id}-glow`)) this.map.setPaintProperty(`${id}-glow`, 'line-width', ['interpolate', ['linear'], ['coalesce', ['get', 'heat'], 0], 0, width * 2.2, 1, width * 4.5] as never);
      if (this.map.getLayer(`${id}-line`)) this.map.setPaintProperty(`${id}-line`, 'line-width', ['interpolate', ['linear'], ['coalesce', ['get', 'heat'], 0], 0, width * 0.7, 1, width * 1.6] as never);
    } else if (this.map.getLayer(`${id}-line`)) {
      this.map.setPaintProperty(`${id}-line`, 'line-width', width);
    }
    this.persistSoon(rec);
  }

  remove(id: string): void {
    const idx = this.layers.findIndex((l) => l.id === id);
    if (idx < 0) return;
    const prev = this.persistTimers.get(id);
    if (prev !== undefined) {
      clearTimeout(prev);
      this.persistTimers.delete(id);
    }
    const [rec] = this.layers.splice(idx, 1);
    this.unmount(rec);
    idbDelete('customLayers', id).catch(saveFailed);
    this.onChange();
  }

  fit(id: string): void {
    const rec = this.layers.find((l) => l.id === id);
    if (!rec) return;
    const [w, s, e, n] = rec.bounds;
    this.map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      { padding: viewPadding(100), maxZoom: 15, duration: 900 },
    );
  }

  private mount(rec: CustomLayerRecord): void {
    this.unmount(rec);
    if (rec.kind === 'raster' && rec.imageUrl) {
      const [w, s, e, n] = rec.bounds;
      this.map.addSource(rec.id, {
        type: 'image',
        url: rec.imageUrl,
        coordinates: [
          [w, n],
          [e, n],
          [e, s],
          [w, s],
        ],
      });
      this.map.addLayer(
        { id: rec.id, type: 'raster', source: rec.id, paint: { 'raster-opacity': rec.opacity, 'raster-fade-duration': 0 } },
        SLOT.overlay,
      );
      return;
    }
    if (!rec.data) return;
    this.map.addSource(rec.id, { type: 'geojson', data: rec.data });
    const fillId = `${rec.id}-fill`;
    const glowId = `${rec.id}-glow`;
    const lineId = `${rec.id}-line`;
    const pointId = `${rec.id}-point`;
    if (rec.heatmap) {
      const heatExpr = ['coalesce', ['get', 'heat'], 0];
      const hotRamp = ['interpolate', ['linear'], heatExpr, 0, '#9a3412', 0.25, '#ea580c', 0.5, '#f97316', 0.75, '#facc15', 1, '#fefce8'] as never;
      this.map.addLayer(
        {
          id: glowId,
          type: 'line',
          source: rec.id,
          layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': heatExpr as never },
          paint: {
            'line-color': ['interpolate', ['linear'], heatExpr, 0, '#ea580c', 0.5, '#f97316', 1, '#fde047'] as never,
            'line-width': ['interpolate', ['linear'], heatExpr, 0, rec.width * 2.2, 1, rec.width * 4.5] as never,
            'line-blur': 6,
            'line-opacity': ['interpolate', ['linear'], heatExpr, 0, rec.opacity * 0.16, 1, rec.opacity * 0.55] as never,
          },
        },
        SLOT.line,
      );
      this.map.addLayer(
        {
          id: lineId,
          type: 'line',
          source: rec.id,
          layout: { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': heatExpr as never },
          paint: {
            'line-color': hotRamp,
            'line-width': ['interpolate', ['linear'], heatExpr, 0, rec.width * 0.7, 1, rec.width * 1.6] as never,
            'line-opacity': ['interpolate', ['linear'], heatExpr, 0, rec.opacity * 0.55, 1, rec.opacity] as never,
          },
        },
        SLOT.line,
      );
      this.bindPopup(lineId, rec.name);
      return;
    }
    this.map.addLayer(
      {
        id: fillId,
        type: 'fill',
        source: rec.id,
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': rec.colour, 'fill-opacity': rec.opacity * 0.35 },
      },
      SLOT.area,
    );
    this.map.addLayer(
      {
        id: lineId,
        type: 'line',
        source: rec.id,
        filter: ['in', ['geometry-type'], ['literal', ['LineString', 'Polygon']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': rec.colour, 'line-width': rec.width, 'line-opacity': rec.opacity },
      },
      SLOT.line,
    );
    this.map.addLayer(
      {
        id: pointId,
        type: 'circle',
        source: rec.id,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-radius': 5,
          'circle-color': rec.colour,
          'circle-opacity': rec.opacity,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
        },
      },
      SLOT.point,
    );
    for (const layerId of [lineId, pointId, fillId]) this.bindPopup(layerId, rec.name);
  }

  private unmount(rec: CustomLayerRecord): void {
    for (const layerId of [`${rec.id}-point`, `${rec.id}-line`, `${rec.id}-glow`, `${rec.id}-fill`, rec.id]) {
      const bound = this.boundLayers.get(layerId);
      if (bound) {
        this.map.off('click', layerId, bound.click);
        this.map.off('mouseenter', layerId, bound.enter);
        this.map.off('mouseleave', layerId, bound.leave);
        this.boundLayers.delete(layerId);
        interaction.setHover(this.map, layerId, false);
      }
      if (this.map.getLayer(layerId)) this.map.removeLayer(layerId);
    }
    if (this.map.getSource(rec.id)) this.map.removeSource(rec.id);
  }

  private bindPopup(layerId: string, layerName: string): void {
    if (this.boundLayers.has(layerId)) return;
    const click = (event: maplibregl.MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      if (!feature || interaction.drawing) return;
      const props = feature.properties ?? {};
      const title = props.name || props.title || layerName;
      const rows = Object.entries(props)
        .filter(([k, v]) => k !== 'name' && k !== 'title' && v !== null && v !== undefined && String(v).trim() !== '')
        .slice(0, 12)
        .map(([k, v]) => `<tr><td class="muted">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
        .join('');
      offer(event, feature.geometry.type === 'Point' ? RANK.pin : feature.geometry.type.endsWith('Polygon') ? RANK.area : RANK.line, () =>
        this.popup
          .setLngLat(event.lngLat)
          .setHTML(`<div class="popup"><h3>${escapeHtml(title)}</h3>${rows ? `<table>${rows}</table>` : ''}<div class="muted">Custom layer: ${escapeHtml(layerName)}</div></div>`)
          .addTo(this.map),
      );
    };
    const enter = () => interaction.setHover(this.map, layerId, true);
    const leave = () => interaction.setHover(this.map, layerId, false);
    this.boundLayers.set(layerId, { click, enter, leave });
    this.map.on('click', layerId, click);
    this.map.on('mouseenter', layerId, enter);
    this.map.on('mouseleave', layerId, leave);
  }
}
