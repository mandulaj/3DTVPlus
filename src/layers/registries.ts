// Modular inter-layer capability registries:
// - ConditionsRegistry decouples Planner / TerrainCheck / WeatherCard from any single national provider (e.g. SLF).
// - RoutableNetworkRegistry lets any route layer (SAC, StoredRoutes, CustomLayers, future OSM/PMTiles)
//   publish activity-tagged line networks for the route planner.
import type { DangerSampler, SnowSampler } from './slf';

export type RouteActivity = 'ski' | 'snowshoe' | 'hiking' | 'cycling' | 'other';

export interface LayerLicense {
  /** SPDX or short licence identifier (e.g. 'ODbL-1.0', 'CC-BY-SA-4.0', 'CC-BY-4.0', 'OGD-CH', 'Unofficial'). */
  spdx: string;
  /** HTML attribution snippet shown dynamically when the layer is active. */
  attribution: string;
  unofficial?: boolean;
}

/** Unified declarative interface for modular map layer plugins with strict license isolation. */
export interface LayerPlugin {
  readonly id: string;
  readonly name: string;
  readonly category: 'routes' | 'snow' | 'paragliding' | 'weather' | 'transit' | 'custom';
  readonly license: LayerLicense;
  readonly enabled: boolean;
  setEnabled(on: boolean): void | Promise<void>;
  routable?: () => [number, number][][];
  activity?: RouteActivity;
}

export class LayerPluginRegistry {
  private plugins = new Map<string, LayerPlugin>();

  constructor(private networks?: RoutableNetworkRegistry) {}

  register(plugin: LayerPlugin): void {
    this.plugins.set(plugin.id, plugin);
    if (plugin.routable && this.networks) {
      this.networks.register(plugin.id, plugin.activity ?? 'other', plugin.routable);
    }
  }

  unregister(id: string): void {
    this.plugins.delete(id);
    this.networks?.unregister(id);
  }

  get(id: string): LayerPlugin | undefined {
    return this.plugins.get(id);
  }

  all(): LayerPlugin[] {
    return [...this.plugins.values()];
  }

  /** Distinct attribution HTML strings for all currently enabled plugins (strict license isolation). */
  activeAttributions(): string[] {
    return [...new Set([...this.plugins.values()].filter((p) => p.enabled).map((p) => p.license.attribution))];
  }
}

export interface ConditionsProvider {
  id: string;
  snowSampler?(): SnowSampler | null;
  dangerSampler?(): DangerSampler | null;
  requestSnow?(): void;
  requestDanger?(): void;
}

export class ConditionsRegistry {
  private providers = new Map<string, ConditionsProvider>();

  register(provider: ConditionsProvider): void {
    this.providers.set(provider.id, provider);
  }

  unregister(id: string): void {
    this.providers.delete(id);
  }

  snowSampler(): SnowSampler | null {
    for (const p of this.providers.values()) {
      const sampler = p.snowSampler?.();
      if (sampler) return sampler;
    }
    return null;
  }

  dangerSampler(): DangerSampler | null {
    for (const p of this.providers.values()) {
      const sampler = p.dangerSampler?.();
      if (sampler) return sampler;
    }
    return null;
  }

  requestSnow(): void {
    for (const p of this.providers.values()) {
      if (p.requestSnow) {
        p.requestSnow();
        return;
      }
    }
  }

  requestDanger(): void {
    for (const p of this.providers.values()) {
      if (p.requestDanger) {
        p.requestDanger();
        return;
      }
    }
  }
}

interface NetworkEntry {
  id: string;
  activity: RouteActivity;
  lines: () => [number, number][][];
}

export class RoutableNetworkRegistry {
  private entries: NetworkEntry[] = [];
  private cached: { filterKey: string; parts: [number, number][][][]; all: [number, number][][] } | null = null;

  register(id: string, activity: RouteActivity, lines: () => [number, number][][]): void {
    const existing = this.entries.findIndex((e) => e.id === id);
    if (existing >= 0) this.entries[existing] = { id, activity, lines };
    else this.entries.push({ id, activity, lines });
    this.cached = null;
  }

  unregister(id: string): void {
    this.entries = this.entries.filter((e) => e.id !== id);
    this.cached = null;
  }

  /** Returns all active routable polylines, optionally filtered to specific activities. */
  lines(activities?: RouteActivity[]): [number, number][][] {
    const active = activities?.length ? this.entries.filter((e) => activities.includes(e.activity)) : this.entries;
    const filterKey = activities?.length ? activities.slice().sort().join(',') : '*';
    const parts = active.map((e) => e.lines());
    if (
      this.cached &&
      this.cached.filterKey === filterKey &&
      this.cached.parts.length === parts.length &&
      parts.every((part, i) => part === this.cached!.parts[i])
    ) {
      return this.cached.all;
    }
    const nonEmpty = parts.filter((part) => part.length > 0);
    const all = nonEmpty.length === 1 ? nonEmpty[0] : nonEmpty.flat();
    this.cached = { filterKey, parts, all };
    return all;
  }
}
