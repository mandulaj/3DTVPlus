// Sunlight mode: sun position drives relief shading, sky colour, cast shadows and the night side.
import type * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, RasterTileSource } from 'maplibre-gl';
import * as SunCalc from 'suncalc';
import { SLOT } from '../map';
import { onShadowRestart, registerShadowProtocol, releaseShadowWorkers, shadowStats } from './shadowProtocol';
import { GpuShadows } from './gpuShadows';
import { SunDisc } from './sunDisc';
import { nightPolygon } from './terminator';

const SHADOW_SOURCE = 'sun-shadow';
const NIGHT_SOURCE = 'sun-night';
const SHADOW_MIN_ZOOM = 7;
const SHADOW_MAX_ZOOM = 15;
// Opacity of the tiles' layer while the live picture is shown instead: too faint to see, but not 0,
// at which the map would stop loading its tiles.
const UNSEEN = 0.004;

export interface SunInfo {
  azimuth: number; // degrees clockwise from north
  altitude: number; // degrees above horizon
  sunrise: Date | null;
  sunset: Date | null;
  /** First and last light: the sun 6° below the horizon (civil dawn and dusk). */
  dawn: Date | null;
  dusk: Date | null;
  /** Golden hours: from sunrise until the sun stands 6° high, and from there down to sunset. */
  goldenEnd: Date | null;
  goldenStart: Date | null;
}

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): string => {
  const k = Math.min(1, Math.max(0, t));
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
};
const SKY = { day: [91, 155, 217] as RGB, dusk: [52, 62, 118] as RGB, night: [8, 12, 30] as RGB };
const HORIZON = { day: [223, 234, 242] as RGB, dusk: [238, 118, 72] as RGB, night: [20, 26, 54] as RGB };

export class SunController {
  /** Shadow tile count and total compute time, for diagnostics. */
  readonly stats = shadowStats;
  enabled = false;
  time = new Date();
  shadowOpacity = 0.75;
  onUpdate: (info: SunInfo) => void = () => {};

  private registered = false;
  private busy = false;
  private dirty = false;
  private lastSet = 0;
  private timer: number | undefined;
  private shownToken = -1;
  private dropped = false;
  private scrubbing = false;
  private settleTimer: number | undefined;
  private live = false;
  private nightDirty = true;
  private disc: SunDisc;
  private gpu: GpuShadows;
  private applied = { azimuth: NaN, altitude: NaN };

  constructor(private map: maplibregl.Map) {
    this.disc = new SunDisc(map);
    this.gpu = new GpuShadows(map);
    map.on('moveend', () => {
      if (!this.enabled) return;
      this.applyCheap(false);
      if (!this.useGpu()) {
        this.showLive(false);
        return;
      }
      // The live picture follows the view while it is the one shown; otherwise the terrain is
      // fetched in the background so the first move of the time slider answers at once.
      void this.gpu.update(this.time);
    });
    map.on('sourcedata', (e) => {
      if (e.sourceId === SHADOW_SOURCE && map.isSourceLoaded(SHADOW_SOURCE) && this.busy) {
        this.busy = false;
        this.pump();
      }
    });
  }

  info(): SunInfo {
    const { lng, lat } = this.map.getCenter();
    const pos = SunCalc.getPosition(this.time, lat, lng);
    const times = SunCalc.getTimes(this.time, lat, lng);
    // suncalc 2: degrees, azimuth clockwise from north, altitude refraction-corrected
    // Where the sun does not reach an altitude that day (polar summer or winter) there is no such time.
    const real = (d: Date | null | undefined) => (d && Number.isFinite(d.getTime()) ? d : null);
    return { azimuth: pos.azimuth, altitude: pos.altitude, sunrise: real(times.sunrise), sunset: real(times.sunset), dawn: real(times.dawn), dusk: real(times.dusk), goldenEnd: real(times.goldenHourEnd), goldenStart: real(times.goldenHour) };
  }

  /** Whether the live picture can stand in for the shadow tiles here. */
  private useGpu(): boolean {
    return this.gpu.supported && this.map.getZoom() >= SHADOW_MIN_ZOOM;
  }

  /**
   * Which of the two shadow pictures is seen: the live one (drawn on the GPU, follows the time
   * slider) or the tiles (sharper, with shadows from further away, seconds to compute). The
   * tiles' layer stays switched on underneath, transparent, so that its tiles load unseen and
   * the change back happens in one frame.
   */
  private showLive(on: boolean): void {
    if (on === this.live) return;
    this.live = on;
    this.gpu.setVisible(on);
    if (this.map.getLayer(SHADOW_SOURCE)) this.map.setPaintProperty(SHADOW_SOURCE, 'raster-opacity', on ? UNSEEN : this.opacityExpression());
  }

  /** Shows the live picture for the current time now, and the tiles once they have been computed. */
  private refresh(): void {
    if (!this.useGpu()) {
      this.scrubbing = false;
      this.showLive(false);
      this.requestShadows();
      return;
    }
    this.scrubbing = true;
    if (this.gpu.ready) {
      this.gpu.render(this.time);
      this.showLive(true);
    } else {
      // What is shown stays until the terrain for this view has arrived.
      void this.gpu.update(this.time).then((ok) => {
        if (ok && this.enabled && this.scrubbing) this.showLive(true);
      });
    }
    clearTimeout(this.settleTimer);
    this.settleTimer = window.setTimeout(() => this.settle(), 450);
  }

  /** The time has stopped changing: compute the tiles for it and change over once they are all there. */
  private settle(): void {
    this.scrubbing = false;
    if (!this.enabled) return;
    if (this.dropped) this.reloadShadows();
    else this.requestShadows();
    const token = this.token();
    const swap = () => {
      if (!this.enabled || this.scrubbing || token !== this.token()) return;
      if (this.dirty || this.busy || this.shownToken !== token || !this.map.isSourceLoaded(SHADOW_SOURCE)) {
        this.map.once('idle', swap);
        return;
      }
      this.showLive(false);
    };
    this.map.once('idle', swap);
    this.map.triggerRepaint();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    clearTimeout(this.settleTimer);
    clearTimeout(this.timer);
    this.scrubbing = false;
    if (on) this.ensureLayers();
    if (this.map.getLayer(NIGHT_SOURCE)) {
      this.map.setLayoutProperty(NIGHT_SOURCE, 'visibility', on ? 'visible' : 'none');
    }
    if (this.map.getLayer(SHADOW_SOURCE)) this.map.setLayoutProperty(SHADOW_SOURCE, 'visibility', on ? 'visible' : 'none');
    if (on) {
      this.nightDirty = true;
      this.applyCheap(true);
      this.gpu.setOpacity(this.opacityExpression());
      this.refresh();
    } else {
      this.dropped = true;
      this.busy = false;
      this.dirty = false;
      this.applied = { azimuth: NaN, altitude: NaN };
      this.showLive(false);
      this.resetRelief();
      this.disc.hide();
      releaseShadowWorkers();
    }
  }

  setTime(time: Date): void {
    this.time = time;
    if (!this.enabled) return;
    this.nightDirty = true;
    this.applyCheap(true);
    this.refresh();
  }

  setShadowOpacity(opacity: number): void {
    this.shadowOpacity = opacity;
    this.gpu.setOpacity(this.opacityExpression());
    if (this.map.getLayer(SHADOW_SOURCE) && !this.live) this.map.setPaintProperty(SHADOW_SOURCE, 'raster-opacity', this.opacityExpression());
  }

  private opacityExpression() {
    return ['interpolate', ['linear'], ['zoom'], SHADOW_MIN_ZOOM, 0, SHADOW_MIN_ZOOM + 1, this.shadowOpacity] as never;
  }

  private tileUrl(): string {
    return `shadow://{z}/{x}/{y}?t=${this.token()}`;
  }

  /** Shadows are recomputed per whole minute. */
  private token(): number {
    return Math.floor(this.time.getTime() / 60000) * 60000;
  }

  private ensureLayers(): void {
    if (!this.registered) {
      registerShadowProtocol();
      onShadowRestart(() => this.reloadShadows());
      this.registered = true;
    }
    if (!this.map.getSource(NIGHT_SOURCE)) {
      this.map.addSource(NIGHT_SOURCE, { type: 'geojson', data: nightPolygon(this.time) });
      this.map.addLayer(
        {
          id: NIGHT_SOURCE,
          type: 'fill',
          source: NIGHT_SOURCE,
          maxzoom: SHADOW_MIN_ZOOM + 1, // fully faded out above: do not load or draw it there
          paint: {
            'fill-color': '#060a1e',
            // Hands over to per-pixel terrain shadows once those are available.
            'fill-opacity': ['interpolate', ['linear'], ['zoom'], SHADOW_MIN_ZOOM, 0.55, SHADOW_MIN_ZOOM + 1, 0],
            'fill-antialias': false,
          },
        },
        SLOT.shadow,
      );
    }
    if (!this.map.getSource(SHADOW_SOURCE)) {
      this.shownToken = this.token();
      this.map.addSource(SHADOW_SOURCE, {
        type: 'raster',
        tiles: [this.tileUrl()],
        tileSize: 512,
        minzoom: SHADOW_MIN_ZOOM,
        maxzoom: SHADOW_MAX_ZOOM,
      });
      this.map.addLayer(
        {
          id: SHADOW_SOURCE,
          type: 'raster',
          source: SHADOW_SOURCE,
          minzoom: SHADOW_MIN_ZOOM,
          // No transition: the terrain keeps the draped layers as pictures, redrawn when a property
          // changes but not while it glides to its new value, so a gliding opacity would stay at its old one.
          paint: { 'raster-opacity': this.opacityExpression(), 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0 },
        },
        SLOT.shadow,
      );
      // Coarser shadow tiles toward the horizon than for map imagery (MapLibre's default is 9.3, 3;
      // a higher first value lets detail fall off faster with distance).
      this.map.setSourceTileLodParams(12, 2, SHADOW_SOURCE);
    }
  }

  /** Instant updates: sky colour, sun disc, night polygon (hillshade is disabled while Sunlight is ON). */
  private applyCheap(timeChanged = true): void {
    const info = this.info();
    const map = this.map;
    this.disc.set(info.azimuth, info.altitude);
    const moved = Math.abs(info.azimuth - this.applied.azimuth) > 0.5 || Math.abs(info.altitude - this.applied.altitude) > 0.25;
    if (moved || timeChanged) {
      if (moved) {
        this.applied = { azimuth: info.azimuth, altitude: info.altitude };
        const a = info.altitude;
        // 1 = full day, 0 = sun on horizon, -1 = night (end of civil dusk/dawn ~ -6°)
        const sky = a >= 0 ? mix(SKY.dusk, SKY.day, a / 12) : mix(SKY.dusk, SKY.night, -a / 6);
        const horizon = a >= 0 ? mix(HORIZON.dusk, HORIZON.day, a / 12) : mix(HORIZON.dusk, HORIZON.night, -a / 6);
        map.setSky({ 'sky-color': sky, 'horizon-color': horizon, 'fog-color': horizon });
      }
      if (this.nightDirty && map.getZoom() <= SHADOW_MIN_ZOOM + 1) {
        this.nightDirty = false;
        (map.getSource(NIGHT_SOURCE) as GeoJSONSource | undefined)?.setData(nightPolygon(this.time));
      }
      this.onUpdate(info);
    }
  }

  /** Set by the app: turns the camera in place. */
  turnTo: (bearing: number, pitch: number) => void = (bearing, pitch) => this.map.jumpTo({ bearing, pitch: Math.min(pitch, this.map.getMaxPitch()) });

  /** Turn the camera toward the sun, aiming a little below it so the sun sits in the upper part of the view. */
  lookAtSun(): void {
    const info = this.info();
    this.turnTo(info.azimuth, 90 + info.altitude - 9);
  }

  private resetRelief(): void {
    this.map.setSky({ 'sky-color': mix(SKY.day, SKY.day, 0), 'horizon-color': mix(HORIZON.day, HORIZON.day, 0), 'fog-color': mix(HORIZON.day, HORIZON.day, 0) });
  }

  /** Asks for the current shadow tiles afresh (after the workers were replaced). */
  private reloadShadows(): void {
    this.dropped = false;
    if (!this.enabled) {
      this.dropped = true;
      return;
    }
    this.shownToken = this.token();
    this.lastSet = performance.now();
    this.busy = true;
    (this.map.getSource(SHADOW_SOURCE) as RasterTileSource | undefined)?.setTiles([this.tileUrl()]);
  }

  /** Throttled: a new set of shadow tiles is requested only once the previous set has arrived. */
  private requestShadows(): void {
    this.dirty = true;
    this.pump();
  }

  private pump(): void {
    if (!this.dirty || !this.enabled) return;
    const now = performance.now();
    if (this.busy && now - this.lastSet < 400) {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.pump(), 120);
      return;
    }
    this.dirty = false;
    const token = this.token();
    if (token === this.shownToken) return;
    this.shownToken = token;
    this.lastSet = now;
    this.busy = true;
    (this.map.getSource(SHADOW_SOURCE) as RasterTileSource | undefined)?.setTiles([this.tileUrl()]);
  }
}
