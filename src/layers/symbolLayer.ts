// Reusable WebGL symbol layer and HiDPI canvas sprite helpers for point overlays.
// Canvas-drawn sprites render emojis, pills, badges, and peak labels natively on GPU
// without DOM markers, layout reflows, or external glyph font downloads.
import { RANK, offer } from '../clickRouter';
import * as maplibregl from 'maplibre-gl';
import { interaction } from '../interaction';
import { SLOT } from '../map';

export interface PinSpriteOptions {
  /** Unique sprite ID (registered once per map instance). */
  id: string;
  /** Fill colour of the pin circle/pill. */
  bg: string;
  /** Foreground text/glyph colour. */
  fg?: string;
  /** Emoji or short character inside the pin. */
  label: string;
  /** Border colour (default white). */
  border?: string;
  /** Pin diameter in CSS pixels (default 28). */
  size?: number;
  /** Draw a small downward pointer stem under the circle. */
  stem?: boolean;
  /** Optional status dot colour in the top-right corner. */
  dot?: string;
  /** Optional numeric badge in the bottom-right corner (e.g. grouped count > 1). */
  count?: number;
  /** Shape: 'circle' (default) or 'pill' (auto-sized to label width). */
  shape?: 'circle' | 'pill' | 'square';
}

export interface PeakSpriteOptions {
  id: string;
  name: string;
  ele: number;
  distance: string;
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

let sharedProbeCtx: CanvasRenderingContext2D | null = null;
function getProbeCtx(): CanvasRenderingContext2D | null {
  if (!sharedProbeCtx && typeof document !== 'undefined') {
    sharedProbeCtx = document.createElement('canvas').getContext('2d');
  }
  return sharedProbeCtx;
}

/** Draws a HiDPI canvas image and registers it with MapLibre if not already present. */
export function ensureCanvasImage(
  map: maplibregl.Map,
  id: string,
  widthCss: number,
  heightCss: number,
  draw: (ctx: CanvasRenderingContext2D, ratio: number) => void,
): string {
  if (map.hasImage(id)) return id;
  const ratio = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(widthCss * ratio));
  canvas.height = Math.max(1, Math.ceil(heightCss * ratio));
  const ctx = canvas.getContext('2d');
  if (!ctx) return id;
  ctx.scale(ratio, ratio);
  draw(ctx, ratio);
  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: ratio });
  return id;
}

/** Ensures a circular or pill pin sprite is registered on `map`. */
export function ensurePinSprite(map: maplibregl.Map, opts: PinSpriteOptions): string {
  if (map.hasImage(opts.id)) return opts.id;
  const shape = opts.shape ?? 'circle';
  const pad = 4;

  if (shape === 'pill') {
    const probe = getProbeCtx();
    const font = '600 11px system-ui, -apple-system, sans-serif';
    if (probe) probe.font = font;
    const textW = probe ? probe.measureText(opts.label).width : opts.label.length * 7;
    const w = Math.max(28, Math.ceil(textW + 12));
    const h = 20;
    return ensureCanvasImage(map, opts.id, w + pad * 2, h + pad * 2, (ctx) => {
      ctx.shadowColor = 'rgba(0,0,0,0.28)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1;
      ctx.fillStyle = opts.bg;
      ctx.beginPath();
      ctx.roundRect(pad, pad, w, h, h / 2);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = opts.border ?? 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = opts.fg ?? '#ffffff';
      ctx.font = font;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(opts.label, pad + w / 2, pad + h / 2 + 0.5);
    });
  }

  const size = opts.size ?? 28;
  const stemH = opts.stem ? 6 : 0;
  const extraRight = opts.dot || (opts.count && opts.count > 1) ? 5 : 0;
  const w = size + pad * 2 + extraRight;
  const h = size + stemH + pad * 2;
  const cx = pad + size / 2;
  const cy = pad + size / 2;
  const r = size / 2;

  return ensureCanvasImage(map, opts.id, w, h, (ctx) => {
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1.5;

    // Optional pointer stem
    if (opts.stem) {
      ctx.fillStyle = opts.border ?? '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx - 4, cy + r - 2);
      ctx.lineTo(cx + 4, cy + r - 2);
      ctx.lineTo(cx, cy + r + stemH);
      ctx.closePath();
      ctx.fill();
    }

    // Main pin circle
    ctx.fillStyle = opts.bg;
    ctx.beginPath();
    // Square with rounded corners: tells one report source from another at a glance.
    if (shape === 'square') ctx.roundRect(cx - r, cy - r, size, size, 7);
    else ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = opts.border ?? '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Glyph / emoji
    ctx.fillStyle = opts.fg ?? '#ffffff';
    ctx.font = `${Math.round(size * 0.52)}px system-ui, -apple-system, "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.label, cx, cy + 1);

    // Optional top-right verdict dot
    if (opts.dot) {
      const dx = cx + r * 0.72;
      const dy = cy - r * 0.68;
      ctx.fillStyle = opts.dot;
      ctx.beginPath();
      ctx.arc(dx, dy, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Optional bottom-right count badge
    if (opts.count && opts.count > 1) {
      const text = opts.count > 99 ? '99+' : String(opts.count);
      const bx = cx + r * 0.74;
      const by = cy + r * 0.68;
      const bw = Math.max(15, text.length * 6.5 + 6);
      const bh = 14;
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(bx - bw / 2, by - bh / 2, bw, bh, 7);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '700 9.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, bx, by + 0.5);
    }
  });
}

/** Ensures a peak label sprite (rounded pill + vertical stem) is registered on `map`. */
export function ensurePeakSprite(map: maplibregl.Map, opts: PeakSpriteOptions): string {
  if (map.hasImage(opts.id)) return opts.id;
  const probe = getProbeCtx();
  const boldFont = '600 11.5px system-ui, -apple-system, sans-serif';
  const regularFont = '400 11px system-ui, -apple-system, sans-serif';
  const eleText = ` ${Math.round(opts.ele)} m`;
  const distText = opts.distance;

  let nameW = opts.name.length * 6.5;
  let eleW = eleText.length * 6;
  let distW = distText.length * 5.5;
  if (probe) {
    probe.font = boldFont;
    nameW = probe.measureText(opts.name).width;
    probe.font = regularFont;
    eleW = probe.measureText(eleText).width;
    distW = probe.measureText(distText).width;
  }

  const padX = 7;
  const pillW = Math.ceil(nameW + eleW + distW + padX * 2);
  const pillH = 21;
  const stemH = 22;
  const margin = 3;
  const w = pillW + margin * 2;
  const h = pillH + stemH + margin * 2;

  return ensureCanvasImage(map, opts.id, w, h, (ctx) => {
    const cx = w / 2;
    const pillTop = margin;

    // Vertical stem from bottom of pill to summit dot
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, pillTop + pillH);
    ctx.lineTo(cx, pillTop + pillH + stemH - 2);
    ctx.stroke();

    // Small summit anchor dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, pillTop + pillH + stemH - 1.5, 2, 0, Math.PI * 2);
    ctx.fill();

    // Label pill
    ctx.shadowColor = 'rgba(0,0,0,0.38)';
    ctx.shadowBlur = 4;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(margin, pillTop, pillW, pillH, 5);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Text: bold name + elevation + muted distance
    let x = margin + padX;
    const ty = pillTop + pillH / 2 + 0.5;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = boldFont;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(opts.name, x, ty);
    x += nameW;
    ctx.font = regularFont;
    ctx.fillStyle = 'rgba(241, 245, 249, 0.92)';
    ctx.fillText(eleText, x, ty);
    x += eleW;
    ctx.fillStyle = 'rgba(191, 219, 254, 0.85)';
    ctx.fillText(distText, x, ty);
  });
}

export interface SymbolPointItem<T> {
  id: string;
  at: [number, number];
  icon: string;
  /** Lower values render on top when allowOverlap is false (or higher in symbol-sort-key). */
  sortKey?: number;
  data: T;
}

export interface SymbolPointLayerOptions<T> {
  /** Base ID used for both the GeoJSON source and the WebGL symbol layer. */
  id: string;
  /** Anchor of the sprite relative to the coordinate (default 'bottom'). */
  anchor?: 'center' | 'bottom';
  /** Whether overlapping icons are allowed (default true for pins, false for peak labels). */
  allowOverlap?: boolean;
  /** Padding around icons in pixels for collision detection (default 2). */
  padding?: number;
  /** Slot layer to insert before (default SLOT.point). */
  beforeId?: string;
  /** Remove previously used dynamic sprite IDs from MapLibre's WebGL atlas when no longer shown. */
  pruneUnusedImages?: boolean;
  /** Click handler invoked when the user clicks a symbol (skipped while drawing). */
  onClick: (item: T, event: maplibregl.MapLayerMouseEvent) => void;
  /** Click priority (clickRouter RANK); pins by default. */
  rank?: number;
}

/**
 * Manages a WebGL GeoJSON `symbol` layer for clickable point markers.
 * Lazily mounts the source/layer on first data update and cleans up interaction hover state.
 */
export class SymbolPointLayer<T> {
  private items = new Map<string, T>();
  private activeIcons = new Set<string>();
  private mounted = false;
  private bound = false;

  constructor(
    private map: maplibregl.Map,
    private opts: SymbolPointLayerOptions<T>,
  ) {}

  setItems(list: SymbolPointItem<T>[]): void {
    this.items.clear();
    if (!list.length) {
      if (this.mounted) {
        const src = this.map.getSource(this.opts.id) as maplibregl.GeoJSONSource | undefined;
        src?.setData(EMPTY_FC);
        if (this.map.getLayer(this.opts.id)) {
          this.map.setLayoutProperty(this.opts.id, 'visibility', 'none');
        }
      }
      if (this.opts.pruneUnusedImages && this.activeIcons.size) {
        for (const oldId of this.activeIcons) {
          if (this.map.hasImage(oldId)) this.map.removeImage(oldId);
        }
        this.activeIcons.clear();
      }
      interaction.setHover(this.map, this.opts.id, false);
      return;
    }

    this.ensureMounted();
    const nextIcons = this.opts.pruneUnusedImages ? new Set<string>() : null;
    const features: GeoJSON.Feature<GeoJSON.Point>[] = list.map((item) => {
      this.items.set(item.id, item.data);
      nextIcons?.add(item.icon);
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: item.at },
        properties: {
          id: item.id,
          icon: item.icon,
          sortKey: item.sortKey ?? 0,
        },
      };
    });

    const src = this.map.getSource(this.opts.id) as maplibregl.GeoJSONSource | undefined;
    src?.setData({ type: 'FeatureCollection', features });
    if (this.map.getLayer(this.opts.id)) {
      this.map.setLayoutProperty(this.opts.id, 'visibility', 'visible');
    }
    if (nextIcons) {
      for (const oldId of this.activeIcons) {
        if (!nextIcons.has(oldId) && this.map.hasImage(oldId)) this.map.removeImage(oldId);
      }
      this.activeIcons = nextIcons;
    }
  }

  clear(): void {
    this.setItems([]);
  }

  private ensureMounted(): void {
    if (!this.map.getSource(this.opts.id)) {
      this.map.addSource(this.opts.id, { type: 'geojson', data: EMPTY_FC });
    }
    if (!this.map.getLayer(this.opts.id)) {
      const allowOverlap = this.opts.allowOverlap ?? true;
      this.map.addLayer(
        {
          id: this.opts.id,
          type: 'symbol',
          source: this.opts.id,
          layout: {
            'icon-image': ['get', 'icon'],
            'icon-anchor': this.opts.anchor ?? 'bottom',
            'icon-allow-overlap': allowOverlap,
            'icon-ignore-placement': allowOverlap,
            'icon-padding': this.opts.padding ?? 2,
            'symbol-sort-key': ['get', 'sortKey'],
          },
        },
        this.opts.beforeId ?? SLOT.point,
      );
    }
    this.mounted = true;

    if (!this.bound) {
      this.bound = true;
      this.map.on('click', this.opts.id, (event) => {
        if (interaction.drawing) return;
        const feature = event.features?.[0];
        const id = feature?.properties?.id;
        if (typeof id !== 'string') return;
        const data = this.items.get(id);
        if (data === undefined) return;
        offer(event, this.opts.rank ?? RANK.pin, () => this.opts.onClick(data, event));
      });
      this.map.on('mouseenter', this.opts.id, () => interaction.setHover(this.map, this.opts.id, true));
      this.map.on('mouseleave', this.opts.id, () => interaction.setHover(this.map, this.opts.id, false));
    }
  }
}
