import { glassEnabled, setGlass } from './glass';
import type * as maplibregl from 'maplibre-gl';
import type { AutoBaseMode } from '../layers/autoBase';
import { CATALOG, KEY_PROVIDERS, byId, countryOf, defaultParam, type KeyProvider, type LayerDef } from '../layers/catalog';
import { layerMeta } from '../layers/layerInfo';
import type { LayerManager } from '../layers/manager';
import { SAC_DISCIPLINES, type SacDiscipline, type SacRoutes } from '../layers/sac';
import type { Skitourenguru } from '../layers/skitourenguru';
import { PRESETS, THEME_PRESETS, THEME_REPORTS, THEME_ROUTES, type Preset, presetColour } from '../layers/presets';
import { SNOW_PRODUCTS, STATION_TYPES, type Legend, type SlfLayers, type SnowProduct, type StationType } from '../layers/slf';
import { SNOWGRID_PRODUCTS, type SnowgridProduct } from '../layers/snowgrid';
import { WATER_LAYERS } from '../map';
import { DEFAULT_HILLSHADE, RELIEF_ONLY_HILLSHADE } from '../urlState';
import { DEFAULT_SNOW_STATE, type EstimatedSnowState } from '../snow/snowModel';
import { unofficial } from '../unofficial';
import type { RouteColourMode, RouteFilter } from '../layers/routeFilter';
import type { RouteSpec } from '../layers/storedRoutes';
import { buildEstimatedSnowControls, type EstimatedSnowUi } from './estimatedSnowControls';
import { routeFilterUi, type RouteFilterUi } from './routeFilterUi';
import { routeColourLegend, routeOptionsUi, type RouteOptionsUi } from './routeOptions';
import { REPORT_ACTIVITIES, REPORT_SPANS, reportLegend, type ReportTheme } from '../layers/gipfelbuch';
import { skitourLegend } from '../layers/skitour';
import type { CustomLayers } from '../layers/customLayers';
import { METEO_MODELS, METEO_VARS, type MeteoModel, type MeteoVar } from '../layers/meteoOverlay';
import { MENU_THEMES, REGION, THEME_COLOURS, flagOf, inSwitzerland, intersectsViewport, matchesQuery, matchesThemes, type BBox, type MenuTheme } from '../layers/regions';
import { groundBounds } from '../viewport';
import { renderLegendBox } from './legends';
import { baseIconKey, baseOptionGlyph, LAYER_ICON_SVG, layerIconEl, overlayIconKey } from './layerIcons';
import { h, info, slider, toast } from './dom';
import { status } from './status';

/** The region-aware base modes, named as on the map's base-map button. */
const AUTO_BASES: { id: AutoBaseMode; name: string }[] = [
  { id: 'topo', name: 'Topo Auto' },
  { id: 'winter', name: 'Winter Auto' },
  { id: 'aerial', name: 'Aerial Auto' },
];
import { KEYS, readJson, writeJson } from '../util/store';
import { isPhone, onViewportModeChange } from './viewportMode';
import { registerSheet, sheetClosed, sheetOpened } from './sheetHost';

/** The phone sheet's bar, folded (px). */
const PEEK = 56;
type Snap = 'half' | 'full';

export interface SlfState {
  snow: SnowProduct | '';
  snowDate: string;
  snowOpacity: number;
  bulletin: boolean;
  bulletinOpacity: number;
  stations: StationType | '';
  avalanches: boolean;
  /** Skitourenguru routes with today's risk rating. */
  guru: boolean;
}

export interface TerrainState {
  exaggeration: number;
  hillshade: number;
  colorRelief: boolean;
  /** How strongly the elevation colours cover what is underneath (0–1). */
  colorReliefOpacity: number;
  /** Draw lakes and rivers in blue where no base map shows them. */
  water: boolean;
  /** Summit markers with name, altitude and distance. */
  peaks: boolean;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(item);
  }
  return groups;
}

function section(title: string, open: boolean, ...children: (Node | null)[]): HTMLDetailsElement {
  // A leading symbol ("⛷ Ski touring") is set apart so all titles line up.
  const match = /^(\S+) (.+)$/u.exec(title);
  const symbol = match && !/^[\w(]/.test(match[1]) ? match[1] : null;
  const summary = symbol ? h('summary', {}, h('span', { class: 'section-icon', 'aria-hidden': 'true' }, symbol), match![2]) : h('summary', {}, title);
  return h('details', { open, class: 'section' }, summary, h('div', { class: 'section-body' }, ...children));
}

/** Menu sections by topic, and the map overlays (catalog ids) listed in each. */
const TOPIC_OVERLAYS: Record<string, string[]> = {
  skiMaps: ['ch-skitouren', 'ch-snowshoe'],
  ski: ['ch-winter-hiking', 'ch-winter-huts', 'ch-winter-lifts', 'ch-wildlife', 'osm-pistes', 'wmt-slopes'],
  snowModels: ['gibs-viirs-snow', 'gibs-modis-8day', 'gibs-amsr2-swe', 'gibs-snow', 'dwd-snowfall', 'us-snodas-depth', 'us-snodas-swe', 'no-senorge-depth', 'no-senorge-fresh', 'copernicus-gfsc', 'copernicus-sws'],
  snow: ['topo-slope', 'topo-aspect', 'ch-slope30', 'ch-slope-classes', 'at-tirol-slope', 'slf-cat', 'slf-ath', 'slf-slope', 'fr-slopes', 'no-varsom-runout', 'jp-slope', 'ch-protect-forest', 'ch-permafrost', 'ch-glaciers'],
  terrainDetail: ['topo-contours', 'ch-forest-height', 'ch-forest', 'fr-lidar-canopy', 'fr-lidar-mnt', 'fr-lidar-mns', 'at-tirol-lidar'],
  hiking: ['ch-hiking', 'ch-hiking-closures', 'ch-wanderland', 'wmt-hiking', 'ch-huntingban'],
  cycling: ['ch-veloland', 'ch-mtbland', 'wmt-cycling', 'wmt-mtb'],
  global: ['no-trails', 'us-trails'],
  paragliding: ['ch-glider', 'ch-obstacles', 'ch-icao', 'kk7-skyways', 'kk7-thermals'],
  geology: ['ch-geology', 'global-geology'],
  weather: ['ch-radar'],
};
const SAC_NOTE = 'Lines from the SAC route portal, asked live from SAC (Switzerland and nearby, from zoom 10). The most complete and current set, with a link to each route\'s SAC page. Unofficial use: SAC has granted no licence for showing its data here, which is why it must be switched on under Settings.';
/** What each kind of SAC route is, and how it relates to the other sources of the same routes. */
const SAC_NOTES: Partial<Record<SacDiscipline, string>> = {
  ski_tour: `${SAC_NOTE} The same routes are largely also in "Ski routes Switzerland" (open data, a checked subset) and drawn on the "swisstopo ski routes" map layer: one of the three is usually enough.`,
  snowshoe_tour: `${SAC_NOTE} The same routes are also in "Snowshoe routes Switzerland" (open data) and on the "swisstopo snowshoe routes" map layer.`,
};
/** Clearer names in the menu where the catalog name alone would be mistaken for a line source. */
const OVERLAY_NAMES: Record<string, string> = { 'ch-skitouren': 'swisstopo ski routes (map picture)', 'ch-snowshoe': 'swisstopo snowshoe routes (map picture)' };
/** Notes for map overlays that show the same thing as a line source. */
const OVERLAY_NOTES: Record<string, string> = {
  'ch-skitouren': 'swisstopo\'s official ski route map, drawn as a picture: complete and with the route numbers, including some routes the line sources lack. A picture: the lines cannot be filtered and the planner does not follow them. Click a route for its details and elevation profile, which can then start a tour.',
  'ch-snowshoe': 'swisstopo\'s official snowshoe route map, drawn as a picture. Same routes as the "Snowshoe routes Switzerland" lines, which can be filtered and followed by the planner.',
};
/** SAC route kinds per section. */
const TOPIC_SAC: Record<string, SacDiscipline[]> = {
  ski: ['ski_tour', 'snowshoe_tour'],
  hiking: ['mountain_hiking', 'alpine_tour', 'via_ferrata', 'climbing'],
};

function paramControl(def: LayerDef, value: string | undefined, onchange: (value: string) => void): HTMLElement | null {
  if (!def.param) return null;
  const current = value ?? defaultParam(def)!;
  if (def.param.kind === 'date') {
    return h('input', {
      type: 'date',
      value: current,
      max: new Date().toISOString().slice(0, 10),
      onchange: (e: Event) => (e.target as HTMLInputElement).value && onchange((e.target as HTMLInputElement).value),
    });
  }
  const select = h('select', { onchange: (e: Event) => onchange((e.target as HTMLSelectElement).value) });
  for (const option of def.param.options) select.append(h('option', { value: option.value, selected: option.value === current }, option.label));
  return select;
}

interface FilterItem {
  el: HTMLElement;
  sectionId: string;
  searchText: string;
  themes?: readonly MenuTheme[];
  coverage?: BBox;
  isActive: () => boolean;
  /** Whether the item is offered at all (default: yes). An item that is switched on stays listed either way. */
  available?: () => boolean;
}

/** Ready colours for imported layers: distinct on maps and on aerial pictures. */
const CUSTOM_COLOURS = ['#e11d48', '#ea580c', '#eab308', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#111827', '#ffffff'];

/** A layer's name with its country's flag before it (national maps), and 🔑 after it when it needs the user's own key. */
function flagged(def: LayerDef, name = def.name): string {
  const flag = flagOf(countryOf(def));
  return `${flag ? `${flag} ` : ''}${name}${def.needsKey ? ' 🔑' : ''}`;
}

const CORE_SECTIONS = new Set(['base', 'terrain', 'weather', 'custom', 'settings']);
const ROUTE_SUBSECTIONS = new Set(['ski', 'hiking', 'cycling', 'global']);
const SECTION_THEMES: Partial<Record<string, MenuTheme>> = {
  snow: 'ski',
  ski: 'ski',
  hiking: 'hiking',
  cycling: 'cycling',
  paragliding: 'paragliding',
  geology: 'geology',
};

export class Panel {
  private legends = new Map<string, Legend>();
  private legendBox = h('div', { class: 'panel-legends-slot' });
  readonly tracksContainer = h('div', { class: 'panel-tracks-slot' });
  private overlayRows = new Map<string, { extra: HTMLElement; checkbox: HTMLInputElement }[]>();
  private sections = new Map<string, HTMLDetailsElement>();
  private baseParamBox = h('div', { class: 'row-extra' });
  private baseInfoSlot = h('span', {});
  private baseSelect!: HTMLSelectElement;
  private slfBox = h('div');
  private guruSlot = h('div', { class: 'guru-slot' });
  private filterItems: FilterItem[] = [];
  private searchQuery = '';
  private activeThemes = new Set<MenuTheme>();
  private lastThemesKey = '';
  /** The theme buttons pressed changed (by hand or by a preset). */
  onThemesChange: (themes: MenuTheme[]) => void = () => {};
  /** Where each menu item sits in its section, so it can go back there from "Other regions". */
  private itemHomes = new WeakMap<HTMLElement, Comment>();
  /** Each section's collapsed "Other regions" group: items for places outside the view. */
  private elsewhereBoxes = new Map<string, { details: HTMLDetailsElement; count: HTMLElement; body: HTMLElement }>();
  private savedOpenState: Map<string, boolean> | null = null;
  private resetFilterBtn!: HTMLButtonElement;
  private noResultsEl = h('div', { class: 'muted menu-no-results', hidden: true }, 'No layers match your filter.');
  private filterTimer: number | null = null;
  private sacBoxes = new Map<SacDiscipline, HTMLInputElement>();
  private sacExpands = new Map<SacDiscipline, RouteOptionsUi>();
  private sacParts: { body: HTMLElement; ids: SacDiscipline[] }[] = [];
  private reliefScale = 1;
  /** Set by the app: switches the peak labels. */
  onPeaks: (on: boolean) => void = () => {};
  /** Set by the app: switches the weather forecast on the map. */
  onWeather: (on: boolean) => void = () => {};
  onWebcams: (on: boolean) => void = () => {};
  onAirspace: (on: boolean) => void = () => {};
  onParaglidingSites: (on: boolean) => void = () => {};
  onTransit: (on: boolean) => void = () => {};
  onEaws: (on: boolean) => void = () => {};
  onFieldObs: (on: boolean) => void = () => {};
  onAlpineStations: (on: boolean) => void = () => {};
  onSkitour: (on: boolean, days: number, steepOnly: boolean) => void = () => {};
  /** Switches the Skitour.fr reports on with these settings (from a link). */
  showSkitour: (days: number, steepOnly: boolean) => void = () => {};
  hideSkitour: () => void = () => {};
  /** Skitour.fr outings (French Alps and Pyrenees): on, and switching them with the panel's own settings. */
  skitourOn: () => boolean = () => false;
  setSkitour: (on: boolean) => void = () => {};
  fieldObsBox = h('input', { type: 'checkbox', onchange: () => this.onFieldObs(this.fieldObsBox.checked) });
  alpineStationsBox = h('input', { type: 'checkbox', onchange: () => this.onAlpineStations(this.alpineStationsBox.checked) });
  onNzDoc: (on: boolean) => void = () => {};
  onC2cOutings: (on: boolean) => void = () => {};
  onMeteoVar: (v: MeteoVar | null) => void = () => {};
  onMeteoModel: (m: MeteoModel) => void = () => {};
  onMeteoHour: (h: number) => void = () => {};
  onMeteoOpacity: (o: number) => void = () => {};
  onCloudSlice: (on: boolean) => void = () => {};
  private meteoVarSelect!: HTMLSelectElement;
  private meteoExtraBox!: HTMLElement;
  private cloudSliceBtn!: HTMLButtonElement;
  onRadarToggle: (on: boolean) => void = () => {};
  onRadarFrame: (index: number) => void = () => {};
  onRadarPlay: (onState: (playing: boolean) => void) => void = () => {};
  onRadarOpacity: (o: number) => void = () => {};
  onOfflineDownload: (onProgress: (text: string) => void) => Promise<void> = async () => {};
  onOfflineClear: () => Promise<void> = async () => {};
  readonly airspaceBox = h('input', { type: 'checkbox', onchange: () => this.onAirspace(this.airspaceBox.checked) });
  readonly pgSitesBox = h('input', { type: 'checkbox', onchange: () => this.onParaglidingSites(this.pgSitesBox.checked) });
  readonly transitBox = h('input', { type: 'checkbox', onchange: () => this.onTransit(this.transitBox.checked) });
  readonly eawsBox = h('input', { type: 'checkbox', onchange: () => this.onEaws(this.eawsBox.checked) });
  readonly nzDocBox = h('input', { type: 'checkbox', onchange: () => this.onNzDoc(this.nzDocBox.checked) });
  readonly c2cOutingsBox = h('input', { type: 'checkbox', onchange: () => this.onC2cOutings(this.c2cOutingsBox.checked) });
  readonly radarBox = h('input', { type: 'checkbox' });
  private radarSlider!: HTMLInputElement;
  private radarLabel = h('span', { class: 'muted' }, '…');
  private radarPlayBtn!: HTMLButtonElement;
  private radarExtra!: HTMLElement;

  syncRadar(frames: { time: number; forecast: boolean }[], index: number): void {
    if (!this.radarSlider || !frames.length) return;
    this.radarSlider.max = String(frames.length - 1);
    this.radarSlider.value = String(index);
    const f = frames[index];
    const hhmm = new Date(f.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    this.radarLabel.textContent = f.forecast ? `${hhmm} (nowcast)` : hhmm;
  }
  /** An API key was entered or removed under Settings. */
  onKey: (provider: KeyProvider) => void = () => {};
  webcamBox = h('input', { type: 'checkbox', onchange: () => this.onWebcams(this.webcamBox.checked) });
  weatherBox = h('input', { type: 'checkbox', onchange: () => this.onWeather(this.weatherBox.checked) });
  /** Adds a tool's own block to a section of the panel (by topic; unknown topics go above Settings). */
  addTo(topic: string, block: HTMLElement): void {
    const body = this.sections.get(topic)?.querySelector(':scope > .section-body');
    if (body) {
      body.append(block);
      if (topic === 'snow') {
        this.registerItem({
          el: block,
          sectionId: 'snow',
          searchText: `avalanche terrain check slope aspect exposure ski touring ${block.textContent ?? ''}`,
          themes: ['ski', 'mountaineering'],
          isActive: () => false,
        });
        this.applyFilters();
      } else if (topic === 'geology') {
        this.registerItem({
          el: block,
          sectionId: 'geology',
          searchText: `geology cross-section profile atlas rock switzerland ch ${block.textContent ?? ''}`,
          themes: ['geology'],
          coverage: REGION.CH,
          isActive: () => Boolean(block.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked),
        });
        this.applyFilters();
        this.countActive();
      }
    } else {
      this.settingsSection?.before(block);
    }
  }

  /** Opens a section (and any parent section wrapping it) and brings it into view. */
  openSection(topic: string): void {
    const target = this.sections.get(topic);
    if (!target) return;
    target.open = true;
    for (let parent = target.parentElement?.closest('details'); parent; parent = parent.parentElement?.closest('details')) {
      (parent as HTMLDetailsElement).open = true;
    }
    target.scrollIntoView({ block: 'nearest' });
  }

  /** Adds, updates or removes a layer's entry in the unified legend window below the menu. */
  setLegend(key: string, legend: Legend | null): void {
    if (legend) this.legends.set(key, legend);
    else this.legends.delete(key);
    this.renderLegends();
  }

  onPlan: () => void = () => {};
  onImport: () => void = () => {};
  onGeologyByAge: (on: boolean) => void = () => {};
  geologyByAge = false;
  onEstSnowChange: (patch: Partial<EstimatedSnowState>, opts?: { refreshLive?: boolean }) => void = () => {};
  onEstSnowRefresh: () => void = () => {};
  onSnowgridChange: (product: SnowgridProduct | '', date: string, opacity: number) => void = () => {};
  onSnowgridOpacity: (opacity: number) => void = () => {};
  private estSnowUi!: EstimatedSnowUi;
  private estSnowState: EstimatedSnowState = { ...DEFAULT_SNOW_STATE };
  private snowgridProduct: SnowgridProduct | '' = '';
  private snowgridDate = '';
  private snowgridOpacity = 0.72;
  private snowgridButtons!: HTMLElement;
  private snowgridExtra!: HTMLElement;
  private snowgridDateInput!: HTMLInputElement;
  private snowgridOpacitySlider!: HTMLInputElement;

  syncEstSnow(state: EstimatedSnowState, liveSummary: string, liveBusy: boolean): void {
    this.estSnowState = { ...state };
    this.estSnowUi?.sync(state, liveSummary, liveBusy);
    this.countActive();
    this.applyFilters();
  }

  syncSnowgrid(product: SnowgridProduct | '', date: string, opacity: number): void {
    this.snowgridProduct = product;
    this.snowgridDate = date;
    this.snowgridOpacity = opacity;
    if (this.snowgridButtons) {
      for (const btn of this.snowgridButtons.children) {
        btn.classList.toggle('on', (btn as HTMLElement).dataset.key === product);
      }
    }
    if (this.snowgridExtra) this.snowgridExtra.hidden = !product;
    if (this.snowgridDateInput) this.snowgridDateInput.value = date;
    if (this.snowgridOpacitySlider) this.snowgridOpacitySlider.value = String(opacity);
    this.countActive();
    this.applyFilters();
  }

  constructor(
    private root: HTMLElement,
    private map: maplibregl.Map,
    private layers: LayerManager,
    private slf: SlfLayers,
    private guru: Skitourenguru,
    private sac: SacRoutes,
    /** Stored route collections, each with a switch and a filter in the menu. */
    private routes: RouteSpec[],
    readonly slfState: SlfState,
    readonly terrain: TerrainState,
    private onStateChange: () => void,
  ) {
    const onLegend = (key: string, legend: Legend | null) => this.setLegend(key, legend);
    slf.onLegend = onLegend;
    guru.onLegend = onLegend;
    sac.onLegend = onLegend;
    this.build();
  }

  private build(): void {
    const toggle = h('button', { class: 'panel-toggle', title: 'Show / hide layers', onclick: () => this.setCollapsed(!this.root.classList.contains('collapsed')) }, '☰');
    const homeTitle = 'Home: the map for the season (ski touring in winter, mountaineering in summer) over your country';
    const home = this.holdToHome(h('button', { class: 'panel-toggle panel-home', title: homeTitle, 'aria-label': 'Home (hold)' }, '⌂'));
    const top = h('div', { class: 'panel-top' }, toggle, home);
    // On a phone the panel is a sheet from the bottom; this bar folds and unfolds it.
    const handle = h(
      'div',
      { class: 'sheet-handle', role: 'button', tabindex: '0', 'aria-label': 'Layers: tap to open or fold, drag to resize' },
      h('i', { class: 'sheet-grabber', 'aria-hidden': 'true' }),
      h('span', { class: 'sheet-burger', 'aria-hidden': 'true' }, '☰'),
      h('i', { class: 'sheet-divider', 'aria-hidden': 'true' }),
      this.sheetHome(homeTitle),
      this.sheetTitle,
      this.sheetExtra,
    );
    // Buttons in the bar's free space act on their own: no fold, no drag.
    for (const type of ['pointerdown', 'pointerup', 'click', 'keydown'] as const) this.sheetExtra.addEventListener(type, (event) => event.stopPropagation());
    const body = h(
      'div',
      { class: 'panel-body' },
      h('h1', {}, '3D Terrain Viewer'),
      this.buildFilterBar(),
      this.buildPresets(),
      this.noResultsEl,
      this.buildBase(),
      this.buildTerrain(),
      this.buildWeather(),
      this.buildSnow(),
      this.buildReports(),
      this.buildRoutes(),
      this.buildPois(),
      this.buildParagliding(),
      this.buildGeology(),
      this.buildCustomLayers(),
      this.buildMore(),
      this.buildSettings(),
    );
    this.sac.onHint = (hint) => status.hint('sac', hint);
    this.renderSac();
    this.renderGuru();
    this.syncSlf();
    this.legendBox.hidden = true;
    const footer = h('div', { class: 'panel-footer' }, this.tracksContainer, this.legendBox);
    const card = h('div', { class: 'panel-card' }, body, footer);
    this.root.append(top, handle, card);
    this.enableSheet(handle, body);
    // Each section's header shows how many things are switched on inside it.
    body.addEventListener('change', () => window.setTimeout(() => { this.countActive(); this.applyFilters(); }, 0));
    body.addEventListener('click', () => window.setTimeout(() => this.countActive(), 0));
    this.countActive();
    this.applyFilters();
    this.syncBaseOptions();
    this.map.on('moveend', () => {
      if (this.filterTimer !== null) window.clearTimeout(this.filterTimer);
      this.filterTimer = window.setTimeout(() => {
        this.filterTimer = null;
        this.applyFilters();
        this.syncBaseOptions();
      }, 250);
    });
    // On a phone the map comes first: the layer panel opens on demand.
    // (On a wide screen it stays the way it was left.)
    if (isPhone() || Panel.storedLayout().collapsed) this.root.classList.add('collapsed');
    else sheetOpened('panel');
    // Turned or resized across the phone width: the phone starts folded, a wide screen as it was left.
    let phone = isPhone();
    onViewportModeChange(() => {
      if (phone === isPhone()) return;
      phone = isPhone();
      this.setCollapsed(phone || Boolean(Panel.storedLayout().collapsed), false);
    });
  }

  // ── Search, theme pills & viewport region filter ──

  private registerItem(item: FilterItem): HTMLElement {
    this.filterItems.push(item);
    const primary = item.themes?.[0];
    if (primary) {
      item.el.classList.add('themed-item');
      item.el.style.setProperty('--item-theme', THEME_COLOURS[primary]);
    }
    return item.el;
  }

  private buildFilterBar(): HTMLElement {
    const searchInput = h('input', {
      type: 'search',
      class: 'menu-search-input',
      placeholder: 'Search layers (ski, slope, rock, wind…)',
      'aria-label': 'Search layers',
      oninput: () => {
        this.searchQuery = searchInput.value;
        clearBtn.hidden = !this.searchQuery;
        this.applyFilters();
      },
    });
    const clearBtn = h(
      'button',
      {
        type: 'button',
        class: 'menu-search-clear',
        title: 'Clear search',
        hidden: true,
        onclick: () => {
          searchInput.value = '';
          this.searchQuery = '';
          clearBtn.hidden = true;
          this.applyFilters();
          searchInput.focus();
        },
      },
      '×',
    );
    const searchRow = h('div', { class: 'menu-search' }, searchInput, clearBtn);

    const pills = MENU_THEMES.map((t) => {
      const btn = h(
        'button',
        {
          type: 'button',
          class: 'theme-pill',
          'aria-label': t.label,
          'aria-pressed': 'false',
          title: `${t.label}: show its layers in the menu and switch on its routes (combine several)`,
          onclick: () => {
            if (this.activeThemes.has(t.id)) this.activeThemes.delete(t.id);
            else this.activeThemes.add(t.id);
            const on = this.activeThemes.has(t.id);
            btn.classList.toggle('on', on);
            btn.setAttribute('aria-pressed', String(on));
            this.applyFilters();
            void this.themePressed(t.id, on);
          },
        },
        t.icon,
      );
      btn.style.setProperty('--theme-color', t.colour);
      this.themePills.set(t.id, btn);
      return btn;
    });
    const themeStrip = h('div', { class: 'theme-pills', role: 'group', 'aria-label': 'Filter by theme' }, ...pills);

    const regionRow = h(
      'div',
      { class: 'region-bar' },
      (this.resetFilterBtn = h(
        'button',
        {
          type: 'button',
          class: 'filter-reset-btn',
          title: 'Reset search and themes',
          hidden: true,
          onclick: () => {
            searchInput.value = '';
            this.searchQuery = '';
            clearBtn.hidden = true;
            const wereOn = [...this.activeThemes];
            this.activeThemes.clear();
            if (this.themePreset) void this.clearThemePreset();
            else for (const theme of wereOn) void this.setThemeRoutes(theme, false);
            for (const p of pills) {
              p.classList.remove('on');
              p.setAttribute('aria-pressed', 'false');
            }
            this.applyFilters();
            this.syncBaseOptions();
          },
        },
        '↺ Reset',
      )),
    );

    return h('div', { class: 'menu-filter-bar' }, searchRow, themeStrip, regionRow);
  }

  private applyFilters(): void {
    const themesKey = [...this.activeThemes].sort().join(',');
    if (themesKey !== this.lastThemesKey) {
      this.lastThemesKey = themesKey;
      this.onThemesChange([...this.activeThemes]);
    }
    const query = this.searchQuery.trim();
    const isSearching = query.length > 0;
    const hasThemes = this.activeThemes.size > 0;

    let view = null;
    try {
      view = groundBounds(this.map, 120);
    } catch {
      view = null;
    }

    // Save section open/closed state when entering search, restore when clearing search.
    if (isSearching && !this.savedOpenState) {
      this.savedOpenState = new Map();
      for (const [id, el] of this.sections) this.savedOpenState.set(id, el.open);
    } else if (!isSearching && this.savedOpenState) {
      for (const [id, wasOpen] of this.savedOpenState) {
        const el = this.sections.get(id);
        if (el) el.open = wasOpen;
      }
      this.savedOpenState = null;
    }

    const visibleInSection = new Map<string, number>();
    const elsewhere = new Map<string, HTMLElement[]>();
    let totalVisible = 0;

    for (const item of this.filterItems) {
      if (item.el.childElementCount === 0) {
        item.el.hidden = true;
        continue;
      }
      const active = item.isActive();
      const queryOk = !isSearching || matchesQuery(query, item.searchText, item.themes);
      const themeOk = !hasThemes || item.themes === undefined || matchesThemes(item.themes, this.activeThemes) || active;
      // Outside the view (and off): not hidden, but moved into the section's collapsed "Other regions".
      const inView = isSearching || active || intersectsViewport(item.coverage, view);
      const show = queryOk && themeOk && (active || (item.available?.() ?? true));
      item.el.hidden = !show;
      this.placeItem(item.el, inView);
      if (!inView) {
        if (show) elsewhere.set(item.sectionId, [...(elsewhere.get(item.sectionId) ?? []), item.el]);
        continue;
      }

      if (show) {
        totalVisible++;
        visibleInSection.set(item.sectionId, (visibleInSection.get(item.sectionId) ?? 0) + 1);
      }
    }
    this.fillElsewhere(elsewhere);

    // Show/hide each section based on visible items (and core status).
    for (const [id, el] of this.sections) {
      if (id === 'routes') continue; // handled after its children
      const count = (visibleInSection.get(id) ?? 0) + (elsewhere.get(id)?.length ?? 0);
      const isCore = CORE_SECTIONS.has(id);
      let showSection: boolean;
      if (isSearching) {
        showSection = count > 0;
        if (showSection) el.open = true;
      } else if (hasThemes) {
        showSection = isCore || count > 0;
      } else {
        showSection = isCore || count > 0;
      }
      el.hidden = !showSection;

      // Hide .group-title headers whose following siblings are all hidden.
      const body = el.querySelector(':scope > .section-body');
      if (body) this.syncGroupTitles(body);
    }

    // Handle parent 'routes' section based on its sub-sections.
    const routesEl = this.sections.get('routes');
    if (routesEl) {
      let anyRouteSubVisible = false;
      for (const subId of ROUTE_SUBSECTIONS) {
        const subEl = this.sections.get(subId);
        if (subEl && !subEl.hidden) anyRouteSubVisible = true;
      }
      routesEl.hidden = !anyRouteSubVisible;
      if (isSearching && anyRouteSubVisible) routesEl.open = true;
    }

    // Reset button & no-results message.
    if (this.resetFilterBtn) this.resetFilterBtn.hidden = !(isSearching || hasThemes);
    this.noResultsEl.hidden = !(isSearching && totalVisible === 0);
  }

  /** Puts a menu item back in its place in its section, or takes it out (to "Other regions"). */
  private placeItem(el: HTMLElement, inView: boolean): void {
    let home = this.itemHomes.get(el);
    if (!home) {
      if (!el.parentNode) return;
      home = document.createComment('menu item');
      el.before(home);
      this.itemHomes.set(el, home);
    }
    if (inView && home.nextSibling !== el) home.after(el);
  }

  /** Fills each section's collapsed "Other regions" group (made on first use, kept last in the section). */
  private fillElsewhere(items: Map<string, HTMLElement[]>): void {
    for (const [id, section] of this.sections) {
      const list = items.get(id) ?? [];
      let box = this.elsewhereBoxes.get(id);
      if (!box && !list.length) continue;
      const sectionBody = section.querySelector<HTMLElement>(':scope > .section-body');
      if (!sectionBody) continue;
      if (!box) {
        const count = h('span', { class: 'muted' });
        const body = h('div', { class: 'elsewhere-body' });
        const details = h('details', { class: 'elsewhere' }, h('summary', { title: 'Layers for places outside the current map view' }, 'Other regions ', count), body) as HTMLDetailsElement;
        box = { details, count, body };
        this.elsewhereBoxes.set(id, box);
      }
      if (sectionBody.lastElementChild !== box.details) sectionBody.append(box.details);
      box.body.replaceChildren(...list);
      box.count.textContent = `(${list.length})`;
      box.details.hidden = list.length === 0;
    }
  }

  /** Hides any `.group-title` inside a section body that has no visible non-title sibling before the next `.group-title`. */
  private syncGroupTitles(body: Element): void {
    const children = [...body.children] as HTMLElement[];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!child.classList.contains('group-title')) continue;
      let hasVisible = false;
      for (let j = i + 1; j < children.length; j++) {
        const next = children[j];
        if (next.classList.contains('group-title')) break;
        if (!next.hidden && next.childElementCount > 0) {
          hasVisible = true;
          break;
        }
        if (!next.hidden && !next.classList.contains('muted') && next.tagName !== 'DIV') {
          hasVisible = true;
          break;
        }
      }
      child.hidden = !hasVisible;
    }
  }

  // ── Weather ──

  syncMeteoVar(v: MeteoVar | null): void {
    if (!this.meteoVarSelect) return;
    this.meteoVarSelect.value = v ?? '';
    this.meteoExtraBox.hidden = !v;
    this.cloudSliceBtn.hidden = v !== 'cloud_cover';
  }

  syncCloudSlice(on: boolean): void {
    if (!this.cloudSliceBtn) return;
    this.cloudSliceBtn.classList.toggle('on', on);
    this.cloudSliceBtn.textContent = on ? '✂ Hide slice' : '✂ Slice';
  }

  private buildWeather(): HTMLElement {
    const varSelect = h(
      'select',
      {
        class: 'wide counted',
        title: 'Meteo map layer',
        onchange: () => {
          const v = (varSelect.value || null) as MeteoVar | null;
          meteoExtra.hidden = !v;
          cloudSliceBtn.hidden = v !== 'cloud_cover';
          this.onMeteoVar(v);
        },
      },
      h('option', { value: '' }, 'Meteo map: off'),
      ...(Object.entries(METEO_VARS) as [MeteoVar, { name: string }][]).map(([id, spec]) => h('option', { value: id }, `Meteo map: ${spec.name}`)),
    );
    const modelSelect = h(
      'select',
      {
        class: 'wide',
        title: 'Forecast model',
        onchange: () => this.onMeteoModel(modelSelect.value as MeteoModel),
      },
      ...(Object.entries(METEO_MODELS) as [MeteoModel, { name: string }][]).map(([id, spec]) => h('option', { value: id }, `Model: ${spec.name}`)),
    );
    const hourLabel = h('span', { class: 'muted' }, 'Now');
    const hourSlider = slider(
      0,
      0,
      72,
      1,
      (v) => {
        hourLabel.textContent = v === 0 ? 'Now' : `+${v} h`;
        this.onMeteoHour(v);
      },
      'Forecast hour offset (0 to +72 h)',
    );
    const opacitySlider = slider(0.58, 0.15, 0.95, 0.05, (v) => this.onMeteoOpacity(v), 'Meteo overlay opacity');
    const cloudSliceBtn = h(
      'button',
      {
        type: 'button',
        class: 'wide cloud-slice-toggle',
        hidden: true,
        title: 'Vertical cloud cross-section',
        onclick: () => {
          const next = !cloudSliceBtn.classList.contains('on');
          this.syncCloudSlice(next);
          this.onCloudSlice(next);
        },
      },
      '✂ Slice',
    );
    const meteoExtra = h(
      'div',
      { class: 'row-extra', hidden: true },
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Hour'), hourSlider, hourLabel),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Opacity'), opacitySlider),
      cloudSliceBtn,
    );
    this.meteoVarSelect = varSelect;
    this.meteoExtraBox = meteoExtra;
    this.cloudSliceBtn = cloudSliceBtn;
    this.radarSlider = slider(0, 0, 12, 1, (v) => this.onRadarFrame(v), 'Radar time (past 2 h + nowcast)');
    this.radarPlayBtn = h(
      'button',
      {
        type: 'button',
        class: 'icon-btn',
        title: 'Play / pause radar loop',
        onclick: () => this.onRadarPlay((playing) => (this.radarPlayBtn.textContent = playing ? '⏸' : '▶')),
      },
      '▶',
    );
    const radarOpacity = slider(0.7, 0.15, 1, 0.05, (v) => this.onRadarOpacity(v), 'Radar opacity');
    this.radarExtra = h(
      'div',
      { class: 'row-extra', hidden: true },
      h('div', { class: 'row' }, this.radarPlayBtn, this.radarSlider, this.radarLabel),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Opacity'), radarOpacity),
    );
    this.radarBox.onchange = () => {
      this.radarExtra.hidden = !this.radarBox.checked;
      if (!this.radarBox.checked) this.radarPlayBtn.textContent = '▶';
      this.onRadarToggle(this.radarBox.checked);
    };
    return this.topic(
      'weather',
      '🌤️ Weather & webcams',
      false,
      this.registerItem({
        el: h(
          'label',
          { class: 'row' },
          this.weatherBox,
          layerIconEl('weather'),
          h('span', {}, 'Towns and summits in view'),
          info(
            'Lowest and highest temperature, weather and strongest wind (km/h, arrow shows where it blows to) for the day chosen at the top of the map. Model forecast from Open-Meteo; in and around Switzerland from the MeteoSwiss ICON model. Click any pill for the 72 h vertical cloud meteogram.',
            [{ label: 'Open-Meteo', href: 'https://open-meteo.com' }, { label: 'MeteoSwiss', href: 'https://www.meteoswiss.admin.ch' }],
          ),
        ),
        sectionId: 'weather',
        searchText: 'weather forecast towns summits temperature wind clouds meteogram open-meteo meteoswiss',
        isActive: () => this.weatherBox.checked,
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.radarBox,
            layerIconEl('radar'),
            h('span', {}, 'Radar'),
            info('Precipitation radar from RainViewer (global): Doppler composite of the past ~2 hours plus a short nowcast where available, with timeline scrubber and play loop.', [
              { label: 'RainViewer', href: 'https://www.rainviewer.com' },
            ]),
          ),
          this.radarExtra,
        ),
        sectionId: 'weather',
        searchText: 'precipitation rain snow radar rainviewer weather doppler global',
        isActive: () => this.radarBox.checked,
      }),
      ...this.overlayRowsFor('weather'),
      h(
        'div',
        { class: 'group-title' },
        'Meteo map ',
        info('Windy-style gridded forecast (Open-Meteo) draped on the 3D terrain. The model is also used for route weather colouring in the planner. With cloud cover, "✂ Slice" places a vertical slice plane through the 3D clouds with a 2D altitude cross-section.', [
          { label: 'Open-Meteo', href: 'https://open-meteo.com' },
        ]),
      ),
      this.registerItem({
        el: h('div', { class: 'meteo-block' }, varSelect, modelSelect, meteoExtra),
        sectionId: 'weather',
        searchText: 'meteo map windy wind gusts temperature freezing level snow depth cloud cover rain weather forecast 3d slice',
        isActive: () => Boolean(varSelect.value),
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.webcamBox,
            layerIconEl('webcam'),
            h('span', {}, 'Webcams'),
            info(
              'Camera icons where a webcam is known; click one for a link to it. Without setup they come from OpenStreetMap (a stored copy for Switzerland and around; link only). With your own free Windy Webcams API key (Settings) they come from Windy, with a preview picture.',
              [{ label: 'Windy Webcams API', href: 'https://api.windy.com' }, { label: 'OpenStreetMap', href: 'https://www.openstreetmap.org' }],
            ),
          ),
        ),
        sectionId: 'weather',
        searchText: 'webcams cameras live view snow conditions weather windy',
        isActive: () => this.webcamBox.checked,
      }),
    );
  }

  // ── Topic sections & tri-state parent mute/restore toggles ──

  private sectionToggles = new Map<string, HTMLInputElement>();
  private mutedMemory = new Map<
    string,
    { boxes: HTMLInputElement[]; customIds: string[]; segments: { group: HTMLElement; key: string }[]; selects: { el: HTMLSelectElement; value: string }[] }
  >();

  private openState: Record<string, boolean> = Panel.storedLayout().open ?? {};

  private static storedLayout(): { open?: Record<string, boolean>; collapsed?: boolean; snap?: Snap } {
    const stored = readJson<{ open?: Record<string, boolean>; collapsed?: boolean; snap?: Snap }>(KEYS.panel, {});
    return typeof stored === 'object' ? stored : {};
  }

  private storeLayout(): void {
    // A phone's folded sheet is not the wide screen's closed panel: there only the sheet height is kept.
    const collapsed = isPhone() ? Panel.storedLayout().collapsed : this.root.classList.contains('collapsed');
    writeJson(KEYS.panel, { open: this.openState, collapsed, snap: this.snap }); // else kept for this visit
  }

  private sheetTitle = h('span', { class: 'sheet-title' }, 'Layers');
  /** Home (the season's map over the user's country): set by the app. */
  onHome: () => void = () => {};

  /** The home button in the phone sheet's bar: it acts on its own, without folding or dragging the sheet. */
  private sheetHome(title: string): HTMLElement {
    const button = this.holdToHome(h('button', { type: 'button', class: 'sheet-home', title, 'aria-label': 'Home (hold)' }, '⌂'));
    for (const type of ['pointerdown', 'pointerup', 'click', 'keydown'] as const) button.addEventListener(type, (event) => event.stopPropagation());
    return button;
  }

  /**
   * Home acts on a long press only (it replaces the layers): the button fills while held and goes
   * at 0.6 s; a plain tap only says so. Enter or Space held on the keyboard counts too.
   */
  private holdToHome(button: HTMLButtonElement): HTMLButtonElement {
    const HOLD = 600;
    let timer: number | undefined;
    let fired = false;
    const start = () => {
      clearTimeout(timer);
      fired = false;
      button.classList.add('holding');
      timer = window.setTimeout(() => {
        fired = true;
        button.classList.remove('holding');
        navigator.vibrate?.(20);
        this.onHome();
      }, HOLD);
    };
    const stop = () => {
      clearTimeout(timer);
      button.classList.remove('holding');
    };
    button.addEventListener('pointerdown', (event) => {
      if (event.button > 0) return;
      start();
    });
    // lostpointercapture: the sheet's bar took the finger over for a drag.
    for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'lostpointercapture'] as const) button.addEventListener(type, stop);
    button.addEventListener('contextmenu', (event) => event.preventDefault());
    button.addEventListener('click', (event) => {
      if (event.defaultPrevented) return; // the end of a drag of the sheet, not a press
      if (!fired) toast('Hold ⌂ to go home: the map for the season over your country.', 'info');
      fired = false;
    });
    button.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
        event.preventDefault();
        start();
      }
    });
    button.addEventListener('keyup', (event) => {
      if (event.key === 'Enter' || event.key === ' ') stop();
    });
    return button;
  }

  /** The free space at the right of the phone sheet's bar, for quick switches (the app fills it). */
  readonly sheetExtra = h('span', { class: 'sheet-extra' });
  private snap: Snap = Panel.storedLayout().snap === 'full' ? 'full' : 'half';

  private setCollapsed(collapsed: boolean, store = true): void {
    this.root.classList.toggle('collapsed', collapsed);
    this.root.dataset.snap = this.snap;
    if (store) this.storeLayout();
    if (collapsed) sheetClosed('panel');
    else sheetOpened('panel');
  }

  /** The phone sheet: tap the bar to fold or unfold, drag it to a height (folded, half, nearly full). */
  private enableSheet(handle: HTMLElement, body: HTMLElement): void {
    registerSheet('panel', { close: () => this.setCollapsed(true) });
    this.root.dataset.snap = this.snap;
    body.style.overscrollBehavior = 'contain';
    const publish = () => document.documentElement.style.setProperty('--sheet-height', `${isPhone() ? this.root.offsetHeight : 0}px`);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(publish).observe(this.root);
    onViewportModeChange(publish);
    publish();

    // A drag may start anywhere on the bar, buttons included (they are most of it): it is only taken
    // over as a drag once the finger has moved up or down; a plain tap on a button stays that button's.
    // A tap on the bar itself (☰, the grabber, the free space) opens the sheet, or folds it.
    let drag: { id: number; y: number; height: number; moved: boolean; onControl: boolean } | null = null;
    /** The click that ends a drag begun on a button must not press it. */
    let swallowClick = false;
    handle.addEventListener(
      'pointerdown',
      (event) => {
        if (!isPhone() || event.button > 0) return;
        const target = event.target as Element;
        // Only the bar's own strip: the quick tools' settings open above it but sit inside it.
        const bar = handle.getBoundingClientRect();
        if (event.clientY < bar.top || event.clientY > bar.bottom || target.closest('.quick-layer-flyout')) return;
        const onControl = target !== handle && Boolean(target.closest('button, a, input, select, label, .sheet-extra'));
        drag = { id: event.pointerId, y: event.clientY, height: this.root.offsetHeight, moved: false, onControl };
        swallowClick = false;
        if (!onControl) handle.setPointerCapture(event.pointerId);
      },
      true,
    );
    handle.addEventListener(
      'pointermove',
      (event) => {
        if (!drag || event.pointerId !== drag.id) return;
        const dy = event.clientY - drag.y;
        if (!drag.moved && Math.abs(dy) < 8) return;
        if (!drag.moved) {
          drag.moved = true;
          // Taken from the button under the finger (its hold or press is cancelled).
          if (!handle.hasPointerCapture(event.pointerId)) handle.setPointerCapture(event.pointerId);
          swallowClick = drag.onControl;
        }
        this.root.classList.add('dragging');
        this.root.classList.remove('collapsed');
        const most = window.innerHeight * 0.9;
        this.root.style.height = `${Math.round(Math.min(most, Math.max(PEEK, drag.height - dy)))}px`;
      },
      true,
    );
    const end = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { moved, onControl } = drag;
      drag = null;
      this.root.classList.remove('dragging');
      if (!moved) {
        if (event.type === 'pointerup' && !onControl) this.setCollapsed(!this.root.classList.contains('collapsed'));
        return;
      }
      // The nearest of the three heights.
      const height = this.root.offsetHeight;
      this.root.style.height = '';
      const vh = window.innerHeight;
      const stops: [Snap | 'peek', number][] = [['peek', PEEK], ['half', vh * 0.45], ['full', vh * 0.9]];
      const [nearest] = stops.reduce((best, stop) => (Math.abs(stop[1] - height) < Math.abs(best[1] - height) ? stop : best));
      if (nearest !== 'peek') this.snap = nearest;
      this.setCollapsed(nearest === 'peek');
    };
    handle.addEventListener('pointerup', end, true);
    handle.addEventListener('pointercancel', end, true);
    handle.addEventListener(
      'click',
      (event) => {
        if (!swallowClick) return;
        swallowClick = false;
        event.stopPropagation();
        event.preventDefault();
      },
      true,
    );
    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      this.setCollapsed(!this.root.classList.contains('collapsed'));
    });
  }

  private topic(id: string, title: string, open: boolean, ...children: (Node | null)[]): HTMLDetailsElement {
    const made = section(title, this.openState[id] ?? open, ...children);
    this.sections.set(id, made);
    // Which sections are open is remembered for the next visit.
    made.addEventListener('toggle', () => {
      this.openState[id] = made.open;
      this.storeLayout();
    });
    const sectionTheme = SECTION_THEMES[id];
    if (sectionTheme) {
      made.classList.add('themed-section');
      made.style.setProperty('--section-theme', THEME_COLOURS[sectionTheme]);
    }
    const toggle = h('input', {
      type: 'checkbox',
      class: 'section-toggle',
      title: 'No active layers in this section',
      onclick: (event: Event) => event.stopPropagation(),
      onchange: () => this.toggleSection(id),
    });
    this.sectionToggles.set(id, toggle);
    made.querySelector(':scope > summary')?.prepend(toggle);
    return made;
  }

  private sectionControls(made: HTMLElement): {
    allBoxes: HTMLInputElement[];
    checkedBoxes: HTMLInputElement[];
    activeSegments: { group: HTMLElement; key: string }[];
    activeSelects: { el: HTMLSelectElement; value: string }[];
  } {
    const seenShared = new Set<string>();
    const allBoxes = [...made.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].filter((box) => {
      if (box.classList.contains('section-toggle') || box.closest('.check-manual, .sub-controls')) return false;
      const shared = box.dataset.shared;
      if (shared) {
        if (seenShared.has(shared)) return false;
        seenShared.add(shared);
      }
      return true;
    });
    const checkedBoxes = allBoxes.filter((box) => box.checked);
    const activeSegments = [...made.querySelectorAll<HTMLElement>('.segmented button.on:not([data-key=""])')].map((btn) => ({
      group: btn.closest('.segmented') as HTMLElement,
      key: btn.dataset.key ?? '',
    }));
    const activeSelects = [...made.querySelectorAll<HTMLSelectElement>('select.counted')]
      .filter((el) => el.value !== '')
      .map((el) => ({ el, value: el.value }));
    return { allBoxes, checkedBoxes, activeSegments, activeSelects };
  }

  private toggleSection(id: string): void {
    const made = this.sections.get(id);
    if (!made) return;
    const { checkedBoxes, activeSegments, activeSelects } = this.sectionControls(made);
    const activeCount = checkedBoxes.length + activeSegments.length + activeSelects.length;
    if (activeCount > 0) {
      const customIds = checkedBoxes.map((b) => b.dataset.customId).filter((cid): cid is string => Boolean(cid));
      const normalBoxes = checkedBoxes.filter((b) => !b.dataset.customId);
      this.mutedMemory.set(id, { boxes: normalBoxes, customIds, segments: activeSegments, selects: activeSelects });
      for (const cid of customIds) this.customLayersRef?.setEnabled(cid, false);
      for (const box of normalBoxes) {
        box.checked = false;
        box.dispatchEvent(new Event('change', { bubbles: true }));
      }
      for (const seg of activeSegments) {
        seg.group.querySelector<HTMLButtonElement>('button[data-key=""]')?.click();
      }
      for (const sel of activeSelects) {
        sel.el.value = '';
        sel.el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else {
      const mem = this.mutedMemory.get(id);
      if (mem) {
        this.mutedMemory.delete(id);
        for (const cid of mem.customIds) this.customLayersRef?.setEnabled(cid, true);
        for (const box of mem.boxes) {
          if (!box.isConnected) continue;
          box.checked = true;
          box.dispatchEvent(new Event('change', { bubbles: true }));
        }
        for (const seg of mem.segments) {
          seg.group.querySelector<HTMLButtonElement>(`button[data-key="${seg.key}"]`)?.click();
        }
        for (const sel of mem.selects) {
          if (!sel.el.isConnected) continue;
          sel.el.value = sel.value;
          sel.el.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    }
    this.countActive();
  }

  private overlayRowsFor(topic: string, sectionId = topic): HTMLElement[] {
    return TOPIC_OVERLAYS[topic].map((id) => byId.get(id)).filter((def): def is LayerDef => !!def).map((def) => this.overlayRow(def, sectionId));
  }

  /** How many switches are on in each section, shown beside its title, plus tri-state parent toggle sync. */
  countActive(): void {
    let total = 0;
    for (const [id, made] of this.sections) {
      const { allBoxes, checkedBoxes, activeSegments, activeSelects } = this.sectionControls(made);
      const on = checkedBoxes.length + activeSegments.length + activeSelects.length;
      if (made.parentElement?.classList.contains('panel-body')) total += on;
      if (on > 0) this.mutedMemory.delete(id);
      const mem = this.mutedMemory.get(id);
      const memCount = mem ? mem.boxes.length + mem.customIds.length + mem.segments.length + mem.selects.length : 0;

      const summary = made.querySelector(':scope > summary')!;
      if (on) {
        summary.setAttribute('data-on', String(on));
        summary.removeAttribute('data-paused');
      } else if (memCount > 0) {
        summary.removeAttribute('data-on');
        summary.setAttribute('data-paused', String(memCount));
      } else {
        summary.removeAttribute('data-on');
        summary.removeAttribute('data-paused');
      }

      const toggle = this.sectionToggles.get(id);
      if (toggle) {
        const allOn = on > 0 && allBoxes.length > 0 && checkedBoxes.length === allBoxes.length;
        toggle.checked = allOn;
        toggle.indeterminate = on > 0 && !allOn;
        toggle.disabled = on === 0 && memCount === 0;
        toggle.classList.toggle('has-memory', on === 0 && memCount > 0);
        toggle.title =
          on > 0
            ? `Hide ${on} active layer${on === 1 ? '' : 's'} in this section`
            : memCount > 0
              ? `Restore ${memCount} paused layer${memCount === 1 ? '' : 's'}`
              : 'No active layers in this section';
      }
    }
    this.sheetTitle.textContent = total ? `Layers · ${total} on` : 'Layers';
  }

  private buildRoutes(): HTMLElement {
    return this.topic('routes', '📍 Routes', false, this.buildSki(), this.buildHiking(), this.buildCycling(), this.buildGlobal());
  }

  private buildReports(): HTMLElement {
    const skBox = h('input', { type: 'checkbox' });
    const skDays = h('select', {}, ...REPORT_SPANS.map((s) => h('option', { value: String(s.days), selected: s.days === 14 }, s.name)));
    const skSteep = h('input', { type: 'checkbox' });
    const skExtra = h(
      'div',
      { class: 'row-extra report-options', hidden: true },
      h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Since'), skDays),
      h('label', { class: 'row', title: 'Toponeige 4.1 and steeper' }, skSteep, h('span', {}, 'Steep only')),
    );
    const applySkitour = () => {
      skExtra.hidden = !skBox.checked;
      this.setLegend('skitour', skBox.checked ? skitourLegend() : null);
      this.onSkitour(skBox.checked, Number(skDays.value), skSteep.checked);
      this.countActive();
    };
    this.showSkitour = (days, steepOnly) => {
      skBox.checked = true;
      if ([...skDays.options].some((option) => option.value === String(days))) skDays.value = String(days);
      skSteep.checked = steepOnly;
      applySkitour();
    };
    this.hideSkitour = () => {
      if (!skBox.checked) return;
      skBox.checked = false;
      applySkitour();
    };
    this.skitourOn = () => skBox.checked;
    this.setSkitour = (on) => {
      if (on) this.showSkitour(Number(skDays.value) || 14, skSteep.checked);
      else this.hideSkitour();
    };
    skBox.onchange = applySkitour;
    skDays.onchange = applySkitour;
    skSteep.onchange = applySkitour;

    return this.topic(
      'reports',
      '📝 Reports',
      false,
      this.registerItem({
        el: h('div', {}, ...this.reportRow()),
        sectionId: 'reports',
        searchText: 'condition reports gipfelbuch ski touring snow hiking climbing mountaineering recent outings alps',
        themes: ['ski', 'hiking', 'mountaineering'],
        coverage: REGION.ALPS,
        isActive: () => this.reportBoxes.some((b) => b.checked),
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            skBox,
            layerIconEl('fieldObs'),
            h('span', {}, 'Skitour.fr outings'),
            info(
              'Recent ski-touring & pente raide / steep lines (Toponeige 4.x–5.x) outings from Skitour.fr as rounded-square badges with skiability dots and direct links. "Steep only" keeps Toponeige 4.1 and steeper. Refreshed twice daily via GitHub Action.',
              [{ label: 'Skitour.fr', href: 'https://skitour.fr' }],
            ),
          ),
          skExtra,
        ),
        sectionId: 'reports',
        searchText: 'skitour.fr ski touring steep lines skiing pente raide toponeige outings reports snow france alps',
        themes: ['ski'],
        coverage: REGION.ALPS,
        isActive: () => skBox.checked,
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.c2cOutingsBox,
            layerIconEl('fieldObs'),
            h('span', {}, 'Camptocamp outings'),
            info('Live, recent community condition reports from api.camptocamp.org in the current viewport (FR/CH/IT/ES).', [{ label: 'Camptocamp.org', href: 'https://www.camptocamp.org' }]),
          ),
        ),
        sectionId: 'reports',
        searchText: 'camptocamp live outings condition reports ski touring mountaineering climbing alps fr ch it es',
        themes: ['ski', 'hiking', 'mountaineering'],
        coverage: REGION.ALPS,
        isActive: () => this.c2cOutingsBox.checked,
      }),
    );
  }

  private buildPois(): HTMLElement {
    return this.topic(
      'pois',
      '🏠 Huts & transit',
      false,
      this.registerItem({
        el: h('div', {}, ...this.hutRow()),
        sectionId: 'pois',
        searchText: 'huts shelters refuges accommodation sac cabane ski touring mountaineering hiking alps',
        themes: ['ski', 'hiking', 'mountaineering'],
        coverage: REGION.ALPS,
        isActive: () => this.hutBoxes.some((b) => b.checked),
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.transitBox,
            layerIconEl('transit'),
            h('span', {}, 'Transit stops'),
            info('Mountain public transport stops (SBB/PostAuto) near the map centre (from zoom 11) with live departures, SBB timetable links, and one-click route start.', [
              { label: 'SBB Timetable', href: 'https://www.sbb.ch' },
              { label: 'transport.opendata.ch', href: 'https://transport.opendata.ch' },
            ]),
          ),
        ),
        sectionId: 'pois',
        searchText: 'mountain transit train bus postauto sbb public transport stops timetable switzerland',
        themes: ['ski', 'hiking', 'mountaineering', 'cycling', 'paragliding', 'geology'],
        coverage: REGION.CH,
        isActive: () => this.transitBox.checked,
      }),
    );
  }

  private buildGlobal(): HTMLElement {
    return this.topic(
      'global',
      '🌍 Global routes (live)',
      false,
      ...this.overlayRowsFor('global'),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.nzDocBox,
            layerIconEl('hiking'),
            h('span', {}, 'NZ DOC tracks'),
            info('Live hiking tracks from NZ Department of Conservation ArcGIS REST API (CC BY 4.0).', [
              { label: 'NZ DOC', href: 'https://www.doc.govt.nz' },
            ]),
          ),
        ),
        sectionId: 'global',
        searchText: 'new zealand nz doc hiking tracks trails tramping live',
        themes: ['hiking', 'mountaineering'],
        coverage: REGION.NZ,
        isActive: () => this.nzDocBox.checked,
      }),
    );
  }

  // ── Custom user layers (GeoJSON, KML, georeferenced rasters stored in IndexedDB) ──

  private customLayersList = h('div', { class: 'custom-layers-list' });
  private customLayersRef: CustomLayers | null = null;

  setCustomLayers(custom: CustomLayers): void {
    this.customLayersRef = custom;
    custom.onChange = () => this.renderCustomLayers();
    this.renderCustomLayers();
  }

  private buildCustomLayers(): HTMLElement {
    const choose = () => {
      const input = h('input', { type: 'file', accept: '.geojson,.json,.kml,.kmz,.tif,.tiff,.geotiff', multiple: true });
      input.addEventListener('change', () => {
        for (const file of [...(input.files ?? [])]) void this.customLayersRef?.importFile(file);
      });
      input.click();
    };
    return this.topic(
      'custom',
      '📂 Custom layers',
      false,
      h(
        'div',
        { class: 'row' },
        h('button', { type: 'button', class: 'plan-button', onclick: choose }, '+ Import layer'),
        info('Import GeoJSON, KML/KMZ, GeoTIFF (.tif) or georeferenced raster JSON files (or drag and drop them anywhere on the map). Layers stay saved locally in your browser (IndexedDB).'),
      ),
      this.customLayersList,
    );
  }

  private renderCustomLayers(): void {
    const custom = this.customLayersRef;
    this.customLayersList.replaceChildren();
    if (!custom || !custom.layers.length) {
      this.customLayersList.append(h('div', { class: 'muted' }, 'No custom layers'));
      this.countActive();
      return;
    }
    for (const rec of custom.layers) {
      const box = h('input', { type: 'checkbox', 'data-custom-id': rec.id, checked: rec.enabled, onchange: () => custom.setEnabled(rec.id, box.checked) });
      const plain = rec.kind === 'vector' && !rec.heatmap;
      const picker = plain
        ? h('input', {
            type: 'color',
            class: 'custom-color',
            value: rec.colour,
            title: 'Layer colour',
            oninput: (e: Event) => {
              custom.setColour(rec.id, (e.target as HTMLInputElement).value);
              for (const swatch of swatches) swatch.classList.toggle('on', swatch.dataset.colour === rec.colour);
            },
          })
        : null;
      // A few ready colours beside the free choice.
      const swatches = plain
        ? CUSTOM_COLOURS.map((colour) => {
            const swatch = h('button', {
              type: 'button',
              class: `colour-swatch${colour === rec.colour ? ' on' : ''}`,
              title: colour,
              'data-colour': colour,
              onclick: () => {
                custom.setColour(rec.id, colour);
                if (picker) picker.value = colour;
                for (const other of swatches) other.classList.toggle('on', other === swatch);
              },
            });
            swatch.style.background = colour;
            return swatch;
          })
        : [];
      const fitBtn = h('button', { type: 'button', class: 'icon-btn', title: 'Zoom to layer', onclick: () => custom.fit(rec.id) }, '⌖');
      const delBtn = h('button', { type: 'button', class: 'icon-btn', title: 'Remove layer', onclick: () => custom.remove(rec.id) }, '×');
      const extra = h('div', { class: 'row-extra', hidden: !rec.enabled });
      if (rec.kind === 'vector' && (rec.heatmap || rec.heatCapable)) {
        const heat = h('input', { type: 'checkbox', checked: Boolean(rec.heatmap), onchange: () => custom.setHeatmap(rec.id, heat.checked) });
        extra.append(h('label', { class: 'row', title: 'Colour by how many lines run over the same ground; off: one colour of your choice' }, heat, h('span', {}, 'Heat colours')));
      }
      if (plain) extra.append(h('div', { class: 'row colour-row' }, h('span', { class: 'muted' }, 'Colour'), ...swatches));
      extra.append(slider(rec.opacity, 0.1, 1, 0.05, (v) => custom.setOpacity(rec.id, v), 'Opacity'));
      if (rec.kind === 'vector') extra.append(slider(rec.width, 1, 8, 0.5, (v) => custom.setWidth(rec.id, v), 'Line width'));
      this.customLayersList.append(
        h(
          'div',
          { class: 'custom-layer-item' },
          h(
            'div',
            { class: 'row custom-layer-row' },
            h('label', { class: 'row custom-layer-label' }, box, h('span', { title: rec.name }, rec.name)),
            picker,
            fitBtn,
            delBtn,
          ),
          extra,
        ),
      );
    }
    this.countActive();
  }

  private buildSki(): HTMLElement {
    return this.topic(
      'ski',
      '⛷️ Ski touring & snowshoe',
      false,
      h('div', { class: 'group-title' }, 'Routes'),
      this.sacPart('ski'),
      ...this.routes.filter((spec) => (spec.topic ?? 'ski') === 'ski').map((spec) => this.routeRow(spec, 'ski')),
      ...this.overlayRowsFor('skiMaps', 'ski'),
      h('div', { class: 'group-title' }, 'Winter layers'),
      ...this.overlayRowsFor('ski'),
    );
  }

  private renderGuru(): void {
    if (!unofficial.enabled) {
      this.guruSlot.replaceChildren();
      return;
    }
    const s = this.slfState;
    const box = h('input', {
      type: 'checkbox',
      checked: s.guru,
      onchange: () => {
        s.guru = box.checked;
        void this.guru.setEnabled(s.guru);
        this.onStateChange();
      },
    });
    this.guruSlot.replaceChildren(
      h(
        'label',
        { class: 'row' },
        box,
        layerIconEl('avalancheZone'),
        h('span', {}, 'Skitourenguru avalanche risk rating'),
        info('Daily avalanche risk rating per ski tour across the Alps from Skitourenguru. Unofficial use; downloads ~14 MB.', [
          { label: 'skitourenguru.com', href: 'https://www.skitourenguru.com' },
        ]),
        h('span', { class: 'badge', title: 'Unofficial use of Skitourenguru data' }, 'unofficial'),
      ),
    );
  }

  private buildSnowgrid(): HTMLElement {
    const buttons = h('div', { class: 'segmented', role: 'group', 'aria-label': 'GeoSphere SNOWGRID map' });
    this.snowgridButtons = buttons;
    const choices: [SnowgridProduct | '', string, string][] = [
      ['', 'Off', 'No SNOWGRID overlay'],
      ['snow_depth', 'Depth', SNOWGRID_PRODUCTS.snow_depth.name],
      ['swe_tot', 'SWE', SNOWGRID_PRODUCTS.swe_tot.name],
    ];
    for (const [key, label, title] of choices) {
      const btn = h(
        'button',
        {
          type: 'button',
          title,
          'data-key': key,
          class: key === this.snowgridProduct ? 'on' : '',
          onclick: () => {
            this.snowgridProduct = key;
            for (const b of buttons.children) b.classList.toggle('on', (b as HTMLElement).dataset.key === key);
            this.snowgridExtra.hidden = !key;
            this.onSnowgridChange(this.snowgridProduct, this.snowgridDate, this.snowgridOpacity);
            this.countActive();
          },
        },
        label,
      );
      buttons.append(btn);
    }
    this.snowgridOpacitySlider = slider(this.snowgridOpacity, 0, 1, 0.05, (v) => {
      this.snowgridOpacity = v;
      this.onSnowgridOpacity(v);
    }, 'Opacity');
    this.snowgridDateInput = h('input', {
      type: 'date',
      value: this.snowgridDate,
      max: new Date().toISOString().slice(0, 10),
      title: 'Date (empty = latest)',
      onchange: () => {
        this.snowgridDate = this.snowgridDateInput.value;
        if (this.snowgridProduct) this.onSnowgridChange(this.snowgridProduct, this.snowgridDate, this.snowgridOpacity);
      },
    });
    this.snowgridExtra = h('div', { class: 'row-extra', hidden: !this.snowgridProduct }, this.snowgridOpacitySlider, this.snowgridDateInput);
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'row' },
        layerIconEl('snowDepth'),
        h('span', {}, 'SNOWGRID snow model (AT)'),
        info('1 km daily Austrian snow depth & snow water equivalent (SWE) from GeoSphere Austria (CC BY 4.0). Also colours Austrian route profiles and feeds Estimated snow.', [
          { label: 'GeoSphere Data Hub', href: 'https://data.hub.geosphere.at' },
        ]),
      ),
      buttons,
      this.snowgridExtra,
    );
  }

  private buildSnow(): HTMLElement {
    this.estSnowUi = buildEstimatedSnowControls(this.map, this.layers, this.estSnowState, {
      onChange: (patch, opts) => {
        this.estSnowState = { ...this.estSnowState, ...patch };
        this.onEstSnowChange(patch, opts);
      },
      onRefreshLive: () => this.onEstSnowRefresh(),
      onSwitchToAerialAuto: () => this.pickBaseMode('aerial'),
    });

    const made = this.topic(
      'snow',
      '❄️ Snow & avalanches',
      true,
      this.registerItem({
        el: this.estSnowUi.root,
        sectionId: 'snow',
        searchText: 'estimated snow cover realistic winter aerial 3d terrain depth snowline snowgrid slf weather melt gully drift ski',
        themes: ['ski', 'mountaineering'],
        isActive: () => this.estSnowState.enabled,
      }),
      h('div', { class: 'group-title' }, 'Live snow cover & models'),
      this.registerItem({
        el: this.slfBox,
        sectionId: 'snow',
        searchText: 'slf snow map depth new snow avalanche bulletin danger level whiterisk stations imis recent avalanches ski touring winter switzerland',
        themes: ['ski', 'mountaineering'],
        coverage: REGION.CH,
        isActive: () => Boolean(this.slfState.snow || this.slfState.bulletin || this.slfState.stations || this.slfState.avalanches),
      }),
      this.registerItem({
        el: this.buildSnowgrid(),
        sectionId: 'snow',
        searchText: 'geosphere austria snowgrid snow depth swe 1km model winter ski touring at',
        themes: ['ski', 'mountaineering'],
        coverage: REGION.AT,
        isActive: () => Boolean(this.snowgridProduct),
      }),
      ...this.overlayRowsFor('snowModels', 'snow'),
      h('div', { class: 'group-title' }, 'Bulletins & observations'),
      this.registerItem({
        el: this.guruSlot,
        sectionId: 'snow',
        searchText: 'skitourenguru ski touring avalanche risk rating danger level alps winter',
        themes: ['ski'],
        coverage: REGION.ALPS,
        isActive: () => this.slfState.guru,
      }),
      this.registerItem({
        el: h(
          'label',
          { class: 'row' },
          this.eawsBox,
          layerIconEl('avalancheZone'),
          h('span', {}, 'Avalanche bulletin AT/IT'),
          info('Live CAAMLv6 avalanche bulletins (EAWS + AINEVA) for Tyrol, South Tyrol, Trentino (avalanche.report) and Italian Alps (AINEVA, CC BY 4.0). Also feeds route planner danger colouring.', [
            { label: 'avalanche.report', href: 'https://avalanche.report' },
            { label: 'AINEVA', href: 'https://aineva.it' },
            { label: 'EAWS', href: 'https://www.avalanches.org' },
          ]),
        ),
        sectionId: 'snow',
        searchText: 'avalanche bulletin danger level eaws aineva tyrol austria italy south tyrol trentino ski touring snow',
        themes: ['ski', 'mountaineering'],
        coverage: REGION.AT_IT,
        isActive: () => this.eawsBox.checked,
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.alpineStationsBox,
            layerIconEl('station'),
            h('span', {}, 'Live AT/IT mountain stations'),
            info('Real-time summit temperature, wind gusts and live snow depth (HS) from GeoSphere Austria (TAWES), Euregio avalanche.report (Tyrol/South Tyrol/Trentino), and South Tyrol Weather.', [
              { label: 'GeoSphere Austria', href: 'https://data.hub.geosphere.at' },
              { label: 'avalanche.report', href: 'https://avalanche.report/weather/stations' },
              { label: 'South Tyrol Weather', href: 'https://weather.provinz.bz.it' },
            ]),
          ),
        ),
        sectionId: 'snow',
        searchText: 'live mountain weather snow depth stations wind temperature austria italy south tyrol trentino euregio tawes geosphere ski',
        themes: ['ski', 'mountaineering'],
        coverage: REGION.AT_IT,
        isActive: () => this.alpineStationsBox.checked,
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.fieldObsBox,
            layerIconEl('fieldObs'),
            h('span', {}, 'Field observations'),
            info('Live crowdsourced & professional snowpack profiles, danger signs and avalanche observations from Varsom/Regobs (Norway/Global, NLOD) and Avalanche Canada MIN.', [
              { label: 'Regobs.no', href: 'https://www.regobs.no' },
              { label: 'Avalanche Canada MIN', href: 'https://avalanche.ca' },
            ]),
          ),
        ),
        sectionId: 'snow',
        searchText: 'field observations snowpack avalanche danger signs regobs varsom norway canada avcan min ski touring',
        themes: ['ski', 'mountaineering'],
        isActive: () => this.fieldObsBox.checked,
      }),
      h('div', { class: 'group-title' }, 'Avalanche terrain'),
      ...this.overlayRowsFor('snow'),
      h('div', { class: 'group-title' }, 'Contours, forest & LiDAR'),
      ...this.overlayRowsFor('terrainDetail', 'snow'),
    );
    made.querySelector('summary')?.append(info('Estimated snow works worldwide; SLF covers Switzerland, SNOWGRID covers Austria, and VIIRS/MODIS/SNODAS/seNorge provide satellite & regional snow models.'));
    return made;
  }

  private buildHiking(): HTMLElement {
    return this.topic(
      'hiking',
      '🥾 Hiking & mountaineering',
      false,
      ...this.overlayRowsFor('hiking'),
      this.sacPart('hiking'),
      ...this.routes.filter((spec) => spec.topic === 'hiking').map((spec) => this.routeRow(spec, 'hiking')),
    );
  }

  private buildCycling(): HTMLElement {
    return this.topic('cycling', '🚲 Cycling & MTB', false, ...this.overlayRowsFor('cycling'));
  }

  private buildParagliding(): HTMLElement {
    return this.topic(
      'paragliding',
      '🪂 Paragliding & airspace',
      false,
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.airspaceBox,
            layerIconEl('airspace'),
            h('span', {}, '3D Airspace (OpenAIP)'),
            info('3D extruded airspace volumes & vertical stack on click. Requires a free OpenAIP API key under Settings.', [
              { label: 'OpenAIP', href: 'https://www.openaip.net' },
            ]),
          ),
        ),
        sectionId: 'paragliding',
        searchText: '3d airspace openaip paragliding flying aviation ctr tma restricted',
        themes: ['paragliding'],
        isActive: () => this.airspaceBox.checked,
      }),
      this.registerItem({
        el: h(
          'div',
          {},
          h(
            'label',
            { class: 'row' },
            this.pgSitesBox,
            layerIconEl('paraglider'),
            h('span', {}, 'Take-off & landing sites (OSM)'),
            info('Paragliding launches and landings from OpenStreetMap (sport=free_flying) with wind directions.', [
              { label: 'OpenStreetMap', href: 'https://www.openstreetmap.org' },
              { label: 'SHV / FSVL', href: 'https://www.shv-fsvl.ch' },
            ]),
          ),
        ),
        sectionId: 'paragliding',
        searchText: 'paragliding launch take-off landing site startplatz landeplatz flying wind',
        themes: ['paragliding'],
        isActive: () => this.pgSitesBox.checked,
      }),
      ...this.overlayRowsFor('paragliding'),
    );
  }

  private buildGeology(): HTMLElement {
    return this.topic('geology', '🪨 Geology', false, ...this.overlayRowsFor('geology'));
  }

  /** Every map overlay not listed under a topic (historic & reference maps). */
  private buildMore(): HTMLElement {
    const listed = new Set(Object.values(TOPIC_OVERLAYS).flat());
    const items = CATALOG.filter((l) => l.role === 'overlay' && !listed.has(l.id)).map((def) => this.overlayRow(def, 'more'));
    return this.topic('more', '🕰️ Historic & reference', false, ...items);
  }

  // ── Stored routes (Camptocamp, Skitourenguru's network, …) ──

  onRoute: (id: string, on: boolean) => void = () => {};
  onRouteFilter: (id: string, filter: RouteFilter | null) => void = () => {};
  private routeBoxes = new Map<string, HTMLInputElement>();

  private routeRow(spec: RouteSpec, sectionId: string): HTMLElement {
    const box = h('input', {
      type: 'checkbox',
      onchange: () => {
        this.syncRouteOptions(spec.id);
        this.onRoute(spec.id, box.checked);
      },
    });
    this.routeBoxes.set(spec.id, box);
    const swatch = h('i', { class: 'swatch' });
    swatch.style.background = spec.colour;
    const label = h('label', { class: 'row' }, box, swatch, h('span', {}, spec.name), info(`${spec.about ? `${spec.about} ` : ''}${spec.credit}. A copy stored with this site, not updated live; covers ${spec.coverage}.${spec.backupFor ? ' Listed while the SAC route portal is switched off (Settings): the portal shows the same routes.' : ''} Click a route for details. The route planner follows the lines.`));
    let el: HTMLElement;
    if (!spec.scale) {
      el = h('div', {}, label);
    } else {
      // Declared first: the filter reports its state while it is being built.
      let options: RouteOptionsUi | undefined = undefined;
      const filter = routeFilterUi(
        spec.scale,
        null,
        spec.up({}) === undefined ? 'Height gain measured along the line on the map (takes a moment for many routes)' : 'Height gain as listed by the source',
        (value) => this.onRouteFilter(spec.id, value),
        (active) => options?.filterChanged(active), // also called while the filter is being built, before the fold exists
      );
      options = routeOptionsUi(filter, 'default', false, (mode) => {
        this.routeColours.set(spec.id, mode);
        this.syncRouteOptions(spec.id);
        this.onRouteColour(spec.id, mode);
      });
      this.filterUis.set(spec.id, filter);
      this.routeOptions.set(spec.id, options);
      el = h('div', {}, h('div', { class: 'filter-row' }, label, options.toggle), options.body);
    }
    return this.registerItem({
      el,
      sectionId,
      searchText: `${spec.name} ${spec.coverage} ${spec.keywords ?? ''}`,
      themes: spec.themes,
      coverage: spec.bounds,
      isActive: () => box.checked,
      // The SAC portal shows the same routes and more: its stand-in is listed only while the portal is off.
      available: () => !(spec.backupFor && unofficial.enabled),
    });
  }

  onRouteColour: (id: string, mode: RouteColourMode) => void = () => {};
  private routeOptions = new Map<string, RouteOptionsUi>();
  private routeColours = new Map<string, RouteColourMode>();

  /** The options fold and the legend of a stored route collection follow its switch and its colouring. */
  private syncRouteOptions(id: string): void {
    const on = Boolean(this.routeBoxes.get(id)?.checked);
    const spec = this.routes.find((r) => r.id === id);
    const mode = this.routeColours.get(id) ?? 'default';
    this.routeOptions.get(id)?.setEnabled(on);
    this.setLegend(`route-colour-${id}`, on && spec?.scale ? routeColourLegend(spec.name, mode, spec.scale) : null);
  }

  /** Shows a stored route collection as switched on or off (set elsewhere: page address, preset). */
  showRoute(id: string, on: boolean): void {
    const box = this.routeBoxes.get(id);
    if (box) box.checked = on;
    this.syncRouteOptions(id);
    this.countActive();
    // A stand-in for the SAC portal is listed only while it is on.
    if (this.routes.find((r) => r.id === id)?.backupFor) this.applyFilters();
  }

  /** Shows how a stored route collection is coloured (set elsewhere: page address, preset). */
  showRouteColour(id: string, mode: RouteColourMode): void {
    this.routeColours.set(id, mode);
    this.routeOptions.get(id)?.setColour(mode);
    this.syncRouteOptions(id);
  }

  // ── Huts ──

  onHuts: (on: boolean) => void = () => {};
  private hutBoxes: HTMLInputElement[] = [];

  /** The hut switch appears under several topics: the copies stay in step. */
  private hutRow(): HTMLElement[] {
    const box = h('input', {
      type: 'checkbox',
      'data-shared': 'huts',
      onchange: () => {
        this.showHuts(box.checked);
        this.onHuts(box.checked);
      },
    });
    this.hutBoxes.push(box);
    return [
      h(
        'label',
        { class: 'row' },
        box,
        layerIconEl('hut'),
        h('span', {}, 'Huts and shelters'),
        info('Staffed huts, unstaffed shelters and lodgings from refuges.info (CC BY-SA), asked live for the area in view. Mainly the French and western Alps and the Pyrenees. Click one for details and a link.', [
          { label: 'refuges.info', href: 'https://www.refuges.info' },
        ]),
      ),
    ];
  }

  showHuts(on: boolean): void {
    for (const box of this.hutBoxes) box.checked = on;
    this.countActive();
  }

  // ── Condition reports (gipfelbuch.ch) ──

  onReports: (on: boolean, days: number, activity: ReportTheme | '') => void = () => {};
  private reportActivities: HTMLSelectElement[] = [];
  private reportBoxes: HTMLInputElement[] = [];
  private reportSpans: HTMLSelectElement[] = [];
  private reportExtras: HTMLElement[] = [];

  /** Like the hut switch, this appears under several topics and the copies stay in step. */
  private reportRow(): HTMLElement[] {
    const change = () => {
      this.themeOwned.delete('p:reports'); // set by hand: no longer the theme buttons' to switch off
      this.setReports(box.checked, Number(span.value), activity.value as ReportTheme | '');
    };
    const box = h('input', { type: 'checkbox', 'data-shared': 'reports', onchange: change });
    const span = h('select', { title: 'Show reports since', onchange: change }, ...REPORT_SPANS.map((s) => h('option', { value: String(s.days), selected: s.days === 7 }, s.name)));
    const activity = h('select', { title: 'Show reports of this kind of tour', onchange: change }, ...REPORT_ACTIVITIES.map((a) => h('option', { value: a.id }, a.name)));
    const extra = h('div', { class: 'row-extra report-options', hidden: true }, h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Since'), span), h('div', { class: 'row' }, h('span', { class: 'muted' }, 'Show'), activity));
    this.reportActivities.push(activity);
    this.reportBoxes.push(box);
    this.reportSpans.push(span);
    this.reportExtras.push(extra);
    return [
      h(
        'label',
        { class: 'row' },
        box,
        layerIconEl('fieldObs'),
        h('span', {}, 'Condition reports'),
        info('Recent tour reports from gipfelbuch.ch. Pin colour shows the activity (blue snow, green hiking, gray climbing) and fades with age; the corner dot shows reported conditions. Click a pin for an excerpt and link.', [
          { label: 'gipfelbuch.ch', href: 'https://www.gipfelbuch.ch' },
        ]),
      ),
      extra,
    ];
  }

  /** Switches the condition reports and tells the app. */
  private setReports(on: boolean, days: number, activity: ReportTheme | ''): void {
    this.showReports(on, days, activity);
    this.onReports(on, days, activity);
  }

  private get reportsOn(): boolean {
    return Boolean(this.reportBoxes[0]?.checked);
  }

  /** gipfelbuch.ch condition reports, for the quick tools. */
  get gipfelbuchOn(): boolean {
    return this.reportsOn;
  }

  setGipfelbuch(on: boolean): void {
    this.themeOwned.delete('p:reports'); // set by hand: no longer the theme buttons' to switch off
    this.setReports(on, Number(this.reportSpans[0]?.value) || 7, (this.reportActivities[0]?.value ?? '') as ReportTheme | '');
  }

  showReports(on: boolean, days?: number, activity?: ReportTheme | ''): void {
    for (const box of this.reportBoxes) box.checked = on;
    if (days) for (const span of this.reportSpans) span.value = String(days);
    if (activity !== undefined) for (const select of this.reportActivities) select.value = activity;
    for (const extra of this.reportExtras) extra.hidden = !on;
    this.setLegend('reports', on ? reportLegend() : null);
    this.countActive();
  }

  // ── SAC routes ──

  private filterUis = new Map<string, RouteFilterUi>();

  /** Show a route filter that was set elsewhere (restored from the page address). Key: SAC discipline or stored route id. */
  showRouteFilter(key: string, filter: RouteFilter | null): void {
    this.filterUis.get(key)?.set(filter);
  }
  private settingsSection: HTMLElement | null = null;

  /** The SAC route kinds that belong to a topic, as a block of its section. */
  private sacPart(topic: string): HTMLElement {
    const part = { body: h('div', { class: 'sac-body' }), ids: TOPIC_SAC[topic] };
    this.sacParts.push(part);
    return this.registerItem({
      el: part.body,
      sectionId: topic,
      searchText:
        topic === 'ski'
          ? 'sac route portal ski touring snowshoe switzerland winter'
          : 'sac route portal mountain hiking alpine tour via ferrata climbing mountaineering switzerland',
      themes: topic === 'ski' ? ['ski'] : ['hiking', 'mountaineering'],
      coverage: REGION.CH,
      isActive: () => part.ids.some((id) => this.sac.enabled.has(id)),
    });
  }

  /** The discipline checkboxes, or the invitation to switch unofficial data on. */
  private renderSac(): void {
    this.sacBoxes.clear();
    this.sacExpands.clear();
    for (const part of this.sacParts) {
      const names = part.ids.map((id) => SAC_DISCIPLINES[id].name.toLowerCase()).join(', ');
      if (!unofficial.enabled) {
        part.body.replaceChildren(
          h(
            'div',
            { class: 'muted sac-note' },
            'SAC routes · ',
            h('a', { href: '#', onclick: (event: Event) => { event.preventDefault(); this.showSettings(); } }, 'enable in Settings'),
            ' ',
            info(`SAC route portal (${names}): SAC content without an open licence, loaded only if you switch on "Show unofficial third-party data" in Settings.`),
          ),
        );
        continue;
      }
      const rows = part.ids.flatMap<HTMLElement>((id) => {
        const discipline = SAC_DISCIPLINES[id];
        const swatch = h('i', { class: 'swatch' });
        swatch.style.background = discipline.colour;
        const box = h('input', {
          type: 'checkbox',
          checked: this.sac.enabled.has(id),
          onchange: () => {
            this.sac.setDiscipline(id, box.checked);
            this.sacExpands.get(id)?.setEnabled(box.checked);
            this.onStateChange();
          },
        });
        this.sacBoxes.set(id, box);
        const label = h(
          'label',
          { class: 'row' },
          box,
          swatch,
          h('span', {}, `SAC ${discipline.name.toLowerCase()}`),
          info(SAC_NOTES[id] ?? SAC_NOTE, [{ label: 'SAC Tourenportal', href: 'https://www.sac-cas.ch/en/huts-and-tours/sac-route-portal/' }]),
        );
        if (!discipline.scale) {
          label.classList.add('themed-item');
          label.style.setProperty('--item-theme', discipline.colour);
          return [label];
        }
        // Declared first: the filter reports its state while it is being built.
        let options: RouteOptionsUi | undefined = undefined;
        const filter = routeFilterUi(
          discipline.scale,
          this.sac.filters.get(id) ?? null,
          'Height gain measured along the line on the map (takes a moment for many routes)',
          (value) => {
            this.sac.setFilter(id, value);
            this.onStateChange();
          },
          (active) => options?.filterChanged(active), // also called while the filter is being built, before the fold exists
        );
        options = routeOptionsUi(filter, this.sac.colourModes.get(id) ?? 'default', this.sac.enabled.has(id), (mode) => {
          this.sac.setColourMode(id, mode);
          this.onStateChange();
        });
        options.filterChanged(Boolean(this.sac.filters.get(id)));
        this.filterUis.set(id, filter);
        this.sacExpands.set(id, options);
        const rowWrap = h('div', { class: 'themed-item' }, h('div', { class: 'filter-row' }, label, options.toggle), options.body);
        rowWrap.style.setProperty('--item-theme', discipline.colour);
        return [rowWrap];
      });
      part.body.replaceChildren(...rows);
    }
    this.countActive();
  }

  private showSettings(): void {
    if (!this.settingsSection) return;
    (this.settingsSection as HTMLDetailsElement).open = true;
    this.settingsSection.scrollIntoView({ block: 'nearest' });
  }

  /** Unofficial data switched on or off in Settings. */
  private setUnofficial(on: boolean): void {
    unofficial.enabled = on;
    if (!on) {
      this.sac.setDisciplines([]);
      this.slfState.guru = false;
      void this.guru.setEnabled(false);
    }
    this.renderSac();
    this.renderGuru();
    this.applyFilters();
    this.onStateChange();
  }

  syncSac(): void {
    for (const [id, box] of this.sacBoxes) {
      const on = this.sac.enabled.has(id);
      box.checked = on;
      const exp = this.sacExpands.get(id);
      if (exp) {
        exp.setColour(this.sac.colourModes.get(id) ?? 'default');
        exp.setEnabled(on);
      }
    }
    this.countActive();
  }

  // ── Theme routes ──

  /** Route layers a theme button switched on ('o:' overlay, 'r:' stored routes, 's:' SAC discipline): only these go off with it. */
  private themeOwned = new Set<string>();
  private themePills = new Map<MenuTheme, HTMLButtonElement>();

  /** Presses exactly these theme buttons, without touching any layer (a preset brings its own). */
  private showThemes(themes: readonly MenuTheme[]): void {
    this.activeThemes = new Set(themes);
    this.themeOwned.clear();
    for (const [id, btn] of this.themePills) {
      const on = this.activeThemes.has(id);
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    this.applyFilters();
  }

  /** A theme button brought a whole preset: taken away again when the last button is released. */
  private themePreset = false;

  /** Whether any layer beyond the base map is on (peak names and the weather do not count). */
  private nothingOn(): boolean {
    const s = this.slfState;
    return (
      this.layers.overlays.size === 0 &&
      this.sac.enabled.size === 0 &&
      ![...this.routeBoxes.values()].some((box) => box.checked) &&
      !this.reportsOn &&
      !s.snow &&
      !s.bulletin &&
      !s.stations &&
      !s.avalanches &&
      !s.guru &&
      !this.estSnowState.enabled &&
      !this.snowgridProduct
    );
  }

  /**
   * A theme button was pressed or released. The first one pressed on an empty map brings its
   * activity's preset (map, conditions, routes); further ones add their routes to it. Releasing
   * one takes its routes away; releasing the last takes the preset away too.
   */
  private async themePressed(theme: MenuTheme, on: boolean): Promise<void> {
    let view = null;
    try {
      view = groundBounds(this.map, 120);
    } catch {
      view = null;
    }
    if (on && this.activeThemes.size === 1 && this.nothingOn()) {
      const choice = THEME_PRESETS[theme];
      const preset = PRESETS.find((p) => p.id === (intersectsViewport(REGION.CH, view, 0) ? choice.swiss : choice.elsewhere));
      if (preset) {
        await this.applyPreset(preset);
        // What the preset switched on of this theme's routes is the theme's to switch off again.
        const wanted = THEME_ROUTES[theme];
        for (const id of wanted.overlays ?? []) if (this.layers.overlays.has(id)) this.themeOwned.add(`o:${id}`);
        for (const id of wanted.routes ?? []) if (this.routeBoxes.get(id)?.checked) this.themeOwned.add(`r:${id}`);
        for (const d of wanted.sac ?? []) if (this.sac.enabled.has(d)) this.themeOwned.add(`s:${d}`);
        if (this.reportsOn) this.themeOwned.add('p:reports');
        this.themePreset = true;
        return;
      }
    }
    if (!on && this.activeThemes.size === 0 && this.themePreset) {
      await this.clearThemePreset();
      return;
    }
    await this.setThemeRoutes(theme, on);
  }

  /** Takes away what a theme button's preset brought: the base map stays, everything on it goes. */
  private async clearThemePreset(): Promise<void> {
    this.themePreset = false;
    await this.applyPreset({ id: '', name: '', base: this.layers.baseId ?? '', overlays: [] });
  }

  /** Switches a theme's route layers on with its button, and off again those the button switched on. */
  private async setThemeRoutes(theme: MenuTheme, on: boolean): Promise<void> {
    const wanted = THEME_ROUTES[theme];
    const sacWanted = unofficial.enabled ? (wanted.sac ?? []) : [];
    if (on) {
      let view = null;
      try {
        view = groundBounds(this.map, 120);
      } catch {
        view = null;
      }
      for (const id of wanted.overlays ?? []) {
        const def = byId.get(id);
        if (!def || this.layers.overlays.has(id) || !intersectsViewport(def.coverage, view)) continue;
        if (def.needsProxy && !(await this.layers.proxyAvailable())) continue;
        this.themeOwned.add(`o:${id}`);
        await this.layers.setOverlay(id, true);
        this.syncOverlay(id);
      }
      for (const id of wanted.routes ?? []) {
        const spec = this.routes.find((r) => r.id === id);
        if (!spec || this.routeBoxes.get(id)?.checked || !intersectsViewport(spec.bounds, view)) continue;
        if (spec.backupFor && unofficial.enabled) continue; // the SAC portal's routes come on instead
        this.themeOwned.add(`r:${id}`);
        this.showRoute(id, true);
        this.onRoute(id, true);
      }
      for (const d of sacWanted) {
        if (this.sac.enabled.has(d)) continue;
        this.themeOwned.add(`s:${d}`);
        this.sac.setDiscipline(d, true);
      }
    } else {
      // A layer another pressed theme also asks for stays, and stays that theme's to switch off.
      const others = [...this.activeThemes].map((t) => THEME_ROUTES[t]);
      const release = (key: string, kept: boolean): boolean => !kept && this.themeOwned.delete(key);
      for (const id of wanted.overlays ?? []) {
        if (!release(`o:${id}`, others.some((o) => o.overlays?.includes(id)))) continue;
        await this.layers.setOverlay(id, false);
        this.syncOverlay(id);
      }
      for (const id of wanted.routes ?? []) {
        if (!release(`r:${id}`, others.some((o) => o.routes?.includes(id)))) continue;
        this.showRoute(id, false);
        this.onRoute(id, false);
      }
      for (const d of wanted.sac ?? []) {
        if (release(`s:${d}`, others.some((o) => o.sac?.includes(d)))) this.sac.setDiscipline(d, false);
      }
    }
    let seen = null;
    try {
      seen = groundBounds(this.map, 120);
    } catch {
      seen = null;
    }
    this.syncThemeReports(seen);
    this.syncSac();
    this.applyFilters();
    this.onStateChange();
  }

  /**
   * Condition reports of one kind of tour for the region in view: gipfelbuch.ch around
   * Switzerland, and for snow also Skitour.fr in the French Alps and Pyrenees. null: both off.
   */
  private setRegionalReports(activity: ReportTheme | '' | null, view: ReturnType<typeof groundBounds> | null): void {
    const swiss = activity !== null && intersectsViewport(REGION.CH, view, 0);
    const french = (activity === 'snow' || activity === '') && intersectsViewport(REGION.FR_ALPS_PYR, view, 0);
    this.setReports(swiss, Number(this.reportSpans[0]?.value) || 7, activity ?? '');
    if (french) this.showSkitour(7, false);
    else this.hideSkitour();
  }

  /** The reports the pressed theme buttons ask for: their kind of tour, all kinds for several, none if no theme has reports. */
  private syncThemeReports(view: ReturnType<typeof groundBounds> | null): void {
    const wanted = new Set([...this.activeThemes].map((t) => THEME_REPORTS[t]).filter((a): a is ReportTheme => Boolean(a)));
    const owned = this.themeOwned.has('p:reports');
    if (!wanted.size) {
      if (owned) this.setRegionalReports(null, view);
      this.themeOwned.delete('p:reports');
      return;
    }
    // Reports switched on by hand are left as they were set.
    if (this.reportsOn && !owned) return;
    this.setRegionalReports(wanted.size === 1 ? [...wanted][0] : '', view);
    this.themeOwned.add('p:reports');
  }

  // ── Presets ──

  private buildPresets(): HTMLElement {
    // A menu rather than a <select>: each preset in its activity's colour, also on phones (whose
    // native pickers ignore option colours).
    const list = h('div', { class: 'preset-menu', role: 'menu', hidden: true });
    const toggle = h(
      'button',
      {
        type: 'button',
        class: 'preset-toggle wide',
        title: 'Replace the current layers with a ready-made combination',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        onclick: (event: Event) => {
          event.stopPropagation();
          setOpen(Boolean(list.hidden));
        },
      },
      h('span', {}, 'Apply preset…'),
      h('span', { class: 'preset-caret', 'aria-hidden': 'true' }, '▾'),
    );
    const setOpen = (open: boolean) => {
      list.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) (list.firstElementChild as HTMLElement | null)?.focus();
    };
    for (const preset of PRESETS) {
      const item = h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          class: 'preset-item',
          onclick: () => {
            setOpen(false);
            this.themePreset = false; // chosen by hand: not the theme buttons' to take away
            void this.applyPreset(preset);
          },
        },
        preset.name,
      );
      item.style.setProperty('--preset-colour', presetColour(preset));
      list.append(item);
    }
    list.addEventListener('keydown', (event) => {
      const items = [...list.children] as HTMLElement[];
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      } else if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        toggle.focus();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (list.hidden !== true && !list.contains(event.target as Node) && !toggle.contains(event.target as Node)) setOpen(false);
    });
    const select = h('div', { class: 'preset-picker' }, toggle, list);
    const plan = h('button', { type: 'button', class: 'plan-button', title: 'Plan a route', onclick: () => this.onPlan() }, '✎ Plan');
    const open = h('button', { type: 'button', class: 'plan-button', title: 'Import GPX, TCX or FIT tracks', onclick: () => this.onImport() }, '⇪ Import');
    return h('div', { class: 'section-body preset-box' }, select, h('div', { class: 'plan-row' }, plan, open));
  }

  private presetToken = 0;

  async applyPreset(preset: Preset): Promise<void> {
    const token = ++this.presetToken;
    if (preset.autoBase) {
      await this.layers.setAutoBase(preset.autoBase);
    } else {
      const centre = this.map.getCenter();
      const swiss = !preset.baseElsewhere || inSwitzerland(centre.lng, centre.lat);
      await this.layers.setBase((swiss ? preset.base : (preset.baseElsewhere ?? preset.base)) || null);
    }
    if (token !== this.presetToken) return;
    // Presets bring their own map: elevation colours, drawn water and heavy DEM hillshade would fight with it. Peak names help on all of them.
    this.reliefEnabledExtras = false;
    this.savedHillshadeBeforeRelief = null;
    this.setWater(false, false);
    this.setColorRelief(false, false);
    if (preset.id) this.setHillshade(preset.hillshade ?? 0.1, false);
    this.setPeaks(true);
    this.syncBase();
    for (const id of [...this.layers.overlays.keys()]) {
      await this.layers.setOverlay(id, false);
      if (token !== this.presetToken) return;
    }
    for (const overlay of preset.overlays) {
      await this.layers.setOverlay(overlay.id, true, { opacity: overlay.opacity });
      if (token !== this.presetToken) return;
    }
    this.syncAllOverlays();

    const s = this.slfState;
    s.snow = preset.slf?.snow ?? '';
    s.snowDate = '';
    s.bulletin = preset.slf?.bulletin ?? false;
    if (preset.slf?.snowOpacity !== undefined) s.snowOpacity = preset.slf.snowOpacity;
    if (preset.slf?.bulletinOpacity !== undefined) s.bulletinOpacity = preset.slf.bulletinOpacity;
    s.stations = preset.slf?.stations ?? '';
    s.avalanches = preset.slf?.avalanches ?? false;
    s.guru = false;
    void this.guru.setEnabled(false);
    this.sac.setDisciplines(unofficial.enabled ? (preset.sac ?? []) : []);
    for (const d of [...this.sac.filters.keys()]) {
      this.sac.setFilter(d, null);
      this.showRouteFilter(d, null);
    }
    for (const d of [...this.sac.colourModes.keys()]) this.sac.setColourMode(d, 'default');
    for (const spec of this.routes) {
      // With the SAC portal on, its kind of route stands for the stored copy of the same routes.
      const on = (preset.routes?.includes(spec.id) ?? false) && !(spec.backupFor && unofficial.enabled);
      this.showRoute(spec.id, on);
      this.onRoute(spec.id, on);
      this.onRouteFilter(spec.id, null);
      this.showRouteFilter(spec.id, null);
      this.onRouteColour(spec.id, 'default');
      this.showRouteColour(spec.id, 'default');
    }
    this.showHuts(Boolean(preset.huts));
    this.onHuts(Boolean(preset.huts));
    // Condition reports of whichever region is in view (both near the border).
    let view = null;
    try {
      view = groundBounds(this.map, 120);
    } catch {
      view = null;
    }
    this.themeOwned.clear();
    this.setRegionalReports(preset.reports ?? null, view);
    if (this.weatherBox.checked !== Boolean(preset.weather)) {
      this.weatherBox.checked = Boolean(preset.weather);
      this.onWeather(this.weatherBox.checked);
    }
    if (this.webcamBox.checked !== Boolean(preset.webcams)) {
      this.webcamBox.checked = Boolean(preset.webcams);
      this.onWebcams(this.webcamBox.checked);
    }
    this.syncSac();
    void this.slf.setSnowMap(s.snow || null, undefined, s.snowOpacity);
    void this.slf.setBulletin(s.bulletin, s.bulletinOpacity);
    void this.slf.setStations(s.stations || null);
    void this.slf.setAvalanches(s.avalanches);
    this.syncSlf();
    if (preset.estimatedSnow) {
      this.onEstSnowChange({ ...DEFAULT_SNOW_STATE, ...preset.estimatedSnow });
    } else if (this.estSnowState.enabled) {
      this.onEstSnowChange({ enabled: false });
    }
    this.showThemes(preset.themes ?? []);
    if (preset.topic) this.openSection(preset.topic);
    this.onStateChange();
  }

  /** Rebuild the SLF controls from the current state. */
  syncSlf(): void {
    this.slfBox.replaceChildren(...this.buildSlf());
    this.renderGuru();
    this.countActive();
    this.applyFilters();
  }

  /** Sunlight mode disables the generic hillshade pass so it does not double-shade or compete with cast shadows. */
  setReliefScale(scale: number): void {
    if (scale === this.reliefScale) return;
    this.reliefScale = scale;
    this.applyHillshade();
  }

  // ── Base map ──

  private baseActiveIcon = h('i', { class: 'base-active-icon', 'aria-hidden': 'true' });
  private baseAutoStatus = h('div', { class: 'muted base-auto-status', hidden: true });

  /** Switch to a live region-aware Auto base mode ('topo' | 'winter' | 'aerial') or pure 'relief'. */
  pickBaseMode(mode: AutoBaseMode | 'relief'): void {
    if (mode === 'relief') {
      this.pickBase('');
      return;
    }
    const leavingRelief = this.reliefEnabledExtras || !this.layers.baseId;
    this.leaveReliefMode(leavingRelief || mode === 'aerial' || mode === 'winter');
    void this.layers.setAutoBase(mode).then(() => this.syncBase());
  }

  private buildBase(): HTMLElement {
    // The Auto modes (also on the map's base-map button) head the list; the rest are single maps.
    const select = h('select', {
      class: 'wide',
      onchange: () => (select.value.startsWith('auto:') ? this.pickBaseMode(select.value.slice(5) as AutoBaseMode) : this.pickBase(select.value)),
    });
    this.baseSelect = select;
    this.syncBaseOptions();
    this.peaksBox = h('input', { type: 'checkbox', checked: this.terrain.peaks, onchange: () => this.setPeaks(this.peaksBox.checked) });
    return this.topic(
      'base',
      '🗺️ Base map',
      true,
      this.registerItem({
        el: h(
          'div',
          {},
          this.baseAutoStatus,
          h('div', { class: 'base-select-row' }, this.baseActiveIcon, select, this.baseInfoSlot),
          this.baseParamBox,
          this.baseElsewhere,
        ),
        sectionId: 'base',
        searchText: 'base map auto aerial topo winter relief swisstopo satellite imagery mapy osm opentopo cyclosm usgs austria france germany norway sweden japan',
        isActive: () => false,
      }),
      this.registerItem({
        el: h(
          'label',
          { class: 'row', title: 'Name, altitude and distance from the camera. Click a label to stand on that summit.' },
          this.peaksBox,
          layerIconEl('peak'),
          h('span', {}, 'Peak names'),
        ),
        sectionId: 'base',
        searchText: 'peak names summits mountains labels',
        isActive: () => this.terrain.peaks,
      }),
    );
  }

  private peaksBox!: HTMLInputElement;
  private baseElsewhereBody = h('div', { class: 'elsewhere-body' });
  private baseElsewhereCount = h('span', { class: 'muted' });
  private baseElsewhere = h(
    'details',
    { class: 'elsewhere' },
    h('summary', { title: 'Base maps for places outside the current map view' }, 'Other regions ', this.baseElsewhereCount),
    this.baseElsewhereBody,
  ) as HTMLDetailsElement;

  private setPeaks(on: boolean): void {
    this.terrain.peaks = on;
    if (this.peaksBox) this.peaksBox.checked = on;
    this.onPeaks(on);
    this.onStateChange();
  }

  private buildTerrain(): HTMLElement {
    return this.topic(
      'terrain',
      '⛰️ Terrain',
      false,
      this.registerItem({
        el: h('div', { class: 'terrain-controls-block' }, ...this.buildTerrainControls()),
        sectionId: 'terrain',
        searchText: 'terrain 3d vertical exaggeration relief shading hillshade elevation colours water lakes rivers',
        isActive: () => false,
      }),
    );
  }

  /** Rebuilds the base-map dropdown, hiding regional base maps outside the current view unless All regions is on. */
  private syncBaseOptions(): void {
    if (!this.baseSelect) return;
    let view = null;
    try {
      view = groundBounds(this.map, 120);
    } catch {
      view = null;
    }
    const current = this.layers.baseId ?? '';
    const fragment = document.createDocumentFragment();
    fragment.append(
      h(
        'optgroup',
        { label: 'Auto (best map for the region)' },
        ...AUTO_BASES.map((auto) => h('option', { value: `auto:${auto.id}` }, auto.name)),
      ),
      h('option', { value: '' }, `${baseOptionGlyph(null)} Relief (no base map)`),
    );
    // Maps for the view (and the current one) in the list; the rest in "Other regions" below it.
    const others: LayerDef[] = [];
    for (const [group, defs] of groupBy(CATALOG.filter((l) => l.role === 'base'), (l) => l.group)) {
      const visibleDefs = defs.filter((def) => {
        const inView = def.id === current || intersectsViewport(def.coverage, view);
        if (!inView) others.push(def);
        return inView;
      });
      if (!visibleDefs.length) continue;
      const optgroup = h('optgroup', { label: group });
      for (const def of visibleDefs) optgroup.append(h('option', { value: def.id }, `${baseOptionGlyph(def.id)} ${flagged(def)}`));
      fragment.append(optgroup);
    }
    others.sort((x, y) => (countryOf(x) ?? '').localeCompare(countryOf(y) ?? '') || x.name.localeCompare(y.name));
    this.baseElsewhereBody.replaceChildren(
      ...others.map((def) => h('button', { type: 'button', class: 'elsewhere-base', title: `Use ${def.name} as the base map`, onclick: () => {
        this.baseSelect.value = def.id; // not in the list until the view moves there: pickBase rebuilds it
        this.pickBase(def.id);
      } }, `${baseOptionGlyph(def.id)} ${flagged(def)}`)),
    );
    this.baseElsewhereCount.textContent = `(${others.length})`;
    this.baseElsewhere.hidden = others.length === 0;
    this.baseSelect.replaceChildren(fragment);
    const auto = this.layers.autoBaseMode;
    this.baseSelect.value = auto ? `auto:${auto}` : current;
  }

  private pickBase(id: string): void {
    const hadBase = Boolean(this.layers.baseId);
    void this.layers.setBase(id || null).then(() => this.syncBase());
    if (!id) {
      // Without a base map, elevation colours, water and stronger hillshade make the bare DEM readable.
      if (!this.reliefEnabledExtras) {
        this.savedHillshadeBeforeRelief = this.terrain.hillshade;
        this.reliefEnabledExtras = true;
      }
      this.setWater(true, false);
      if (this.terrain.hillshade < RELIEF_ONLY_HILLSHADE) this.setHillshade(RELIEF_ONLY_HILLSHADE, false);
      this.setColorRelief(true);
    } else if (this.reliefEnabledExtras || !hadBase) {
      this.leaveReliefMode(true);
    }
  }

  private leaveReliefMode(clearExtras: boolean): void {
    const restoreShade = this.reliefEnabledExtras;
    const savedShade = this.savedHillshadeBeforeRelief;
    this.reliefEnabledExtras = false;
    this.savedHillshadeBeforeRelief = null;
    let changed = false;
    if (clearExtras) {
      if (this.terrain.water) {
        this.setWater(false, false);
        changed = true;
      }
      if (this.terrain.colorRelief) {
        this.setColorRelief(false, false);
        changed = true;
      }
    }
    if (restoreShade) {
      this.setHillshade(savedShade ?? DEFAULT_HILLSHADE, false);
      changed = true;
    }
    if (changed) this.onStateChange();
  }

  syncBase(): void {
    this.syncBaseOptions();
    const autoMode = this.layers.autoBaseMode;
    this.baseActiveIcon.innerHTML = LAYER_ICON_SVG[baseIconKey(this.layers.baseId)];
    const def = this.layers.baseId ? byId.get(this.layers.baseId) : undefined;
    if (autoMode) {
      this.baseAutoStatus.hidden = false;
      this.baseAutoStatus.textContent = `Auto → ${def ? flagged(def) : 'Relief only'}`;
    } else {
      this.baseAutoStatus.hidden = true;
    }
    this.estSnowUi?.syncBase();
    this.applyWater();
    if (def) {
      const meta = layerMeta(def);
      this.baseInfoSlot.replaceChildren(info(meta.text, meta.links));
    } else {
      this.baseInfoSlot.replaceChildren(
        info('Pure 3D Mapterhorn DEM elevation relief with no raster base map.', [{ label: 'Mapterhorn', href: 'https://mapterhorn.com' }]),
      );
    }
    this.baseParamBox.replaceChildren();
    if (def?.param) {
      const control = paramControl(def, this.layers.baseParam, (value) => void this.layers.setBase(def.id, value));
      if (control) this.baseParamBox.append(h('label', {}, 'Date '), control);
    }
  }

  // ── Overlays ──

  private overlayRow(def: LayerDef, sectionId: string): HTMLElement {
    const checkbox = h('input', {
      type: 'checkbox',
      onchange: async () => {
        if (checkbox.checked && def.needsProxy && !(await this.layers.proxyAvailable())) {
          checkbox.checked = false;
          this.layers.onError(`"${def.name}" has no CORS headers. It needs a proxy: on the page's own server (proxy/slf-map/, see README) or a prefix under Settings.`);
          return;
        }
        await this.layers.setOverlay(def.id, checkbox.checked);
        this.syncOverlay(def.id);
      },
    });
    const extra = h('div', { class: 'row-extra' });
    if (!this.overlayRows.has(def.id)) this.overlayRows.set(def.id, []);
    this.overlayRows.get(def.id)!.push({ extra, checkbox });
    const displayName = OVERLAY_NAMES[def.id] ?? def.name;
    const meta = layerMeta(def, OVERLAY_NOTES[def.id]);
    const label = h(
      'label',
      { class: 'row' },
      checkbox,
      layerIconEl(overlayIconKey(def.id)),
      h('span', {}, flagged(def, displayName)),
      info(meta.text, meta.links),
      def.needsProxy ? h('span', { class: 'badge', title: 'Needs a proxy: on the page\'s own server or set under Settings' }, 'proxy') : null,
    );
    return this.registerItem({
      el: h('div', {}, label, extra),
      sectionId,
      searchText: `${displayName} ${def.name} ${def.group} ${def.keywords ?? ''}`,
      themes: def.themes,
      coverage: def.coverage,
      isActive: () => this.layers.overlays.has(def.id),
    });
  }

  syncOverlay(id: string): void {
    const def = byId.get(id);
    if (!def) return;
    for (const row of this.overlayRows.get(id) ?? []) this.syncOverlayRow(id, def, row);
    this.countActive();
    this.applyFilters();
  }

  private syncOverlayRow(id: string, def: LayerDef, row: { extra: HTMLElement; checkbox: HTMLInputElement }): void {
    const state = this.layers.overlays.get(id);
    row.checkbox.checked = !!state;
    row.extra.replaceChildren();
    if (!state) return;
    row.extra.append(slider(state.opacity, 0, 1, 0.05, (v) => this.layers.setOverlayOpacity(id, v), 'Opacity'));
    const control = paramControl(def, state.param, (value) => void this.layers.setOverlayParam(id, value));
    if (control) row.extra.append(control);
    if (id === 'global-geology') {
      const box = h('input', {
        type: 'checkbox',
        checked: this.geologyByAge,
        onchange: () => {
          this.geologyByAge = box.checked;
          this.onGeologyByAge(box.checked);
        },
      });
      row.extra.append(
        h(
          'label',
          { class: 'row sub-option', title: 'Colour every rock polygon continuously by geological age in millions of years (Ma)' },
          box,
          h('span', {}, 'Colour rocks by age (Ma)'),
        ),
      );
    }
  }

  syncAllOverlays(): void {
    for (const [id, rows] of this.overlayRows) {
      const def = byId.get(id);
      if (!def) continue;
      for (const row of rows) this.syncOverlayRow(id, def, row);
    }
    this.countActive();
    this.applyFilters();
  }

  // ── SLF snow & avalanche ──

  private buildSlf(): HTMLElement[] {
    const s = this.slfState;
    const changed = () => this.onStateChange();

    // One click per snow map: a row of buttons, the active one highlighted.
    const snowButtons = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Snow map' });
    const markSnow = () => {
      for (const button of snowButtons.children) button.classList.toggle('on', (button as HTMLElement).dataset.key === s.snow);
    };
    const snowChoices: [string, string, string][] = [['', 'Off', 'No snow map'], ...Object.entries(SNOW_PRODUCTS).map(([key, product]): [string, string, string] => [key, product.short, product.name])];
    for (const [key, label, title] of snowChoices) {
      snowButtons.append(
        h('button', { type: 'button', title, 'data-key': key, onclick: () => {
          s.snow = key as SnowProduct | '';
          markSnow();
          applySnow();
        } }, label),
      );
    }
    markSnow();
    const snowDate = h('input', { type: 'date', value: s.snowDate, max: new Date().toISOString().slice(0, 10), title: 'Date (empty = latest)' });
    const snowOpacity = slider(s.snowOpacity, 0, 1, 0.05, (v) => {
      s.snowOpacity = v;
      this.slf.setSnowOpacity(v);
    }, 'Opacity');
    const bulletinOpacity = slider(s.bulletinOpacity, 0, 1, 0.05, (v) => {
      s.bulletinOpacity = v;
      this.slf.setBulletinOpacity(v);
    }, 'Opacity');
    const snowExtra = h('div', { class: 'row-extra', hidden: !s.snow }, snowOpacity, snowDate);
    const bulletinExtra = h('div', { class: 'row-extra', hidden: !s.bulletin }, bulletinOpacity);
    const applySnow = () => {
      s.snowDate = snowDate.value;
      snowExtra.hidden = !s.snow;
      void this.slf.setSnowMap(s.snow || null, s.snowDate || undefined, s.snowOpacity);
      changed();
    };
    snowDate.onchange = applySnow;

    const bulletin = h('input', {
      type: 'checkbox',
      checked: s.bulletin,
      onchange: () => {
        s.bulletin = bulletin.checked;
        bulletinExtra.hidden = !s.bulletin;
        void this.slf.setBulletin(s.bulletin, s.bulletinOpacity);
        changed();
      },
    });
    const stations = h('select', { class: 'wide' }, h('option', { value: '' }, 'Stations: off'));
    for (const [key, type] of Object.entries(STATION_TYPES)) stations.append(h('option', { value: key, selected: s.stations === key }, `Stations: ${type.name}`));
    stations.onchange = () => {
      s.stations = stations.value as StationType | '';
      void this.slf.setStations(s.stations || null);
      changed();
    };

    const avalanches = h('input', {
      type: 'checkbox',
      checked: s.avalanches,
      onchange: () => {
        s.avalanches = avalanches.checked;
        void this.slf.setAvalanches(s.avalanches);
        changed();
      },
    });

    stations.classList.add('counted');
    return [
      h(
        'div',
        { class: 'row' },
        layerIconEl('snowDepth'),
        h('span', {}, 'Snow map (SLF)'),
        info('Interpolated Swiss snow depth, new snow (1d / 3d) and relative snow depth maps from WSL-SLF.', [
          { label: 'WhiteRisk / SLF', href: 'https://whiterisk.ch' },
          { label: 'slf.ch', href: 'https://www.slf.ch' },
        ]),
      ),
      snowButtons,
      snowExtra,
      h(
        'label',
        { class: 'row' },
        bulletin,
        layerIconEl('avalancheZone'),
        h('span', {}, 'Avalanche bulletin CH'),
        info('Official Swiss daily avalanche bulletin (danger levels 1–5, problem types, critical aspects & elevations). Click any region for details.', [
          { label: 'WhiteRisk Bulletin', href: 'https://whiterisk.ch/en/conditions' },
        ]),
      ),
      bulletinExtra,
      h(
        'div',
        { class: 'base-select-row' },
        layerIconEl('station'),
        stations,
        info('Automated IMIS & observer snow/wind/temperature stations across the Swiss Alps. Click a station for current readings.', [
          { label: 'SLF Measurement Data', href: 'https://www.slf.ch/en/avalanche-bulletin-and-snow-situation/measured-values/' },
        ]),
      ),
      h(
        'label',
        { class: 'row' },
        avalanches,
        layerIconEl('avalancheEvent'),
        h('span', {}, 'Recent avalanches'),
        info('Observed avalanche occurrences reported to SLF / WhiteRisk. Click a marker for date, size and trigger details.', [
          { label: 'WhiteRisk', href: 'https://whiterisk.ch' },
        ]),
      ),
    ];
  }

  // ── Terrain ──

  private hillshadeSlider!: HTMLInputElement;
  private hillshadeVal!: HTMLElement;
  private colorReliefBox!: HTMLInputElement;
  private waterBox!: HTMLInputElement;
  private savedHillshadeBeforeRelief: number | null = null;
  private reliefEnabledExtras = false;

  private applyHillshade(): void {
    const exag = this.terrain.hillshade * this.reliefScale;
    this.map.setLayoutProperty('hillshade', 'visibility', exag > 0 ? 'visible' : 'none');
    if (exag > 0) this.map.setPaintProperty('hillshade', 'hillshade-exaggeration', exag);
  }

  private setHillshade(v: number, notify = true): void {
    const clamped = Math.max(0, Math.min(1, Number(v.toFixed(2))));
    this.terrain.hillshade = clamped;
    if (this.hillshadeSlider) this.hillshadeSlider.value = String(clamped);
    if (this.hillshadeVal) this.hillshadeVal.textContent = `${Math.round(clamped * 100)}%`;
    this.applyHillshade();
    if (notify) this.onStateChange();
  }

  private setColorRelief(on: boolean, notify = true): void {
    this.terrain.colorRelief = on;
    if (this.colorReliefBox) this.colorReliefBox.checked = on;
    this.map.setLayoutProperty('color-relief', 'visibility', on ? 'visible' : 'none');
    this.applyWater();
    if (notify) this.onStateChange();
  }

  private setWater(on: boolean, notify = true): void {
    this.terrain.water = on;
    if (this.waterBox) this.waterBox.checked = on;
    this.applyWater();
    if (notify) this.onStateChange();
  }

  /** Blue water belongs to the relief view: without a base map, or under elevation colours that cover it. */
  private applyWater(): void {
    const show = this.terrain.water && (!this.layers.baseId || this.terrain.colorRelief);
    for (const id of WATER_LAYERS) this.map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');
  }

  applyTerrain(): void {
    const t = this.terrain;
    this.map.setTerrain({ source: 'dem', exaggeration: t.exaggeration });
    this.applyHillshade();
    this.map.setLayoutProperty('color-relief', 'visibility', t.colorRelief ? 'visible' : 'none');
    this.map.setPaintProperty('color-relief', 'color-relief-opacity', t.colorReliefOpacity);
    this.applyWater();
  }

  private buildTerrainControls(): HTMLElement[] {
    const t = this.terrain;
    const exaggerationLabel = h('span', { class: 'value' }, `${t.exaggeration.toFixed(1)}×`);
    this.hillshadeVal = h('span', { class: 'value' }, `${Math.round(t.hillshade * 100)}%`);
    this.hillshadeSlider = slider(t.hillshade, 0, 1, 0.05, (v) => {
      this.reliefEnabledExtras = false;
      this.savedHillshadeBeforeRelief = null;
      this.setHillshade(v);
    });
    this.colorReliefBox = h('input', {
      type: 'checkbox',
      checked: t.colorRelief,
      onchange: () => {
        this.reliefEnabledExtras = false;
        this.setColorRelief(this.colorReliefBox.checked);
      },
    });
    return [
      h('label', { class: 'row' }, h('span', {}, 'Vertical exaggeration'), exaggerationLabel),
      slider(t.exaggeration, 1, 3, 0.1, (v) => {
        t.exaggeration = v;
        exaggerationLabel.textContent = `${v.toFixed(1)}×`;
        this.map.setTerrain({ source: 'dem', exaggeration: v });
        this.onStateChange();
      }),
      h('label', { class: 'row' }, h('span', {}, 'Relief shading'), this.hillshadeVal),
      this.hillshadeSlider,
      h('label', { class: 'row' }, this.colorReliefBox, h('span', {}, 'Elevation colours')),
      h(
        'div',
        { class: 'row-extra' },
        slider(t.colorReliefOpacity, 0.1, 1, 0.05, (v) => {
          t.colorReliefOpacity = v;
          this.map.setPaintProperty('color-relief', 'color-relief-opacity', v);
          this.onStateChange();
        }, 'Strength of the elevation colours'),
      ),
      h(
        'label',
        { class: 'row', title: 'Shown without a base map or with elevation colours' },
        (this.waterBox = h('input', {
          type: 'checkbox',
          checked: t.water,
          onchange: () => {
            this.reliefEnabledExtras = false;
            this.setWater(this.waterBox.checked);
          },
        })),
        h('span', {}, 'Blue lakes and rivers'),
      ),
    ];
  }

  // ── Settings ──

  private buildSettings(): HTMLElement {
    const input = h('input', {
      type: 'text',
      class: 'wide',
      placeholder: 'e.g. https://my-proxy.example/?url=',
      value: this.layers.userProxy,
      onchange: () => (this.layers.userProxy = input.value.trim()),
    });
    const keys = (Object.keys(KEY_PROVIDERS) as KeyProvider[]).flatMap((provider) => {
      const field = h('input', {
        type: 'password',
        class: 'wide',
        autocomplete: 'off',
        placeholder: KEY_PROVIDERS[provider].help,
        value: this.layers.getKey(provider),
        onchange: () => {
          this.layers.setKey(provider, field.value.trim());
          this.onKey(provider);
          // Reload the base map if it was waiting for this key.
          const selected = byId.get(this.baseSelect.value);
          if (selected?.needsKey === provider) void this.layers.setBase(selected.id).then(() => this.syncBase());
        },
      });
      const { name, help, url } = KEY_PROVIDERS[provider];
      return [
        h(
          'label',
          { class: 'row key-row' },
          h('span', {}, `${name} API key`),
          info(`${help}. Keys are stored in this browser only; they are not part of shared links.`, [{ label: `Get a ${name} key`, href: url }]),
          h('a', { class: 'key-link', href: url, target: '_blank', rel: 'noopener', title: help }, 'Get a free key ↗'),
        ),
        field,
      ];
    });
    const offlineStatus = h('div', { class: 'muted' });
    const downloadBtn = h(
      'button',
      {
        type: 'button',
        class: 'plan-button',
        title: 'Cache this area for offline use',
        onclick: () => {
          downloadBtn.disabled = true;
          void this.onOfflineDownload((text) => (offlineStatus.textContent = text)).finally(() => (downloadBtn.disabled = false));
        },
      },
      '⬇ Offline area',
    );
    const clearCacheBtn = h(
      'button',
      {
        type: 'button',
        class: 'plan-button',
        title: 'Remove cached offline tiles',
        onclick: () => void this.onOfflineClear().then(() => (offlineStatus.textContent = 'Offline tile cache cleared.')),
      },
      'Clear offline',
    );
    const unofficialBox = h('input', { type: 'checkbox', checked: unofficial.enabled, onchange: () => this.setUnofficial(unofficialBox.checked) });
    const glassBox = h('input', { type: 'checkbox', checked: glassEnabled(), onchange: () => setGlass(glassBox.checked) });
    return (this.settingsSection = section(
      '⚙️ Settings',
      false,
      h('label', { class: 'row' }, unofficialBox, h('span', {}, 'Show unofficial third-party data'), info('SAC route portal lines and Skitourenguru risk ratings. This is their content, fetched live from their servers; no licence has been granted for showing it here. Off unless you switch it on in this browser.')),
      h('label', { class: 'row' }, glassBox, h('span', {}, 'Glass effect'), info('Panels and map buttons blur the map behind them. The blur is redrawn while the map moves; switch it off if panning feels slow.')),
      ...keys,
      h('div', { class: 'group-title' }, 'Offline backcountry PWA'),
      h(
        'div',
        { class: 'row' },
        downloadBtn,
        clearCacheBtn,
        info('"Offline area" caches the elevation and base map tiles of the area in view in this browser, for use without a connection in the mountains. "Clear offline" removes them again.'),
      ),
      offlineStatus,
      h('label', { class: 'row' }, h('span', {}, 'CORS proxy prefix'), info('Only for layers marked "proxy" (SLF terrain maps). The tile URL is appended to this prefix. Not needed when the page\'s own server forwards proxy/slf-map/ (see README).')),
      input,
    ));
  }

  // ── Legends (grouped inside one unified window below the main menu) ──

  private legendOpen = true;

  private renderLegends(): void {
    renderLegendBox(this.legendBox, this.legends, this.legendOpen, (open) => (this.legendOpen = open));
  }
}
