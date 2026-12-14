// Right-click on the map: what is here (coordinates, height, place) and what to do from here.
import { supersede } from './clickRouter';
import * as maplibregl from 'maplibre-gl';
import { googleEarthUrl, googleMapsDirectionsUrl } from './cameraMath';
import { conditionLinksFor } from './layers/conditionLinks';
import { elevations } from './elevation';
import { interaction } from './interaction';
import { vectorLayers } from './map';
import { toLv95 } from './swissGrid';
import type { LookAround } from './lookAround';
import { placeName } from './places';
import type { Planner } from './planner';
import { symbol as weatherSymbol } from './weather';
import type { SnowPointEstimate } from './snow/snowController';
import { openMeteoFetch, withTimeout } from './net';
import { groundPin } from './ui/popupFit';
import { escapeHtml } from './util/html';

const RAD = Math.PI / 180;
export function enableContextMenu(
  map: maplibregl.Map,
  popup: maplibregl.Popup,
  planner: Planner,
  look: LookAround,
  onWeather: (spot: { key: string; name: string; at: [number, number] }) => void = () => {},
  bulletinSummaryAt: (lng: number, lat: number) => Promise<string | null> = async () => null,
  geologyHtmlAt: (lng: number, lat: number, signal: AbortSignal) => Promise<string | null> = async () => null,
  estimatedSnowAt: (lng: number, lat: number) => Promise<SnowPointEstimate | null> = async () => null,
  measureFrom: (at: [number, number]) => void = () => {},
): { openAt: (lngLat: maplibregl.LngLatLike, summit?: { name: string; ele: number }) => void } {
  let here: { lng: number; lat: number; height: number | null; summit?: boolean } | null = null;
  let pin: { remove: () => void } | null = null;
  let request = 0;
  let weatherAbort: AbortController | null = null;
  let geoAbort: AbortController | null = null;

  // A right press and release on the same spot. (The browser's own menu event comes at different
  // moments on different systems, and the right button also rotates the map when dragged.)
  const canvas = map.getCanvas();
  let press: { x: number; y: number; time: number } | null = null;
  canvas.addEventListener('mousedown', (event) => {
    press = event.button === 2 ? { x: event.clientX, y: event.clientY, time: performance.now() } : null;
  });
  window.addEventListener('mouseup', (event) => {
    const down = press;
    press = null;
    if (!down || event.button !== 2 || interaction.drawing) return; // while drawing, right-click belongs to the route
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4 || performance.now() - down.time > 700) return;
    const box = canvas.getBoundingClientRect();
    open(map.unproject([event.clientX - box.left, event.clientY - box.top]));
  });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  // Touch: a long press on one spot does the same. The popup opens when the finger lifts: lifting
  // also counts as a tap on the map, which would close a popup opened earlier.
  let hold: number | undefined;
  let held: { x: number; y: number; long: boolean } | null = null;
  const cancel = () => {
    clearTimeout(hold);
    held = null;
  };
  canvas.addEventListener(
    'touchstart',
    (event) => {
      cancel();
      if (event.touches.length !== 1 || interaction.drawing) return;
      const press = { x: event.touches[0].clientX, y: event.touches[0].clientY, long: false };
      held = press;
      hold = window.setTimeout(() => {
        press.long = true;
        navigator.vibrate?.(15); // a nudge that the press registered, where supported
      }, 550);
    },
    { passive: true },
  );
  canvas.addEventListener(
    'touchmove',
    (event) => {
      if (held && Math.hypot(event.touches[0].clientX - held.x, event.touches[0].clientY - held.y) > 8) cancel();
    },
    { passive: true },
  );
  canvas.addEventListener('touchend', () => {
    const press = held;
    cancel();
    if (!press?.long) return;
    const box = canvas.getBoundingClientRect();
    const lngLat = map.unproject([press.x - box.left, press.y - box.top]);
    window.setTimeout(() => open(lngLat), 120);
  });
  canvas.addEventListener('touchcancel', cancel);

  /** Opens the bubble for a spot; for a summit (a peak label) its name and height are known already. */
  function open(lngLat: maplibregl.LngLat, summit?: { name: string; ele: number }): void {
    supersede(); // answers still on their way for an earlier click must not replace this
    const token = ++request;
    const { lng, lat } = lngLat;
    here = summit ? { lng, lat, height: summit.ele, summit: true } : { lng, lat, height: null };
    const [east, north] = toLv95(lng, lat);
    const inSwitzerland = east > 2480000 && east < 2840000 && north > 1070000 && north < 1300000;
    const swiss = inSwitzerland ? `<tr><td class="muted">LV95</td><td>${Math.round(east).toLocaleString('de-CH')} / ${Math.round(north).toLocaleString('de-CH')}</td></tr>` : '';
    const renderCondLinks = (name?: string) => {
      const box = field('cond-links');
      if (!box) return;
      const links = conditionLinksFor(lng, lat, name);
      if (!links.length) {
        box.hidden = true;
        return;
      }
      box.hidden = false;
      box.innerHTML =
        `<div class="muted" style="margin-top:6px;margin-bottom:3px;font-size:11px">Conditions &amp; steep topos</div>` +
        `<div class="cond-links">` +
        links.map((l) => `<a class="cond-link-pill" href="${l.href}" target="_blank" rel="noopener">${l.label} ↗</a>`).join('') +
        `</div>`;
    };
    popup
      .setLngLat(lngLat)
      .setHTML(
        `<div class="popup context"><div class="context-head"><h3 data-field="place">${summit ? escapeHtml(summit.name) : 'Location'}</h3>` +
          `<button type="button" class="context-weather-pill" data-context="weather" data-field="weather-pill" title="Open full meteo forecast">🌤️ Forecast ↗</button></div>` +
          `<table><tr><td class="muted">${summit ? 'Summit' : 'Height'}</td><td data-field="height">${summit ? `${Math.round(summit.ele)} m` : '…'}</td></tr>` +
          `<tr data-field="snow-row" hidden><td class="muted">Snow</td><td data-field="snow"></td></tr>` +
          `<tr data-field="est-snow-row" hidden><td class="muted">Est. snow</td><td data-field="est-snow"></td></tr>` +
          `<tr><td class="muted">WGS84</td><td>${lat.toFixed(5)}, ${lng.toFixed(5)}</td></tr>${swiss}` +
          `<tr data-field="peak-row" hidden><td class="muted">Near</td><td data-field="peak"></td></tr></table>` +
          `<div class="context-avy" data-field="avalanche" hidden></div>` +
          `<div class="context-avy" data-field="geology" hidden></div>` +
          `<div class="popup-links">` +
          `<button type="button" data-context="route">${planner.isOpen && planner.hasRoute ? '➕ Add to route' : '📍 Plan a route from here'}</button>` +
          `<button type="button" data-context="view">👁️ View from here</button>` +
          `<button type="button" data-context="measure" title="Then click a second point (on a touch screen: hold two fingers on the map)">📏 Measure from here</button>` +
          `<a class="button" href="${googleMapsDirectionsUrl(lat, lng)}" target="_blank" rel="noopener">🧭 Directions</a>` +
          `<button type="button" data-context="earth">🌍 Google Earth</button>` +
          `<button type="button" data-context="copy">📋 Copy coords</button></div>` +
          `<div data-field="cond-links" hidden></div></div>`,
      )
      .addTo(map);
    // A pin on the ground where the bubble belongs (it may sit shifted to stay on screen). Set after
    // addTo, which closes the popup's previous use first.
    pin?.remove();
    const thisPin = (pin = groundPin(map, lngLat));
    popup.once('close', () => {
      thisPin.remove();
      if (pin === thisPin) pin = null;
    });
    const field = (name: string) => popup.getElement()?.querySelector<HTMLElement>(`[data-field="${name}"]`) ?? null;
    renderCondLinks();

    // Compact live weather pill (icon + temp + wind) + modelled snow depth.
    weatherAbort?.abort();
    const wCtrl = (weatherAbort = new AbortController());
    void openMeteoFetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=temperature_2m,weather_code,wind_speed_10m&hourly=snow_depth&forecast_days=1`,
      { signal: withTimeout(wCtrl.signal, 6000) },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (token !== request || !data?.current) return;
        const pill = field('weather-pill');
        if (pill) {
          const [icon, words] = weatherSymbol(Number(data.current.weather_code ?? 0));
          const temp = Number.isFinite(Number(data.current.temperature_2m)) ? `${Math.round(Number(data.current.temperature_2m))}°C` : '';
          const wind = Number.isFinite(Number(data.current.wind_speed_10m)) ? ` · ${Math.round(Number(data.current.wind_speed_10m))} km/h` : '';
          pill.textContent = `${icon} ${temp}${wind} ↗`;
          pill.title = `${words} — open full meteo forecast`;
        }
        const times: string[] | undefined = data.hourly?.time;
        const depths: (number | null)[] | undefined = data.hourly?.snow_depth;
        if (Array.isArray(times) && Array.isArray(depths)) {
          const hourPrefix = typeof data.current.time === 'string' ? data.current.time.slice(0, 13) : '';
          let idx = hourPrefix ? times.findIndex((t) => t.startsWith(hourPrefix)) : -1;
          if (idx < 0) idx = depths.findIndex((v) => v !== null && Number.isFinite(Number(v)));
          const meters = idx >= 0 ? Number(depths[idx]) : NaN;
          if (Number.isFinite(meters) && meters >= 0.005) {
            const cm = Math.round(meters * 100);
            const snowRow = field('snow-row');
            const snowCell = field('snow');
            if (snowRow && snowCell) {
              snowRow.hidden = false;
              snowCell.textContent = `~${cm} cm`;
              snowCell.title = 'Modelled snow depth at this grid cell (Open-Meteo)';
            }
          }
        }
      })
      .catch(() => {
        /* keep default Forecast button */
      });

    // Avalanche bulletin overview (danger level, exposure/aspects, primary problem) with full details collapsed.
    void estimatedSnowAt(lng, lat)
      .then((est) => {
        if (token !== request || !est) return;
        const row = field('est-snow-row');
        const cell = field('est-snow');
        if (!row || !cell) return;
        row.hidden = false;
        const desc =
          est.coveragePct < 8
            ? `bare (${est.aspectLabel} ${est.slopeDeg}°)`
            : `${est.coveragePct}% (~${est.depthCm} cm · ${est.aspectLabel} ${est.slopeDeg}°)`;
        cell.textContent = desc;
        cell.title = `Estimated snow (${est.sourceLabel})`;
      })
      .catch(() => {});

    void bulletinSummaryAt(lng, lat)
      .then((html) => {
        if (token !== request || !html) return;
        const box = field('avalanche');
        if (!box) return;
        box.innerHTML = html;
        box.hidden = false;
      })
      .catch(() => {
        /* bulletin unavailable here */
      });

    // Geology info (only fetched when a geology overlay is enabled).
    geoAbort?.abort();
    const gCtrl = (geoAbort = new AbortController());
    void geologyHtmlAt(lng, lat, gCtrl.signal)
      .then((html) => {
        if (token !== request || !html) return;
        const box = field('geology');
        if (!box) return;
        box.innerHTML = html;
        box.hidden = false;
      })
      .catch(() => {
        /* geology unavailable here */
      });

    if (summit) renderCondLinks(summit.name);
    if (!summit) void elevations([[lng, lat]])
      .then(([height]) => {
        if (token !== request || !here) return;
        here.height = height;
        const cell = field('height');
        if (cell) cell.textContent = `${Math.round(height)} m`;
      })
      .catch(() => {
        const cell = field('height');
        if (token === request && cell) cell.textContent = 'unknown';
      });
    if (!summit) void placeName([lng, lat]).then((name) => {
      const title = field('place');
      if (token === request && name && title) {
        title.textContent = name;
        renderCondLinks(name);
      }
    });

    // Nearest named summit, if the peak data happens to be loaded.
    if (!summit) try {
      let best: { name: string; ele: number; distance: number } | null = null;
      for (const feature of map.querySourceFeatures('water', { sourceLayer: vectorLayers.peak })) {
        if (feature.geometry.type !== 'Point') continue;
        const [x, y] = feature.geometry.coordinates;
        const distance = Math.hypot((x - lng) * Math.cos(lat * RAD) * 111320, (y - lat) * 111320);
        const name = feature.properties?.['name:latin'] ?? feature.properties?.name;
        if (name && distance < 2000 && (!best || distance < best.distance)) best = { name, ele: Number(feature.properties?.ele), distance };
      }
      const row = field('peak-row');
      const cell = field('peak');
      if (best && row && cell) {
        row.hidden = false;
        cell.textContent = `${best.name}${Number.isFinite(best.ele) ? `, ${Math.round(best.ele)} m` : ''} (${best.distance < 950 ? `${Math.round(best.distance / 10) * 10} m` : `${(best.distance / 1000).toFixed(1)} km`})`;
      }
    } catch {
      /* no peak data: leave the row out */
    }
  }

  document.addEventListener('click', async (event) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-context]');
    if (!button || !here) return;
    const { lng, lat } = here;
    switch (button.dataset.context) {
      case 'route':
        popup.remove();
        planner.startAt([lng, lat]);
        break;
      case 'measure':
        popup.remove();
        measureFrom([lng, lat]);
        break;
      case 'view': {
        popup.remove();
        const height = here.height ?? (await elevations([[lng, lat]]).catch(() => [0]))[0];
        const exaggeration = map.getTerrain()?.exaggeration ?? 1;
        // Eye height: a little above the ground, so the terrain right underfoot does not fill the view
        // (on a summit higher: clear of the terrain mesh around the top).
        look.standAt([lng, lat], height * exaggeration + (here.summit ? 25 : 3), map.getBearing(), 80);
        break;
      }
      case 'weather': {
        const name = popup.getElement()?.querySelector('[data-field="place"]')?.textContent || 'Location';
        popup.remove();
        onWeather({ key: `${lng.toFixed(3)},${lat.toFixed(3)}`, name: name === 'Location' ? `${lat.toFixed(3)}°N ${lng.toFixed(3)}°E` : name, at: [lng, lat] });
        break;
      }
      case 'earth': {
        // The spot that was clicked, seen from the direction and distance of the current view.
        const exaggeration = map.getTerrain()?.exaggeration ?? 1;
        const url = googleEarthUrl({
          lat,
          lng,
          altitude: (map.queryTerrainElevation([lng, lat]) ?? map.getCenterElevation()) / exaggeration,
          zoom: map.getZoom(),
          bearing: map.getBearing(),
          pitch: map.getPitch(),
          viewportHeight: map.getCanvas().clientHeight,
          fov: map.getVerticalFieldOfView(),
        });
        window.open(url, '_blank', 'noopener');
        break;
      }
      case 'copy': {
        const text = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        try {
          await navigator.clipboard.writeText(text);
          const label = button.textContent;
          button.textContent = '✓ Copied';
          window.setTimeout(() => (button.textContent = label), 2000);
        } catch {
          button.textContent = text; // clipboard not available: show it for manual copying
        }
        break;
      }
    }
  });
  return { openAt: (lngLat, summit) => open(maplibregl.LngLat.convert(lngLat), summit) };
}
