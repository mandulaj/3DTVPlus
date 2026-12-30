import { enableHelp } from './ui/help';
import { enablePhoneControls } from './ui/phoneControls';
import { initViewportMode, isPhone, onViewportModeChange } from './ui/viewportMode';
import { initGlass } from './ui/glass';
import { keepPopupOnScreen } from './ui/popupFit';
import { MeasureTape } from './measure';
import { countryBounds, homeCountry, seasonPreset } from './home';
import { PRESETS } from './layers/presets';
import { viewPadding } from './ui/layout';
import { status } from './ui/status';
import { ESC, onEscape } from './clickRouter';
import './ui/style.css';
import * as maplibregl from 'maplibre-gl';
import { createMap, readHash, watchVectorSource, writeHash } from './map';
import { enableKeys } from './keys';
import { enableLookAround } from './lookAround';
import { enableTrackDrop } from './tracks';
import { PeakLabels } from './peaks';
import { Planner } from './planner';
import { TerrainCheck } from './analysis/analysisTool';
import { Playground } from './playground/playground';
import { enableContextMenu } from './contextMenu';
import { WeatherCard } from './weatherCard';
import { enableSearch } from './search';
import { Weather } from './weather';
import { decodeShare, decodeTrack, encodeShare, encodeTrack, linkName, type SharedView } from './share';
import { parseTrack } from './trackFiles';
import { parseAutoBaseParam } from './layers/autoBase';
import { DEFAULT_BASE, byId } from './layers/catalog';
import { CustomLayers } from './layers/customLayers';
import { LayerManager } from './layers/manager';
import { ConditionsRegistry, RoutableNetworkRegistry } from './layers/registries';
import { SlfLayers } from './layers/slf';
import { SnowgridLayer } from './layers/snowgrid';
import { SnowController } from './snow/snowController';
import { SunController } from './sun/sun';
import { Panel } from './ui/panel';
import { QuickLayersControl } from './ui/quickLayers';
import {
  formatEstSnowHash,
  formatSlfHash,
  formatSnowgridHash,
  formatTerrainHash,
  parseEstSnowHash,
  parseSlfHash,
  parseSnowgridHash,
  parseTerrainHash,
} from './urlState';
import { SunControls } from './ui/sunControls';
import { h, info, toast } from './ui/dom';
import { layerIconEl } from './ui/layerIcons';
import { unofficial } from './unofficial';
import { enableRouteInfo } from './layers/routes';
import { Skitourenguru } from './layers/skitourenguru';
import { Huts } from './layers/huts';
import { Gipfelbuch } from './layers/gipfelbuch';
import { routePreview } from './routePreview';
import { ROUTE_SOURCES } from './layers/routeSources';
import { GeoProfiles } from './layers/geoProfiles';
import { StoredRoutes } from './layers/storedRoutes';
import { Webcams } from './layers/webcams';
import { AirspaceLayer } from './layers/airspace';
import { ParaglidingSites } from './layers/paragliding';
import { TransitStops } from './layers/transit';
import { EawsBulletin } from './layers/eawsBulletin';
import { FieldConditions } from './layers/fieldConditions';
import { AlpineStations } from './layers/alpineStations';
import { SkitourReports } from './layers/skitour';
import { CamptocampOutings, NzDocTracks } from './layers/globalRoutes';
import { MeteoOverlay } from './layers/meteoOverlay';
import { CloudSliceController } from './layers/cloudSlice';
import { RadarOverlay } from './layers/radarOverlay';
import { isPersistent } from './storage';
import { registerOfflineSw, downloadAreaForOffline, clearOfflineCache } from './offline';
import { ASPECT_LEGEND, CONTOURS_LEGEND, registerTopoProtocol, SLOPE_LEGEND } from './layers/topoOverlays';
import { formatGeologyHtml, geologyAt, GeologyAgeLayer, geologyLegend } from './layers/geology';
import { decodeFilter, encodeFilter, type SacColourMode } from './layers/routeFilter';
import { SAC_DISCIPLINES, SacRoutes, type SacDiscipline } from './layers/sac';
import { lockPageZoom } from './ui/zoomLock';
import { SNOW_DEPTH_SOURCES, snowDepthSourcesFor, type SnowDepthSource } from './layers/snowDepthAuto';
import { groundBounds } from './viewport';

initGlass();

// Stray promise failures: log them, never spam the UI.
window.addEventListener('unhandledrejection', (event) => {
  console.warn('Unhandled promise rejection:', event.reason);
});
void isPersistent().then((ok) => {
  if (!ok) toast('Storage unavailable: tracks and layers will not be saved.', 'info');
});

// A shared link carries everything in one compressed parameter: unfold it into the ordinary
// address before anything reads the address.
let sharedView: SharedView | null = null;
let sharedError = '';
{
  const packed = new URLSearchParams(location.hash.replace(/^#/, '')).get('s');
  if (packed) {
    try {
      sharedView = await decodeShare(packed);
      history.replaceState(history.state, '', `#${sharedView.hash}`);
    } catch (error) {
      sharedError = (error as Error).message;
      history.replaceState(history.state, '', '#');
    }
  }
}

initViewportMode();
lockPageZoom();
const map = createMap('map');
registerTopoProtocol();
watchVectorSource(map);
const look = enableLookAround(map);
enableKeys(map, look);
const layers = new LayerManager(map);
const slf = new SlfLayers(map);
keepPopupOnScreen(slf.popup, map);
const guru = new Skitourenguru(map, slf.popup);
guru.onError = toast;
enableRouteInfo(map, layers, slf.popup);
const sac = new SacRoutes(map, slf.popup);
sac.onError = toast;
// Stored route collections (Camptocamp, Skitourenguru's network, …), by id.
const routeSources = new Map(ROUTE_SOURCES.map((spec) => [spec.id, new StoredRoutes(map, slf.popup, spec)]));
for (const source of routeSources.values()) source.onError = toast;
const c2c = routeSources.get('c2c')!;
const huts = new Huts(map, slf.popup);
huts.onError = toast;
const reports = new Gipfelbuch(map, slf.popup);
reports.onError = toast;
// Modular registries: decouple route planner & analysis tools from specific national providers.
const networkRegistry = new RoutableNetworkRegistry();
networkRegistry.register('sac', 'other', () => sac.routable());
for (const [id, source] of routeSources) {
  networkRegistry.register(id, id.includes('snowshoe') ? 'snowshoe' : 'ski', () => source.routable());
}
const conditionsRegistry = new ConditionsRegistry();
const sun = new SunController(map);
sun.turnTo = look.turnTo;
layers.onError = toast;
slf.onError = toast;

// ── state restored from the URL hash ──
const hash = readHash();
const slfState = parseSlfHash(hash.get('slf'));
const terrain = parseTerrainHash(hash.get('terrain'));
const initEstSnow = parseEstSnowHash(hash.get('es'));
const initSnowgrid = parseSnowgridHash(hash.get('sg'));
let snowController: SnowController | null = null;
let snowgridLayer: SnowgridLayer | null = null;

const sunTime = hash.get('sun') ? new Date(hash.get('sun')!) : null;
if (sunTime && !Number.isNaN(sunTime.getTime())) sun.time = sunTime;

let saveStateTimer: number | undefined;
/** Set once the quick tools exist: keeps their buttons in step with changes made elsewhere (presets, the panel). */
let syncQuickTools = (): void => {};
function saveState(): void {
  syncQuickTools();
  clearTimeout(saveStateTimer);
  saveStateTimer = window.setTimeout(() => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const t = sun.time;
    writeHash({
      base: layers.serializeBase(),
      ov: layers.serializeOverlays() || null,
      slf: formatSlfHash(slfState),
      sac: [...sac.enabled].join(',') || null,
      rc: [...routeSources].filter(([, source]) => source.colourMode !== 'default').map(([id, source]) => `${id}:${source.colourMode}`).join(',') || null,
      sc: [...sac.colourModes].map(([id, mode]) => `${id}:${mode}`).join(',') || null,
      c2c: c2c.enabled ? '1' : null,
      // other stored route collections and huts
      rs: [...routeSources].filter(([id, source]) => id !== 'c2c' && source.enabled).map(([id]) => id).join(',') || null,
      huts: huts.enabled ? '1' : null,
      gb: reports.enabled ? `${reports.days}${reports.activity ? `~${reports.activity}` : ''}` : null,
      // route filters: "ski_tour:1~2~~1500,c2c:~3~~"
      rf: [...[...sac.filters].map(([id, filter]) => `${id}:${encodeFilter(filter)}`), ...[...routeSources].filter(([, source]) => source.filter).map(([id, source]) => `${id}:${encodeFilter(source.filter!)}`)].join(',') || null,
      terrain: formatTerrainHash(terrain),
      es: snowController ? formatEstSnowHash(snowController.state) : null,
      sg: snowgridLayer ? formatSnowgridHash(snowgridLayer.product, snowgridLayer.date) : null,
      // local wall-clock time, so a shared link shows the same hour on the slider
      sun: sun.enabled ? `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}` : null,
    });
  }, 300);
}

map.once('load', async () => {
  // Kick off base map & overlay tile loading immediately in parallel with panel/controller setup.
  const baseParam = hash.get('base') ?? DEFAULT_BASE;
  const autoBase = parseAutoBaseParam(baseParam);
  const [baseId, baseValue] = baseParam.split('~');
  const baseReady = autoBase
    ? layers.setAutoBase(autoBase)
    : layers.setBase(baseId === 'none' ? null : byId.has(baseId) ? baseId : DEFAULT_BASE, baseValue);
  const overlaysReady = layers.restoreOverlays(hash.get('ov') ?? '');

  const panel = new Panel(document.getElementById('panel')!, map, layers, slf, guru, sac, ROUTE_SOURCES, slfState, terrain, saveState);
  if (hash.get('geoage')) panel.geologyByAge = true; // read when the geology row is drawn
  let onSunChange = () => {};
  const sunControls = new SunControls(document.getElementById('sunbar')!, sun, () => {
    panel.setReliefScale(sun.enabled ? 0 : 1);
    onSunChange();
    saveState();
  }, map);
  panel.applyTerrain();
  const peaks = new PeakLabels(map, look);
  const weather = new Weather(map);
  weather.onChange = saveWeather;
  weather.dangerWithin = (view) => slf.dangerWithin(view);
  const weatherCard = new WeatherCard(slf);
  weather.onOpen = (spot) => weatherCard.open(spot);
  weatherCard.onChange = (spot) => weather.setOpen(spot?.key ?? null);
  const webcams = new Webcams(map, slf.popup, () => layers.getKey('windy'));
  webcams.onError = toast;
  webcams.onHint = (hint) => {
    status.hint('webcams', hint);
  };
  panel.onWebcams = (on) => {
    webcams.setEnabled(on);
    writeHash({ cams: on ? '1' : null });
  };
  const airspace = new AirspaceLayer(map, slf.popup, () => layers.getKey('openaip'));
  airspace.onError = toast;
  airspace.onHint = (hint) => {
    status.hint('airspace', hint);
  };
  panel.onAirspace = (on) => {
    airspace.setEnabled(on);
    writeHash({ air: on ? '1' : null });
  };
  if (hash.get('air')) {
    panel.airspaceBox.checked = true;
    airspace.setEnabled(true);
  }
  const pgSites = new ParaglidingSites(map, slf.popup);
  pgSites.onError = toast;
  pgSites.onHint = (hint) => {
    status.hint('pgSites', hint);
  };
  panel.onParaglidingSites = (on) => {
    pgSites.setEnabled(on);
    writeHash({ pg: on ? '1' : null });
  };
  if (hash.get('pg')) {
    panel.pgSitesBox.checked = true;
    pgSites.setEnabled(true);
  }
  panel.onKey = (provider) => {
    if (provider === 'windy') webcams.refresh();
    if (provider === 'openaip') airspace.refresh();
    void layers.refreshAutoBase(); // a new key may make a national map available
  };
  if (hash.get('cams')) {
    panel.webcamBox.checked = true;
    webcams.setEnabled(true);
  }
  panel.onWeather = (on) => {
    weather.setEnabled(on);
    saveWeather();
  };
  function saveWeather(): void {
    writeHash({ wx: weather.enabled ? String(weather.day) : null });
  }
  if (hash.get('wx') !== null) {
    weather.day = Math.min(7, Math.max(0, Number(hash.get('wx')) || 0));
    panel.weatherBox.checked = true;
    weather.setEnabled(true);
  }
  panel.onPeaks = (on) => peaks.setEnabled(on);
  peaks.avoid = () => weather.pills();
  weather.onSpots = () => peaks.refresh();
  if (terrain.peaks) peaks.setEnabled(true);
  const customLayers = new CustomLayers(map, slf.popup);
  customLayers.onError = toast;
  panel.setCustomLayers(customLayers);
  void customLayers.restore();

  conditionsRegistry.register({
    id: 'slf',
    snowSampler: () => slf.snowSampler(),
    dangerSampler: () => slf.dangerSampler(),
    requestSnow: () => {
      if (!slfState.snow) slfState.snow = 'hs';
      void slf.setSnowMap(slfState.snow, slfState.snowDate || undefined, slfState.snowOpacity);
      panel.syncSlf();
      saveState();
    },
    requestDanger: () => {
      slfState.bulletin = true;
      void slf.setBulletin(true, slfState.bulletinOpacity);
      panel.syncSlf();
      saveState();
    },
  });
  // On a phone the Sunlight switch sits in the layer sheet's bar; the sun bar itself only shows while on.
  {
    const sunbar = document.getElementById('sunbar')!;
    const chip = h('button', { type: 'button', class: 'sheet-chip', title: 'Sunlight and terrain shadows', 'aria-label': 'Sunlight', onclick: () => sunbar.querySelector<HTMLButtonElement>('.sun-toggle')?.click() });
    // A sun drawn like the quick tools' icons, so the button sits among them as one of them.
    chip.innerHTML =
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="4.6" fill="#fbbf24"/>' +
      '<path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/></svg>';
    const mark = () => chip.classList.toggle('on', sunbar.classList.contains('active'));
    new MutationObserver(mark).observe(sunbar, { attributes: true, attributeFilter: ['class'] });
    mark();
    panel.sheetExtra.append(chip);
  }

  const tracks = enableTrackDrop(map, panel.tracksContainer);
  tracks.onCustomLayer = (file) => {
    void customLayers.importFile(file).then((added) => {
      if (added) panel.openSection('custom');
    });
  };
  const meteo = new MeteoOverlay(map);
  if (import.meta.env.DEV) Object.assign(window, { meteo });
  meteo.onError = toast;
  meteo.onLegend = (key, legend) => panel.setLegend(key, legend);
  meteo.onHint = (hint) => {
    status.hint('meteo', hint);
  };
  const cloudSlice = new CloudSliceController(map, {
    getVolume: () => meteo.getCloudVolume(),
    setSlice: (spec) => meteo.setCloudSlice(spec),
    onClose: () => panel.syncCloudSlice(false),
  });
  meteo.onCloudVolume = () => cloudSlice.refresh();
  panel.onMeteoVar = (v) => {
    if (v !== 'cloud_cover' && cloudSlice.isOpen()) cloudSlice.close();
    meteo.setVariable(v);
    writeHash({ meteo: v });
  };
  panel.onCloudSlice = (on) => {
    if (on) {
      if (meteo.variable !== 'cloud_cover') {
        meteo.setVariable('cloud_cover');
        panel.syncMeteoVar('cloud_cover');
        writeHash({ meteo: 'cloud_cover' });
      }
      cloudSlice.open();
    } else {
      cloudSlice.close();
    }
  };
  panel.onMeteoModel = (m) => {
    meteo.setModel(m);
    planner.refresh();
  };
  panel.onMeteoHour = (hr) => meteo.setHourOffset(hr);
  panel.onMeteoOpacity = (op) => meteo.setOpacity(op);
  const initMeteo = hash.get('meteo');
  if (
    initMeteo === 'temperature_2m' ||
    initMeteo === 'wind_speed_10m' ||
    initMeteo === 'precipitation' ||
    initMeteo === 'snow_depth' ||
    initMeteo === 'freezing_level_height' ||
    initMeteo === 'cloud_cover'
  ) {
    panel.syncMeteoVar(initMeteo);
    meteo.setVariable(initMeteo);
  }

  const radar = new RadarOverlay(map);
  radar.onError = toast;
  radar.onFrames = (frames, idx) => panel.syncRadar(frames, idx);
  panel.onRadarToggle = (on) => {
    void radar.setEnabled(on);
    writeHash({ radar: on ? '1' : null });
  };
  panel.onRadarFrame = (idx) => radar.setFrame(idx);
  panel.onRadarPlay = (onState) => radar.togglePlay(onState);
  panel.onRadarOpacity = (op) => radar.setOpacity(op);

  const planner = new Planner(map, {
    network: () => networkRegistry.lines(),
    snow: () => conditionsRegistry.snowSampler(),
    danger: () => conditionsRegistry.dangerSampler(),
    requestSnow: () => conditionsRegistry.requestSnow(),
    requestDanger: () => conditionsRegistry.requestDanger(),
    onSave: (name, coords) => tracks.add(name, coords),
    onUpdate: (id, name, coords) => tracks.update(id, name, coords),
    onShare: (name, coords) => void shareTrack(name, coords),
    onEditStart: () => slf.popup.remove(),
    sunTime: () => sun.time,
    requestSun: () => {
      if (!sun.enabled) sunControls.setEnabled(true);
    },
    meteoModel: () => meteo.model,
    // A shared track belongs to the link it came with, not to the map view left behind.
    onClose: () => writeHash({ track: null, tn: null, gpx: null }),
  });
  const eaws = new EawsBulletin(map, slf.popup);
  eaws.onError = toast;
  eaws.onLegend = (key, legend) => panel.setLegend(key, legend);
  panel.onEaws = (on) => {
    void eaws.setEnabled(on);
    writeHash({ eaws: on ? '1' : null });
    syncQuickTools();
  };
  if (hash.get('eaws')) {
    panel.eawsBox.checked = true;
    void eaws.setEnabled(true);
  }
  conditionsRegistry.register({
    id: 'eaws',
    dangerSampler: () => eaws.dangerSampler(),
  });
  const fieldObs = new FieldConditions(map, slf.popup);
  fieldObs.onError = toast;
  fieldObs.onHint = (hint) => {
    status.hint('fieldObs', hint);
  };
  panel.onFieldObs = (on) => {
    fieldObs.setEnabled(on);
    writeHash({ obs: on ? '1' : null });
  };
  const alpineStations = new AlpineStations(map, slf.popup);
  alpineStations.onError = toast;
  alpineStations.onHint = (hint) => {
    status.hint('alpineStations', hint);
  };
  panel.onAlpineStations = (on) => {
    alpineStations.setEnabled(on);
    writeHash({ stn: on ? '1' : null });
  };
  const skitour = new SkitourReports(map, slf.popup);
  skitour.onError = toast;
  skitour.onHint = (hint) => {
    status.hint('skitour', hint);
  };
  panel.onSkitour = (on, days, steepOnly) => {
    skitour.setDays(days);
    skitour.setSteepOnly(steepOnly);
    skitour.setEnabled(on);
    writeHash({ skt: on ? `${days}${steepOnly ? '~s' : ''}` : null });
  };
  const nzDoc = new NzDocTracks(map, slf.popup);
  nzDoc.onError = toast;
  nzDoc.onHint = (hint) => {
    status.hint('nzDoc', hint);
  };
  panel.onNzDoc = (on) => {
    nzDoc.setEnabled(on);
    writeHash({ nz: on ? '1' : null });
  };
  const c2cOutings = new CamptocampOutings(map, slf.popup);
  c2cOutings.onError = toast;
  c2cOutings.onHint = (hint) => {
    status.hint('c2cOutings', hint);
  };
  panel.onC2cOutings = (on) => {
    c2cOutings.setEnabled(on);
    writeHash({ c2co: on ? '1' : null });
  };
  // Layers a link (or the last visit) had switched on: tick the box as a user would.
  const tick = (box: HTMLInputElement) => {
    box.checked = true;
    box.dispatchEvent(new Event('change'));
  };
  if (hash.get('radar')) tick(panel.radarBox);
  if (hash.get('obs')) tick(panel.fieldObsBox);
  if (hash.get('stn')) tick(panel.alpineStationsBox);
  if (hash.get('nz')) tick(panel.nzDocBox);
  if (hash.get('c2co')) tick(panel.c2cOutingsBox);
  const skt = /^(\d+)(~s)?$/.exec(hash.get('skt') ?? '');
  if (skt) panel.showSkitour(Number(skt[1]), Boolean(skt[2]));
  const transit = new TransitStops(map, slf.popup);
  transit.onError = toast;
  transit.onHint = (hint) => {
    status.hint('transit', hint);
  };
  transit.onStartRoute = (at) => planner.startAt(at);
  panel.onTransit = (on) => {
    transit.setEnabled(on);
    writeHash({ tr: on ? '1' : null });
  };
  if (hash.get('tr')) {
    panel.transitBox.checked = true;
    transit.setEnabled(true);
  }
  registerOfflineSw();
  panel.onOfflineDownload = (onProgress) => downloadAreaForOffline(map, layers, onProgress);
  panel.onOfflineClear = () => clearOfflineCache();
  tracks.onShare = (name, coords) => void shareTrack(name, coords);
  // A track in the link comes first; otherwise the route that was being drawn last time.
  void openSharedTrack(planner).then(() => planner.restoreDraft());
  tracks.onEdit = (id, name, coords) => planner.load(name, coords, id);
  routePreview.open = (name, line, asked) => planner.showRoute(name, line, asked);
  planner.onViewedLineClick = () => slf.popup.remove();
  // Home: the season's preset over the user's country (guessed from the time zone and languages).
  panel.onHome = () => {
    const country = homeCountry();
    const [west, south, east, north] = countryBounds(country);
    const preset = PRESETS.find((p) => p.id === seasonPreset(new Date(), south < 0));
    map.fitBounds([[west, south], [east, north]], { padding: viewPadding(), pitch: 0, bearing: 0, duration: 300 });
    // The preset picks its base map by where the map is (Swiss maps in Switzerland): apply it there.
    if (preset) map.once('moveend', () => void panel.applyPreset(preset));
  };
  // The activity for time estimates follows the theme buttons (ski, mountaineering, hiking, cycling).
  panel.onThemesChange = (themes) => {
    if (themes.includes('ski')) planner.setActivity('skitouring');
    else if (themes.includes('mountaineering')) planner.setActivity('mountaineering');
    else if (themes.includes('hiking')) planner.setActivity('hiking');
    else if (themes.includes('cycling')) planner.setActivity('biking');
  };
  routePreview.popup = () => (slf.popup.isOpen() ? slf.popup.getElement() ?? null : null);
  routePreview.refuse = (message) => toast(message, 'info');
  onEscape(ESC.popup, () => {
    if (!slf.popup.isOpen()) return false;
    slf.popup.remove();
    return true;
  });
  tracks.onView = (id, name, coords, recorded) => planner.view(name, coords, id, recorded);
  const snow = (snowController = new SnowController(map, slf));
  snow.onLegend = (key, legend) => panel.setLegend(key, legend);
  snow.onError = toast;
  snow.getWeatherDayOffset = () => (weather.enabled ? weather.day : 0);
  const snowgrid = (snowgridLayer = new SnowgridLayer(map));
  snowgrid.onLegend = (key, legend) => panel.setLegend(key, legend);
  snowgrid.onError = toast;
  snowgrid.onChange = () => {
    panel.syncSnowgrid(snowgrid.product, snowgrid.date, snowgrid.opacity);
    planner.refresh();
    saveState();
  };
  conditionsRegistry.register({
    id: 'snowgrid',
    snowSampler: () => snowgrid.snowSampler(),
  });
  panel.onSnowgridChange = (product, date, opacity) => {
    void snowgrid.setProduct(product, date, opacity);
  };
  panel.onSnowgridOpacity = (opacity) => snowgrid.setOpacity(opacity);

  // "Snow depth" in the avalanche tool: the measured source(s) covering the view, following the map.
  const snowDepth = (() => {
    const isOn = (source: SnowDepthSource): boolean =>
      source === 'slf' ? Boolean(slfState.snow) : source === 'snowgrid' ? snowgrid.product === 'snow_depth' : layers.overlays.has(source);
    const turn = (source: SnowDepthSource, on: boolean): void => {
      if (isOn(source) === on) return;
      if (source === 'slf') {
        slfState.snow = on ? 'hs' : '';
        void slf.setSnowMap(slfState.snow || null, on ? slfState.snowDate || undefined : undefined, slfState.snowOpacity);
        panel.syncSlf();
        saveState();
      } else if (source === 'snowgrid') {
        void snowgrid.setProduct(on ? 'snow_depth' : '');
      } else {
        void layers.setOverlay(source, on).then(() => {
          panel.syncOverlay(source);
          syncQuickTools();
          saveState();
        });
      }
    };
    /** While on, the sources follow the view; the ones it turned on go when they no longer cover it. */
    let following = false;
    const mine = new Set<SnowDepthSource>();
    const follow = () => {
      if (!following) return;
      const wanted = new Set(snowDepthSourcesFor(groundBounds(map, 120)));
      for (const source of [...mine]) {
        if (wanted.has(source)) continue;
        turn(source, false);
        mine.delete(source);
      }
      for (const source of wanted) {
        if (isOn(source)) continue;
        turn(source, true);
        mine.add(source);
      }
    };
    let timer: number | undefined;
    map.on('moveend', () => {
      clearTimeout(timer);
      timer = window.setTimeout(follow, 400);
    });
    return {
      anyOn: () => SNOW_DEPTH_SOURCES.some(isOn),
      set(on: boolean): void {
        following = on;
        mine.clear();
        if (on) follow();
        else for (const source of SNOW_DEPTH_SOURCES) turn(source, false);
      },
    };
  })();

  const quickLayers = new QuickLayersControl(map, layers, snow, {
    onBaseMode: (mode) => panel.pickBaseMode(mode),
    onOverlayToggled: (id) => panel.syncOverlay(id),
    onOverlayOpacity: (id) => panel.syncOverlay(id),
    onSnowPatch: (patch) => snow.setState(patch),
    snowDepthOn: () => snowDepth.anyOn(),
    onSnowDepth: (on) => snowDepth.set(on),
    weatherItems: () => {
      // The panel's checkboxes: flipping one lets the panel's own handler do the work.
      const box = (label: string, el: HTMLInputElement) => ({
        label,
        on: () => el.checked,
        set: (on: boolean) => {
          el.checked = on;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        },
      });
      return [
        box('Summit & town weather', panel.weatherBox),
        box('Webcams', panel.webcamBox),
        box('Rain radar', panel.radarBox),
        { label: 'Gipfelbuch reports (CH)', on: () => panel.gipfelbuchOn, set: (on: boolean) => panel.setGipfelbuch(on) },
        { label: 'Skitour.fr outings (FR)', on: () => panel.skitourOn(), set: (on: boolean) => panel.setSkitour(on) },
      ];
    },
    avalancheOn: () => slfState.bulletin || panel.eawsBox.checked,
    onAvalanche: (on) => {
      if (slfState.bulletin !== on) {
        slfState.bulletin = on;
        void slf.setBulletin(on, slfState.bulletinOpacity);
        panel.syncSlf();
        saveState();
      }
      if (panel.eawsBox.checked !== on) {
        panel.eawsBox.checked = on;
        panel.onEaws(on);
      }
    },
  });
  syncQuickTools = () => quickLayers.sync();
  // On a phone the quick tools move from the button column into the layer sheet's bar, beside ☰:
  // all the controls at the bottom, only zoom, location and ⋯ up in the corner.
  {
    const tools = document.querySelector<HTMLElement>('.quick-layers-ctrl');
    if (tools) {
      const home = { parent: tools.parentElement!, next: tools.nextSibling };
      const place = () => {
        if (isPhone()) {
          if (tools.parentElement !== panel.sheetExtra) panel.sheetExtra.prepend(tools);
        } else if (tools.parentElement !== home.parent) {
          home.parent.insertBefore(tools, home.next && home.next.parentNode === home.parent ? home.next : null);
        }
      };
      place();
      onViewportModeChange(place);
    }
  }
  snow.onChange = () => {
    panel.syncEstSnow(snow.state, snow.liveSummary, snow.liveBusy);
    quickLayers.sync();
    saveState();
  };
  snow.onLiveUpdate = () => {
    panel.syncEstSnow(snow.state, snow.liveSummary, snow.liveBusy);
    quickLayers.sync();
  };
  panel.onEstSnowChange = (patch, opts) => snow.setState(patch, opts);
  panel.onEstSnowRefresh = () => void snow.refreshLive();

  slf.onSnowChange = () => planner.refresh();
  slf.onBulletinChange = () => planner.refresh();
  eaws.onChange = () => planner.refresh();
  onSunChange = () => {
    snow.syncSun(sun.enabled, sun.time);
    planner.refresh();
  };
  const measure = new MeasureTape(map);
  const contextMenu = enableContextMenu(
    map,
    slf.popup,
    planner,
    look,
    (spot) => weatherCard.open(spot),
    async (lng, lat) => (await slf.bulletinSummaryAt(lng, lat).catch(() => null)) ?? eaws.bulletinSummaryAt(lng, lat),
    async (lng, lat, signal) => {
      const ch = layers.overlays.has('ch-geology');
      const global = layers.overlays.has('global-geology');
      if (!ch && !global) return null;
      const info = await geologyAt(lng, lat, { ch, global }, map.getZoom(), signal);
      return info ? formatGeologyHtml(info) : null;
    },
    (lng, lat) => snow.estimateAt(lng, lat),
    (at) => measure.startAt(at),
  );
  peaks.onPick = (at, summit) => contextMenu.openAt(at, summit);
  if (import.meta.env.DEV) Object.assign(window, { peaks, contextMenu });
  enableSearch(map);
  enableHelp(map);
  enablePhoneControls(map);
  if (import.meta.env.DEV) Object.assign(window, { planner });
  panel.onImport = () => tracks.chooseFiles();
  panel.addTo('snow', new TerrainCheck(map, slf, () => planner.line).element);
  const playground = new Playground(map);
  panel.addTo('playground', playground.element);
  if (import.meta.env.DEV) Object.assign(window, { playground });
  panel.onPlan = () => (planner.isOpen ? planner.close() : planner.open());

  await baseReady;
  panel.syncBase();
  await overlaysReady;
  panel.syncAllOverlays();

  if (slfState.snow) void slf.setSnowMap(slfState.snow, slfState.snowDate || undefined, slfState.snowOpacity);
  if (slfState.bulletin) void slf.setBulletin(true, slfState.bulletinOpacity);
  if (slfState.stations) void slf.setStations(slfState.stations);
  if (slfState.avalanches) void slf.setAvalanches(true);
  // Unofficial data only if this browser's user opted in: a link from someone else must not switch it on.
  if (!unofficial.enabled) slfState.guru = false;
  if (slfState.guru) void guru.setEnabled(true);
  if (unofficial.enabled) {
    sac.setDisciplines((hash.get('sac') ?? '').split(',').filter((d): d is SacDiscipline => d in SAC_DISCIPLINES));
    for (const entry of (hash.get('sc') ?? '').split(',').filter(Boolean)) {
      const [key, mode] = entry.split(':');
      if (key in SAC_DISCIPLINES && (mode === 'difficulty' || mode === 'elevation' || mode === 'ascent')) {
        sac.setColourMode(key as SacDiscipline, mode as SacColourMode);
      }
    }
  }
  panel.syncSac();
  panel.onRouteFilter = (id, filter) => {
    routeSources.get(id)?.setFilter(filter);
    saveState();
  };
  panel.onRouteColour = (id, mode) => {
    routeSources.get(id)?.setColourMode(mode);
    saveState();
  };
  for (const entry of (hash.get('rc') ?? '').split(',').filter(Boolean)) {
    const [key, mode] = entry.split(':');
    if (!routeSources.has(key) || (mode !== 'difficulty' && mode !== 'elevation' && mode !== 'ascent')) continue;
    routeSources.get(key)!.setColourMode(mode);
    panel.showRouteColour(key, mode);
  }
  for (const entry of (hash.get('rf') ?? '').split(',').filter(Boolean)) {
    const [key, text] = entry.split(':');
    const filter = decodeFilter(text ?? '');
    if (routeSources.has(key)) routeSources.get(key)!.setFilter(filter);
    else if (key in SAC_DISCIPLINES) sac.setFilter(key as SacDiscipline, filter);
    else continue;
    panel.showRouteFilter(key, filter);
  }
  for (const [id, source] of routeSources) {
    source.onHint = (hint) => {
      status.hint(`routes-${id}`, hint);
    };
  }
  panel.onRoute = (id, on) => {
    void routeSources.get(id)?.setEnabled(on);
    saveState();
  };
  for (const id of [...(hash.get('c2c') ? ['c2c'] : []), ...(hash.get('rs') ?? '').split(',')]) {
    if (!routeSources.has(id)) continue;
    panel.showRoute(id, true);
    void routeSources.get(id)!.setEnabled(true);
  }
  huts.onHint = (hint) => {
    status.hint('huts', hint);
  };
  panel.onHuts = (on) => {
    huts.setEnabled(on);
    saveState();
  };
  if (hash.get('huts')) {
    panel.showHuts(true);
    huts.setEnabled(true);
  }
  reports.onHint = (hint) => {
    status.hint('reports', hint);
  };
  panel.onReports = (on, days, activity) => {
    reports.days = days;
    reports.activity = activity;
    reports.setEnabled(on);
    saveState();
  };
  const gb = /^(\d+)(?:~(snow|hiking|climbing))?$/.exec(hash.get('gb') ?? '');
  if (gb && Number(gb[1])) {
    reports.days = Number(gb[1]);
    reports.activity = (gb[2] ?? '') as typeof reports.activity;
    panel.showReports(true, reports.days, reports.activity);
    reports.setEnabled(true);
  }
  if (hash.get('sun')) sunControls.setEnabled(true);
  snow.syncSun(sun.enabled, sun.time);
  if (initEstSnow.enabled) snow.setState(initEstSnow, { notify: true });
  else panel.syncEstSnow(snow.state, snow.liveSummary, snow.liveBusy);
  if (initSnowgrid.product) void snowgrid.setProduct(initSnowgrid.product, initSnowgrid.date);

  const mapyLogo = h('a', { class: 'mapy-logo', href: 'https://mapy.com/', target: '_blank', rel: 'noopener', title: 'Map by Mapy.com' }, h('img', { src: 'https://api.mapy.com/img/api/logo.svg', alt: 'Mapy.com' }));
  mapyLogo.hidden = true;
  document.body.append(mapyLogo);
  const showMapyLogo = () => (mapyLogo.hidden = !layers.baseId?.startsWith('mapy-'));
  showMapyLogo();
  // Geological cross-sections: lines on the map, the atlas plate on a click.
  const geoProfiles = new GeoProfiles(map, slf.popup);
  geoProfiles.onError = toast;
  if (import.meta.env.DEV) Object.assign(window, { geoProfiles });
  const profilesBox = h('input', {
    type: 'checkbox',
    onchange: () => {
      void geoProfiles.setEnabled(profilesBox.checked);
      writeHash({ gp: profilesBox.checked ? '1' : null });
      panel.countActive();
    },
  });
  panel.addTo(
    'geology',
    h(
      'label',
      { class: 'row' },
      profilesBox,
      layerIconEl('geology'),
      h('span', {}, 'Geological cross-sections'),
      info('Switzerland: where the cross-sections of the Geological Atlas of Switzerland 1:25000 run. Click a line to see the section: the atlas\'s own plate, in a card over the map.', [
        { label: 'swisstopo', href: 'https://www.swisstopo.admin.ch/en/geological-atlas-of-switzerland-1-25000' },
      ]),
    ),
  );
  if (hash.get('gp')) {
    profilesBox.checked = true;
    void geoProfiles.setEnabled(true);
    panel.countActive();
  }
  const geologyAge = new GeologyAgeLayer(map);
  const syncOverlayLegends = () => {
    panel.setLegend('topo-slope', layers.overlays.has('topo-slope') ? SLOPE_LEGEND : null);
    panel.setLegend('topo-aspect', layers.overlays.has('topo-aspect') ? ASPECT_LEGEND : null);
    panel.setLegend('topo-contours', layers.overlays.has('topo-contours') ? CONTOURS_LEGEND : null);
    const globalGeo = layers.overlays.get('global-geology');
    const ageOn = Boolean(globalGeo && panel.geologyByAge);
    geologyAge.setEnabled(ageOn, globalGeo?.opacity ?? 0.7);
    if (map.getLayer('ov:global-geology')) {
      map.setLayoutProperty('ov:global-geology', 'visibility', ageOn ? 'none' : 'visible');
    }
    panel.setLegend(
      'geology',
      ageOn
        ? geologyLegend('age')
        : layers.overlays.has('ch-geology')
          ? geologyLegend('ch')
          : globalGeo
            ? geologyLegend('global')
            : null,
    );
  };
  panel.onGeologyByAge = () => {
    syncOverlayLegends();
    writeHash({ geoage: panel.geologyByAge ? '1' : null });
  };
  layers.onChange = () => {
    showMapyLogo();
    panel.syncBase();
    syncOverlayLegends();
    quickLayers.sync();
    saveState();
  };
  syncOverlayLegends();
  quickLayers.sync();
  saveState();
});

map.on('error', (e) => {
  // Missing tiles are routine (layers end at borders); only report real failures.
  const message = e.error?.message ?? '';
  if (!/404|aborted|AbortError|Failed to fetch|NetworkError|status 4/i.test(message)) console.warn('[map]', message);
});

/** Copies a link to the current view that also carries the given track. */
async function shareTrack(name: string, coords: [number, number][]): Promise<void> {
  saveState();
  const params = readHash();
  for (const key of ['track', 'tn', 'gpx', 's']) params.delete(key);
  const view = [...params.entries()].map(([k, v]) => `${k}=${k === 'map' ? v : encodeURIComponent(v)}`).join('&');
  // Map position, layers and track are compressed together into one parameter.
  const packed = await encodeShare({ hash: view, name, coords });
  // The name leads the link in readable form (the viewer ignores it: the packed part carries the name).
  const label = linkName(name);
  const link = `${location.origin}${location.pathname}#${label ? `${label}&` : ''}s=${packed.text}`;
  const size = link.length < 1000 ? `${link.length} characters` : `${(link.length / 1000).toFixed(1)} kB`;
  const accuracy = `track accurate to about ${Math.round(packed.tolerance)} m`;
  try {
    await navigator.clipboard.writeText(link);
    toast(`Link copied (${size}, ${accuracy}). Anyone opening it sees this view and track.`, 'info');
  } catch {
    window.prompt(`Copy this link (${size}, ${accuracy}):`, link); // clipboard not available
  }
}

/** A link may carry a track (`track=`) or point at a track file elsewhere (`gpx=`): show it. */
async function openSharedTrack(planner: Planner): Promise<void> {
  if (sharedError) toast(`Shared link could not be opened: ${sharedError}`);
  const packed = hash.get('track');
  const file = hash.get('gpx');
  if (!sharedView?.coords && !packed && !file) return;
  if (sharedView?.coords || packed) return showSharedTrack(planner, null);
  let url: URL;
  try {
    url = new URL(file!, location.href);
    if (!/^https?:$/.test(url.protocol)) throw new Error();
  } catch {
    toast('Shared track could not be opened: not a web address');
    return;
  }
  // A file from another site is only fetched once asked: a link should not make the page call anywhere.
  if (url.origin === location.origin) return showSharedTrack(planner, url);
  toast(`Shared link wants to load a track from ${url.host}`, 'info', { label: 'Load', run: () => void showSharedTrack(planner, url) });
}

async function showSharedTrack(planner: Planner, file: URL | null): Promise<void> {
  try {
    let coords: [number, number][];
    let name = hash.get('tn') ?? 'Shared track';
    const packed = hash.get('track');
    if (sharedView?.coords) {
      coords = sharedView.coords;
      name = sharedView.name || name;
      // Keep the track in the address in the long form, so a reload still shows it.
      writeHash({ track: (await encodeTrack(coords)).text, tn: name });
    } else if (packed) coords = await decodeTrack(packed);
    else {
      const response = await fetch(file!);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const fileName = file!.pathname.split('/').pop() || 'track.gpx';
      coords = parseTrack(fileName, await response.arrayBuffer()).flat();
      if (!hash.get('tn')) name = decodeURIComponent(fileName);
    }
    if (coords.length < 2) throw new Error('no track points found');
    planner.view(name, coords);
    // A link without a map position (hand-made) gets the track centred.
    if (!hash.get('map')) {
      const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
      map.fitBounds(bounds, { padding: viewPadding(300), maxZoom: 15, duration: 0 });
    }
  } catch (error) {
    const reason = error instanceof TypeError ? 'that site does not allow other pages to read the file' : (error as Error).message;
    toast(`Shared track could not be opened: ${reason}`);
  }
}

// Handy for debugging from the console (dev server only).
if (import.meta.env.DEV) Object.assign(window, { map, layers, slf, sun, guru, sac, c2c, routeSources, huts, look });
