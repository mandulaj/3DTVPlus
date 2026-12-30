// Route planner: click points on the map, legs follow paths where a path is close enough and run
// straight otherwise. A bottom widget shows distance, ascent, descent and an elevation profile,
// and exports GPX. Dropped tracks can be opened in it and edited the same way.
import { idbDelete, idbPut } from './storage';
import { idbGetMigrated, KEYS, LEGACY_KEYS, readJson, writeJson } from './util/store';
import { viewPadding } from './ui/layout';
import { registerSheet, sheetClosed, sheetOpened } from './ui/sheetHost';
import { isPhone } from './ui/viewportMode';
import { status } from './ui/status';
import { ESC, RANK, offer, onEscape } from './clickRouter';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource } from 'maplibre-gl';
import { elevations } from './elevation';
import { interaction } from './interaction';
import { SLOT } from './map';
import { Network } from './network';
import type { DangerSampler, SnowSampler } from './layers/slf';
import { placeName } from './places';
import type { Recorded } from './tracks';
import { MODES, controlPoints, cumulativeTimes, type Mode } from './routeMath';
import { ANGLES, GRADES, SPEEDS, angleColour, buildGpx, gradeColour } from './plannerExport';
import { ASPECT_DIRS, ASPECT_HEX, aspectPolarWheelSvg } from './layers/topoOverlays';
import { fetchRouteMeteo, meteoColorHex, METEO_MODELS, type MeteoModel, type RouteMeteoSample } from './layers/meteoOverlay';
import { analyzeRouteSamples, aspectFromGradient, checkWildlifeHits, computeDailySunHours, computeRouteSunlit, extractContiguousRuns, solarIncidence, SUN_HOURS_STEPS, sunHoursColour, type Aspect } from './routeAnalysis';
import { FlyoverController } from './flyover';
import { h, info, toast } from './ui/dom';
import { metresBetween as metres, RAD, type Point } from './geo';
import { climb } from './trackStats';

const APP_TITLE = document.title;

interface Waypoint {
  at: Point;
  marker: maplibregl.Marker;
}
interface Leg {
  coords: Point[];
}
/** A state of the route to go back (or forward) to. */
interface Snapshot {
  points: Point[];
  legs: Point[][];
  name: string;
  nameEdited: boolean;
}

const SOURCE = 'plan';
const LINE = 'plan-line';
const ROUTER = 'https://brouter.de/brouter';
const PROFILE = 'hiking-mountain';
const COLOUR = '#ff2d6f';
const STEP = 30; // metres between profile samples
const SNAP_PIXELS = 14; // a click closer than this to a path follows it; further away the leg runs straight
const SNAP_MIN_METRES = 20;
// OpenStreetMap paths rarely sit exactly where the map image draws them: allow more slack.
const OSM_SNAP_PIXELS = 24;
const OSM_SNAP_MIN_METRES = 40;
const PREVIEW = 'plan-preview';
const GRADE = 'plan-grade';
const SELECT = 'plan-select';
const HAZARD_HL = 'plan-hazard-hl';
const ANGLE_REACH = 15; // metres either side of a point over which its slope is measured

type ColourBy = 'auto' | 'gradient' | 'snow' | 'angle' | 'aspect' | 'danger' | 'sun' | 'sun-day' | 'temp' | 'wind' | 'precip' | 'speed';
const PAUSE_SPEED = 0.3; // m/s: slower than this over a stretch counts as standing
const MAX_RECORDED_SAMPLES = 3000;

const lengthOf = (coords: Point[]) => coords.reduce((sum, c, i) => (i ? sum + metres(coords[i - 1], c) : 0), 0);

/** A path between two points along OpenStreetMap trails, or null unless both lie within `reach` metres of one. */
let routerNotice = 0;
/** Says once in a while that the path service is not answering, so straight legs are no surprise. */
function routerDown(): void {
  if (Date.now() - routerNotice < 120000) return;
  routerNotice = Date.now();
  toast('Path lookup (BRouter) is not answering: legs run straight for now. SAC routes on the map still work.', 'info');
}

async function routed(a: Point, b: Point, reach: number): Promise<Point[] | null> {
  try {
    const response = await fetch(`${ROUTER}?lonlats=${a.join(',')}|${b.join(',')}&profile=${PROFILE}&alternativeidx=0&format=geojson`, { signal: AbortSignal.timeout(10000) });
    if (response.status >= 500 || response.status === 429) routerDown();
    if (!response.ok) return null; // e.g. no path within reach of a point
    const coords = ((await response.json()).features?.[0]?.geometry?.coordinates ?? []) as number[][];
    if (coords.length < 2) return null;
    const path = coords.map((c): Point => [c[0], c[1]]);
    // The router starts from the nearest path however far away it is. Clicking well beside a path
    // means "go here", not "go to that path".
    if (metres(a, path[0]) > reach || metres(b, path[path.length - 1]) > reach) return null;
    // A long detour is not what a click on the map asks for either.
    if (lengthOf(path) > 6 * metres(a, b) + 500) return null;
    return path;
  } catch {
    routerDown(); // no connection to the service
    return null;
  }
}

export interface PlannerOptions {
  /** Route lines currently drawn on the map (SAC routes): legs follow these before anything else. */
  network: () => Point[][];
  /** Switch the snow map / the avalanche bulletin on in the viewer (a profile colouring was chosen that needs it). */
  requestSnow: () => void;
  requestDanger: () => void;
  /** The avalanche bulletin shown on the map, if any. */
  danger: () => DangerSampler | null;
  /** The snow map shown on the map, if any: drawn along the bottom of the profile. */
  snow: () => SnowSampler | null;
  /** Keep the finished route in the track list. */
  onSave: (name: string, coords: Point[]) => string;
  /** Make a link that carries this route and copy it. */
  onShare: (name: string, coords: Point[]) => void;
  /** The planner was closed. */
  onClose: () => void;
  /** Write changes back to the track being edited. False if that track is gone. */
  onUpdate: (id: string, name: string, coords: Point[]) => boolean;
  /** Editing or drawing started (e.g. dismiss any open map feature popup). */
  onEditStart?: () => void;
  /** Current sun time for sun/shadow exposure colouring. */
  sunTime?: () => Date;
  /** Switch the sun bar on when the user picks sun/shadow colouring. */
  requestSun?: () => void;
  /** Selected NWP weather model (ECMWF, ICON, AROME, GFS, Auto). */
  meteoModel?: () => MeteoModel;
}

/** How each activity shows in its picker: its icon and theme colour (as the menu's theme buttons). */
const MODE_LOOKS: Record<Mode, { icon: string; scale: string }> = {
  hiking: { icon: '🥾', scale: 'linear-gradient(90deg, #237100, #7cc45c)' },
  running: { icon: '🏃', scale: 'linear-gradient(90deg, #db2777, #f9a8d4)' },
  skitouring: { icon: '⛷️', scale: 'linear-gradient(90deg, #0033ff, #7c9cff)' },
  mountaineering: { icon: '🧗', scale: 'linear-gradient(90deg, #9b40de, #c99bf0)' },
  biking: { icon: '🚲', scale: 'linear-gradient(90deg, #e67e00, #fbbf6a)' },
};

/** The ways of colouring the route: an icon for what the colour shows, and its colour scale. */
const COLOUR_MODES: { value: ColourBy; label: string; icon: string; scale: string }[] = [
  { value: 'auto', label: 'Automatic', icon: '✨', scale: 'linear-gradient(90deg, #94a3b8, #cbd5e1)' },
  { value: 'gradient', label: 'Gradient', icon: '📈', scale: 'linear-gradient(90deg, #2563c9, #a9c8f5, #3fbf5a, #f7a58f, #d32f2f)' },
  { value: 'snow', label: 'Snow map', icon: '❄️', scale: 'linear-gradient(90deg, #e0f2fe, #7dd3fc, #2563eb, #4c1d95)' },
  { value: 'angle', label: 'Slope angle', icon: '📐', scale: 'linear-gradient(90deg, #ffe14d, #ff9800, #f44336, #c2185b, #8e24aa, #311b92)' },
  { value: 'aspect', label: 'Slope aspect', icon: '🧭', scale: 'linear-gradient(90deg, #2563eb, #06b6d4, #22c55e, #eab308, #f97316, #ef4444, #d946ef, #6366f1)' },
  { value: 'danger', label: 'Avalanche danger', icon: '⚠️', scale: 'linear-gradient(90deg, #ccff66, #ffff00, #ff9900, #ff0000)' },
  { value: 'sun', label: 'Sun / shadow (now)', icon: '☀️', scale: 'linear-gradient(90deg, #fde047, #f59e0b, #475569, #1e293b)' },
  { value: 'sun-day', label: 'Daily sun hours', icon: '🌤️', scale: 'linear-gradient(90deg, #334155, #94a3b8, #fde68a, #f59e0b)' },
  { value: 'temp', label: 'Temperature', icon: '🌡️', scale: 'linear-gradient(90deg, #3b82f6, #a5f3fc, #fde047, #f97316, #dc2626)' },
  { value: 'wind', label: 'Wind', icon: '💨', scale: 'linear-gradient(90deg, #d1fae5, #34d399, #8b5cf6, #6d28d9)' },
  { value: 'precip', label: 'Precipitation', icon: '🌧️', scale: 'linear-gradient(90deg, #e0f2fe, #60a5fa, #1d4ed8, #312e81)' },
  { value: 'speed', label: 'Recorded speed', icon: '⏱️', scale: 'linear-gradient(90deg, #22c55e, #eab308, #ef4444)' },
];

export class Planner {
  private root = h('div', { id: 'planner' });
  private points: Waypoint[] = [];
  private legs: Leg[] = [];
  private drawing: 'end' | 'start' | null = null;
  private snap = true;
  private opened = false;
  private nameEdited = false;
  private nameInput = h('input', { type: 'text', class: 'plan-name', value: 'New route', title: 'Route name (click to rename)', oninput: () => {
    this.nameEdited = true;
    this.storeSoon();
    this.storeDraft();
    this.showTitle();
  } });
  private stats = h('div', { class: 'plan-stats' });
  private chart = h('div', { class: 'plan-chart' });
  private hint = h('div', { class: 'muted plan-hint' });
  /** Values under the cursor, on a line of their own above the profile so they cover nothing. */
  private readout = h('span', { class: 'plan-readout' });
  private readoutRow = h('div', { class: 'plan-readout-row' }, this.readout);
  /** Fingers have no double click: the profile zoomed in, this shows the whole route again. */
  private wholeBtn = h('button', { type: 'button', class: 'plan-whole', hidden: true, title: 'Show the whole route on the profile', onclick: () => this.wholeRoute() }, '↔ Whole route');
  private hover = new maplibregl.Marker({ element: h('div', { class: 'plan-hover' }) });
  /** Saved camera pose while temporarily peeking at an off-screen point hovered on the elevation chart. */
  private hoverSavedView: { center: maplibregl.LngLat; zoom: number; bearing: number; pitch: number } | null = null;
  private hoverPanAt = 0;
  /** `angle`: terrain steepness in degrees at each sample (empty if unknown). */
  private profile: { coords: Point[]; distance: number[]; height: number[]; terrain: number[]; angle: number[]; dzdx: number[]; dzdy: number[]; aspect: Aspect[]; recEle: number[] | null; time: (number | null)[] | null } | null = null;
  private wildlifeZones: string[] = [];
  private wildlifeHitIndices: number[] = [];
  private wildlifeAbort: AbortController | null = null;
  private hazardHighlight: 'steep' | 'wildlife' | 'sun' | null = null;
  private sunlitMask: boolean[] | null = null;
  private sunlitKey = '';
  private sunlitToken = 0;
  private dailySunHours: number[] | null = null;
  private dailySunKey = '';
  private dailySunToken = 0;
  private routeMeteo: RouteMeteoSample[] | null = null;
  private routeMeteoKey = '';
  private routeMeteoToken = 0;
  private routeMeteoAbort: AbortController | null = null;
  private useStartTime = false;
  private startTimeInput!: HTMLInputElement;
  private sampleEtaMs: number[] | null = null;
  private hazards = h('div', { class: 'plan-hazards', hidden: true });
  private flyover!: FlyoverController;
  private flyBtn!: HTMLButtonElement;
  private flyStopBtn!: HTMLButtonElement;
  private closeMenu = (): boolean => false;
  private flySpeedBtn!: HTMLButtonElement;
  private profileToken = 0;
  private profileTimer: number | undefined;
  private lastClick = { time: 0, x: 0, y: 0 };
  private graph: { lines: Point[][]; network: Network } | null = null;
  /** `settled`: the path lookup for this leg has answered, so `coords` is what a click should add. */
  private preview: { from: Point; to: Point; coords: Point[]; settled: boolean; snapped: boolean } | null = null;
  private previewTimer: number | undefined;
  private previewToken = 0;
  private dragging = false;
  private mode: Mode = 'hiking';
  private speeds = Object.fromEntries(Object.entries(MODES).map(([id, mode]) => [id, mode.flat])) as Record<Mode, number>;
  private history: Snapshot[] = [];
  private future: Snapshot[] = [];
  private colourBy: ColourBy = 'auto';
  private colourSelect!: HTMLSelectElement;

  constructor(
    private map: maplibregl.Map,
    private options: PlannerOptions,
  ) {
    document.body.append(this.root);
    // `edit` controls are hidden while a track is only being viewed.
    const button = (label: string, title: string, onclick: () => void, kind = 'edit') => h('button', { type: 'button', class: kind, title, onclick }, label);
    Object.assign(this.speeds, readJson(KEYS.plannerSpeeds, {}));
    // Activity, colouring and path-following are remembered like the speeds.
    const prefs = readJson<{ mode?: string; colourBy?: string; snap?: boolean }>(KEYS.plannerPrefs, {});
    if (prefs.mode && prefs.mode in MODES) this.mode = prefs.mode as Mode;
    if (typeof prefs.colourBy === 'string') this.colourBy = prefs.colourBy as ColourBy;
    if (typeof prefs.snap === 'boolean') this.snap = prefs.snap;
    const snapBox = h('input', {
      type: 'checkbox',
      checked: this.snap,
      onchange: () => {
        this.snap = snapBox.checked;
        this.storePrefs();
      },
    });
    const speedInput = h('input', {
      type: 'number',
      class: 'plan-speed',
      min: '0.5',
      max: '40',
      step: '0.5',
      value: String(this.speeds[this.mode]),
      title: 'Speed on flat ground (km/h)',
      onchange: () => {
        const value = Number(speedInput.value);
        if (!(value > 0)) return;
        this.speeds[this.mode] = value;
        writeJson(KEYS.plannerSpeeds, this.speeds); // else kept for this session
        this.render();
      },
    });
    const modeSelect = h('select', {
      title: 'Activity for the time estimate',
      onchange: () => {
        this.mode = modeSelect.value as Mode;
        speedInput.value = String(this.speeds[this.mode]);
        this.storePrefs();
        this.render();
      },
    });
    for (const [id, mode] of Object.entries(MODES)) modeSelect.append(h('option', { value: id, selected: id === this.mode }, mode.name));
    this.setActivity = (mode) => {
      if (mode === this.mode) return;
      this.mode = mode;
      modeSelect.value = mode;
      speedInput.value = String(this.speeds[mode]);
      modePicker.sync();
      if (this.opened) this.render();
    };
    const modePicker = this.themedPicker(
      modeSelect,
      Object.entries(MODES).map(([value, mode]) => ({ value, label: mode.name, ...MODE_LOOKS[value as Mode] })),
      'Activity for the time estimate',
    );
    this.colourSelect = h('select', {
      title: 'Colour',
      'aria-label': 'Colour',
      onchange: () => {
        this.colourBy = this.colourSelect.value as ColourBy;
        this.storePrefs();
        // Choosing a colouring switches on the layer it reads from; it shows as soon as that has loaded.
        if (this.colourBy === 'snow' && !this.options.snow()?.shown) this.options.requestSnow();
        if (this.colourBy === 'danger' && !this.options.danger()) this.options.requestDanger();
        if (this.colourBy === 'sun' || this.colourBy === 'sun-day') this.options.requestSun?.();
        this.render();
      },
    });
    for (const { value, label } of COLOUR_MODES) {
      this.colourSelect.append(h('option', { value, selected: value === this.colourBy }, label));
    }
    const colourPicker = this.themedPicker(this.colourSelect, COLOUR_MODES, 'Colour the route by…');
    this.syncColourPicker = () => {
      this.colourSelect.value = this.colourBy;
      colourPicker.sync();
    };
    const startTimeBox = h('input', {
      type: 'checkbox',
      onchange: () => {
        this.useStartTime = startTimeBox.checked;
        this.startTimeInput.disabled = !this.useStartTime;
        this.render();
      },
    });
    this.startTimeInput = h('input', {
      type: 'time',
      class: 'plan-time',
      value: '07:00',
      disabled: true,
      title: 'Tour start time',
      onchange: () => this.render(),
    });
    this.flyover = new FlyoverController(map);
    this.flySpeedBtn = h('button', { type: 'button', class: 'always', hidden: true, title: 'Flyover speed', onclick: () => this.flyover.cycleSpeed() }, '1×');
    this.flyStopBtn = h('button', { type: 'button', class: 'always', hidden: true, title: 'Stop the flyover', onclick: () => this.flyover.stop() }, '⏹');
    this.flyBtn = button(
      '▶ Flyover',
      '3D fly-along with the profile',
      () => {
        if (this.flyover.isPlaying) {
          this.flyover.stop();
          return;
        }
        const p = this.profile;
        if (!p || p.coords.length < 2) return toast('Add at least two points first.');
        this.flyover.start(
          p.coords,
          (coord, fraction) => {
            this.hover.setLngLat(coord).addTo(this.map);
            this.showChartAtFraction(fraction);
          },
          (playing, speed) => {
            this.flyBtn.textContent = playing ? '⏹ Stop' : '▶ Flyover';
            this.flySpeedBtn.hidden = !playing;
            this.flyStopBtn.hidden = !playing;
            this.flySpeedBtn.textContent = `${speed}×`;
            if (!playing) {
              this.hover.remove();
              this.chart.querySelector('.plan-cursor')?.setAttribute('visibility', 'hidden');
              this.readout.textContent = '';
            }
          },
        );
      },
      'always',
    );
    // Less used actions sit in a "⋯" menu (put in <body> when opened; it copies the planner's state classes).
    const menu = h('div', { class: 'plan-menu', hidden: true });
    const menuBtn = h('button', { type: 'button', class: 'always plan-menu-btn', title: 'More actions', 'aria-expanded': 'false' }, '⋯');
    const closeMenu = (this.closeMenu = (): boolean => {
      if (menu.hidden) return false;
      menu.hidden = true;
      menuBtn.setAttribute('aria-expanded', 'false');
      return true;
    });
    menuBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (closeMenu()) return;
      const r = menuBtn.getBoundingClientRect();
      // The menu lives in <body>: inside the planner its blur (glass) would make the planner the frame of
      // `position: fixed` and put it off-screen. It takes the planner's state for its show/hide rules.
      if (menu.parentElement !== document.body) document.body.append(menu);
      menu.className = ['plan-menu', ...['readonly', 'linked', 'drawing', 'has-recorded-heights'].filter((c) => this.root.classList.contains(c))].join(' ');
      menu.hidden = false;
      menuBtn.setAttribute('aria-expanded', 'true');
      // Fixed so the scrolling bar does not clip it; opens above the button when there is no room below.
      const below = r.bottom + 4;
      menu.style.left = `${Math.round(Math.max(8, Math.min(r.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 8)))}px`;
      menu.style.top = `${Math.round(below + menu.offsetHeight > window.innerHeight - 8 ? Math.max(8, r.top - menu.offsetHeight - 4) : below)}px`;
    });
    // A choice closes the menu (the flyover keeps running and its button turns into "Stop").
    menu.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('button')) closeMenu();
    });
    document.addEventListener('pointerdown', (event) => {
      const t = event.target as Node;
      if (!menu.hidden && !menu.contains(t) && !menuBtn.contains(t)) closeMenu();
    });
    onEscape(ESC.bubble, closeMenu);
    menu.append(
      button('Copy', 'Save a separate copy', () => this.copy(), 'edit linked'),
      button('Reverse', 'Swap start and finish', () => this.reverse(), 'always'),
      this.flyBtn,
      button('🔗 Share', 'Copy a link to this route', () => this.share(), 'always'),
      button('Export GPX', 'Download as GPX', () => this.exportGpx(), 'always'),
    );
    this.root.append(
      h(
        'div',
        { class: 'plan-bar' },
        this.nameInput,
        // The settings: part of the bar on a wide screen, their own sideways-scrolling row on a phone.
        h(
          'div',
          { class: 'plan-settings' },
          h('label', { class: 'plan-snap edit', title: 'Snap legs to paths and SAC routes' }, snapBox, 'Follow paths'),
          h('div', { class: 'plan-snap' }, this.colourSelect, colourPicker.button),
          h('div', { class: 'plan-snap' }, modeSelect, modePicker.button, h('label', { class: 'plan-speed-wrap' }, speedInput, 'km/h')),
          h('label', { class: 'plan-snap', title: 'Evaluate weather at arrival times' }, startTimeBox, 'Start', this.startTimeInput),
          h('label', { class: 'plan-snap recorded-only', title: 'Use device heights, not terrain' }, this.recordedHeights, 'Recorded heights'),
        ),
        button('✓ Done', 'Finish adding points (Enter)', () => this.finish(), 'drawing-only plan-done'),
        button('+ Extend', 'Add points from the finish', () => this.setDrawing('end'), 'edit not-drawing'),
        button('↶', 'Undo (Ctrl+Z)', () => this.undo()),
        button('↷', 'Redo (Ctrl+Y)', () => this.redo()),
        button('Clear', 'Remove all points', () => this.clear()),
        button('Save', 'Save to my tracks', () => this.save(), 'edit unlinked'),
        button('✎ Edit', 'Move, add and remove points', () => this.edit(), 'view'),
        button('Save', 'Save to my tracks', () => this.save(), 'view unlinked'),
        this.flyStopBtn,
        this.flySpeedBtn,
        menuBtn,
        button('✕', 'Close the planner', () => this.close(), 'always plan-close'),
      ),
      this.hazards,
      this.readoutRow,
      h('div', { class: 'plan-body' }, this.stats, this.chart, this.wholeBtn),
      this.hint,
    );

    map.on('click', (event) => this.onClick(event));
    // Escape: ends drawing; pressed again (or when not drawing) it clears the profile selection.
    onEscape(ESC.drawing, () => {
      if (!this.opened || !this.drawing) return false;
      this.finish();
      return true;
    });
    onEscape(ESC.selection, () => {
      if (!this.opened || !this.selection) return false;
      this.select(null);
      return true;
    });
    map.on('mousemove', (event) => this.onMove(event));
    map.on('mouseout', () => this.clearPreview());
    map.on('dragstart', () => (this.hoverSavedView = null));
    map.on('wheel', () => (this.hoverSavedView = null));
    map.on('dblclick', (event) => {
      if (!this.opened || !this.drawing) return;
      event.preventDefault();
      this.finish();
    });
    window.addEventListener('keydown', (event) => {
      if (!this.opened || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      const key = event.key.toLowerCase();
      if (this.drawing && key === 'enter') this.finish();
      else if (this.readonly) return;
      else if ((event.ctrlKey || event.metaKey) && key === 'z' && !event.shiftKey) {
        event.preventDefault();
        this.undo();
      } else if ((event.ctrlKey || event.metaKey) && (key === 'y' || (key === 'z' && event.shiftKey))) {
        event.preventDefault();
        this.redo();
      }
    });
    // Pointer events cover mouse, pen and touch alike.
    this.chart.addEventListener('pointerdown', (event) => {
      this.onViewedLineClick(); // working with the profile: a route bubble still open goes away
      if (this.trackPinch(event)) return; // second finger: zooming, not selecting
      this.onChartDown(event);
      this.onChartPan(event);
    });
    // The planner's height varies (statistics, wrapping toolbar): tell the page, so the sun bar
    // and the layer panel can stay clear of it.
    new ResizeObserver(() => document.documentElement.style.setProperty('--planner-height', `${this.root.offsetHeight}px`)).observe(this.root);
    this.chart.addEventListener('auxclick', (event) => event.preventDefault()); // no paste / autoscroll on middle click
    this.chart.addEventListener('wheel', (event) => this.onChartWheel(event), { passive: false });
    this.chart.addEventListener('dblclick', () => this.wholeRoute());
    // On a phone one card at a time: another one hides the planner (its route stays) until it closes.
    registerSheet('planner', {
      close: () => this.close(),
      cover: (covered) => {
        this.closeMenu();
        this.root.classList.toggle('covered', covered);
        document.body.classList.toggle('planner-covered', covered);
      },
      // The back gesture closes a track being viewed; a route being planned stays (Esc rules first).
      back: () => {
        if (!this.readonly) return false;
        this.close();
        return true;
      },
    });
    this.chart.addEventListener('pointermove', (event) => this.onChartHover(event));
    this.chart.addEventListener('pointerleave', () => {
      this.hover.remove();
      this.readout.textContent = '';
      this.restoreHoverView();
    });
  }

  private wholeRoute(): void {
    if (!this.zoom) return;
    this.zoom = null;
    this.render();
  }

  /** Redraw statistics and profile (something they depend on changed outside). */
  refresh(): void {
    if (this.opened) this.render();
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** Open with an empty route, ready to click points. */
  open(): void {
    if (this.readonly) {
      this.link(null);
      this.recorded = null;
    }
    this.options.onEditStart?.();
    this.setReadonly(false);
    this.show();
    if (!this.points.length) this.setDrawing('end');
  }

  /** Put a point here: the next point of the route being edited, or the first of a new route if the planner was closed. */
  startAt(at: Point): void {
    // With the planner closed this means a new route; the previous one stays reachable with undo.
    const fresh = !this.opened || this.readonly;
    this.options.onEditStart?.();
    this.setReadonly(false);
    this.show();
    this.checkpoint();
    if (fresh) {
      this.link(null);
      this.recorded = null;
    }
    if (fresh && this.points.length) {
      this.reset();
      this.nameEdited = false;
      this.nameInput.value = 'New route';
    }
    this.setDrawing('end');
    this.add(at, 'end');
  }

  /** The line of the route being planned or viewed (empty if none). */
  get line(): Point[] {
    return this.isOpen ? this.coords() : [];
  }

  get hasRoute(): boolean {
    return this.points.length > 0;
  }

  /** Open an existing track for viewing and editing. */
  /** Show a track with its profile and statistics, without edit handles. "Edit" switches to editing. */
  view(name: string, coords: Point[], trackId: string | null = null, recorded: Recorded | null = null): void {
    if (this.opened && !this.readonly) this.dropDraft(); // the route being drawn gives way to this track
    this.link(trackId);
    this.previewing = false;
    // Only usable if it lines up with the points point for point.
    this.recorded = recorded && [recorded.ele, recorded.time].every((list) => !list || list.length === coords.length) ? recorded : null;
    this.recordedHeights.checked = false;
    this.show();
    this.reset();
    this.history = [];
    this.future = [];
    if (coords.length < 2) return;
    this.setReadonly(true);
    this.nameInput.value = name.replace(/\.(gpx|tcx|fit)$/i, '');
    this.nameEdited = true;
    this.points = [this.waypoint(coords[0]), this.waypoint(coords[coords.length - 1])];
    for (const point of this.points) point.marker.setDraggable(false);
    this.legs = [{ coords: coords.slice() }];
    this.setDrawing(null);
    this.changed();
  }

  /**
   * A route clicked on the map, shown like a track: from there it can be named, saved or edited.
   * Not while a route of one's own is being edited: that would throw it away.
   */
  showRoute(name: string, coords: Point[], asked = false): 'shown' | 'editing' | 'viewing' {
    if (this.opened && !this.readonly && this.points.length) return 'editing';
    // A track opened from the list (or a shared one) stays until the user asks for the route's profile.
    if (this.opened && this.readonly && !this.previewing && !asked) return 'viewing';
    this.view(name, coords);
    this.previewing = true;
    return 'shown';
  }
  /** The viewer shows a route clicked on the map, not a track of the user's: the next click may replace it. */
  private previewing = false;

  /** From viewing to editing the same track. */
  private edit(): void {
    if (this.recorded) toast('Editing turns this recording into a plain route: recorded times and heights no longer apply.', 'info');
    const coords = this.coords();
    if (coords.length > 1) this.load(this.nameInput.value, coords, this.trackId);
  }

  private readonly = false;
  /** Heights and times a device recorded for the track being viewed (unedited tracks only). */
  private recorded: Recorded | null = null;
  private recordedHeights = h('input', { type: 'checkbox', onchange: () => this.render() });
  /** Track in the list that this route is: edits are written back to it. */
  private trackId: string | null = null;
  private storeTimer: number | undefined;

  private link(trackId: string | null): void {
    clearTimeout(this.storeTimer);
    this.trackId = trackId;
    this.root.classList.toggle('linked', trackId !== null);
  }

  /** Editing a track from the list changes that track: written back shortly after each change. */
  private storePrefs(): void {
    // "Recorded speed" only exists for a recording: not a choice to come back to.
    writeJson(KEYS.plannerPrefs, { mode: this.mode, colourBy: this.colourBy === 'speed' ? 'auto' : this.colourBy, snap: this.snap });
  }

  private draftTimer: number | undefined;
  /** An unsaved route is written to browser storage shortly after each change, so a reload does not lose it. */
  private storeDraft(): void {
    clearTimeout(this.draftTimer);
    if (this.readonly || !this.opened) return;
    this.draftTimer = window.setTimeout(() => {
      const coords = this.coords();
      // Saved to the track list (linked) or emptied: nothing left to rescue.
      if (this.trackId || coords.length < 2) void idbDelete('kv', KEYS.plannerDraft).catch(() => {});
      else void idbPut('kv', KEYS.plannerDraft, { v: 1, name: this.name(), edited: this.nameEdited, coords }).catch(() => {});
    }, 800);
  }

  private dropDraft(): void {
    clearTimeout(this.draftTimer);
    void idbDelete('kv', KEYS.plannerDraft).catch(() => {});
  }

  /** Brings back the route that was being drawn when the page was last closed. */
  async restoreDraft(): Promise<boolean> {
    const draft = await idbGetMigrated<{ v?: number; name?: string; edited?: boolean; coords?: Point[] }>(KEYS.plannerDraft, LEGACY_KEYS.plannerDraft).catch(() => undefined);
    const coords = (draft?.coords ?? []).filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]));
    if (this.opened || coords.length < 2) return false;
    this.load(String(draft?.name ?? 'New route'), coords, null, false);
    this.nameEdited = draft?.edited !== false; // a suggested name may still be replaced by a better suggestion
    this.setDrawing(null);
    toast('Your unsaved route is back. Save it to keep it in the track list, or Clear to drop it.', 'info');
    return true;
  }

  private storeSoon(): void {
    clearTimeout(this.storeTimer);
    if (!this.trackId || this.readonly) return;
    this.storeTimer = window.setTimeout(() => {
      const coords = this.coords();
      if (!this.trackId || this.readonly || coords.length < 2) return;
      if (!this.options.onUpdate(this.trackId, this.name(), coords)) this.link(null); // removed from the list meanwhile
    }, 700);
  }

  private setReadonly(on: boolean): void {
    this.readonly = on;
    this.root.classList.toggle('readonly', on);
    this.nameInput.readOnly = on && this.trackId !== null; // a track not in the list yet can be named before saving
  }

  load(name: string, coords: Point[], trackId: string | null = null, fit = true): void {
    this.options.onEditStart?.();
    this.link(trackId);
    this.recorded = null;
    this.setReadonly(false);
    this.show();
    this.checkpoint();
    this.reset();
    if (coords.length < 2) return;
    this.nameInput.value = name.replace(/\.(gpx|tcx|fit)$/i, '');
    this.nameEdited = true;
    // Control points along the track, so any part can be dragged without disturbing the rest.
    // The legs between them keep the recorded line exactly.
    const keep = controlPoints(coords);
    this.points = keep.map((i) => this.waypoint(coords[i]));
    this.legs = keep.slice(1).map((end, k) => ({ coords: coords.slice(keep[k], end + 1) }));
    this.setDrawing('end');
    this.changed();
    if (!fit) return;
    const bounds = coords.reduce((b, c) => b.extend(c), new maplibregl.LngLatBounds(coords[0], coords[0]));
    this.map.fitBounds(bounds, { padding: viewPadding(280), maxZoom: 15 });
  }

  close(): void {
    const wasOpen = this.opened;
    if (wasOpen && !this.readonly) this.dropDraft(); // closing is a decision; a reload is not
    this.opened = false;
    this.closeMenu();
    this.showTitle();
    this.setDrawing(null);
    if (wasOpen) this.options.onClose();
    this.root.classList.remove('open');
    document.body.classList.remove('planner-open');
    sheetClosed('planner');
    this.map.doubleClickZoom.enable();
    this.flyover.stop();
    this.wildlifeZones = [];
    this.wildlifeHitIndices = [];
    this.hazardHighlight = null;
    (this.map.getSource(HAZARD_HL) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
    if (this.map.getLayer(HAZARD_HL)) this.map.setLayoutProperty(HAZARD_HL, 'visibility', 'none');
    this.wildlifeAbort?.abort();
    this.hover.remove();
    this.restoreHoverView();
    for (const marker of this.selectEnds) marker.remove();
    for (const point of this.points) point.marker.remove();
    for (const id of [LINE, `${LINE}-casing`, GRADE, SELECT, PREVIEW]) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', 'none');
  }

  private show(): void {
    this.opened = true;
    this.root.classList.add('open');
    document.body.classList.add('planner-open');
    sheetOpened('planner');
    this.map.doubleClickZoom.disable(); // double click ends the route instead
    if (!this.map.getSource(SOURCE)) {
      this.map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      const line = { type: 'line' as const, source: SOURCE, layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const } };
      this.map.addLayer({ ...line, id: `${LINE}-casing`, paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 } }, SLOT.plan);
      this.map.addLayer({ ...line, id: LINE, paint: { 'line-color': COLOUR, 'line-width': 4.5 } }, SLOT.plan);
      // Part of the route selected on the profile: a wide band under the line.
      this.map.addSource(SELECT, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({ ...line, id: SELECT, source: SELECT, paint: { 'line-color': '#ffd60a', 'line-width': 16, 'line-opacity': 0.75 } }, `${LINE}-casing`);
      // Highlighted hazard/sun sections when clicking a warning bubble.
      this.map.addSource(HAZARD_HL, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({ ...line, id: HAZARD_HL, source: HAZARD_HL, paint: { 'line-color': ['coalesce', ['get', 'colour'], '#facc15'], 'line-width': 15, 'line-opacity': 0.85 } }, `${LINE}-casing`);
      // The same line cut into stretches coloured by steepness ("Gradient" option).
      this.map.addSource(GRADE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({ ...line, id: GRADE, source: GRADE, paint: { 'line-color': ['get', 'colour'], 'line-width': 4.5 } }, SLOT.plan);
      // What the next click would add, while drawing.
      this.map.addSource(PREVIEW, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      this.map.addLayer({ id: PREVIEW, type: 'line', source: PREVIEW, layout: { 'line-join': 'round' }, paint: { 'line-color': COLOUR, 'line-width': 3, 'line-dasharray': [1.2, 1.6] } }, SLOT.plan);
    }
    for (const id of [LINE, `${LINE}-casing`, GRADE, SELECT, HAZARD_HL, PREVIEW]) this.map.setLayoutProperty(id, 'visibility', 'visible');
    for (const point of this.points) point.marker.addTo(this.map);
    this.changed();
  }

  // ── editing ──

  private setDrawing(mode: 'end' | 'start' | null): void {
    this.drawing = this.opened ? mode : null;
    if (this.drawing !== null) interaction.setMode('draw-route');
    else if (interaction.mode === 'draw-route') interaction.setMode('explore');
    if (!this.drawing) this.clearPreview();
    this.map.getCanvas().style.cursor = this.drawing ? 'crosshair' : '';
    this.root.classList.toggle('drawing', this.drawing !== null);
    this.updateEndpointClasses();
    this.renderHint();
  }

  /** A short mode chip under the chart; how to use the current mode is in its ⓘ. */
  private renderHint(): void {
    const follow = 'Click on a path to follow it, beside it to go straight. Double-click or Enter to finish.';
    const [chip, help] =
      this.drawing === 'start'
        ? ['Extending from start', `${follow} Click the finish dot to extend from the finish.`]
        : this.drawing === 'end' && this.points.length > 1
          ? ['Extending from finish', `${follow} Click the start dot to extend from the start.`]
          : this.drawing
            ? ['Drawing', `The dotted line shows what the next click adds. ${follow}`]
            : this.readonly
              ? ['Viewing track', 'Drag across the profile to measure a part of it (on a touch screen: hold, then drag; a plain drag slides a zoomed profile). "Edit" lets you change the track; "Save" adds it to your tracks.']
              : this.points.length
                ? [
                    this.trackId ? 'Editing saved track' : 'Editing',
                    (this.trackId ? 'Changes are saved to this track. ' : '"Save" adds the route to your tracks (kept after reload). ') +
                      'Click "+ Extend" or the start/finish dot to add points, click the line to insert a point, drag points to move them, right-click a point to delete it.',
                  ]
                : ['', ''];
    if (!chip) {
      this.hint.replaceChildren();
      return;
    }
    const notes =
      ' Times use the speed on flat ground; slopes are timed by a model for the chosen activity. "Colour" picks what the profile and route line show; slope angle and danger are orientation only, not a risk assessment. "Start" evaluates sun and weather at your predicted arrival times.';
    this.hint.replaceChildren(h('span', { class: 'plan-mode' }, chip), info(help + notes));
  }

  private updateEndpointClasses(): void {
    const active = this.drawing === 'end' ? this.points.length - 1 : this.drawing === 'start' ? 0 : -1;
    this.points.forEach((point, i) => {
      point.marker.getElement().classList.toggle('active-end', i === active);
    });
  }

  private finish(): void {
    this.setDrawing(null);
    void this.suggestName();
  }

  /** Set by the app: a click on the track being viewed or on its profile (it only dismisses the map bubble). */
  onViewedLineClick: () => void = () => {};
  /** Switches the activity for the time estimate (the app follows the theme buttons with it). */
  setActivity: (mode: Mode) => void = () => {};

  private onClick(event: maplibregl.MapMouseEvent): void {
    if (this.opened && this.readonly && this.map.getLayer(LINE)) {
      // A track being viewed: a click on it is taken here, so the route lying under it does not open
      // its bubble (and replace the track) again; it just puts away a bubble still open.
      const { x, y } = event.point;
      if (this.map.queryRenderedFeatures([[x - 7, y - 7], [x + 7, y + 7]], { layers: [`${LINE}-casing`] }).length) {
        offer(event, RANK.tool, () => this.onViewedLineClick());
      }
      return;
    }
    if (!this.opened || this.readonly) return;
    const now = performance.now();
    const repeat = now - this.lastClick.time < 350 && Math.hypot(event.point.x - this.lastClick.x, event.point.y - this.lastClick.y) < 6;
    this.lastClick = { time: now, x: event.point.x, y: event.point.y };
    const at: Point = [event.lngLat.lng, event.lngLat.lat];

    if (this.drawing) {
      if (repeat) return; // second click of a double click
      // The hover preview already shows the leg for this spot: use it as it is.
      const ready = this.preview?.settled && metres(this.preview.to, at) < this.reach() / 4 ? { coords: this.preview.coords, snapped: this.preview.snapped } : undefined;
      this.clearPreview();
      this.checkpoint();
      this.add(at, this.drawing, ready);
      return;
    }
    // Not drawing: a click on the line inserts a point there.
    if (!this.map.getLayer(LINE)) return;
    const { x, y } = event.point;
    if (this.map.queryRenderedFeatures([[x - 7, y - 7], [x + 7, y + 7]], { layers: [`${LINE}-casing`] }).length) {
      // The route being edited comes before anything lying under it.
      offer(event, RANK.tool, () => {
        this.checkpoint();
        this.insert(at);
      });
    }
  }

  private waypoint(at: Point): Waypoint {
    const element = h('div', { class: 'plan-point' });
    const marker = new maplibregl.Marker({ element, draggable: true }).setLngLat(at);
    if (this.opened) marker.addTo(this.map);
    const point: Waypoint = { at, marker };
    const placed = performance.now();
    // Markers sit above the map canvas: their clicks never reach the map's own click handler.
    element.addEventListener('click', (event) => {
      event.stopPropagation();
      if (this.readonly) return;
      const index = this.points.indexOf(point);
      if (this.drawing) {
        // Clicking the opposite end switches drawing to that end; clicking the active end takes it back; any middle point ends drawing.
        const active = this.drawing === 'end' ? this.points.length - 1 : 0;
        const opposite = this.drawing === 'end' ? 0 : this.points.length - 1;
        if (this.points.length > 1 && index === opposite) {
          this.setDrawing(this.drawing === 'end' ? 'start' : 'end');
          return;
        }
        if (index !== active) return this.finish();
        // The second click of a double click lands on the new point's marker: that means "finish".
        if (performance.now() - placed < 700) return this.finish();
        this.checkpoint();
        this.remove(index);
        if (!this.points.length) this.setDrawing('end');
        return;
      }
      if (index === this.points.length - 1) this.setDrawing('end');
      else if (index === 0) this.setDrawing('start');
      else if (index > 0) {
        // Touch-accessible deletion for intermediate waypoints (iOS does not fire contextmenu on markers).
        const removeBtn = h('button', { type: 'button', class: 'plan-remove-pt' }, 'Remove point');
        const tip = new maplibregl.Popup({ closeButton: false, offset: 12 }).setLngLat(point.at).setDOMContent(removeBtn).addTo(this.map);
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          tip.remove();
          const current = this.points.indexOf(point);
          if (current >= 0) {
            this.checkpoint();
            this.remove(current);
          }
        });
      }
    });
    element.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.readonly) return;
      this.checkpoint();
      this.remove(this.points.indexOf(point));
    });
    // An end point being dragged: its leg disappears and the dotted preview shows what releasing
    // it here would give, exactly as when placing a new point.
    const endLeg = (): { leg: number; neighbour: Point } | null => {
      const index = this.points.indexOf(point);
      if (this.points.length < 2) return null;
      if (index === this.points.length - 1) return { leg: index - 1, neighbour: this.points[index - 1].at };
      if (index === 0) return { leg: 0, neighbour: this.points[1].at };
      return null;
    };
    marker.on('dragstart', () => {
      this.checkpoint();
      this.dragging = true;
      const end = endLeg();
      if (end) {
        this.legs[end.leg].coords = [];
        this.drawLine();
      }
    });
    marker.on('drag', () => {
      const end = endLeg();
      const { lng, lat } = marker.getLngLat();
      if (end) this.previewLeg(end.neighbour, [lng, lat]);
    });
    marker.on('dragend', () => {
      this.dragging = false;
      const { lng, lat } = marker.getLngLat();
      point.at = [lng, lat];
      const index = this.points.indexOf(point);
      const end = endLeg();
      const ready = end && this.preview?.settled && metres(this.preview.to, point.at) < 1 ? { coords: this.preview.coords, snapped: this.preview.snapped } : null;
      this.clearPreview();
      if (end && ready) {
        if (ready.snapped) {
          // Previews run from the neighbour to the snapped spot on the path.
          const snapped = ready.coords[ready.coords.length - 1];
          point.at = snapped;
          point.marker.setLngLat(snapped);
          this.legs[end.leg].coords = index === 0 ? ready.coords.slice().reverse() : ready.coords.slice();
        } else {
          this.legs[end.leg].coords = index === 0 ? [point.at, end.neighbour] : [end.neighbour, point.at];
        }
      } else {
        if (this.snap && index > 0 && index < this.points.length - 1) {
          const snapped = this.snapToNetwork(point.at);
          if (snapped) {
            point.at = snapped;
            point.marker.setLngLat(snapped);
          }
        }
        if (index === 0) {
          if (index < this.points.length - 1) void this.connect(0, 'start');
        } else if (index === this.points.length - 1) {
          if (index > 0) void this.connect(index - 1, 'end');
        } else {
          void this.connect(index - 1, 'end');
          void this.connect(index, 'none');
        }
      }
      this.changed();
    });
    return point;
  }

  private add(at: Point, where: 'end' | 'start', ready?: { coords: Point[]; snapped: boolean }): void {
    if (!this.points.length && this.snap) at = this.snapToNetwork(at) ?? at;
    const placedAt = ready?.snapped ? ready.coords[ready.coords.length - 1] : at;
    const point = this.waypoint(placedAt);
    if (where === 'end') {
      if (this.points.length === 1 && ready?.snapped && metres(this.points[0].at, ready.coords[0]) > 0.5) {
        this.points[0].at = ready.coords[0];
        this.points[0].marker.setLngLat(ready.coords[0]);
      }
      this.points.push(point);
      if (this.points.length > 1) {
        const from = this.points[this.points.length - 2].at;
        this.legs.push({ coords: ready ? ready.coords.slice() : [from, placedAt] });
        if (!ready) void this.connect(this.legs.length - 1, this.points.length === 2 ? 'both' : 'end');
      }
    } else {
      if (this.points.length === 1 && ready?.snapped && metres(this.points[0].at, ready.coords[0]) > 0.5) {
        this.points[0].at = ready.coords[0];
        this.points[0].marker.setLngLat(ready.coords[0]);
      }
      this.points.unshift(point);
      if (this.points.length > 1) {
        const to = this.points[1].at;
        // Previews are drawn from the existing point outward: turn it round for a new start.
        this.legs.unshift({ coords: ready ? ready.coords.slice().reverse() : [placedAt, to] });
        if (!ready) void this.connect(0, this.points.length === 2 ? 'both' : 'start');
      }
    }
    if (this.points.length === 1) void this.suggestName();
    this.changed();
  }

  /** Replace leg `index` by a path between its two points (straight at once, routed when the answer arrives). */
  private async connect(index: number, snapEnds: 'none' | 'start' | 'end' | 'both' = 'none'): Promise<void> {
    const leg = this.legs[index];
    const a = this.points[index].at;
    const b = this.points[index + 1].at;
    leg.coords = [a, b];
    this.changed();
    if (!this.snap) return;
    const local = this.alongNetwork(a, b);
    const path = local ?? (await routed(a, b, this.osmReach()));
    // The route may have been edited, switched to readonly, or snapping turned off while waiting.
    if (!path || !this.snap || this.readonly || this.legs[index] !== leg || this.points[index]?.at !== a || this.points[index + 1]?.at !== b) return;
    let newA = a;
    let newB = b;
    let movedA = false;
    let movedB = false;
    if ((snapEnds === 'start' || snapEnds === 'both') && metres(a, path[0]) > 0.5) {
      newA = path[0];
      this.points[index].at = newA;
      this.points[index].marker.setLngLat(newA);
      movedA = true;
    }
    if ((snapEnds === 'end' || snapEnds === 'both') && metres(b, path[path.length - 1]) > 0.5) {
      newB = path[path.length - 1];
      this.points[index + 1].at = newB;
      this.points[index + 1].marker.setLngLat(newB);
      movedB = true;
    }
    leg.coords = join(newA, path, newB);
    this.changed();
    if (movedA && index > 0) void this.connect(index - 1, 'none');
    if (movedB && index + 1 < this.legs.length) void this.connect(index + 1, 'none');
  }

  /** How close (metres) a click must be to a path to follow it: a few pixels at the current zoom. */
  private reach(pixels = SNAP_PIXELS, least = SNAP_MIN_METRES): number {
    const metresPerPixel = (40075016.686 * Math.cos(this.map.getCenter().lat * RAD)) / (512 * 2 ** this.map.getZoom());
    return Math.max(least, pixels * metresPerPixel);
  }

  private osmReach(): number {
    return this.reach(OSM_SNAP_PIXELS, OSM_SNAP_MIN_METRES);
  }

  private getNetwork(): Network {
    const lines = this.options.network();
    if (this.graph?.lines !== lines) this.graph = { lines, network: new Network(lines) };
    return this.graph.network;
  }

  private snapToNetwork(p: Point): Point | null {
    const network = this.getNetwork();
    return network.isEmpty ? null : network.snap(p, this.reach());
  }

  /** Along the SAC routes drawn on the map, when both points are on one. Instant: no request needed. */
  private alongNetwork(a: Point, b: Point): Point[] | null {
    const network = this.getNetwork();
    if (network.isEmpty) return null;
    const path = network.route(a, b, this.reach());
    return path && lengthOf(path) <= 6 * metres(a, b) + 500 ? path : null;
  }

  // ── preview of the next leg ──

  private onMove(event: maplibregl.MapMouseEvent): void {
    if (!this.opened || !this.drawing || !this.points.length || this.dragging) return;
    const from = (this.drawing === 'end' ? this.points[this.points.length - 1] : this.points[0]).at;
    this.previewLeg(from, [event.lngLat.lng, event.lngLat.lat]);
  }

  /** Dotted line for the leg from `from` to `to`: along a path if both are on one, else straight. */
  private previewLeg(from: Point, to: Point): void {
    const token = ++this.previewToken;
    const snappedPreview = (path: Point[]): Point[] => (this.points.length === 1 ? path : join(from, path, path[path.length - 1]));
    const local = this.snap ? this.alongNetwork(from, to) : null;
    // Straight for now; settled only if no path lookup is still to come.
    this.showPreview(from, to, local ? snappedPreview(local) : [from, to], !this.snap || local !== null, local !== null);
    clearTimeout(this.previewTimer);
    if (!this.snap || local) return;
    // OpenStreetMap paths need a request: ask once the cursor rests.
    this.previewTimer = window.setTimeout(async () => {
      const path = await status.track('path', 'Looking for a path…', routed(from, to, this.osmReach()));
      if (token !== this.previewToken || !(this.drawing || this.dragging)) return;
      this.showPreview(from, to, path ? snappedPreview(path) : [from, to], true, path !== null);
    }, 300);
  }

  private showPreview(from: Point, to: Point, coords: Point[], settled: boolean, snapped: boolean): void {
    this.preview = { from, to, coords, settled, snapped };
    (this.map.getSource(PREVIEW) as GeoJSONSource | undefined)?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
  }

  private clearPreview(): void {
    this.previewToken++;
    clearTimeout(this.previewTimer);
    this.preview = null;
    (this.map.getSource(PREVIEW) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
  }

  /** New point on the existing line: the leg is split there, its shape kept. */
  private insert(at: Point): void {
    let best = { leg: -1, segment: 0, distance: Infinity, on: at };
    this.legs.forEach((leg, l) => {
      for (let i = 1; i < leg.coords.length; i++) {
        const on = nearestOnSegment(at, leg.coords[i - 1], leg.coords[i]);
        const d = metres(at, on);
        if (d < best.distance) best = { leg: l, segment: i, distance: d, on };
      }
    });
    if (best.leg < 0) return;
    const leg = this.legs[best.leg];
    const first: Leg = { coords: [...leg.coords.slice(0, best.segment), best.on] };
    const second: Leg = { coords: [best.on, ...leg.coords.slice(best.segment)] };
    this.legs.splice(best.leg, 1, first, second);
    this.points.splice(best.leg + 1, 0, this.waypoint(best.on));
    this.changed();
  }

  private remove(index: number): void {
    if (index < 0) return;
    this.points[index].marker.remove();
    this.points.splice(index, 1);
    if (!this.legs.length) return this.changed();
    if (index === 0) this.legs.shift();
    else if (index === this.points.length) this.legs.pop();
    else {
      this.legs.splice(index - 1, 2, { coords: [this.points[index - 1].at, this.points[index].at] });
      void this.connect(index - 1);
    }
    this.changed();
  }

  // ── undo / redo ──

  private snapshot(): Snapshot {
    return { points: this.points.map((p) => p.at), legs: this.legs.map((leg) => leg.coords.slice()), name: this.nameInput.value, nameEdited: this.nameEdited };
  }

  /** Call before every change the user makes. */
  private checkpoint(): void {
    this.history.push(this.snapshot());
    if (this.history.length > 100) this.history.shift();
    this.future = [];
  }

  private restore(state: Snapshot): void {
    this.reset();
    this.points = state.points.map((at) => this.waypoint(at));
    this.legs = state.legs.map((coords) => ({ coords: coords.slice() }));
    this.nameInput.value = state.name;
    this.nameEdited = state.nameEdited;
    this.clearPreview();
    if (!this.points.length) this.setDrawing('end');
    this.changed();
  }

  private undo(): void {
    const state = this.history.pop();
    if (!state) return;
    this.future.push(this.snapshot());
    this.restore(state);
  }

  private redo(): void {
    const state = this.future.pop();
    if (!state) return;
    this.history.push(this.snapshot());
    this.restore(state);
  }

  private reverse(): void {
    if (this.points.length < 2) return;
    if (!this.readonly) this.checkpoint();
    this.points.reverse();
    this.legs.reverse();
    for (const leg of this.legs) leg.coords.reverse();
    if (this.recorded) {
      // Keep recorded heights aligned with the reversed line; drop timestamps since time does not run backwards.
      const ele = this.recorded.ele?.slice().reverse();
      this.recorded = ele ? { ele, time: null } : null;
    }
    this.changed();
  }

  private reset(): void {
    for (const point of this.points) point.marker.remove();
    this.points = [];
    this.legs = [];
    this.profile = null;
  }

  private clear(): void {
    this.checkpoint();
    this.link(null); // an emptied planner is a new route, not the old track
    this.reset();
    this.nameEdited = false;
    this.nameInput.value = 'New route';
    this.setDrawing('end');
    this.changed();
  }

  // ── derived data ──

  private coords(): Point[] {
    return this.legs.flatMap((leg, i) => (i ? leg.coords.slice(1) : leg.coords));
  }

  private changed(): void {
    this.points.forEach((point, i) => {
      const element = point.marker.getElement();
      element.classList.toggle('start', i === 0);
      element.classList.toggle('finish', i === this.points.length - 1 && i > 0);
      element.title = i === 0 ? 'Start' : i === this.points.length - 1 ? 'Finish' : 'Drag to move, right-click to delete';
    });
    this.updateEndpointClasses();
    this.drawLine();
    if (!this.drawing) this.setDrawing(null); // refresh the hint
    clearTimeout(this.profileTimer);
    this.profileTimer = window.setTimeout(() => void this.updateProfile(), 250);
    this.storeSoon();
    this.storeDraft();
  }

  private drawLine(): void {
    (this.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({
      type: 'Feature',
      properties: {},
      geometry: { type: 'MultiLineString', coordinates: this.legs.map((leg) => leg.coords).filter((c) => c.length > 1) },
    });
  }

  private async updateProfile(): Promise<void> {
    const token = ++this.profileToken;
    const line = this.coords();
    if (line.length < 2) {
      this.profile = null;
      this.render();
      return;
    }
    const coords: Point[] = [line[0]];
    const distance: number[] = [0];
    let total = 0;
    let recEle: number[] | null = null;
    let time: (number | null)[] | null = null;
    const recorded = this.readonly && this.recorded && (this.recorded.ele ?? this.recorded.time)?.length === line.length ? this.recorded : null;
    if (recorded) {
      // A recording is sampled at its own points (thinned if there are very many), so that
      // recorded heights and times stay attached to the right places.
      const every = Math.ceil(line.length / MAX_RECORDED_SAMPLES);
      const kept = [0];
      for (let i = 1; i < line.length; i++) {
        total += metres(line[i - 1], line[i]);
        if (i % every === 0 || i === line.length - 1) {
          kept.push(i);
          coords.push(line[i]);
          distance.push(total);
        }
      }
      if (recorded.ele) {
        // Gaps take the last known height.
        let last = recorded.ele.find((z) => z !== null) ?? 0;
        recEle = kept.map((i) => (last = recorded.ele![i] ?? last));
      }
      if (recorded.time) time = kept.map((i) => recorded.time![i]);
    }
    // Otherwise evenly spaced samples, so straight legs get heights along their whole length too.
    for (let i = 1; !recorded && i < line.length; i++) {
      const d = metres(line[i - 1], line[i]);
      const parts = Math.max(1, Math.ceil(d / STEP));
      for (let k = 1; k <= parts; k++) {
        const t = k / parts;
        coords.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]);
        distance.push(total + d * t);
      }
      total += d;
    }
    try {
      const height = await elevations(coords);
      // Steepness of the ground itself (not of the route): from heights a little east, west, north and south.
      const around: Point[] = [];
      for (const [lng, lat] of coords) {
        const dLat = ANGLE_REACH / 111320;
        const dLng = dLat / Math.cos(lat * RAD);
        around.push([lng + dLng, lat], [lng - dLng, lat], [lng, lat + dLat], [lng, lat - dLat]);
      }
      const near = await elevations(around);
      if (token !== this.profileToken) return;
      const dzdx: number[] = [];
      const dzdy: number[] = [];
      const aspect: Aspect[] = [];
      const angle = coords.map((_, i) => {
        const gx = (near[i * 4] - near[i * 4 + 1]) / (2 * ANGLE_REACH);
        const gy = (near[i * 4 + 2] - near[i * 4 + 3]) / (2 * ANGLE_REACH);
        dzdx.push(gx);
        dzdy.push(gy);
        aspect.push(aspectFromGradient(gx, gy).sector);
        return Math.atan(Math.hypot(gx, gy)) / RAD;
      });
      this.profile = { coords, distance, height, terrain: height, angle, dzdx, dzdy, aspect, recEle, time };
      this.selection = null;
      this.zoom = null;
      this.wildlifeZones = [];
      this.wildlifeHitIndices = [];
      this.hazardHighlight = null;
      (this.map.getSource(HAZARD_HL) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
      this.wildlifeAbort?.abort();
      const wAbort = (this.wildlifeAbort = new AbortController());
      void checkWildlifeHits(coords, wAbort.signal).then(({ names, hitIndices }) => {
        if (token !== this.profileToken || wAbort.signal.aborted) return;
        this.wildlifeZones = names;
        this.wildlifeHitIndices = hitIndices;
        this.renderHazards();
      });
    } catch (error) {
      if (token !== this.profileToken) return;
      this.profile = { coords, distance, height: [], terrain: [], angle: [], dzdx: [], dzdy: [], aspect: [], recEle, time };
      this.wildlifeZones = [];
      this.wildlifeHitIndices = [];
      toast(`Elevation profile unavailable: ${(error as Error).message}`);
    }
    this.render();
  }

  /** Totals for the part of the profile between two sample indices. */
  private summarise(from: number, to: number): { distance: number; up: number; down: number; lowest: number; highest: number; hours: number; steep: number; steepest: number } {
    const p = this.profile!;
    const distance = p.distance[to] - p.distance[from];
    let up = 0;
    let down = 0;
    let lowest = Infinity;
    let highest = -Infinity;
    if (p.height.length) {
      const heights = p.height.slice(from, to + 1);
      ({ up, down } = climb(heights));
      for (const z of heights) {
        if (z < lowest) lowest = z;
        if (z > highest) highest = z;
      }
    }
    // Time: every stretch at the flat speed times the mode's factor for its slope.
    const stretch = this.stretch();
    const mode = MODES[this.mode];
    let hours = 0;
    for (let i = from; i < to; i += stretch) {
      const j = Math.min(to, i + stretch);
      const run = p.distance[j] - p.distance[i];
      const slope = p.height.length ? (p.height[j] - p.height[i]) / Math.max(1, run) : 0;
      hours += run / 1000 / (this.speeds[this.mode] * Math.max(0.05, mode.factor(slope)));
    }
    // Ground steeper than 30 degrees, the usual threshold for avalanche terrain.
    let steep = 0;
    let steepest = 0;
    for (let i = from; i <= to && i < p.angle.length; i++) {
      if (p.angle[i] > steepest) steepest = p.angle[i];
      if (p.angle[i] >= 30 && i > from) steep += p.distance[i] - p.distance[i - 1];
    }
    return { distance, up, down, lowest, highest, hours, steep, steepest };
  }

  /** Samples per stretch of roughly 90 m (longer on long routes): the unit for slope and time. */
  private stretch(): number {
    const p = this.profile!;
    return Math.max(2, Math.round(Math.max(90, p.distance[p.distance.length - 1] / 160) / STEP));
  }

  private indexAt(distance: number): number {
    const p = this.profile!;
    const i = p.distance.findIndex((d) => d >= distance);
    return i < 0 ? p.distance.length - 1 : i;
  }

  /** Statistics box: the selected part of the profile if there is one, else the whole route. */
  /** The open route names the browser tab (and so bookmarks and history entries). */
  private showTitle(): void {
    document.title = this.opened && this.hasRoute ? `${this.name()} – ${APP_TITLE}` : APP_TITLE;
  }

  private renderStats(): void {
    this.showTitle();
    const p = this.profile;
    if (!p) return;
    const selected = this.selection;
    const from = selected ? this.indexAt(selected.from) : 0;
    const to = selected ? this.indexAt(selected.to) : p.distance.length - 1;
    const s = this.summarise(from, to);
    const known = p.height.length > 0;
    const stat = (label: string, value: string) => h('div', { class: 'plan-stat' }, h('b', {}, value), h('span', {}, label));
    const gradient = known && s.distance > 0 ? ((p.height[to] - p.height[from]) / s.distance) * 100 : 0;
    // Two columns: distance and height range, then ascent and descent, then time and gradient.
    const items = [
      stat('distance', `${(s.distance / 1000).toFixed(s.distance < 10000 ? 2 : 1)} km`),
      stat('lowest / highest', known ? `${Math.round(s.lowest)} / ${Math.round(s.highest)} m` : '–'),
      stat('ascent', known ? `↑ ${Math.round(s.up)} m` : '–'),
      stat('descent', known ? `↓ ${Math.round(s.down)} m` : '–'),
      stat(`time, ${MODES[this.mode].name.toLowerCase()}`, `${Math.floor(s.hours + 1 / 120)} h ${String(Math.round(s.hours * 60) % 60).padStart(2, '0')}`),
      stat('average gradient', known ? `${gradient >= 0 ? '+' : '−'}${Math.abs(gradient).toFixed(1)}%` : '–'),
      stat('ground over 30°', p.angle.length ? `${(s.steep / 1000).toFixed(2)} km` : '–'),
      stat('steepest ground', p.angle.length ? `${Math.round(s.steepest)}°` : '–'),
    ];
    if (p.time) {
      // What was actually recorded on this stretch: elapsed time, time on the move, speed while moving.
      let elapsed = 0;
      let moving = 0;
      let movingDistance = 0;
      for (let i = from + 1; i <= to; i++) {
        const t0 = p.time[i - 1];
        const t1 = p.time[i];
        if (t0 === null || t1 === null || t1 <= t0) continue;
        const dt = (t1 - t0) / 1000;
        const d = p.distance[i] - p.distance[i - 1];
        elapsed += dt;
        if (d / dt >= PAUSE_SPEED) {
          moving += dt;
          movingDistance += d;
        }
      }
      const clock = (seconds: number) => `${Math.floor(seconds / 3600)} h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}`;
      items.push(
        stat('recorded time', clock(elapsed)),
        stat('time moving', clock(moving)),
        stat('speed while moving', moving ? `${((movingDistance / moving) * 3.6).toFixed(1)} km/h` : '–'),
        stat('pace while moving', moving && movingDistance ? `${Math.floor(moving / 60 / (movingDistance / 1000))}:${String(Math.round((moving / (movingDistance / 1000)) % 60)).padStart(2, '0')} /km` : '–'),
      );
    }
    this.stats.classList.toggle('many', items.length > 8);
    if (selected) {
      items.unshift(
        h('div', { class: 'plan-stats-title' }, 'Selection', h('button', { type: 'button', title: 'Back to the whole route (Esc)', onclick: () => this.select(null) }, '✕')),
      );
    }
    this.stats.replaceChildren(...items);
  }

  // ── selecting part of the profile ──

  private selection: { from: number; to: number } | null = null;
  /** Part of the route the chart shows (metres along it); null: all of it. Changed with the mouse wheel. */
  private zoom: { from: number; to: number } | null = null;

  private window(): { from: number; to: number; span: number } {
    const p = this.profile;
    const total = p ? p.distance[p.distance.length - 1] : 0;
    const from = this.zoom?.from ?? 0;
    const to = this.zoom?.to ?? total;
    return { from, to, span: Math.max(1, to - from) };
  }

  /** Horizontal position in the chart, in percent, of a distance along the route. */
  private percent(distance: number): number {
    const view = this.window();
    return ((distance - view.from) / view.span) * 100;
  }

  /** Distance along the route under a mouse position on the chart. */
  private distanceAt(event: MouseEvent, box: DOMRect): number {
    const view = this.window();
    return view.from + Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * view.span;
  }

  /** Middle button drag: slide the zoomed chart along the route. */
  private onChartPan(event: MouseEvent): void {
    const p = this.profile;
    const svg = this.chart.querySelector('svg');
    if (event.button !== 1 || !p?.height.length || !svg) return;
    event.preventDefault(); // otherwise the browser starts its own scroll mode
    if (!this.zoom) return; // the whole route is in view: nothing to slide
    const total = p.distance[p.distance.length - 1];
    const width = svg.getBoundingClientRect().width;
    const start = { x: event.clientX, from: this.zoom.from, span: this.zoom.to - this.zoom.from };
    this.chart.style.cursor = 'grabbing';
    const move = (e: MouseEvent) => {
      // The route follows the hand: dragging left shows what lies further along.
      const from = Math.min(total - start.span, Math.max(0, start.from - ((e.clientX - start.x) / width) * start.span));
      this.zoom = { from, to: from + start.span };
      this.render();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      this.chart.style.cursor = '';
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  }

  // ── touch: two fingers on the chart zoom and slide it ──

  private fingers = new Map<number, number>(); // pointer id → x
  private pinch: { span: number; anchor: number; gap: number; total: number } | null = null;
  private pinched = false;

  /** Follows touch points on the chart. True when this pointer makes it a two-finger gesture. */
  private trackPinch(event: PointerEvent): boolean {
    if (event.pointerType !== 'touch') return false;
    const p = this.profile;
    const svg = this.chart.querySelector('svg');
    if (!p?.height.length || !svg) return false;
    this.fingers.set(event.pointerId, event.clientX);
    if (this.fingers.size === 1) {
      const move = (e: PointerEvent) => {
        if (!this.fingers.has(e.pointerId)) return;
        this.fingers.set(e.pointerId, e.clientX);
        if (!this.pinch || this.fingers.size < 2) return;
        const [x0, x1] = [...this.fingers.values()];
        const box = svg.getBoundingClientRect();
        // Fingers apart: less of the route fills the chart. The spot between them stays under them.
        const span = Math.min(this.pinch.total, Math.max(Math.min(this.pinch.total, 200), (this.pinch.span * this.pinch.gap) / Math.max(20, Math.abs(x1 - x0))));
        const middle = Math.min(1, Math.max(0, ((x0 + x1) / 2 - box.left) / box.width));
        const from = Math.min(this.pinch.total - span, Math.max(0, this.pinch.anchor - middle * span));
        this.zoom = span >= this.pinch.total - 1 ? null : { from, to: from + span };
        this.render();
      };
      const end = (e: PointerEvent) => {
        this.fingers.delete(e.pointerId);
        if (this.fingers.size < 2) this.pinch = null;
        if (this.fingers.size) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
      return false;
    }
    if (this.fingers.size === 2) {
      const [x0, x1] = [...this.fingers.values()];
      const box = svg.getBoundingClientRect();
      const view = this.window();
      const middle = Math.min(1, Math.max(0, ((x0 + x1) / 2 - box.left) / box.width));
      this.pinch = { span: view.span, anchor: view.from + middle * view.span, gap: Math.max(20, Math.abs(x1 - x0)), total: p.distance[p.distance.length - 1] };
      this.pinched = true;
    }
    return true;
  }

  /** Wheel: zoom in or out around the cursor. Shift+wheel or sideways scroll: move along the route. */
  private onChartWheel(event: WheelEvent): void {
    const p = this.profile;
    const svg = this.chart.querySelector('svg');
    if (!p?.height.length || !svg) return;
    event.preventDefault();
    const total = p.distance[p.distance.length - 1];
    const view = this.window();
    let from: number;
    let span: number;
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      span = view.span;
      from = view.from + ((event.deltaX || event.deltaY) / 600) * span;
    } else {
      const anchor = this.distanceAt(event, svg.getBoundingClientRect());
      span = Math.min(total, Math.max(Math.min(total, 200), view.span * Math.exp(event.deltaY / 400)));
      from = anchor - ((anchor - view.from) / view.span) * span;
    }
    from = Math.min(total - span, Math.max(0, from));
    this.zoom = span >= total - 1 ? null : { from, to: from + span };
    this.render();
    this.onChartHover(event);
  }

  private selectEnds = [0, 1].map(() => new maplibregl.Marker({ element: h('div', { class: 'plan-select-end' }) }));

  private select(range: { from: number; to: number } | null): void {
    const p = this.profile;
    this.selection = range && p && range.to - range.from > 1 ? range : null;
    this.renderStats();
    this.drawSelection();
  }

  /** Band and handles on the chart, highlighted stretch on the map. */
  private drawSelection(): void {
    const p = this.profile;
    for (const old of this.chart.querySelectorAll('.plan-select-band, .plan-select-handle')) old.remove();
    const source = this.map.getSource(SELECT) as GeoJSONSource | undefined;
    if (!p || !this.selection || !this.opened) {
      source?.setData({ type: 'FeatureCollection', features: [] });
      for (const marker of this.selectEnds) marker.remove();
      return;
    }
    const { from, to } = this.selection;
    const band = h('div', { class: 'plan-select-band' });
    // Clipped to the part of the route the chart shows.
    const left = Math.max(0, this.percent(from));
    const right = Math.min(100, this.percent(to));
    band.style.left = `${left}%`;
    band.style.width = `${Math.max(0, right - left)}%`;
    const handles = [from, to].map((d, which) => {
      const handle = h('div', { class: 'plan-select-handle', title: 'Drag to adjust', 'data-handle': String(which) });
      handle.style.left = `${this.percent(d)}%`;
      handle.hidden = this.percent(d) < -0.5 || this.percent(d) > 100.5;
      return handle;
    });
    if (right > left) this.chart.append(band);
    this.chart.append(...handles);
    const i0 = this.indexAt(from);
    const i1 = this.indexAt(to);
    source?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: p.coords.slice(i0, i1 + 1) } });
    this.selectEnds[0].setLngLat(p.coords[i0]).addTo(this.map);
    this.selectEnds[1].setLngLat(p.coords[i1]).addTo(this.map);
  }

  /** Drag across the chart to select; drag a handle to adjust; a plain click clears. */
  private onChartDown(event: PointerEvent): void {
    const p = this.profile;
    const svg = this.chart.querySelector('svg');
    if (event.button !== 0 || this.drawing || !p?.distance.length || !svg) return;
    event.preventDefault();
    if (event.pointerType === 'touch' && (event.target as HTMLElement).dataset?.handle === undefined) {
      this.onChartTouch(event, svg);
      return;
    }
    const box = svg.getBoundingClientRect();
    const at = (e: MouseEvent) => this.distanceAt(e, box);
    const handle = (event.target as HTMLElement).dataset?.handle;
    // The end that stays put: the other handle, or where the drag began.
    const fixed = handle !== undefined && this.selection ? (handle === '0' ? this.selection.to : this.selection.from) : at(event);
    let moved = handle !== undefined;
    const before = this.selection;
    const move = (e: MouseEvent) => {
      if (this.pinch) return; // a second finger arrived: this is a zoom gesture
      if (Math.abs(e.clientX - event.clientX) > 3) moved = true;
      if (!moved) return;
      const other = at(e);
      this.select({ from: Math.min(fixed, other), to: Math.max(fixed, other) });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (this.pinch || this.pinched) this.select(before); // the drag was the start of a pinch
      else if (!moved) this.select(null);
      this.pinched = false;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
    window.addEventListener('pointercancel', up, { once: true });
  }

  /**
   * One finger on the chart: dragging slides a zoomed-in profile along the route (or just reads the
   * profile when all of it is in view); holding still for a moment first starts a selection instead.
   * A tap clears the selection. The selection's handles are dragged straight away (onChartDown).
   */
  private onChartTouch(event: PointerEvent, svg: SVGElement): void {
    const p = this.profile!;
    const box = svg.getBoundingClientRect();
    const at = (e: PointerEvent) => this.distanceAt(e, box);
    const total = p.distance[p.distance.length - 1];
    const start = { x: event.clientX, y: event.clientY, zoom: this.zoom };
    const before = this.selection;
    let mode: 'wait' | 'slide' | 'select' = 'wait';
    let fixed = 0;
    const hold = window.setTimeout(() => {
      if (mode !== 'wait' || this.pinch) return;
      mode = 'select';
      fixed = at(event);
      navigator.vibrate?.(12);
      this.chart.classList.add('plan-selecting');
    }, 400);
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId || this.pinch) return; // a second finger: zooming
      if (mode === 'wait') {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 8) return;
        clearTimeout(hold);
        mode = 'slide';
      }
      if (mode === 'select') {
        const other = at(e);
        this.select({ from: Math.min(fixed, other), to: Math.max(fixed, other) });
      } else if (start.zoom) {
        // The route follows the finger: dragging left shows what lies further along.
        const span = start.zoom.to - start.zoom.from;
        const from = Math.min(total - span, Math.max(0, start.zoom.from - ((e.clientX - start.x) / box.width) * span));
        this.zoom = { from, to: from + span };
        this.render();
        this.onChartHover(e);
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      clearTimeout(hold);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      this.chart.classList.remove('plan-selecting');
      if (this.pinch || this.pinched) this.select(before); // it became a pinch
      else if (mode === 'wait' && e.type === 'pointerup') this.select(null); // a tap
      this.pinched = false;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  /**
   * A menu shown in place of a <select> (which keeps the state and fires its change as before): each
   * entry on a wash of its own colours, with an icon. Returns the button and a function that shows
   * the current choice on it (call it when the value is set from code).
   */
  private themedPicker(select: HTMLSelectElement, entries: { value: string; label: string; icon: string; scale: string }[], title: string): { button: HTMLButtonElement; sync: () => void } {
    select.classList.add('colour-native');
    const menu = h('div', { class: 'colour-menu', role: 'menu', hidden: true });
    const close = (): boolean => {
      if (menu.hidden) return false;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      return true;
    };
    const button = h('button', {
      type: 'button',
      class: 'colour-pick',
      title,
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      onclick: (event: Event) => {
        event.stopPropagation();
        if (close()) return;
        menu.replaceChildren(
          ...entries.map((entry) => {
            const option = [...select.options].find((o) => o.value === entry.value);
            const on = entry.value === select.value;
            const item = h(
              'button',
              {
                type: 'button',
                role: 'menuitemradio',
                class: `colour-item${on ? ' on' : ''}`,
                'aria-checked': String(on),
                disabled: option?.disabled ?? false,
                title: option?.disabled ? 'Only for a recorded track with times' : '',
                onclick: () => {
                  close();
                  select.value = entry.value;
                  select.dispatchEvent(new Event('change'));
                  sync();
                },
              },
              h('span', { class: 'colour-icon', 'aria-hidden': 'true' }, entry.icon),
              h('span', {}, entry.label),
            );
            item.style.setProperty('--scale', entry.scale);
            return item;
          }),
        );
        menu.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        // Fixed, so the scrolling bar does not clip it; above the button when there is no room below.
        const r = button.getBoundingClientRect();
        const below = r.bottom + 4;
        menu.style.left = `${Math.round(Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8)))}px`;
        menu.style.top = `${Math.round(below + menu.offsetHeight > window.innerHeight - 8 ? Math.max(8, r.top - menu.offsetHeight - 4) : below)}px`;
      },
    });
    const sync = () => {
      const entry = entries.find((e) => e.value === select.value) ?? entries[0];
      button.replaceChildren(h('span', { class: 'colour-icon', 'aria-hidden': 'true' }, entry.icon), h('span', {}, entry.label), h('span', { class: 'colour-caret', 'aria-hidden': 'true' }, '▾'));
      button.style.setProperty('--scale', entry.scale);
    };
    document.addEventListener('pointerdown', (event) => {
      const t = event.target as Node;
      if (!menu.hidden && !menu.contains(t) && !button.contains(t)) close();
    });
    onEscape(ESC.bubble, close);
    document.body.append(menu);
    sync();
    return { button, sync };
  }

  private syncColourPicker: () => void = () => {};

  private render(): void {
    this.syncColourPicker();
    const p = this.profile;
    this.wholeBtn.hidden = !this.zoom || !p;
    if (!p) {
      // With a line drawn but no profile yet, the heights are still being read.
      this.stats.replaceChildren(h('div', { class: 'muted' }, this.legs.some((leg) => leg.coords.length > 1) ? 'Reading heights along the route…' : 'No route yet'));
      this.chart.replaceChildren();
      this.selection = null;
      this.zoom = null;
      this.drawSelection();
      (this.map.getSource(GRADE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    // Recorded heights instead of the terrain model, if asked for and available.
    this.root.classList.toggle('has-recorded-heights', !!p.recEle);
    p.height = this.recordedHeights.checked && p.recEle ? p.recEle : p.terrain;
    // Recorded speed around each sample (over about a stretch either side), metres per second.
    this.speed = [];
    if (p.time) {
      const reach = this.stretch();
      for (let i = 0; i < p.time.length; i++) {
        const a = Math.max(0, i - reach);
        const b = Math.min(p.time.length - 1, i + reach);
        const t0 = p.time[a];
        const t1 = p.time[b];
        this.speed[i] = t0 !== null && t1 !== null && t1 > t0 ? (p.distance[b] - p.distance[a]) / ((t1 - t0) / 1000) : null;
      }
    }
    // Heights are scaled to the part of the route in view.
    const view = this.window();
    const firstShown = Math.max(0, this.indexAt(view.from) - 1);
    const lastShown = this.indexAt(view.to);
    const { lowest, highest } = this.summarise(firstShown, lastShown);
    this.renderStats();
    this.chart.replaceChildren();
    if (!p.height.length) return;

    const width = 1000;
    const height = 120;
    const span = Math.max(40, highest - lowest);
    const base = lowest - span * 0.1;
    const top = highest + span * 0.22;
    const x = (d: number) => ((d - view.from) / view.span) * width;
    const y = (z: number) => height - ((z - base) / (top - base)) * height;
    const point = (i: number) => `${x(p.distance[i]).toFixed(1)},${y(p.height[i]).toFixed(1)}`;
    const outline = p.height.map((_, i) => `${i ? 'L' : 'M'}${point(i)}`).join('');
    const hairline = 'stroke="currentColor" stroke-width="1" vector-effect="non-scaling-stroke"';

    // Grid: a round step that gives a handful of lines each way.
    const step = (range: number, choices: number[], most: number) => choices.find((c) => range / c <= most) ?? choices[choices.length - 1];
    const kmStep = step(view.span / 1000, [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100], 12);
    const mStep = step(top - base, [10, 20, 50, 100, 200, 500, 1000, 2000], 4);
    const labels: HTMLElement[] = [];
    let grid = '';
    for (let km = Math.ceil(view.from / 1000 / kmStep + 0.25) * kmStep; km < view.to / 1000 - kmStep * 0.25; km += kmStep) {
      grid += `<line x1="${x(km * 1000)}" x2="${x(km * 1000)}" y1="0" y2="${height}" ${hairline} opacity="0.16"/>`;
      const label = h('span', { class: 'plan-tick x' }, `${+km.toFixed(2)} km`);
      label.style.left = `${this.percent(km * 1000)}%`;
      labels.push(label);
    }
    for (let m = Math.ceil(base / mStep) * mStep; m < top; m += mStep) {
      grid += `<line x1="0" x2="${width}" y1="${y(m)}" y2="${y(m)}" ${hairline} opacity="0.16"/>`;
      const label = h('span', { class: 'plan-tick y' }, `${m} m`);
      label.style.top = `${(y(m) * 100) / height}%`;
      labels.push(label);
    }

    // What the colours show. Options that need a layer which is not on fall back to the plain route.
    const snow = this.options.snow();
    const danger = this.options.danger();
    for (const option of this.colourSelect.options) option.disabled = option.value === 'speed' && !p.time; // only a recording has speeds
    let mode: ColourBy | 'route' = this.colourBy === 'auto' ? (snow?.shown ? 'snow' : 'route') : this.colourBy;
    if ((mode === 'snow' && !snow) || (mode === 'danger' && !danger) || ((mode === 'angle' || mode === 'aspect' || mode === 'sun' || mode === 'sun-day') && !p.angle.length) || (mode === 'speed' && !p.time)) mode = 'route';
    const baseDate = this.options.sunTime?.() ?? new Date();
    const etaMs = this.computeSampleTimes(p, baseDate);
    this.sampleEtaMs = this.useStartTime ? etaMs : null;

    // Steepness per stretch of roughly 90 m: for the coloured profile, the map line and the readout.
    const stretch = this.stretch();
    this.slopes = [];
    let area = '';
    const pieces: GeoJSON.Feature[] = [];
    for (let i = 0; i < p.height.length - 1; i += stretch) {
      const j = Math.min(p.height.length - 1, i + stretch);
      const slope = (p.height[j] - p.height[i]) / Math.max(1, p.distance[j] - p.distance[i]);
      const colour = gradeColour(slope);
      for (let k = i; k < j; k++) this.slopes[k] = slope;
      this.slopes[j] = slope;
      if (mode !== 'gradient') continue;
      let d = `M${x(p.distance[i]).toFixed(1)},${height}`;
      for (let k = i; k <= j; k++) d += `L${point(k)}`;
      area += `<path d="${d}L${x(p.distance[j]).toFixed(1)},${height}Z" fill="${colour}" fill-opacity="0.85"/>`;
      pieces.push({ type: 'Feature', properties: { colour }, geometry: { type: 'LineString', coordinates: p.coords.slice(i, j + 1) } });
    }
    // Snow, slope angle and danger are known per sample: one colour per sample, drawn as runs of
    // equal colour. Snow values and danger levels are kept for the readout whatever the colours show.
    this.snow = [];
    this.danger = [];
    for (let i = 0; i < p.coords.length; i++) {
      this.snow[i] = snow ? (snow.at(p.coords[i][0], p.coords[i][1])?.value ?? null) : null;
      this.danger[i] = danger ? danger.at(p.coords[i][0], p.coords[i][1]) : null;
    }
    const NEUTRAL = '#9aa3ad';
    let colourAt: ((i: number) => string) | null = null;
    let opacityAt: (i: number) => number = () => 0.9;
    if (mode === 'snow' && snow) {
      colourAt = (i) => {
        const hit = snow.at(p.coords[i][0], p.coords[i][1]);
        return hit && !(snow.unit === 'cm' && hit.value <= 0) ? hit.colour : NEUTRAL;
      };
    } else if (mode === 'angle') {
      colourAt = (i) => angleColour(p.angle[i]);
    } else if (mode === 'aspect') {
      colourAt = (i) => {
        if ((p.angle[i] ?? 0) < 10) return NEUTRAL;
        const idx = ASPECT_DIRS.indexOf(p.aspect[i]);
        return idx >= 0 ? ASPECT_HEX[idx] : NEUTRAL;
      };
    } else if (mode === 'speed') {
      // Relative to this track's own typical moving speed, so it works for walking and cycling alike.
      const moving = this.speed.filter((v): v is number => v !== null && v >= PAUSE_SPEED).sort((a, b) => a - b);
      const typical = moving[Math.floor(moving.length / 2)] || 1;
      colourAt = (i) => {
        const v = this.speed[i];
        return v === null || v === undefined || v < PAUSE_SPEED ? NEUTRAL : SPEEDS.find(([upTo]) => v / typical < upTo)![1];
      };
    } else if (mode === 'sun') {
      const mask = this.ensureSunlitMask(p, baseDate, etaMs);
      colourAt = (i) => {
        const t = this.useStartTime ? new Date(etaMs[i]) : baseDate;
        const lit = mask ? mask[i] : solarIncidence(p.coords[i][0], p.coords[i][1], p.dzdx[i] ?? 0, p.dzdy[i] ?? 0, t) > 0.04;
        return lit ? '#f59e0b' : '#3b4a7a';
      };
    } else if (mode === 'temp' || mode === 'wind' || mode === 'precip') {
      const model = this.options.meteoModel?.() ?? 'best_match';
      const mKey = `${this.profileToken}:${model}:${this.useStartTime ? `eta:${this.startTimeInput.value}:${this.mode}:${this.speeds[this.mode]}` : Math.floor(baseDate.getTime() / 3600000)}:${baseDate.getFullYear()}-${baseDate.getMonth()}-${baseDate.getDate()}`;
      if (this.routeMeteoKey !== mKey) {
        this.routeMeteoKey = mKey;
        this.routeMeteo = null;
        this.routeMeteoAbort?.abort();
        const abort = (this.routeMeteoAbort = new AbortController());
        const tok = ++this.routeMeteoToken;
        void fetchRouteMeteo(p.coords, p.terrain, etaMs, model, abort.signal)
          .then((samples) => {
            if (tok !== this.routeMeteoToken || this.routeMeteoKey !== mKey) return;
            this.routeMeteo = samples;
            this.render();
          })
          .catch(() => {});
      }
      const samples = this.routeMeteo;
      colourAt = (i) => {
        const s = samples?.[i];
        if (!s) return NEUTRAL;
        if (mode === 'temp') return meteoColorHex('temperature_2m', s.temp);
        if (mode === 'wind') return meteoColorHex('wind_speed_10m', s.wind);
        return meteoColorHex('precipitation', s.precip);
      };
    } else if (mode === 'sun-day') {
      const when = this.options.sunTime?.() ?? new Date();
      const dayKey = `${this.profileToken}:${when.getFullYear()}-${when.getMonth() + 1}-${when.getDate()}`;
      if (this.dailySunKey !== dayKey) {
        this.dailySunKey = dayKey;
        this.dailySunHours = null;
        const tok = ++this.dailySunToken;
        void computeDailySunHours(p.coords, p.terrain, p.dzdx, p.dzdy, when).then((hours) => {
          if (tok !== this.dailySunToken || this.dailySunKey !== dayKey) return;
          this.dailySunHours = hours;
          this.render();
        });
      }
      const hours = this.dailySunHours;
      colourAt = (i) => (hours ? sunHoursColour(hours[i] ?? 0) : NEUTRAL);
    } else if (mode === 'danger') {
      colourAt = (i) => this.danger[i]?.colour ?? NEUTRAL;
      // Paler outside the altitudes the bulletin's avalanche problems are described for.
      opacityAt = (i) => {
        const hit = this.danger[i];
        return !hit || !hit.bands.length || hit.bands.some((b) => p.height[i] >= b.from && p.height[i] <= b.to) ? 0.9 : 0.4;
      };
    }
    if (colourAt) {
      let from = 0;
      let current = `${colourAt(0)}|${opacityAt(0)}`;
      for (let i = 1; i < p.coords.length; i++) {
        const next = `${colourAt(i)}|${opacityAt(i)}`;
        if (next === current && i < p.coords.length - 1) continue;
        const [colour, opacity] = current.split('|');
        // One piece per run, from the curve down to the axis.
        let d = `M${x(p.distance[from]).toFixed(1)},${height}`;
        for (let k = from; k <= i; k++) d += `L${point(k)}`;
        area += `<path d="${d}L${x(p.distance[i]).toFixed(1)},${height}Z" fill="${colour}" fill-opacity="${opacity}"/>`;
        // The snow map itself is on the map already; slope angle and danger colour the route line.
        if (mode !== 'snow') pieces.push({ type: 'Feature', properties: { colour }, geometry: { type: 'LineString', coordinates: p.coords.slice(from, i + 1) } });
        from = i;
        current = next;
      }
    }
    (this.map.getSource(GRADE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: pieces });
    const coloured = area;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.innerHTML =
      (coloured || `<path d="${outline}L${width},${height}L0,${height}Z" fill="${COLOUR}" fill-opacity="0.22"/>`) +
      grid +
      `<path d="${outline}" fill="none" stroke="${coloured ? 'currentColor' : COLOUR}" stroke-width="${coloured ? 1.2 : 2}" vector-effect="non-scaling-stroke"/>` +
      `<line class="plan-cursor" x1="0" x2="0" y1="0" y2="${height}" ${hairline} visibility="hidden"/>`;

    // Highest and lowest point, marked on the curve.
    const extreme = (index: number, mark: string, className: string) => {
      const label = h('span', { class: `plan-extreme ${className}` }, `${mark} ${Math.round(p.height[index])} m`);
      label.style.left = `${Math.min(94, Math.max(6, this.percent(p.distance[index])))}%`;
      label.style.top = `${(y(p.height[index]) * 100) / height}%`;
      return label;
    };
    this.chart.append(
      svg,
      ...labels,
      extreme(p.height.indexOf(highest, firstShown), '▲', 'high'),
      extreme(p.height.indexOf(lowest, firstShown), '▼', 'low'),
    );
    if (mode === 'snow' && snow) this.chart.append(h('span', { class: 'plan-snow-label', title: 'From the snow map shown on the map; grey: no snow or no data' }, `${snow.name} (${snow.unit})`));
    if (mode === 'danger') this.chart.append(h('span', { class: 'plan-snow-label', title: 'Danger level of the bulletin region; paler outside the altitudes its avalanche problems are described for. Orientation only.' }, 'Avalanche danger (bulletin)'));
    if (mode === 'sun') {
      const label = this.useStartTime
        ? `Sun / shadow (start ${this.startTimeInput.value}, pace ETA)`
        : `Sun / shadow at ${baseDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      this.chart.append(h('span', { class: 'plan-snow-label', title: 'Direct sun (gold) vs terrain/ridge shadow (indigo)' }, label));
    }
    if (mode === 'temp' || mode === 'wind' || mode === 'precip') {
      const model = METEO_MODELS[this.options.meteoModel?.() ?? 'best_match'].name;
      const modeName = mode === 'temp' ? 'Temperature (°C)' : mode === 'wind' ? 'Wind (km/h)' : 'Precipitation (mm/h)';
      const timeNote = this.useStartTime ? `start ${this.startTimeInput.value}, pace ETA` : baseDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      this.chart.append(h('span', { class: 'plan-snow-label' }, `${modeName} · ${model} · ${timeNote}`));
    }
    if (mode === 'sun-day') {
      const legend = h('span', { class: 'plan-grades', title: 'Total direct sunlight hours integrated across the selected date (including ridge shadows)' });
      for (const [, colour, label] of SUN_HOURS_STEPS) {
        const swatch = h('i', {}, label);
        swatch.style.background = colour;
        swatch.style.color = colour === '#1e3a8a' || colour === '#3b82f6' ? '#fff' : '#111';
        legend.append(swatch);
      }
      this.chart.append(legend);
    }
    this.renderHazards();
    if (mode === 'speed') {
      const legend = h('span', { class: 'plan-grades', title: 'Recorded speed compared with the typical moving speed of this track; grey: standing' });
      for (const [, colour, label] of SPEEDS) {
        const swatch = h('i', {}, label);
        swatch.style.background = colour;
        swatch.style.color = colour === '#3fbf5a' || colour === '#f59b2b' || colour === '#5e9bea' ? '#111' : '#fff';
        legend.append(swatch);
      }
      this.chart.append(legend);
    }
    if (mode === 'angle') {
      const legend = h('span', { class: 'plan-grades', title: 'Steepness of the ground at the route (not of the route itself). Orientation only: computed from the elevation model.' });
      for (const [, colour, label] of ANGLES) {
        const swatch = h('i', {}, label);
        swatch.style.background = colour;
        swatch.style.color = colour === '#9c27b0' || colour === '#f44336' ? '#fff' : '#111';
        legend.append(swatch);
      }
      this.chart.append(legend);
    }
    if (mode === 'aspect') {
      // Aspect runs in a circle (north-west meets north again): the key is a compass wheel, not a row.
      const legend = h('span', { class: 'plan-rose', title: 'Compass aspect of the ground along the route: the colour of the direction the slope faces (flat <10° shown in grey)' });
      legend.innerHTML = aspectPolarWheelSvg(46);
      this.chart.append(legend);
    }
    if (mode === 'gradient') {
      const legend = h('span', { class: 'plan-grades', title: 'Slope: blue downhill, green flat, red uphill' });
      let from = -Infinity;
      for (const [upTo, colour] of GRADES) {
        const pct = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
        const text = !Number.isFinite(from) ? `<${pct(upTo)}%` : !Number.isFinite(upTo) ? `>${pct(from)}%` : `${pct(from)}…${pct(upTo)}%`;
        const swatch = h('i', {}, text);
        swatch.style.background = colour;
        swatch.style.color = Math.abs(from) >= 0.18 || upTo <= -0.18 ? '#fff' : '#111';
        legend.append(swatch);
        from = upTo;
      }
      this.chart.append(legend);
    }
    this.drawSelection();
  }
  private slopes: number[] = [];
  /** Snow map value at each profile sample (null: no data), when a snow map is shown. */
  private snow: (number | null)[] = [];
  /** Recorded speed at each profile sample in m/s (null: unknown), for recordings with times. */
  private speed: (number | null)[] = [];
  private danger: ReturnType<DangerSampler['at']>[] = [];

  private computeSampleTimes(p: NonNullable<Planner['profile']>, baseDate: Date): number[] {
    if (!this.useStartTime) return p.coords.map(() => baseDate.getTime());
    const [hh, mm] = (this.startTimeInput.value || '07:00').split(':').map(Number);
    const start = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), Number.isFinite(hh) ? hh : 7, Number.isFinite(mm) ? mm : 0);
    const startMs = start.getTime();
    const cumSec = cumulativeTimes(p.distance, p.height, this.mode, this.speeds[this.mode]);
    return cumSec.map((sec) => startMs + sec * 1000);
  }

  private ensureSunlitMask(p: NonNullable<Planner['profile']>, baseDate: Date, etaMs: number[]): boolean[] | null {
    const key = this.useStartTime
      ? `${this.profileToken}:eta:${baseDate.getFullYear()}-${baseDate.getMonth()}-${baseDate.getDate()}:${this.startTimeInput.value}:${this.mode}:${this.speeds[this.mode]}`
      : `${this.profileToken}:${Math.floor(baseDate.getTime() / 60000)}`;
    if (this.sunlitKey !== key) {
      this.sunlitKey = key;
      this.sunlitMask = null;
      const tok = ++this.sunlitToken;
      void computeRouteSunlit(p.coords, p.terrain, p.dzdx, p.dzdy, this.useStartTime ? etaMs : baseDate).then((mask) => {
        if (tok !== this.sunlitToken || this.sunlitKey !== key) return;
        this.sunlitMask = mask;
        this.render();
      });
    }
    return this.sunlitMask && this.sunlitMask.length === p.coords.length ? this.sunlitMask : null;
  }

  private toggleHazardHighlight(kind: 'steep' | 'wildlife' | 'sun', sunlit: boolean[]): void {
    const next = this.hazardHighlight === kind ? null : kind;
    this.hazardHighlight = next;
    if (next === 'steep' && this.colourBy !== 'angle') {
      this.colourBy = 'angle';
      this.colourSelect.value = 'angle';
    } else if (next === 'sun' && this.colourBy !== 'sun') {
      this.colourBy = 'sun';
      this.colourSelect.value = 'sun';
      this.options.requestSun?.();
    }
    this.render();
    this.drawHazardHighlight(sunlit, next !== null);
  }

  private drawHazardHighlight(sunlit: boolean[], fly: boolean): void {
    const src = this.map.getSource(HAZARD_HL) as GeoJSONSource | undefined;
    const p = this.profile;
    for (const old of this.chart.querySelectorAll('.plan-hazard-band')) old.remove();
    if (!src || !p || !this.opened || !this.hazardHighlight) {
      src?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    let mask: boolean[] = [];
    let colour = '#facc15';
    if (this.hazardHighlight === 'steep') {
      mask = p.angle.map((a) => a >= 30);
      colour = '#facc15';
    } else if (this.hazardHighlight === 'wildlife') {
      const step = Math.max(1, Math.floor(p.coords.length / 8));
      mask = p.coords.map((_, i) => this.wildlifeHitIndices.some((hit) => Math.abs(i - hit) <= step));
      colour = '#f59e0b';
    } else if (this.hazardHighlight === 'sun') {
      mask = sunlit;
      colour = '#fbbf24';
    }
    const runs = extractContiguousRuns(p.coords, mask);
    src.setData({
      type: 'FeatureCollection',
      features: runs.map((coordinates) => ({
        type: 'Feature',
        properties: { colour },
        geometry: { type: 'LineString', coordinates },
      })),
    });

    // Mirror each highlighted section onto the elevation profile chart.
    let runStart = -1;
    for (let i = 0; i <= mask.length; i++) {
      if (i < mask.length && mask[i]) {
        if (runStart < 0) runStart = Math.max(0, i - 1);
      } else if (runStart >= 0) {
        const runEnd = Math.min(p.distance.length - 1, i === runStart + 1 ? i : i - 1);
        const left = Math.max(0, this.percent(p.distance[runStart]));
        const right = Math.min(100, this.percent(p.distance[runEnd]));
        if (right > left) {
          const band = h('div', { class: 'plan-hazard-band' });
          band.style.left = `${left}%`;
          band.style.width = `${Math.max(0.5, right - left)}%`;
          this.chart.append(band);
        }
        runStart = -1;
      }
    }

    if (fly && runs.length) {
      const bounds = new maplibregl.LngLatBounds();
      for (const run of runs) for (const pt of run) bounds.extend(pt);
      if (!bounds.isEmpty()) this.map.fitBounds(bounds, { padding: 90, maxZoom: 15, duration: 500 });
    }
  }

  private renderHazards(): void {
    const p = this.profile;
    if (!p || !p.angle.length) {
      this.hazards.hidden = true;
      (this.map.getSource(HAZARD_HL) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }
    const when = this.options.sunTime?.() ?? new Date();
    const etaMs = this.computeSampleTimes(p, when);
    const mask = this.ensureSunlitMask(p, when, etaMs);
    const sunlit =
      mask ??
      p.coords.map((c, i) => {
        const t = this.useStartTime ? new Date(etaMs[i]) : when;
        return solarIncidence(c[0], c[1], p.dzdx[i] ?? 0, p.dzdy[i] ?? 0, t) > 0.04;
      });
    const summary = analyzeRouteSamples(p.distance, p.angle, p.aspect, sunlit);
    const badges: HTMLElement[] = [];
    const steepTotal = summary.steep30m + summary.steep35m + summary.steep40m;
    if (steepTotal >= 50) {
      const parts = [
        summary.steep40m >= 30 ? `${summary.steep40m} m >40°` : '',
        summary.steep35m >= 30 ? `${summary.steep35m} m 35–40°` : '',
        summary.steep30m >= 30 ? `${summary.steep30m} m 30–35°` : '',
      ].filter(Boolean);
      const asp = summary.cruxAspects.length ? `Aspects: ${summary.cruxAspects.join(' / ')}` : '';
      const details = [
        h('b', {}, 'Steep sections'),
        h('div', {}, parts.join(' · ')),
        ...(asp ? [h('div', { class: 'muted' }, asp)] : []),
      ];
      badges.push(
        h(
          'span',
          {
            class: `plan-badge warn plan-badge-bubble${this.hazardHighlight === 'steep' ? ' active' : ''}`,
            tabindex: '0',
            role: 'button',
            'aria-pressed': String(this.hazardHighlight === 'steep'),
            'aria-label': `Steep sections: ${parts.join(', ')}`,
            title: 'Highlight on map (orientation only)',
            onclick: () => this.toggleHazardHighlight('steep', sunlit),
          },
          '⚠ Steep',
          h('span', { class: 'plan-badge-pop' }, ...details),
        ),
      );
    }
    if (this.wildlifeZones.length) {
      badges.push(
        h(
          'span',
          {
            class: `plan-badge warn plan-badge-bubble${this.hazardHighlight === 'wildlife' ? ' active' : ''}`,
            tabindex: '0',
            role: 'button',
            'aria-pressed': String(this.hazardHighlight === 'wildlife'),
            'aria-label': `Wildlife quiet zone: ${this.wildlifeZones.join(', ')}`,
            title: 'Highlight on map',
            onclick: () => this.toggleHazardHighlight('wildlife', sunlit),
          },
          `🦌 Wildlife (${this.wildlifeZones.length})`,
          h('span', { class: 'plan-badge-pop' }, h('b', {}, 'Wildlife quiet zones'), h('div', {}, this.wildlifeZones.join(', '))),
        ),
      );
    }
    badges.push(
      h(
        'span',
        {
          class: `plan-badge muted-badge plan-badge-bubble${this.hazardHighlight === 'sun' ? ' active' : ''}`,
          tabindex: '0',
          role: 'button',
          'aria-pressed': String(this.hazardHighlight === 'sun'),
          title: 'Highlight sunlit parts on map',
          onclick: () => this.toggleHazardHighlight('sun', sunlit),
        },
        `☀ ${summary.sunlitPct}% sunlit`,
      ),
    );
    this.hazards.replaceChildren(...badges);
    this.hazards.hidden = !badges.length;
    this.drawHazardHighlight(sunlit, false);
  }

  private showChartAtFraction(routeFraction: number): void {
    const p = this.profile;
    const svg = this.chart.querySelector('svg');
    if (!p?.height.length || !svg) return;
    const total = p.distance[p.distance.length - 1] || 0;
    const dist = Math.max(0, Math.min(total, routeFraction * total));
    const pct = this.percent(dist);
    const cursor = svg.querySelector('.plan-cursor');
    if (!cursor) return;
    if (pct < 0 || pct > 100) {
      cursor.setAttribute('visibility', 'hidden');
      this.readout.textContent = '';
      return;
    }
    const i = this.indexAt(dist);
    const fraction = pct / 100;
    this.updateChartCursor(svg, i, fraction);
  }

  private updateChartCursor(svg: SVGSVGElement, i: number, fraction: number): void {
    const p = this.profile;
    if (!p?.height.length) return;
    const box = svg.getBoundingClientRect();
    const cursor = svg.querySelector('.plan-cursor')!;
    cursor.setAttribute('x1', String(fraction * 1000));
    cursor.setAttribute('x2', String(fraction * 1000));
    cursor.setAttribute('visibility', 'visible');
    const readout = this.readout;
    const slope = this.slopes[i] ?? 0;
    const sampler = this.options.snow();
    const snowValue = this.snow[i];
    let snowText = !sampler ? '' : snowValue === null || snowValue === undefined ? ' · snow: no data' : ` · snow ${Math.round(snowValue)} ${sampler.unit}`;
    if (p.angle.length) snowText += ` · ground ${Math.round(p.angle[i])}°${p.aspect[i] && p.angle[i] >= 10 ? ` ${p.aspect[i]}` : ''}`;
    if (this.sampleEtaMs?.[i] != null) snowText += ` · ETA ${new Date(this.sampleEtaMs[i]).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    if (this.colourBy === 'sun-day' && this.dailySunHours?.[i] != null) snowText += ` · ☀ ${this.dailySunHours[i].toFixed(1)} h/day`;
    const rm = this.routeMeteo?.[i];
    if (rm && (this.colourBy === 'temp' || this.colourBy === 'wind' || this.colourBy === 'precip')) {
      snowText += ` · ${Math.round(rm.temp)} °C · wind ${Math.round(rm.wind)} km/h${rm.precip >= 0.1 ? ` · ${rm.precip.toFixed(1)} mm/h` : ''}`;
    }
    const hit = this.danger[i];
    if (hit) snowText += ` · danger ${hit.level} (${hit.name})`;
    const when = p.time?.[i];
    if (when != null) {
      const v = this.speed[i];
      snowText += ` · ${new Date(when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${v != null ? ` · ${(v * 3.6).toFixed(1)} km/h` : ''}`;
    }
    readout.textContent = `${(p.distance[i] / 1000).toFixed(2)} km · ${Math.round(p.height[i])} m · ${slope >= 0 ? '+' : '−'}${Math.abs(Math.round(slope * 100))}%${snowText}`;
    // Above the cursor, kept inside the row.
    const row = this.readoutRow.getBoundingClientRect();
    const half = readout.offsetWidth / 2;
    readout.style.left = `${Math.min(row.width - half, Math.max(half, box.left - row.left + fraction * box.width))}px`;
  }

  private onChartHover(event: MouseEvent): void {
    const p = this.profile;
    const svg = this.chart.querySelector('svg');
    if (!p?.height.length || !svg) return;
    const box = svg.getBoundingClientRect();
    const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    const i = this.indexAt(this.distanceAt(event, box));
    this.updateChartCursor(svg, i, fraction);
    this.hover.setLngLat(p.coords[i]).addTo(this.map);
    this.followHoverPoint(p.coords[i], p.coords);
  }

  /** Usable map viewport rectangle in canvas pixels, excluding the left panel and bottom planner bar. */
  private mapVisibleRect(margin = 32): { left: number; right: number; top: number; bottom: number; width: number; height: number } {
    const canvas = this.map.getCanvas();
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const panel = document.getElementById('panel');
    const panelRight = panel && !isPhone() && !panel.classList.contains('collapsed') ? panel.getBoundingClientRect().right : 0;
    const left = Math.min(width * 0.45, Math.max(margin, panelRight + margin));
    const right = Math.max(left + 40, width - margin);
    const top = margin + 16;
    const bottom = Math.max(top + 40, height - this.root.offsetHeight - margin);
    return { left, right, top, bottom, width, height };
  }

  private isInVisibleRect(coord: Point, margin = 32, rect = this.mapVisibleRect(margin)): boolean {
    const pt = this.map.project(coord);
    return Number.isFinite(pt.x) && Number.isFinite(pt.y) && pt.x >= rect.left && pt.x <= rect.right && pt.y >= rect.top && pt.y <= rect.bottom;
  }

  private isWholeTrackVisible(coords: Point[]): boolean {
    if (!coords.length) return true;
    const rect = this.mapVisibleRect(24);
    const step = Math.max(1, Math.floor(coords.length / 30));
    for (let i = 0; i < coords.length; i += step) {
      if (!this.isInVisibleRect(coords[i], 24, rect)) return false;
    }
    return this.isInVisibleRect(coords[coords.length - 1], 24, rect);
  }

  /** Gently pan to follow a hovered profile point when it lies outside the visible map area. */
  private followHoverPoint(coord: Point, track: Point[]): void {
    if (!this.hoverSavedView) {
      if (this.isWholeTrackVisible(track) || this.isInVisibleRect(coord, 36)) return;
      this.hoverSavedView = {
        center: this.map.getCenter(),
        zoom: this.map.getZoom(),
        bearing: this.map.getBearing(),
        pitch: this.map.getPitch(),
      };
    } else if (this.isInVisibleRect(coord, 64)) {
      return;
    }
    const now = performance.now();
    if (now - this.hoverPanAt < 140) return;
    this.hoverPanAt = now;
    const rect = this.mapVisibleRect(32);
    const offsetX = (rect.left + rect.right) / 2 - rect.width / 2;
    const offsetY = (rect.top + rect.bottom) / 2 - rect.height / 2;
    this.map.easeTo({ center: coord, offset: [offsetX, offsetY], duration: 320 });
  }

  private restoreHoverView(): void {
    const saved = this.hoverSavedView;
    if (!saved) return;
    this.hoverSavedView = null;
    this.hoverPanAt = 0;
    this.map.easeTo({ ...saved, duration: 420 });
  }

  // ── name, save, export ──

  private nameToken = 0;

  /** "Start place – finish place" from OpenStreetMap, unless the user typed a name. */
  private async suggestName(): Promise<void> {
    if (this.nameEdited || !this.points.length) return;
    const token = ++this.nameToken;
    const startPoint = this.points[0].at;
    const finishPoint = this.points.length > 1 ? this.points[this.points.length - 1].at : null;
    const start = await placeName(startPoint);
    if (token !== this.nameToken || this.nameEdited || !this.points.length || this.points[0].at !== startPoint) return;
    const finish = finishPoint ? await placeName(finishPoint) : null;
    if (token !== this.nameToken || this.nameEdited || !start) return;
    this.nameInput.value = finish && finish !== start ? `${start} – ${finish}` : this.points.length > 1 ? `${start} round trip` : `Route from ${start}`;    this.storeDraft(); // the draft was written before the name arrived
  }

  private name(): string {
    return this.nameInput.value.trim() || 'Route';
  }

  private save(): void {
    const coords = this.coords();
    if (coords.length < 2) return toast('Add at least two points first.');
    this.link(this.options.onSave(this.name(), coords));
    this.dropDraft();
  }

  private share(): void {
    const coords = this.coords();
    if (coords.length < 2) return toast('Add at least two points first.');
    this.options.onShare(this.name(), coords);
  }

  private copy(): void {
    const coords = this.coords();
    if (coords.length < 2) return;
    this.options.onSave(`${this.name()} (copy)`, coords);
    toast('Copy added to the track list.', 'info');
  }

  private exportGpx(): void {
    const p = this.profile;
    if (!p || p.coords.length < 2) return toast('Add at least two points first.');
    const line = this.coords();
    const recorded = this.readonly && this.recorded && (this.recorded.ele ?? this.recorded.time)?.length === line.length ? this.recorded : null;
    const gpx = recorded
      ? buildGpx(this.name(), line, { recordedEle: recorded.ele, recordedTime: recorded.time })
      : buildGpx(this.name(), p.coords, { terrain: p.terrain });
    const link = h('a', { href: URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' })), download: `${this.name().replace(/[\\/:*?"<>|]+/g, '_')}.gpx` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }
}

/** From the clicked point straight to where the path begins, along it, then straight to the next point. */
function join(a: Point, path: Point[], b: Point): Point[] {
  return [a, ...path, b].filter((c, i, all) => i === 0 || metres(all[i - 1], c) > 0.5);
}

function nearestOnSegment(p: Point, a: Point, b: Point): Point {
  // Flat approximation around the segment: fine at the scale of a map click.
  const scale = Math.cos(a[1] * RAD);
  const ax = a[0] * scale;
  const bx = b[0] * scale;
  const px = p[0] * scale;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.min(1, Math.max(0, ((px - ax) * dx + (p[1] - a[1]) * dy) / length)) : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
