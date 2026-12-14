// Interactive 3D vertical slice plane & 2D atmospheric cloud cross-section profile.
// Lets the user place a vertical glass slice plane in the 3D scene, scrub it through the clouds
// and mountains, rotate/drag its A–B endpoints, optionally clip the foreground 3D clouds away,
// and inspect the live 2D altitude-vs-distance cloud & terrain profile.
import * as maplibregl from 'maplibre-gl';
import { SLOT } from '../map';
import { groundBounds } from '../viewport';
import { h, info, slider } from '../ui/dom';
import { registerSheet, sheetClosed, sheetOpened } from '../ui/sheetHost';
import { sampleCloudVolume, type Cloud3DVolume, type CloudSliceSpec } from './cloud3d';
import { metresBetween } from '../geo';

const MAX_ALT_M = 10_000;
const TEX_W = 96;
const TEX_H = 48;
const LINE_SOURCE_ID = 'cloud-slice-line';
const LINE_LAYER_ID = 'cloud-slice-line';

/**
 * Computes `[a, b]` endpoints (`[lng, lat]`) of a vertical slice line centred at `center`,
 * oriented at `bearingDeg` (`0 = N–S`, `90 = W–E`), with half-length `halfSpanKm`,
 * shifted perpendicular to the line by `offsetKm`.
 */
export function computeSliceEndpoints(
  center: [number, number],
  bearingDeg: number,
  halfSpanKm: number,
  offsetKm: number,
): { a: [number, number]; b: [number, number] } {
  const [cLng, cLat] = center;
  const mPerDegLat = 111_320;
  const mPerDegLng = Math.max(10_000, 111_320 * Math.cos((cLat * Math.PI) / 180));

  const rad = (bearingDeg * Math.PI) / 180;
  // Tangent along A -> B (0° = North, 90° = East).
  const tx = Math.sin(rad);
  const ty = Math.cos(rad);
  // Normal perpendicular to A -> B (used for scrubbing forward/backward).
  const nx = Math.cos(rad);
  const ny = -Math.sin(rad);

  const offM = offsetKm * 1000;
  const halfM = Math.max(500, halfSpanKm * 1000);
  const midLng = cLng + (nx * offM) / mPerDegLng;
  const midLat = cLat + (ny * offM) / mPerDegLat;

  const dLng = (tx * halfM) / mPerDegLng;
  const dLat = (ty * halfM) / mPerDegLat;
  return {
    a: [midLng - dLng, Math.max(-85, Math.min(85, midLat - dLat))],
    b: [midLng + dLng, Math.max(-85, Math.min(85, midLat + dLat))],
  };
}

/** Great-circle distance in km between two `[lng, lat]` points. */
export function sliceDistanceKm(a: [number, number], b: [number, number]): number {
  return metresBetween(a, b) / 1000;
}

export interface CloudSliceOptions {
  getVolume: () => Cloud3DVolume | null;
  setSlice: (spec: CloudSliceSpec | null) => void;
  onClose?: () => void;
}

export class CloudSliceController {
  private active = false;
  private center: [number, number] = [7.98, 46.55];
  private bearingDeg = 90; // 0..180°
  private halfSpanKm = 18;
  private offsetNorm = 0; // -1..+1
  private clipClouds = true;

  private a: [number, number] = [7.8, 46.55];
  private b: [number, number] = [8.16, 46.55];
  private terrainProfile: number[] = [];
  private hoverFrac: number | null = null;
  private hoverAltM: number | null = null;

  private card: HTMLElement;
  private titleEl: HTMLElement;
  private readoutEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private scrubInput: HTMLInputElement;
  private scrubValEl: HTMLElement;
  private angleInput: HTMLInputElement;
  private angleValEl: HTMLElement;
  private clipBox: HTMLInputElement;

  private markerA: maplibregl.Marker | null = null;
  private markerB: maplibregl.Marker | null = null;
  private hoverMarker: maplibregl.Marker | null = null;

  constructor(
    private map: maplibregl.Map,
    private opts: CloudSliceOptions,
  ) {
    this.titleEl = h('b', {}, 'Cloud cross-section');
    this.readoutEl = h('div', { class: 'muted cloud-slice-readout' });
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cloud-slice-canvas';

    this.scrubValEl = h('span', { class: 'muted cloud-slice-val' }, '0.0 km');
    this.scrubInput = slider(
      0,
      -1,
      1,
      0.01,
      (v) => {
        this.offsetNorm = v;
        this.updateFromParams();
      },
      'Scrub slice plane forward / backward through the clouds',
    );

    this.angleValEl = h('span', { class: 'muted cloud-slice-val' }, '90°');
    this.angleInput = slider(
      90,
      0,
      180,
      1,
      (v) => {
        this.bearingDeg = v;
        this.updateFromParams();
      },
      'Rotate slice plane orientation (0° N–S, 90° W–E)',
    );

    this.clipBox = h('input', {
      type: 'checkbox',
      checked: true,
      onchange: () => {
        this.clipClouds = this.clipBox.checked;
        this.renderAll();
      },
    }) as HTMLInputElement;

    const alignBtn = h(
      'button',
      {
        type: 'button',
        class: 'cloud-slice-btn',
        title: 'Re-center slice plane across current map view',
        onclick: () => this.alignToView(),
      },
      '⌖ Align',
    );

    const closeBtn = h(
      'button',
      {
        type: 'button',
        class: 'weather-card-close',
        title: 'Close 3D slice plane',
        onclick: () => this.close(),
      },
      '×',
    );

    this.card = h(
      'div',
      { class: 'cloud-slice-card', hidden: true },
      h(
        'header',
        { class: 'cloud-slice-head' },
        h('span', {}, this.titleEl, ' ', info('Hover the profile to read altitude, ground height and cloud cover. Drag the A/B pins on the map to move the slice; Scrub and Angle move and turn it.')),
        h(
          'div',
          { class: 'cloud-slice-actions' },
          h('label', { class: 'cloud-slice-clip', title: 'Cut away 3D clouds in front of the slice plane' }, this.clipBox, 'Clip front'),
          alignBtn,
          closeBtn,
        ),
      ),
      h(
        'div',
        { class: 'cloud-slice-controls' },
        h('div', { class: 'cloud-slice-ctrl' }, h('span', { class: 'muted' }, 'Scrub'), this.scrubInput, this.scrubValEl),
        h('div', { class: 'cloud-slice-ctrl' }, h('span', { class: 'muted' }, 'Angle'), this.angleInput, this.angleValEl),
      ),
      this.canvas,
      this.readoutEl,
    );
    document.body.append(this.card);
    registerSheet('cloud-slice', { close: () => this.close() });

    this.bindCanvasHover();
  }

  isOpen(): boolean {
    return this.active;
  }

  open(): void {
    this.active = true;
    this.card.hidden = false;
    sheetOpened('cloud-slice');
    this.alignToView();
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.card.hidden = true;
    sheetClosed('cloud-slice');
    this.removeMapOverlays();
    this.opts.setSlice(null);
    this.opts.onClose?.();
  }

  refresh(): void {
    if (!this.active) return;
    this.renderAll();
  }

  /** Centres the slice plane on the current viewport, perpendicular to the camera bearing. */
  alignToView(): void {
    const c = this.map.getCenter();
    const b = groundBounds(this.map, 90);
    const spanKm = sliceDistanceKm([b.west, c.lat], [b.east, c.lat]);
    this.center = [c.lng, c.lat];
    this.halfSpanKm = Math.max(4, Math.min(60, spanKm * 0.34));
    // Perpendicular to camera bearing so the user looks straight into the slice curtain.
    this.bearingDeg = ((Math.round(this.map.getBearing() + 90) % 180) + 180) % 180;
    this.offsetNorm = 0;
    this.scrubInput.value = '0';
    this.angleInput.value = String(this.bearingDeg);
    this.updateFromParams();
  }

  private updateFromParams(): void {
    const offsetKm = this.offsetNorm * this.halfSpanKm * 1.4;
    const { a, b } = computeSliceEndpoints(this.center, this.bearingDeg, this.halfSpanKm, offsetKm);
    this.a = a;
    this.b = b;
    this.scrubValEl.textContent = `${offsetKm >= 0 ? '+' : ''}${offsetKm.toFixed(1)} km`;
    this.angleValEl.textContent = `${Math.round(this.bearingDeg)}°`;
    this.syncMapOverlays();
    this.renderAll();
  }

  private updateFromDraggedEndpoints(a: [number, number], b: [number, number]): void {
    this.a = a;
    this.b = b;
    this.center = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5];
    this.halfSpanKm = Math.max(1, sliceDistanceKm(a, b) * 0.5);
    const mPerDegLng = Math.max(10_000, 111_320 * Math.cos((this.center[1] * Math.PI) / 180));
    const dx = (b[0] - a[0]) * mPerDegLng;
    const dy = (b[1] - a[1]) * 111_320;
    this.bearingDeg = ((Math.round((Math.atan2(dx, dy) * 180) / Math.PI) % 180) + 180) % 180;
    this.offsetNorm = 0;
    this.scrubInput.value = '0';
    this.scrubValEl.textContent = '0.0 km';
    this.angleInput.value = String(this.bearingDeg);
    this.angleValEl.textContent = `${Math.round(this.bearingDeg)}°`;
    this.syncLineOverlay();
    this.renderAll();
  }

  private syncMapOverlays(): void {
    if (!this.markerA) {
      const makePin = (label: string) => h('div', { class: 'cloud-slice-pin', title: `Drag ${label} to reposition slice plane` }, label);
      this.markerA = new maplibregl.Marker({ element: makePin('A'), draggable: true }).setLngLat(this.a).addTo(this.map);
      this.markerB = new maplibregl.Marker({ element: makePin('B'), draggable: true }).setLngLat(this.b).addTo(this.map);
      this.markerA.on('drag', () => {
        const p = this.markerA!.getLngLat();
        this.updateFromDraggedEndpoints([p.lng, p.lat], this.b);
      });
      this.markerB.on('drag', () => {
        const p = this.markerB!.getLngLat();
        this.updateFromDraggedEndpoints(this.a, [p.lng, p.lat]);
      });
    } else {
      this.markerA.setLngLat(this.a);
      this.markerB!.setLngLat(this.b);
    }
    this.syncLineOverlay();
  }

  private syncLineOverlay(): void {
    const data: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: [this.a, this.b] },
        },
      ],
    };
    const src = this.map.getSource(LINE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      if (this.map.getLayer(LINE_LAYER_ID)) this.map.setLayoutProperty(LINE_LAYER_ID, 'visibility', 'visible');
    } else {
      this.map.addSource(LINE_SOURCE_ID, { type: 'geojson', data });
      this.map.addLayer(
        {
          id: LINE_LAYER_ID,
          type: 'line',
          source: LINE_SOURCE_ID,
          paint: { 'line-color': '#22d3ee', 'line-width': 2.5, 'line-dasharray': [2, 1.5] },
        },
        SLOT.line,
      );
    }
  }

  private removeMapOverlays(): void {
    this.markerA?.remove();
    this.markerB?.remove();
    this.hoverMarker?.remove();
    this.markerA = null;
    this.markerB = null;
    this.hoverMarker = null;
    if (this.map.getLayer(LINE_LAYER_ID)) this.map.setLayoutProperty(LINE_LAYER_ID, 'visibility', 'none');
  }

  private renderAll(): void {
    const vol = this.opts.getVolume();
    const distKm = sliceDistanceKm(this.a, this.b);
    this.titleEl.textContent = `Cloud cross-section · ${distKm.toFixed(1)} km (A → B)`;

    // Sample terrain elevation along the slice line.
    const samples = TEX_W;
    const terrain = new Array<number>(samples);
    let maxGround = 0;
    for (let x = 0; x < samples; x++) {
      const f = x / (samples - 1);
      const lng = this.a[0] + (this.b[0] - this.a[0]) * f;
      const lat = this.a[1] + (this.b[1] - this.a[1]) * f;
      const ele = this.map.queryTerrainElevation([lng, lat]) ?? 0;
      terrain[x] = Math.max(0, ele);
      if (terrain[x] > maxGround) maxGround = terrain[x];
    }
    this.terrainProfile = terrain;

    // Build cross-section RGBA buffer (row 0 = 0 m AMSL, row TEX_H-1 = MAX_ALT_M) for 3D curtain & 2D plot.
    const rgba = new Uint8Array(TEX_W * TEX_H * 4);
    for (let y = 0; y < TEX_H; y++) {
      const altM = ((y + 0.5) / TEX_H) * MAX_ALT_M;
      const altFrac = altM / MAX_ALT_M;
      for (let x = 0; x < TEX_W; x++) {
        const f = x / (TEX_W - 1);
        const lng = this.a[0] + (this.b[0] - this.a[0]) * f;
        const lat = this.a[1] + (this.b[1] - this.a[1]) * f;
        const cover = vol ? sampleCloudVolume(vol, lng, lat, altM) : 0;
        const o = (y * TEX_W + x) * 4;
        if (cover > 3) {
          const c = Math.min(1, cover / 100);
          // Distinct slate-to-bright-white shading so low stratus & high cirrus read clearly.
          const r = Math.round(185 + altFrac * 65 + c * 15);
          const g = Math.round(200 + altFrac * 50 + c * 10);
          const b = Math.round(220 + altFrac * 35);
          const a = Math.round(Math.min(240, Math.pow(c, 0.8) * 235));
          rgba[o] = Math.min(255, r);
          rgba[o + 1] = Math.min(255, g);
          rgba[o + 2] = Math.min(255, b);
          rgba[o + 3] = a;
        }
      }
    }

    this.opts.setSlice({
      a: this.a,
      b: this.b,
      maxAltM: MAX_ALT_M,
      clipSide: this.clipClouds ? 1 : 0,
      crossSection: { width: TEX_W, height: TEX_H, rgba },
    });

    this.draw2DCanvas(rgba, maxGround, distKm, !!vol);
  }

  private draw2DCanvas(rgba: Uint8Array, maxGround: number, distKm: number, hasVol: boolean): void {
    const W = 500;
    const H = 166;
    const padL = 34;
    const padR = 10;
    const padT = 10;
    const padB = 20;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
      this.canvas.style.width = `${W}px`;
      this.canvas.style.height = `${H}px`;
    }

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Sky background gradient.
    const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    const sky = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    sky.addColorStop(0, dark ? '#0b192c' : '#1e3a5f');
    sky.addColorStop(0.65, dark ? '#162b46' : '#3b6ea5');
    sky.addColorStop(1, dark ? '#1f3652' : '#7ba7d1');
    ctx.fillStyle = sky;
    ctx.fillRect(padL, padT, plotW, plotH);

    // Blit cloud density texture (flipped vertically so row 0 = bottom 0 m).
    const off = document.createElement('canvas');
    off.width = TEX_W;
    off.height = TEX_H;
    const octx = off.getContext('2d');
    if (octx) {
      const img = octx.createImageData(TEX_W, TEX_H);
      for (let y = 0; y < TEX_H; y++) {
        const srcRow = (TEX_H - 1 - y) * TEX_W * 4;
        const dstRow = y * TEX_W * 4;
        img.data.set(rgba.subarray(srcRow, srcRow + TEX_W * 4), dstRow);
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, padL, padT, plotW, plotH);
    }

    const altToY = (alt: number) => padT + plotH * (1 - Math.max(0, Math.min(MAX_ALT_M, alt)) / MAX_ALT_M);

    // Horizontal altitude gridlines.
    ctx.font = '10px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const alt of [1000, 2000, 3000, 4000, 6000, 8000]) {
      const y = altToY(alt);
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillStyle = dark ? '#cbd5e1' : '#334155';
      ctx.fillText(`${alt / 1000} km`, padL - 4, y);
    }

    // Terrain silhouette along A -> B.
    if (this.terrainProfile.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(padL, padT + plotH);
      for (let i = 0; i < this.terrainProfile.length; i++) {
        const x = padL + (i / (this.terrainProfile.length - 1)) * plotW;
        ctx.lineTo(x, altToY(this.terrainProfile[i]));
      }
      ctx.lineTo(padL + plotW, padT + plotH);
      ctx.closePath();
      const terrGrad = ctx.createLinearGradient(0, altToY(Math.max(1500, maxGround)), 0, padT + plotH);
      terrGrad.addColorStop(0, '#475569');
      terrGrad.addColorStop(1, '#1e293b');
      ctx.fillStyle = terrGrad;
      ctx.fill();

      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < this.terrainProfile.length; i++) {
        const x = padL + (i / (this.terrainProfile.length - 1)) * plotW;
        const y = altToY(this.terrainProfile[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Distance axis labels (A .. mid .. B).
    ctx.fillStyle = dark ? '#cbd5e1' : '#334155';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('A (0 km)', padL, padT + plotH + 4);
    ctx.textAlign = 'center';
    ctx.fillText(`${(distKm * 0.5).toFixed(1)} km`, padL + plotW * 0.5, padT + plotH + 4);
    ctx.textAlign = 'right';
    ctx.fillText(`B (${distKm.toFixed(1)} km)`, padL + plotW, padT + plotH + 4);

    if (!hasVol) {
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '12px system-ui, sans-serif';
      ctx.fillText('Loading 3D cloud volume…', padL + plotW * 0.5, padT + plotH * 0.45);
    }

    // Hover crosshair.
    if (this.hoverFrac !== null && this.hoverAltM !== null) {
      const hx = padL + this.hoverFrac * plotW;
      const hy = altToY(this.hoverAltM);
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.9)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.moveTo(padL, hy);
      ctx.lineTo(padL + plotW, hy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private bindCanvasHover(): void {
    const padL = 34;
    const padR = 10;
    const padT = 10;
    const padB = 20;
    // A finger reads where it touches and the reading stays after it lifts.
    const read = (e: PointerEvent) => {
      const rect = this.canvas.getBoundingClientRect();
      const plotW = rect.width - padL - padR;
      const plotH = rect.height - padT - padB;
      const fx = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / Math.max(1, plotW)));
      const fy = Math.max(0, Math.min(1, (e.clientY - rect.top - padT) / Math.max(1, plotH)));
      this.hoverFrac = fx;
      this.hoverAltM = (1 - fy) * MAX_ALT_M;

      const lng = this.a[0] + (this.b[0] - this.a[0]) * fx;
      const lat = this.a[1] + (this.b[1] - this.a[1]) * fx;
      const distKm = sliceDistanceKm(this.a, this.b) * fx;
      const vol = this.opts.getVolume();
      const cover = vol ? Math.round(sampleCloudVolume(vol, lng, lat, this.hoverAltM)) : 0;
      const gIdx = Math.min(this.terrainProfile.length - 1, Math.round(fx * (this.terrainProfile.length - 1)));
      const ground = Math.round(this.terrainProfile[gIdx] ?? 0);
      this.readoutEl.textContent = `${distKm.toFixed(1)} km · Alt ${Math.round(this.hoverAltM)} m AMSL · Ground ${ground} m · Cloud ${cover}%`;

      if (!this.hoverMarker) {
        this.hoverMarker = new maplibregl.Marker({ element: h('div', { class: 'cloud-slice-hover-dot' }) }).setLngLat([lng, lat]).addTo(this.map);
      } else {
        this.hoverMarker.setLngLat([lng, lat]);
      }
      this.renderAll();
    };
    this.canvas.addEventListener('pointerdown', read);
    this.canvas.addEventListener('pointermove', read);

    this.canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'touch') return;
      this.hoverFrac = null;
      this.hoverAltM = null;
      this.hoverMarker?.remove();
      this.hoverMarker = null;
      this.readoutEl.textContent = '';
      this.renderAll();
    });
  }
}
