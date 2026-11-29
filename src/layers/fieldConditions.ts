// Live global backcountry snowpack & avalanche field observations:
// - Norway / Global: Varsom / Regobs v5 (api.regobs.no/v5, NLOD / CC BY 3.0)
// - Canada: Avalanche Canada Mountain Information Network (avcan-services-api.prod.avalanche.ca)
import * as maplibregl from 'maplibre-gl';
import { interaction } from '../interaction';
import { groundBounds } from '../viewport';
import { h } from '../ui/dom';

const REGOBS_API = 'https://api.regobs.no/v5/Search';
const AVCAN_MIN_API = 'https://avcan-services-api.prod.avalanche.ca/min/en/submissions';
const MIN_ZOOM = 7;
const MAX_PINS = 90;

export interface FieldObs {
  id: string;
  source: 'regobs' | 'avcan';
  title: string;
  date: string;
  summary: string;
  dangerSign: boolean;
  at: [number, number];
  href: string;
}

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Parse Regobs v5 search response items into normalized FieldObs entries. */
export function parseRegobsObs(items: any[]): FieldObs[] {
  const out: FieldObs[] = [];
  for (const r of items ?? []) {
    const lat = Number(r.ObsLocation?.Latitude);
    const lng = Number(r.ObsLocation?.Longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const regId = r.RegId ?? r.RegID;
    const date = String(r.DtObsTime ?? '').slice(0, 10);
    const title = String(r.ObsLocation?.LocationName || r.ObsLocation?.ForecastRegionName || 'Regobs observation');
    const summaries = (r.Summaries ?? []) as { RegistrationName?: string; Summaries?: { Name?: string; Value?: string }[] }[];
    const tags = summaries.map((s) => s.RegistrationName).filter(Boolean);
    const dangerSign = tags.some((t) => /avalanche|danger|incident/i.test(String(t)));
    out.push({
      id: `regobs-${regId}`,
      source: 'regobs',
      title,
      date,
      summary: tags.length ? tags.slice(0, 4).join(' · ') : 'Snow & terrain observation',
      dangerSign,
      at: [lng, lat],
      href: `https://www.regobs.no/Registration/${encodeURIComponent(String(regId ?? ''))}`,
    });
  }
  return out;
}

/** Parse Avalanche Canada MIN submissions JSON into normalized FieldObs entries. */
export function parseAvCanMin(raw: any): FieldObs[] {
  const list = Array.isArray(raw?.items) ? raw.items : Array.isArray(raw) ? raw : [];
  const out: FieldObs[] = [];
  for (const r of list) {
    const lng = Number(r.lnglat?.[0] ?? r.location?.longitude);
    const lat = Number(r.lnglat?.[1] ?? r.location?.latitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const id = String(r.id ?? r.subid ?? '');
    const title = String(r.title || 'MIN Report');
    const date = String(r.datetime ?? r.obdate ?? '').slice(0, 10);
    const obsTypes = Array.isArray(r.obsTypes) ? r.obsTypes.map(String) : [];
    const dangerSign = obsTypes.some((t: string) => /avalanche|incident/i.test(t));
    out.push({
      id: `avcan-${id}`,
      source: 'avcan',
      title,
      date,
      summary: obsTypes.length ? obsTypes.join(' · ') : 'Backcountry field report',
      dangerSign,
      at: [lng, lat],
      href: `https://avalanche.ca/mountain-information-network/submissions/${encodeURIComponent(id)}`,
    });
  }
  return out;
}

export class FieldConditions {
  enabled = false;
  onError: (msg: string) => void = () => {};
  onHint: (hint: string | null) => void = () => {};

  private markers = new Map<string, maplibregl.Marker>();
  private timer: number | undefined;
  private request = 0;
  private abort: AbortController | null = null;

  constructor(
    private map: maplibregl.Map,
    private popup: maplibregl.Popup,
  ) {
    map.on('moveend', () => {
      if (this.enabled) this.schedule();
    });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      clearTimeout(this.timer);
      this.abort?.abort();
      this.request++;
      this.clear();
      this.onHint(null);
      return;
    }
    this.schedule(0);
  }

  private schedule(delay = 500): void {
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => void this.load(), delay);
  }

  private clear(): void {
    for (const m of this.markers.values()) m.remove();
    this.markers.clear();
  }

  private async load(): Promise<void> {
    if (!this.enabled) return;
    if (this.map.getZoom() < MIN_ZOOM) {
      this.clear();
      this.onHint('Zoom in to load Regobs / AvCan MIN field observations.');
      return;
    }
    const token = ++this.request;
    this.abort?.abort();
    const controller = (this.abort = new AbortController());
    const b = groundBounds(this.map, 90);
    const since = new Date(Date.now() - 14 * 86400_000).toISOString();
    const inCanada = b.west < -50 && b.east > -145 && b.north > 44;

    const tasks: Promise<FieldObs[]>[] = [];
    // Regobs v5 supports worldwide bounding-box POST queries.
    tasks.push(
      fetch(REGOBS_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          FromDtObsTime: since,
          Extent: {
            TopLeft: { Latitude: b.north, Longitude: b.west },
            BottomRight: { Latitude: b.south, Longitude: b.east },
          },
          NumberOfRecords: 60,
          LangKey: 2,
          SelectedGeoHazards: [10],
        }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      })
        .then((r) => (r.ok ? r.json() : []))
        .then((json) => parseRegobsObs(Array.isArray(json) ? json : []))
        .catch(() => []),
    );

    if (inCanada) {
      const q = new URLSearchParams({ fromdate: since.slice(0, 10), todate: new Date().toISOString().slice(0, 10), pagesize: '60' });
      tasks.push(
        fetch(`${AVCAN_MIN_API}?${q}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) })
          .then((r) => (r.ok ? r.json() : []))
          .then((json) =>
            parseAvCanMin(json).filter((o) => o.at[0] >= b.west && o.at[0] <= b.east && o.at[1] >= b.south && o.at[1] <= b.north),
          )
          .catch(() => []),
      );
    }

    const settled = await Promise.all(tasks);
    if (token !== this.request || !this.enabled) return;
    const obs = settled.flat().slice(0, MAX_PINS);
    this.clear();
    for (const o of obs) {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'report-pin',
          title: `${o.title} (${o.date})`,
          onclick: (e: Event) => {
            e.stopPropagation();
            if (interaction.drawing) return;
            const credit = o.source === 'regobs' ? 'Varsom / Regobs' : 'Avalanche Canada MIN';
            this.popup
              .setLngLat(o.at)
              .setHTML(
                `<div class="popup"><h3>${escapeHtml(o.title)}</h3>` +
                  `<div class="muted">${escapeHtml(o.date)} · ${escapeHtml(credit)}</div>` +
                  `<div class="report-text">${escapeHtml(o.summary)}</div>` +
                  `<a href="${escapeHtml(o.href)}" target="_blank" rel="noopener">Open full observation ↗</a></div>`,
              )
              .addTo(this.map);
          },
        },
        o.dangerSign ? '⚠' : '❄️',
      );
      btn.style.setProperty('--pin-bg', o.dangerSign ? '#d97706' : '#0284c7');
      this.markers.set(o.id, new maplibregl.Marker({ element: btn }).setLngLat(o.at).addTo(this.map));
    }
    this.onHint(obs.length ? `${obs.length} field observations (last 14 d)` : 'No Regobs / MIN observations in view (last 14 d).');
  }
}
