// Live high-alpine weather & snow stations (100% keyless, CORS-friendly):
// - Austria: GeoSphere Austria TAWES (dataset.api.hub.geosphere.at, CC BY 4.0)
// - Tyrol / South Tyrol / Trentino: Euregio Avalanche Report stations (static.avalanche.report, CC BY 4.0, 150+ live HS)
// - South Tyrol / Dolomites: SIAG Weather API v2 (api-weather.services.siag.it, CC0, live HS)
import * as maplibregl from 'maplibre-gl';
import { groundBounds } from '../viewport';
import { ensurePinSprite, SymbolPointLayer, type SymbolPointItem } from './symbolLayer';

const TAWES_META = 'https://dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min/metadata';
const TAWES_DATA = 'https://dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min?parameters=TL,FF,FFX,DD,SCHNEE&output_format=geojson';
const EUREGIO_STATIONS = 'https://static.avalanche.report/weather_stations/stations.geojson';
const SIAG_STATIONS = 'https://api-weather.services.siag.it/api/v2/station';
const ODH_WEATHER = 'https://tourism.api.opendatahub.com/v1/Weather?language=en';
const MIN_ZOOM = 8;
const MAX_PINS = 250;

export interface AlpineStation {
  id: string;
  name: string;
  source: 'geosphere' | 'euregio' | 'southtyrol';
  at: [number, number];
  eleM: number | null;
  tempC: number | null;
  windKmh: number | null;
  gustKmh: number | null;
  snowCm: number | null;
  href: string;
}

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Parse GeoSphere Austria TAWES GeoJSON response + metadata lookup into AlpineStation entries. */
export function parseGeoSphereTawes(geo: any, namesById: Map<string, { name: string; ele: number | null }>): AlpineStation[] {
  const out: AlpineStation[] = [];
  for (const f of geo?.features ?? []) {
    const coords = f.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const sid = String(f.properties?.station ?? '');
    const p = f.properties?.parameters ?? {};
    const val = (key: string) => {
      const v = p[key]?.data?.[0];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };
    const meta = namesById.get(sid);
    const ff = val('FF');
    const ffx = val('FFX');
    out.push({
      id: `tawes-${sid}`,
      name: meta?.name ?? `TAWES ${sid}`,
      source: 'geosphere',
      at: [lng, lat],
      eleM: meta?.ele ?? null,
      tempC: val('TL'),
      windKmh: ff !== null ? Math.round(ff * 3.6) : null,
      gustKmh: ffx !== null ? Math.round(ffx * 3.6) : null,
      snowCm: val('SCHNEE'),
      href: 'https://data.hub.geosphere.at',
    });
  }
  return out;
}

/** Parse Euregio avalanche.report live weather & snow stations (Tyrol, South Tyrol, Trentino). */
export function parseEuregioStations(geo: any): AlpineStation[] {
  const out: AlpineStation[] = [];
  for (const f of geo?.features ?? []) {
    const coords = f.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const p = f.properties ?? {};
    const num = (v: unknown) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const ele = coords.length >= 3 ? num(coords[2]) : num(p.altitude ?? p.elevation);
    const hs = num(p.HS ?? p.hs);
    out.push({
      id: `euregio-${p.id ?? p.name ?? `${lng.toFixed(3)},${lat.toFixed(3)}`}`,
      name: String(p.name || 'Euregio station'),
      source: 'euregio',
      at: [lng, lat],
      eleM: ele,
      tempC: num(p.LT ?? p.lt),
      windKmh: num(p.WG ?? p.wg),
      gustKmh: num(p.WG_BOE ?? p.wg_boe),
      snowCm: hs !== null && hs >= 0 ? hs : null,
      href: 'https://avalanche.report/weather/stations',
    });
  }
  return out;
}

/** Parse South Tyrol SIAG Weather API v2 stations (includes live `hs` snow depth). */
export function parseSiagStations(raw: any): AlpineStation[] {
  const list = Array.isArray(raw?.rows) ? raw.rows : Array.isArray(raw) ? raw : [];
  const out: AlpineStation[] = [];
  for (const s of list) {
    const lat = Number(s.latitude ?? s.lat);
    const lng = Number(s.longitude ?? s.lon ?? s.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const num = (v: unknown) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
    const hs = num(s.hs ?? s.HS);
    out.push({
      id: `siag-${s.id ?? s.code ?? s.name}`,
      name: String(s.name?.en ?? s.name?.de ?? s.name ?? 'South Tyrol station'),
      source: 'southtyrol',
      at: [lng, lat],
      eleM: num(s.altitude ?? s.elevation),
      tempC: num(s.t ?? s.lt),
      windKmh: num(s.wg ?? s.ff),
      gustKmh: num(s.wgBoe ?? s.ffx),
      snowCm: hs !== null && hs >= 0 ? hs : null,
      href: 'https://weather.provinz.bz.it',
    });
  }
  return out;
}

/** Deduplicate overlapping Alpine stations (~500 m tolerance), preferring entries with live snow depth. */
export function deduplicateStations(stations: AlpineStation[]): AlpineStation[] {
  const kept: AlpineStation[] = [];
  for (const st of stations) {
    const dupIdx = kept.findIndex(
      (k) => Math.abs(k.at[0] - st.at[0]) < 0.005 && Math.abs(k.at[1] - st.at[1]) < 0.004,
    );
    if (dupIdx < 0) {
      kept.push(st);
    } else {
      const existing = kept[dupIdx];
      // Merge snow depth / wind / temp if the newer record has missing fields filled
      if (existing.snowCm === null && st.snowCm !== null) {
        kept[dupIdx] = {
          ...existing,
          snowCm: st.snowCm,
          tempC: existing.tempC ?? st.tempC,
          windKmh: existing.windKmh ?? st.windKmh,
          gustKmh: existing.gustKmh ?? st.gustKmh,
        };
      }
    }
  }
  return kept;
}

/** Parse South Tyrol Open Data Hub Weather stations into AlpineStation entries. */
export function parseSouthTyrolStations(raw: any): AlpineStation[] {
  const list = Array.isArray(raw?.Stationdata) ? raw.Stationdata : [];
  const out: AlpineStation[] = [];
  for (const s of list) {
    const lat = Number(s.Latitude);
    const lng = Number(s.Longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const temp = Number(s.t ?? s.Temperature);
    out.push({
      id: `bz-${s.Id ?? s.CityName}`,
      name: String(s.CityName || 'South Tyrol station'),
      source: 'southtyrol',
      at: [lng, lat],
      eleM: Number.isFinite(Number(s.Altitude)) ? Number(s.Altitude) : null,
      tempC: Number.isFinite(temp) ? temp : null,
      windKmh: null,
      gustKmh: null,
      snowCm: null,
      href: 'https://weather.provinz.bz.it',
    });
  }
  return out;
}

export class AlpineStations {
  enabled = false;
  onError: (msg: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};

  private cache: AlpineStation[] | null = null;
  private fetched = 0;
  private symbols: SymbolPointLayer<AlpineStation>;
  private timer: number | undefined;
  private request = 0;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {
    this.symbols = new SymbolPointLayer<AlpineStation>(map, {
      id: 'alpine-stations-symbols',
      anchor: 'center',
      allowOverlap: true,
      pruneUnusedImages: true,
      onClick: (st) => {
        const rows: string[] = [];
        if (st.tempC !== null) rows.push(`<div>Temperature: <b>${st.tempC.toFixed(1)} °C</b></div>`);
        if (st.windKmh !== null) rows.push(`<div>Wind: <b>${st.windKmh}${st.gustKmh !== null ? `–${st.gustKmh}` : ''} km/h</b></div>`);
        if (st.snowCm !== null) rows.push(`<div>Snow depth: <b>${Math.round(st.snowCm)} cm</b></div>`);
        const credit =
          st.source === 'geosphere'
            ? 'GeoSphere Austria (CC BY 4.0)'
            : st.source === 'euregio'
              ? 'Euregio avalanche.report (CC BY 4.0)'
              : 'South Tyrol Weather (CC0)';
        this.popup
          .setLngLat(st.at)
          .setHTML(
            `<div class="popup"><h3>${escapeHtml(st.name)}</h3>` +
              `<div class="muted">${st.eleM !== null ? `${Math.round(st.eleM)} m · ` : ''}${credit}</div>` +
              `${rows.join('')}` +
              `<div style="margin-top:4px"><a href="${escapeHtml(st.href)}" target="_blank" rel="noopener">Source portal ↗</a></div></div>`,
          )
          .addTo(this.map);
      },
    });
    map.on('moveend', () => {
      if (this.enabled) this.schedule();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      clearTimeout(this.timer);
      this.request++;
      this.clear();
      this.onHint(null);
      return;
    }
    this.schedule(0);
  }

  private schedule(delay = 350): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.update(), delay);
  }

  private clear(): void {
    this.symbols.clear();
  }

  private async ensureCache(): Promise<AlpineStation[]> {
    if (this.cache && Date.now() - this.fetched < 10 * 60_000) return this.cache;
    const names = new Map<string, { name: string; ele: number | null }>();
    const [metaRes, tawesRes, euregioRes, siagRes, bzRes] = await Promise.allSettled([
      fetch(TAWES_META, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : null)),
      fetch(TAWES_DATA, { signal: AbortSignal.timeout(12000) }).then((r) => (r.ok ? r.json() : null)),
      fetch(EUREGIO_STATIONS, { signal: AbortSignal.timeout(12000) }).then((r) => (r.ok ? r.json() : null)),
      fetch(SIAG_STATIONS, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : null)),
      fetch(ODH_WEATHER, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.json() : null)),
    ]);
    if (metaRes.status === 'fulfilled' && Array.isArray(metaRes.value?.stations)) {
      for (const s of metaRes.value.stations) {
        names.set(String(s.id), { name: String(s.name ?? s.id), ele: Number.isFinite(Number(s.altitude)) ? Number(s.altitude) : null });
      }
    }
    const all: AlpineStation[] = [];
    if (euregioRes.status === 'fulfilled' && euregioRes.value) all.push(...parseEuregioStations(euregioRes.value));
    if (tawesRes.status === 'fulfilled' && tawesRes.value) all.push(...parseGeoSphereTawes(tawesRes.value, names));
    if (siagRes.status === 'fulfilled' && siagRes.value) all.push(...parseSiagStations(siagRes.value));
    if (bzRes.status === 'fulfilled' && bzRes.value) all.push(...parseSouthTyrolStations(bzRes.value));
    this.cache = deduplicateStations(all);
    this.fetched = Date.now();
    return all;
  }

  private async update(): Promise<void> {
    if (!this.enabled) return;
    if (this.map.getZoom() < MIN_ZOOM) {
      this.clear();
      this.onHint('Zoom in to see AT / South Tyrol live stations.');
      return;
    }
    const tok = ++this.request;
    try {
      const all = await this.ensureCache();
      if (tok !== this.request || !this.enabled) return;
      const b = groundBounds(this.map, 90);
      // Prioritize higher-elevation mountain stations when many are in view.
      const visible = all
        .filter((s) => s.at[0] >= b.west && s.at[0] <= b.east && s.at[1] >= b.south && s.at[1] <= b.north)
        .sort((a, b2) => (b2.eleM ?? 0) - (a.eleM ?? 0))
        .slice(0, MAX_PINS);
      const items: SymbolPointItem<AlpineStation>[] = visible.map((st) => {
        const label = st.snowCm !== null && st.snowCm >= 1 ? `${Math.round(st.snowCm)}cm` : st.tempC !== null ? `${Math.round(st.tempC)}°` : '•';
        const bg = st.snowCm !== null && st.snowCm >= 1 ? '#0369a1' : '#334155';
        const icon = ensurePinSprite(this.map, { id: `st:${bg}:${label}`, bg, label, shape: 'pill' });
        return { id: st.id, at: st.at, icon, sortKey: st.eleM ?? 0, data: st };
      });
      this.symbols.setItems(items);
      this.onHint(visible.length ? `${visible.length} live AT/IT stations` : 'No AT/South Tyrol stations in view.');
    } catch (err) {
      if (tok === this.request) this.onError((err as Error).message);
    }
  }
}
