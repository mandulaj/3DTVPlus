// Orchestrates the computed 3D Estimated Snow layer:
// manages GpuSnow rendering, live snow model priors, SunController sync, legends, and point readouts.
import type * as maplibregl from 'maplibre-gl';
import * as SunCalc from 'suncalc';
import { elevations } from '../elevation';
import type { Legend, SlfLayers } from '../layers/slf';
import { status } from '../ui/status';
import { groundBounds } from '../viewport';
import { GpuSnow } from './gpuSnow';
import { clearLivePriorCache, fetchLiveSnowPrior, type LiveSnowPrior } from './livePriors';
import {
  DEFAULT_SNOW_STATE,
  evaluateSnowCover,
  type EstimatedSnowState,
} from './snowModel';

export interface SnowPointEstimate {
  depthCm: number;
  coveragePct: number;
  slopeDeg: number;
  aspectLabel: string;
  sourceLabel: string;
}

const ASPECT_LABELS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

export class SnowController {
  state: EstimatedSnowState = { ...DEFAULT_SNOW_STATE };
  liveSummary = 'Not synced yet';
  liveBusy = false;

  onLegend: (key: string, legend: Legend | null) => void = () => {};
  onChange: () => void = () => {};
  onLiveUpdate: () => void = () => {};
  onError: (msg: string) => void = () => {};

  /** Optional hook to read active Weather forecast day offset (0 = today). */
  getWeatherDayOffset: () => number = () => 0;

  readonly gpu: GpuSnow;
  private prior: LiveSnowPrior | null = null;
  private moveTimer: number | undefined;
  private liveAbort: AbortController | null = null;
  private liveToken = 0;

  constructor(
    private map: maplibregl.Map,
    private slf: SlfLayers,
  ) {
    this.gpu = new GpuSnow(map);

    map.on('moveend', () => {
      if (!this.state.enabled) return;
      clearTimeout(this.moveTimer);
      this.moveTimer = window.setTimeout(() => {
        void this.gpu.update(this.state);
        if (this.state.mode === 'live') void this.syncLivePrior(false);
      }, 220);
    });
  }

  /** Sync with SunController so snow shading matches live sun direction and never double-darkens under cast shadows. */
  syncSun(enabled: boolean, time: Date): void {
    const center = this.map.getCenter();
    const pos = SunCalc.getPosition(time, center.lat, center.lng);
    // SunCalc azimuth is radians from south (clockwise); convert to clockwise from north
    const azimuthFromNorth = pos.azimuth + Math.PI;
    this.gpu.setSunSync({ enabled, azimuthRad: azimuthFromNorth, altitudeRad: pos.altitude }, time);
  }

  /** Apply partial or full state changes with instant 60 fps GPU updates. */
  setState(patch: Partial<EstimatedSnowState>, options: { refreshLive?: boolean; notify?: boolean } = {}): void {
    const prev = this.state;
    const next: EstimatedSnowState = { ...prev, ...patch };
    this.state = next;

    // Asking `supported` makes the WebGL context: not before the snow is switched on.
    if ((next.enabled || prev.enabled) && !this.gpu.supported) {
      if (next.enabled && !prev.enabled) {
        this.onError('Estimated snow requires WebGL2 support in this browser.');
        this.state.enabled = false;
      }
      return;
    }

    const becameEnabled = next.enabled && !prev.enabled;
    const becameDisabled = !next.enabled && prev.enabled;
    const modeChanged = next.mode !== prev.mode;
    const sourceChanged = next.source !== prev.source;
    const weatherChanged = next.factorWeather !== prev.factorWeather;

    if (becameDisabled) {
      this.liveAbort?.abort();
      clearTimeout(this.moveTimer);
      this.gpu.setVisible(false);
      status.busy('est-snow', null);
      this.onLegend('est-snow', null);
      if (options.notify !== false) this.onChange();
      return;
    }

    if (next.enabled) {
      this.gpu.setVisible(true);
      if (becameEnabled) {
        void this.gpu.update(next);
      } else {
        // Fast <1.5 ms GPU re-render on slider scrub
        this.gpu.render(next);
      }

      if (next.mode === 'live' && (becameEnabled || modeChanged || sourceChanged || weatherChanged || options.refreshLive)) {
        void this.syncLivePrior(Boolean(options.refreshLive));
      } else if (next.mode === 'manual' && modeChanged) {
        this.gpu.setPrior(null, null);
      }

      this.emitLegend();
    }

    if (options.notify !== false) this.onChange();
  }

  /** Force a fresh live snow model fetch for the current viewport. */
  async refreshLive(): Promise<void> {
    clearLivePriorCache();
    await this.syncLivePrior(true);
  }

  private async syncLivePrior(force: boolean): Promise<void> {
    if (!this.state.enabled || this.state.mode !== 'live') return;
    this.liveAbort?.abort();
    const ctrl = (this.liveAbort = new AbortController());
    const tok = ++this.liveToken;

    this.liveBusy = true;
    this.liveSummary = 'Syncing live snow model…';
    this.onLiveUpdate();
    status.busy('est-snow', 'Syncing live snow model…');

    try {
      const view = groundBounds(this.map, 45);
      const prior = await fetchLiveSnowPrior(this.state.source, view, this.slf, {
        factorWeather: this.state.factorWeather,
        dayOffset: this.state.factorWeather ? this.getWeatherDayOffset() : 0,
        force,
        signal: ctrl.signal,
      });
      if (tok !== this.liveToken || !this.state.enabled || this.state.mode !== 'live') return;
      this.prior = prior;
      this.liveSummary = prior.summary;
      this.state = { ...this.state, snowlineM: prior.estimatedSnowlineM };
      this.gpu.setPrior(prior.gpu, prior.autoWindDeg);
      this.gpu.render(this.state);
      this.emitLegend();
    } catch (err) {
      if ((err as Error).name === 'AbortError' || tok !== this.liveToken) return;
      this.liveSummary = 'Live model unavailable (using terrain fallback)';
      this.gpu.setPrior(null, null);
    } finally {
      if (tok === this.liveToken) {
        this.liveBusy = false;
        status.busy('est-snow', null);
        this.onLiveUpdate();
      }
    }
  }

  private emitLegend(): void {
    if (!this.state.enabled) {
      this.onLegend('est-snow', null);
      return;
    }
    const subtitle =
      this.state.mode === 'live'
        ? this.prior
          ? `Live (${this.prior.sourceLabel}) · line ~${Math.round(this.state.snowlineM + this.state.liveSnowlineShiftM)} m`
          : 'Live model syncing…'
        : `Manual · ${this.state.amount}% · line ${this.state.snowlineM} m`;

    if (this.state.style === 'depth') {
      this.onLegend('est-snow', {
        title: 'Estimated snow (depth tint)',
        subtitle,
        entries: [
          { color: '#d6f0fc', label: '<25 cm' },
          { color: '#8fcff5', label: '25–85 cm' },
          { color: '#3d94e3', label: '85–150 cm' },
          { color: '#1c4dad', label: '>150 cm' },
        ],
      });
    } else {
      this.onLegend('est-snow', {
        title: 'Estimated snow (3D terrain)',
        subtitle,
        entries: [
          { color: '#dce7f2', label: 'Thin / patchy' },
          { color: '#eef5fc', label: 'Continuous' },
          { color: '#ffffff', label: 'Deep / gullies' },
        ],
      });
    }
  }

  /** Point-level snow cover estimate for the right-click context menu when Estimated Snow is active. */
  async estimateAt(lng: number, lat: number): Promise<SnowPointEstimate | null> {
    if (!this.state.enabled) return null;
    const dLat = 35 / 111320;
    const dLng = 35 / (111320 * Math.max(0.15, Math.cos((lat * Math.PI) / 180)));
    const pts: [number, number][] = [
      [lng, lat],
      [lng + dLng, lat],
      [lng - dLng, lat],
      [lng, lat + dLat],
      [lng, lat - dLat],
    ];
    try {
      const [zC, zE, zW, zN, zS] = await elevations(pts);
      if (!Number.isFinite(zC)) return null;
      const dzdx = (zE - zW) / 70;
      const dzdy = (zN - zS) / 70; // +y north
      const slopeDeg = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
      const aspectDeg = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360;
      const aspectLabel = ASPECT_LABELS[Math.round(aspectDeg / 45) % 8];
      const tpi = zC - (zE + zW + zN + zS) * 0.25;
      const concavity = Math.tanh(-tpi / 5.5);
      // Approximate solar anomaly from aspect & hemisphere (+1 = sunniest equator-facing, -1 = shaded pole-facing)
      const southFactor = Math.cos(((aspectDeg - (lat >= 0 ? 195 : 15)) * Math.PI) / 180);
      const solarAnomaly = southFactor * Math.sin(Math.min(1, slopeDeg / 45) * (Math.PI / 2));

      const priorHit = this.state.mode === 'live' && this.prior ? this.prior.sampleAt(lng, lat) : null;
      const res = evaluateSnowCover(
        {
          elevationM: zC,
          slopeDeg,
          concavity,
          solarAnomaly,
          windShelter: 0,
          priorDepthCm: priorHit?.depthCm ?? null,
          priorElevationM: priorHit?.refEleM ?? null,
          priorUseEleDownscale: priorHit?.useEleDownscale,
          priorLapseCmPer100m: priorHit?.lapseCmPer100m,
        },
        this.state,
      );
      return {
        depthCm: Math.round(res.depthCm),
        coveragePct: Math.round(res.coverage * 100),
        slopeDeg: Math.round(slopeDeg),
        aspectLabel,
        sourceLabel: this.state.mode === 'live' && this.prior ? this.prior.sourceLabel : 'Terrain model',
      };
    } catch {
      return null;
    }
  }
}
