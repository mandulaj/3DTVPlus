// "Weather & conditions" for one place: opens beside the map when a forecast pill is clicked (or
// from the right-click menu). Weather from Open-Meteo, snow depth and avalanche bulletin from SLF.
import { ESC, onEscape } from './clickRouter';
import { registerSheet, sheetClosed, sheetOpened } from './ui/sheetHost';
import { CLOUD_HOURLY_FIELDS, CLOUD_LEVELS, estimateCloudBaseM, resolveCloudProfile } from './layers/cloud3d';
import { conditionLinksFor } from './layers/conditionLinks';
import type { SlfLayers } from './layers/slf';
import { openMeteoFetch, RateLimitedError } from './net';
import { h, info } from './ui/dom';
import { COMPASS, meteoSwissAddress, symbol, type Spot } from './weather';

const API = 'https://api.open-meteo.com/v1/forecast';
const CURRENT = 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility';
const DAILY = 'weather_code,temperature_2m_min,temperature_2m_max,precipitation_sum,snowfall_sum,wind_gusts_10m_max';
const PAST_DAYS = 3;
const CACHE_MINUTES = 30;
/** Snow usually falls down to some 300 m below the freezing level. */
const SNOW_BELOW_FREEZING = 300;
const METEOGRAM_HOURS = 72;
const METEOGRAM_MAX_ALT = 9500;

export interface MeteogramHour {
  time: string;
  clouds: number[];
  freezing: number | null;
  cloudBase: number | null;
  precip: number;
  snow: number;
}

interface Report {
  fetched: number;
  elevation: number;
  current: Record<string, number>;
  freezing: number | null;
  wind850: { speed: number; dir: number } | null;
  wind700: { speed: number; dir: number } | null;
  meteogram: MeteogramHour[];
  days: { date: string; code: number; min: number; max: number; rain: number; snow: number; gusts: number }[];
}

const round = (value: number) => String(Math.round(value));
const metres = (value: number) => `${Math.round(value / 10) * 10} m`;
/** Approximate bounding box for Switzerland (avoids unnecessary SLF/MeteoSwiss requests abroad). */
export const isInSwitzerland = (lng: number, lat: number) => lng >= 5.9 && lng <= 10.6 && lat >= 45.8 && lat <= 47.9;

export class WeatherCard {
  /** Told when the card opens for a place or closes (null), e.g. to mark the pill it belongs to. */
  onChange: (spot: Spot | null) => void = () => {};
  private root = h('aside', { class: 'weather-card', hidden: true, 'aria-label': 'Weather and conditions' });
  private cache = new Map<string, Report>();
  private request = 0;
  private shown: Spot | null = null;

  constructor(private slf: SlfLayers) {
    document.body.append(this.root);
    onEscape(ESC.card, () => {
      if (this.root.hidden) return false;
      this.close();
      return true;
    });
    registerSheet('weather', { close: () => this.close() });
  }

  close(): void {
    this.root.hidden = true;
    this.shown = null;
    this.request++;
    this.onChange(null);
    sheetClosed('weather');
  }

  /** Shows the card for a place; `ele` (a summit's height) makes the forecast one for that height. */
  open(spot: Spot): void {
    if (this.shown?.key === spot.key && !this.root.hidden) return this.close(); // second click on the same pill
    const token = ++this.request;
    this.shown = spot;
    this.onChange(spot);
    const [lng, lat] = spot.at;

    const title = h('a', { class: 'weather-card-title', target: '_blank', rel: 'noopener', href: `https://www.yr.no/en/forecast/daily-table/${lat.toFixed(4)},${lng.toFixed(4)}`, title: 'Open the full forecast (yr.no)' }, spot.name, ' ↗');
    const where = h('div', { class: 'muted weather-card-where' }, `${spot.ele !== undefined ? `${Math.round(spot.ele)} m · ` : ''}${lat.toFixed(5)}°N ${lng.toFixed(5)}°E`);
    const now = section('Now');
    const clouds = section('Clouds & altitude (72 h)', 'Hover the chart to read the cloud cover, cloud base, freezing level and precipitation at that hour and altitude.');
    const snow = section('Snow depth', 'Measured at the nearest SLF stations.');
    const bulletin = section('Avalanche bulletin');
    const past = section(`Last ${PAST_DAYS} days`, 'New snow is a model estimate (Open-Meteo).');
    const next = section('Next 7 days', 'New snow is a model estimate (Open-Meteo).');
    const condLinks = conditionLinksFor(lng, lat, spot.name);
    const localConds = condLinks.length
      ? section('Local conditions & steep topos')
      : null;
    if (localConds) {
      localConds.body.append(
        h(
          'div',
          { class: 'cond-links' },
          ...condLinks.map((l) =>
            h('a', { class: 'cond-link-pill', href: l.href, target: '_blank', rel: 'noopener', title: `${l.label} (${l.region})` }, `${l.label} ↗`),
          ),
        ),
      );
    }
    clouds.box.hidden = true;
    snow.box.hidden = true;
    bulletin.box.hidden = true;
    now.body.append(h('div', { class: 'muted' }, 'Loading…'));
    this.root.replaceChildren(
      h(
        'header',
        {},
        h(
          'b',
          {},
          'Weather & conditions ',
          info('Weather: Open-Meteo (MeteoSwiss ICON model in and around Switzerland). Snow and avalanche data: SLF.', [
            { label: 'Open-Meteo', href: 'https://open-meteo.com' },
            { label: 'SLF', href: 'https://www.slf.ch' },
          ]),
        ),
        h('button', { type: 'button', class: 'weather-card-close', title: 'Close (Esc)', onclick: () => this.close() }, '×')),
      h('div', { class: 'weather-card-body' }, h('div', { class: 'weather-card-head' }, title, where), now.box, clouds.box, localConds?.box, snow.box, bulletin.box, past.box, next.box),
    );
    this.root.hidden = false;
    sheetOpened('weather');
    const live = () => token === this.request;

    // In Switzerland the name leads to MeteoSwiss's page for the place.
    const inCh = isInSwitzerland(lng, lat);
    if (inCh) {
      void meteoSwissAddress(spot.at).then((address) => {
        if (!live() || !address) return;
        title.href = address;
        title.title = 'Open MeteoSwiss\'s forecast for this place';
      });
    }

    void this.report(spot).then(
      (report) => {
        if (!live()) return;
        const c = report.current;
        const [icon, words] = symbol(c.weather_code);
        const from = COMPASS[Math.round(c.wind_direction_10m / 45) % 8];
        now.title.textContent = `Now at ${Math.round(report.elevation)} m`;
        const visibility = c.visibility >= 10000 ? `${round(c.visibility / 1000)} km` : c.visibility >= 1000 ? `${(c.visibility / 1000).toFixed(1)} km` : metres(c.visibility);
        const windAloft = (w: { speed: number; dir: number } | null) =>
          w ? `${COMPASS[Math.round(w.dir / 45) % 8]} ${round(w.speed)} km/h` : '–';
        now.body.replaceChildren(
          h('div', { class: 'weather-card-now' }, h('span', { class: 'weather-card-icon' }, icon), h('div', {}, h('b', {}, `${round(c.temperature_2m)} °C`), h('div', { class: 'muted' }, `${words} · feels ${round(c.apparent_temperature)} °C`))),
          rows([
            ['Wind', `${from} ${round(c.wind_speed_10m)}–${round(c.wind_gusts_10m)} km/h`],
            ...(report.wind850 || report.wind700 ? ([['Wind aloft (850 / 700 hPa)', `${windAloft(report.wind850)} · ${windAloft(report.wind700)}`]] as [string, string][]) : []),
            ['Freezing level', report.freezing === null ? '–' : metres(report.freezing)],
            ['Snowfall line', report.freezing === null ? '–' : `about ${metres(Math.max(0, report.freezing - SNOW_BELOW_FREEZING))}`],
            ['Visibility', visibility],
          ]),
        );
        const today = new Date().toLocaleDateString('sv'); // local date as YYYY-MM-DD
        if (report.meteogram.length >= 2) {
          clouds.box.hidden = false;
          clouds.body.replaceChildren(renderCloudMeteogram(report.meteogram, report.elevation));
        }
        const before = report.days.filter((d) => d.date < today).slice(-PAST_DAYS);
        const after = report.days.filter((d) => d.date >= today).slice(0, 7);
        const total = (days: typeof before) => days.reduce((sum, d) => sum + d.snow, 0);
        past.body.replaceChildren(h('div', {}, 'New snow ', h('b', {}, `${round(total(before))} cm`), ), table(before));
        next.body.replaceChildren(h('div', {}, 'New snow ', h('b', {}, `${round(total(after))} cm`), ), table(after, today));
      },
      (err) => {
        if (live()) {
          const msg = err instanceof RateLimitedError
            ? 'Open-Meteo rate limit reached (HTTP 429) — wait ~1 minute and try again.'
            : 'Forecast unavailable right now.';
          now.body.replaceChildren(h('div', { class: 'muted' }, msg));
        }
      },
    );

    // Measured snow & SLF avalanche bulletin (Switzerland only).
    if (inCh) {
      void Promise.all([this.slf.nearestStations('SNOW_HEIGHT', lng, lat, 2), this.slf.nearestStations('HEIGHT_NEW_SNOW_1D', lng, lat, 6)]).then(
        ([depth, fresh]) => {
          if (!live() || !depth.length) return;
          snow.box.hidden = false;
          snow.body.replaceChildren(
            ...depth.map((station) => {
              const new24 = fresh.find((f) => f.name === station.name);
              return h(
                'div',
                { class: 'weather-card-row' },
                h('span', {}, station.name, h('span', { class: 'muted' }, ` ${Math.round(station.elevation)} m · ${station.km.toFixed(1)} km`)),
                h('b', {}, `${round(station.value)} cm`, new24 && new24.value >= 1 ? h('span', { class: 'weather-card-fresh' }, ` +${round(new24.value)} cm 24 h`) : ''),
              );
            }),
          );
        },
        () => {},
      );

      void this.slf.bulletinAt(lng, lat).then(
        (html) => {
          if (!live() || !html) return;
          bulletin.box.hidden = false;
          bulletin.body.innerHTML = html; // built and escaped by the bulletin popup's own code
        },
        () => {},
      );
    }
  }

  private async report(spot: Spot): Promise<Report> {
    const hit = this.cache.get(spot.key);
    if (hit && Date.now() - hit.fetched < CACHE_MINUTES * 60000) return hit;
    const query = new URLSearchParams({
      latitude: spot.at[1].toFixed(4),
      longitude: spot.at[0].toFixed(4),
      current: CURRENT,
      hourly: [
        'freezing_level_height',
        'wind_speed_850hPa',
        'wind_direction_850hPa',
        'wind_speed_700hPa',
        'wind_direction_700hPa',
        'temperature_2m',
        'dew_point_2m',
        'precipitation',
        'snowfall',
        ...CLOUD_HOURLY_FIELDS,
      ].join(','),
      daily: DAILY,
      timezone: 'auto',
      past_days: String(PAST_DAYS),
      forecast_days: '8',
    });
    if (spot.ele !== undefined) query.set('elevation', String(Math.round(spot.ele)));
    const response = await openMeteoFetch(`${API}?${query}`, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    // The hour the current values belong to.
    const hourlyTimes = (data.hourly?.time ?? []) as string[];
    const hour = hourlyTimes.findIndex((time) => time.slice(0, 13) === String(data.current.time).slice(0, 13));
    const d = data.daily;
    const atHour = (key: string) => (hour >= 0 && Number.isFinite(data.hourly?.[key]?.[hour]) ? Number(data.hourly[key][hour]) : null);
    const w850s = atHour('wind_speed_850hPa');
    const w850d = atHour('wind_direction_850hPa');
    const w700s = atHour('wind_speed_700hPa');
    const w700d = atHour('wind_direction_700hPa');
    const elevation = Number(data.elevation);
    const startIdx = Math.max(0, hour);
    const endIdx = Math.min(hourlyTimes.length, startIdx + METEOGRAM_HOURS);
    const meteogram: MeteogramHour[] = [];
    for (let i = startIdx; i < endIdx; i++) {
      const fz = data.hourly?.freezing_level_height?.[i];
      meteogram.push({
        time: hourlyTimes[i],
        clouds: resolveCloudProfile(data.hourly, i),
        freezing: typeof fz === 'number' && Number.isFinite(fz) ? fz : null,
        cloudBase: estimateCloudBaseM(data.hourly?.temperature_2m?.[i], data.hourly?.dew_point_2m?.[i], elevation),
        precip: Number(data.hourly?.precipitation?.[i] ?? 0) || 0,
        snow: Number(data.hourly?.snowfall?.[i] ?? 0) || 0,
      });
    }
    const report: Report = {
      fetched: Date.now(),
      elevation,
      current: data.current,
      freezing: atHour('freezing_level_height'),
      wind850: w850s !== null && w850d !== null ? { speed: w850s, dir: w850d } : null,
      wind700: w700s !== null && w700d !== null ? { speed: w700s, dir: w700d } : null,
      meteogram,
      days: (d.time as string[]).map((date, i) => ({ date, code: d.weather_code[i], min: d.temperature_2m_min[i], max: d.temperature_2m_max[i], rain: d.precipitation_sum[i] ?? 0, snow: d.snowfall_sum[i] ?? 0, gusts: d.wind_gusts_10m_max[i] })),
    };
    this.cache.set(spot.key, report);
    if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value!);
    return report;
  }
}

function section(name: string, help?: string): { box: HTMLElement; title: HTMLElement; body: HTMLElement } {
  const title = h('h4', {}, name, help ? ' ' : null, help ? info(help) : null);
  const body = h('div', {});
  return { box: h('section', {}, title, body), title, body };
}

function rows(entries: [string, string][]): HTMLElement {
  return h('div', {}, ...entries.map(([label, value]) => h('div', { class: 'weather-card-row' }, h('span', { class: 'muted' }, label), h('b', {}, value))));
}

function table(days: Report['days'], today?: string): HTMLElement {
  const head = h('tr', {}, ...['', '', 'min °C', 'max °C', 'precip mm', 'snow cm', 'gusts km/h'].map((text) => h('th', {}, text)));
  return h(
    'table',
    { class: 'weather-card-days' },
    head,
    ...days.map((day) => {
      const date = new Date(`${day.date}T12:00:00`);
      const [icon, words] = symbol(day.code);
      const snow = day.snow >= 0.5;
      return h(
        'tr',
        {},
        h('td', {}, day.date === today ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })),
        h('td', { title: words }, icon),
        h('td', {}, round(day.min)),
        h('td', {}, round(day.max)),
        h('td', {}, day.rain >= 0.05 ? (day.rain < 10 ? day.rain.toFixed(1) : round(day.rain)) : '–'),
        h('td', { class: snow ? 'weather-card-snow' : '' }, snow ? round(day.snow) : '–'),
        h('td', {}, round(day.gusts)),
      );
    }),
  );
}

/** Sample a vertical cloud profile (`0..100`) at an arbitrary altitude `altM` AMSL. */
export function sampleCloudAtAlt(clouds: readonly number[], altM: number): number {
  if (!clouds.length) return 0;
  if (altM <= CLOUD_LEVELS[0].altM) return clouds[0] ?? 0;
  const last = CLOUD_LEVELS.length - 1;
  if (altM >= CLOUD_LEVELS[last].altM) return clouds[last] ?? 0;
  for (let i = 1; i <= last; i++) {
    if (altM <= CLOUD_LEVELS[i].altM) {
      const a0 = CLOUD_LEVELS[i - 1].altM;
      const a1 = CLOUD_LEVELS[i].altM;
      const t = a1 > a0 ? (altM - a0) / (a1 - a0) : 0;
      return (clouds[i - 1] ?? 0) * (1 - t) + (clouds[i] ?? 0) * t;
    }
  }
  return 0;
}

/** Renders a Windy-style altitude-vs-time vertical cloud cross-section with terrain & 0°C lines. */
function renderCloudMeteogram(hours: MeteogramHour[], elevationM: number): HTMLElement {
  const W = 290;
  const H = 148;
  const padL = 28;
  const padR = 4;
  const padT = 16;
  const padB = 14;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  const canvas = document.createElement('canvas');
  canvas.className = 'meteogram-canvas';
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;

  const readout = h('div', { class: 'muted meteogram-readout' });
  const legend = h(
    'div',
    { class: 'meteogram-legend muted' },
    h('span', {}, h('i', { style: 'background:#f59e0b' }), `Spot ${Math.round(elevationM)} m`),
    h('span', {}, h('i', { style: 'background:#06b6d4' }), '0 °C'),
    h('span', {}, h('i', { style: 'background:#2563eb' }), 'Rain/Snow'),
  );

  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const altToY = (alt: number) => padT + plotH * (1 - Math.max(0, Math.min(METEOGRAM_MAX_ALT, alt)) / METEOGRAM_MAX_ALT);
  const idxToX = (i: number) => padL + (i / Math.max(1, hours.length - 1)) * plotW;

  // Pre-render the cloud density cross-section once so hover scrubbing is 60 fps.
  const cols = Math.max(1, Math.round(plotW));
  const rows = Math.max(1, Math.round(plotH));
  const cloudOff = document.createElement('canvas');
  cloudOff.width = cols;
  cloudOff.height = rows;
  const octx = cloudOff.getContext('2d');
  if (octx) {
    const img = octx.createImageData(cols, rows);
    const px = img.data;
    const rCol = dark ? 226 : 71;
    const gCol = dark ? 232 : 85;
    const bCol = dark ? 240 : 105;
    for (let py = 0; py < rows; py++) {
      const alt = METEOGRAM_MAX_ALT * (1 - py / Math.max(1, rows - 1));
      for (let pxIdx = 0; pxIdx < cols; pxIdx++) {
        const f = (pxIdx / Math.max(1, cols - 1)) * (hours.length - 1);
        const i0 = Math.min(hours.length - 2, Math.floor(f));
        const t = f - i0;
        const c0 = sampleCloudAtAlt(hours[i0].clouds, alt);
        const c1 = sampleCloudAtAlt(hours[i0 + 1].clouds, alt);
        const cover = c0 * (1 - t) + c1 * t;
        const a = cover < 5 ? 0 : Math.min(215, Math.round(((cover - 5) / 95) * (dark ? 195 : 210)));
        const o = (py * cols + pxIdx) * 4;
        px[o] = rCol;
        px[o + 1] = gCol;
        px[o + 2] = bCol;
        px[o + 3] = a;
      }
    }
    octx.putImageData(img, 0, 0);
  }

  const draw = (hoverIdx: number | null) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    // Subtle sky background.
    ctx.fillStyle = dark ? 'rgba(30,41,59,0.55)' : 'rgba(226,232,240,0.45)';
    ctx.fillRect(padL, padT, plotW, plotH);

    // Pre-rendered cloud density cross-section.
    ctx.drawImage(cloudOff, padL, padT, plotW, plotH);

    // Altitude gridlines & labels.
    ctx.font = '9px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const alt of [1000, 2000, 3000, 5000, 7000, 9000]) {
      const y = altToY(alt);
      ctx.strokeStyle = dark ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillStyle = dark ? 'rgba(226,232,240,0.65)' : 'rgba(30,41,59,0.65)';
      ctx.fillText(`${alt / 1000}k`, padL - 3, y);
    }

    // Midnight day dividers & weekday headers.
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    let lastDay = '';
    for (let i = 0; i < hours.length; i++) {
      const day = hours[i].time.slice(0, 10);
      const hh = hours[i].time.slice(11, 13);
      const x = idxToX(i);
      if (day !== lastDay) {
        lastDay = day;
        if (i > 0) {
          ctx.strokeStyle = dark ? 'rgba(255,255,255,0.2)' : 'rgba(15,23,42,0.22)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, padT);
          ctx.lineTo(x, padT + plotH);
          ctx.stroke();
        }
        const label = new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
        ctx.fillStyle = dark ? 'rgba(226,232,240,0.85)' : 'rgba(30,41,59,0.85)';
        ctx.fillText(label, x + 2, 2);
      }
      if (hh === '06' || hh === '12' || hh === '18') {
        ctx.fillStyle = dark ? 'rgba(226,232,240,0.5)' : 'rgba(30,41,59,0.5)';
        ctx.textAlign = 'center';
        ctx.fillText(hh, x, padT + plotH + 2);
        ctx.textAlign = 'left';
      }
    }

    // Precipitation bars along bottom (scaled up to 5 mm/h = 34% of plot height).
    const barW = Math.max(2, plotW / hours.length);
    for (let i = 0; i < hours.length; i++) {
      const p = hours[i].precip;
      if (p < 0.05) continue;
      const bh = Math.min(plotH * 0.36, (p / 5) * plotH * 0.36 + 2);
      const x = idxToX(i) - barW * 0.5;
      ctx.fillStyle = hours[i].snow >= 0.05 ? 'rgba(56,189,248,0.85)' : 'rgba(37,99,235,0.85)';
      ctx.fillRect(x, padT + plotH - bh, barW, bh);
    }

    // 0 °C freezing level curve.
    ctx.save();
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < hours.length; i++) {
      const fz = hours[i].freezing;
      if (fz === null) {
        started = false;
        continue;
      }
      const x = idxToX(i);
      const y = altToY(fz);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Spot / summit elevation line.
    if (Number.isFinite(elevationM) && elevationM >= 0 && elevationM <= METEOGRAM_MAX_ALT) {
      const ey = altToY(elevationM);
      ctx.save();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, ey);
      ctx.lineTo(padL + plotW, ey);
      ctx.stroke();
      ctx.restore();
    }

    // Hover crosshair.
    if (hoverIdx !== null && hours[hoverIdx]) {
      const hx = idxToX(hoverIdx);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
    }
  };

  draw(null);

  // A finger reads where it touches and the reading stays after it lifts.
  const read = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const t = Math.max(0, Math.min(1, (x - padL) / Math.max(1, plotW)));
    const idx = Math.round(t * (hours.length - 1));
    const hr = hours[idx];
    if (!hr) return;
    draw(idx);
    const atSpot = Math.round(sampleCloudAtAlt(hr.clouds, elevationM));
    const when = `${hr.time.slice(5, 10)} ${hr.time.slice(11, 16)}`;
    const parts = [
      when,
      `Spot: ${atSpot >= 50 ? 'in clouds' : atSpot >= 20 ? 'patchy' : 'clear'} (${atSpot}%)`,
    ];
    if (hr.cloudBase !== null) parts.push(`Base ~${metres(hr.cloudBase)}`);
    if (hr.freezing !== null) parts.push(`0°C ${metres(hr.freezing)}`);
    if (hr.precip >= 0.05) parts.push(`${hr.precip.toFixed(1)} mm/h`);
    readout.textContent = parts.join(' · ');
  };
  canvas.addEventListener('pointerdown', read);
  canvas.addEventListener('pointermove', read);
  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    draw(null);
    readout.textContent = '';
  });

  return h('div', { class: 'meteogram-wrap' }, canvas, readout, legend);
}
