# 3D Terrain Viewer — Roadmap & TODO

A prioritized roadmap for improving stability, performance, modularity, and outdoor features while keeping the app **100% static / zero-backend** (hostable on GitHub Pages with browser-local storage via IndexedDB).

---

## Phase 1 — Stability, Bug Fixes & CI Foundation

*Low-risk, high-impact fixes to prevent race conditions, UI traps, data loss, and security issues.*

- [x] **Async race conditions & request cancellation**:
  - Add monotonic request tokens + `AbortController` to `SlfLayers` (`setBulletin`, `setStations`, `setAvalanches`), `SacRoutes` click lookups, `TerrainCheck` (`compute`/`clear`), `Planner` (`suggestName`/`connect`), `Panel.applyPreset`, `Search`, and `SunControls.locateZone`.
  - Check `response.ok` before `.json()` across all API clients (especially `src/layers/sac.ts`, preventing HTTP 429/503 from permanently caching `null` grades).
  - Add `AbortSignal.timeout` + clean cancellation to `elevation.ts`, `places.ts`, `weather.ts`, `weatherCard.ts`, and `planner.ts` (BRouter).
- [x] **Deterministic Z-order & unified map interactions**:
  - Split `SLOT.top` in `src/map.ts` into deterministic sub-slots: `slot-area-data` → `slot-line-highlight` → `slot-line-data` → `slot-point-data` (so toggling Avalanche Bulletin ON never paints over routes or stations).
  - Restore default MapLibre `glyphs` when switching from an external vector base style back to a raster base map.
  - Replace `interaction = { drawing: false }` with an explicit tool-mode controller (`'explore' | 'draw-route' | 'draw-area'`) respected by **all** DOM markers (`PeakLabels`, `Huts`, `Gipfelbuch`, `Webcams`, `Weather`), and centralize click priority (`point > line > area > async raster identify`) + hover cursor ref-counting.
- [x] **Data pipeline & deployment fixes**:
  - Fix `scripts/deploy.sh` so deploying doesn't overwrite live cron-refreshed `data/gipfelbuch.json` on `gh-pages`.
  - Fix cross-cell route disappearance in `scripts/fetch-skitourenguru.mjs`, `fetch-snowshoe.mjs`, and `fetch-camptocamp.mjs` (index each route into every cell its geometry intersects, deduplicating by ID on load).
- [x] **Security, parser & UX hardening**:
  - Cap `DecompressionStream` output size in `src/share.ts` (prevent decompression-bomb tab crashes) and validate decoded coordinate bounds (`[-90, 90]`, `[-180, 180]`).
  - Use `encodeURIComponent(url)` in `LayerManager` `userProxy` concatenation; validate `https?://` on all popup `href`s (`routes.ts`, `routeSources.ts`); escape `validTimePeriod` in `slf.ts` (`bulletinHtml`).
  - Add DataView bounds checks in `readFit()` (`src/trackFiles.ts`).
  - Fix `typing()` in `src/keys.ts` so checkboxes and range sliders don't block `WASDQERF`/`N`/`L`/`/` shortcuts.
  - Add a touch-accessible way to delete intermediate waypoints in `Planner` (iOS Safari does not fire `contextmenu` on `<div>` markers).
- [x] **CI & typechecking**:
  - Add `"tests"` to `tsconfig.json` `"include"`.
  - Add `.github/workflows/ci.yml` running `npm test` and `npm run build` on pushes and PRs.

---

## Phase 2 — Core Performance, Sun Realism & IndexedDB Storage

*Removes frame drops and freezes, upgrades 3D sunlight realism, and replaces the 5 MB `localStorage` ceiling with browser-native IndexedDB.*

- [x] **Browser IndexedDB storage layer** *(100% client-side, zero backend)*:
  - Migrate saved GPX/TCX/FIT tracks from `localStorage` (`src/tracks.ts`) to **IndexedDB** (`src/storage.ts`, with automatic one-time migration of existing `localStorage` tracks), eliminating the ~5 MB UTF-16 quota ceiling and establishing the shared store for Phase 4 Custom Layers.
- [x] **3D viewport & DEM optimizations**:
  - Implement a shared horizon-clipped 3D bounding box helper (`src/viewport.ts`) for `sac.ts`, `huts.ts`, `storedRoutes.ts`, and `webcams.ts` (prevents cell/API explosions at 60–89° pitch).
  - Prefetch unique DEM tiles in parallel in `elevations()` (`src/elevation.ts`), fix FIFO → true LRU cache eviction, and bound caches on `StoredRoutes`, `Huts`, and `SacRoutes`.
- [x] **Sun & shadow performance + realism**:
  - Fix time-slider scrubbing lag: debounce `history.replaceState`, drop GPU-stalling `pointCoordinate` readbacks, reduce shadow throttle (2.5 s → 400 ms), fix `shadow.worker.ts` `fieldCache` LRU thrashing, build pyramid levels in parallel, and add a per-worker stall watchdog in `shadowProtocol.ts`.
  - **Fix sun rendering in front of mountains**: Move `SunDisc` from an HTML overlay into a WebGL depth-tested `CustomLayerInterface` so the sun genuinely sets *behind* mountain ridges (including partial ridge eclipse).
  - **Realistic sunrise / sunset alpenglow on peaks**: Dynamically shift sunlit terrain tint, hillshade highlight color, and shadow ambient color by solar elevation angle (warm golden-orange alpenglow at `0°–15°` elevation, cool indigo shadows, transitioning smoothly to daylight).
- [x] **Avalanche `TerrainCheck` & `Planner` performance**:
  - Transfer typed arrays (`Transferable[]`) to `CheckWorker`, enlarge runout margin (`200 m` → `450 m`), and release retained `heights` buffers after compute.
  - Upgrade `Network.route()` from uninformed Dijkstra to A* with a detour budget and $O(L)$ path reconstruction.
- [x] **Peak & marker WebGL symbol migration**:
  - Migrated `PeakLabels`, `Gipfelbuch`, `Huts`, `Webcams`, `ParaglidingSites`, `TransitStops`, `CamptocampOutings`, `FieldConditions`, `SkitourReports`, and `AlpineStations` from DOM markers to GPU-accelerated MapLibre WebGL `symbol` layers (`src/layers/symbolLayer.ts`) with HiDPI canvas sprites and native collision detection.

---

## Phase 3 — Modular `LayerPlugin` Architecture & Test Suite

*Makes plugging in new layers and cross-layer interactions clean, declarative, and well-tested.*

- [x] **Inter-layer capability registries & pure testable seams**:
  - Introduced `ConditionsRegistry` (`snowSampler`, `dangerSampler`, `requestSnow`, `requestDanger`) and activity-tagged `RoutableNetworkRegistry` (`src/layers/registries.ts`), decoupling `Planner` from concrete `SlfLayers` / route instances.
  - Extracted pure URL hash codecs (`src/urlState.ts`) with full unit test coverage (`tests/urlState.test.ts`, `tests/registries.test.ts`).
  - Fixed `Panel.applyPreset()` to cleanly reset reports, webcams, weather, and route filters.
- [x] **Full `LayerPlugin` consolidation & monolith splits**:
  - Added `LayerPlugin` / `LayerLicense` / `LayerPluginRegistry` in `src/layers/registries.ts` with license-isolated attribution tracking and automatic routable network registration.
  - Extracted `src/plannerExport.ts` (GPX builder & colour scales, unit tested in `tests/plannerExport.test.ts`) and `src/ui/legends.ts` (legend renderer) out of `planner.ts` and `panel.ts`.

---

## Phase 4 — Custom User Layers & Strava History Importer

*100% client-side custom maps & personal activity heatmaps stored in browser IndexedDB.*

- [x] **Unified drag-and-drop & Import pipeline** (`src/layers/customLayerFiles.ts`, `src/layers/customLayers.ts`, `src/tracks.ts`):
  - Auto-detects file types when dropped onto the map or selected via **Import**:
    - **Tracks** (`GPX`, `TCX`, `FIT`) → open in track viewer / add to track list.
    - **Vector map layers** (`GeoJSON`, `KML`, `KMZ`) → add as a toggleable custom WebGL layer with feature click popups.
    - **Georeferenced raster layers** (`GeoTIFF` `.tif`/`.tiff`/`.geotiff`, `KMZ` `<GroundOverlay>`, and `raster-overlay` JSON) → drape directly onto 3D terrain via MapLibre `ImageSource` (with automatic `EPSG:4326`, `EPSG:3857`, and Swiss `LV95`/`LV03` coordinate conversion).
- [x] **Custom Layers UI & styling** (`src/ui/panel.ts`, `src/ui/style.css`):
  - Added **📂 Custom layers** section in the sidebar with **+ Import layer**, per-layer toggle, **color picker**, opacity slider, line-width slider, zoom-to-fit (`⌖`), and delete (`×`), persisted in browser **IndexedDB**.
- [x] **Strava history converter script (`scripts/strava-to-layer.mjs`)**:
  - Local Node CLI taking a personal Strava export folder (`activities.csv` + `.gpx`/`.fit`/`.tcx` including `.gz`) or any folder of tracks, simplifying each track, and outputting a single activity-tagged `.geojson` custom layer ready to drag-and-drop onto the map.

---

## Phase 5 — 🪂 Paragliding Category, 3D Airspace & 0-MB Alpine Catalog Wins

- [x] **0-MB Quick Catalog Wins (`src/layers/catalog.ts`)**:
  - Switzerland OGD: Winter hiking (`ch.astra.winterwanderwege` WMTS), daily Hiking closures & detours (`ch.astra.wanderland-sperrungen_umleitungen` live WMS), Glider Chart (`ch.bazl.segelflugkarte` WMTS), and Aviation Obstacles / Cables (`ch.bazl.luftfahrthindernis` WMTS).
  - Skyways & thermals (`thermal.kk7.ch`, TMS scheme; CC BY-NC-SA).
  - **OpenAIP** live airspace (`openaip` added to `KEY_PROVIDERS` in Settings, 0 MB stored in repo).
- [x] **Paragliding section & preset**:
  - Grouped skyways/thermals, glider chart, cables/obstacles, ICAO chart, 3D OpenAIP airspace, multi-altitude wind (surface / 850 hPa / 700 hPa via Open-Meteo in `WeatherCard`), and take-off/landing sites (`src/layers/paragliding.ts`, OSM `sport=free_flying` with wind orientations).
- [x] **Click-to-inspect vertical airspace & 3D airspace visualization (`src/layers/airspace.ts`)**:
  - Click any point to display the vertical airspace stack (floor & ceiling altitudes and flyable height AGL above ground elevation).
  - Render **3D extruded airspace volumes** (`fill-extrusion` with `fill-extrusion-base` & `fill-extrusion-height` in metres) directly above the mountains.

---

## Phase 6 — Alpine & Global Route Expansion (Alps-First → Global PMTiles)

*Strict license isolation: ODbL, CC BY-SA, CC BY-ND 4.0, CC0, CC BY 4.0, Public Domain, and Swiss OGD are always kept as separate sources/layers with dynamic attribution.*

- [x] **High-value Alpine route upgrades**:
  - **Official swisstopo/SAC Ski Routes (`scripts/fetch-ski-ch.mjs`)**: Fetches `ch.swisstopo-karto.skitouren` STAC GPKG with full official OGD metadata (`difficulty_en`, ascent/descent, times, SAC portal link) into cross-cell indexed static JSON.
  - **Alps-wide Camptocamp (`scripts/fetch-camptocamp.mjs`)**: Widened default bbox to full Alps (`5.0 44.0 16.0 48.0`) supporting `skitouring`, `mountain_climbing`, `rock_climbing`, `ice_climbing`, and `snowshoeing`.
  - **OSM Alpine Vector Pack (`scripts/fetch-osm-alpine.mjs`)**: Compact ODbL-isolated fetcher for `via_ferrata` (`K1–K6`), `alpine_huts`, `alpine_trails` (`sac_scale` T4–T6), `climbing_crags`, and `free_flying` launches.
- [x] **Multi-country snow, avalanche & weather**:
  - Generic **CAAMLv6 / EAWS Avalanche Bulletin** provider (`src/layers/eawsBulletin.ts`, AT/IT `avalanche.report` alongside SLF, registered in `ConditionsRegistry`).
  - Camptocamp live `/outings` condition reports (`src/layers/globalRoutes.ts`) and CH-bbox gating (`isInSwitzerland`) for SLF/MeteoSwiss calls in `WeatherCard`.
- [x] **Global route networks (0-MB live government portals)**:
  - Norway **Kartverket Turrutebasen** (live WMS in `catalog.ts`), New Zealand **DOC Tracks** (live ArcGIS REST GeoJSON in `globalRoutes.ts`), and USA **USGS National Digital Trails** (live ArcGIS MapServer in `catalog.ts`).

---

## Phase 7 — Advanced Backcountry Features, Offline PWA & GPU 3D Engine Spike

- [x] **GPU-accelerated 3D rendering & engine evaluation spike** (`docs/gpu-3d-spike.md`):
  - Evaluated **MapLibre + WebGL2/Three.js hybrid (`CustomLayerInterface`)** vs **full custom Three.js / WebGPU terrain engine**, recommending the MapLibre + WebGL2 hybrid path.
- [x] **Offline Backcountry PWA** (`public/manifest.webmanifest`, `public/sw.js`, `src/offline.ts`):
  - Code-split Vite build by default (with `SINGLEFILE=1` option preserved) + Web App Manifest & Service Worker.
  - One-tap *"Download area for offline"* in Settings caching DEM and active base topo tiles into Cache Storage for zero-reception alpine use.
- [x] **Route Sun/Shadow & Aspect-Crux Timeline** (`src/routeAnalysis.ts`, `src/planner.ts`):
  - Added `Colour: sun / shadow` profile & route colouring plus sunlit share and `≥30°` aspect-crux breakdown.
- [x] **Automated Route Hazard & Wildlife-Zone Warnings** (`src/routeAnalysis.ts`, `src/planner.ts`):
  - Automatically flags planned route segments crossing `30–35° / 35–40° / >40°` slopes and active CH winter wildlife quiet zones (`ch.bafu.wrz-wildruhezonen_portal`).
- [x] **Public Transport Trailhead Integration** (`src/layers/transit.ts`):
  - Overlays mountain transit stops (`transport.opendata.ch`), shows live departures + pre-filled SBB timetable links, and offers one-click *"Plan from here"*.
- [x] **3D Route Flyover** (`src/flyover.ts`, `src/planner.ts`) — the Live GPS breadcrumb part was removed again (see Open):
  - Smooth 3D camera fly-along (`▶ Flyover` with `1×/2×/4×` speed) synced to the route, plus live GPS position dot, breadcrumb trail, altitude & distance-to-finish readout.

---

## Open

*Not started or left half-done; checked against the code on 2026-12-03.*

- [ ] **Menu: one row per thing.** The menu lists the same thing once per source (three Swiss ski-route
  entries, nine slope layers, swisstopo/Waymarked pairs, three precipitation layers, two bulletins …): about
  89 layer switches in 19 sections. Proposed and parked: one switch per thing ("Ski routes", "Slope angle",
  "Avalanche bulletin" …) with the source for the area in view chosen automatically and an expander for
  manual choice; an "Active layers" strip at the top with opacity and ×; about 8 sections.
- [ ] **Live GPS position / breadcrumb**: built, then removed in `4d62b2f`. Decide whether it comes back.
- [ ] **`scripts/fetch-ski-ch.mjs`, `scripts/fetch-osm-alpine.mjs`**: nothing in `src` reads their output
  (`public/data/routes/ch-ski/`, `public/data/osm-alpine/` do not exist). Wire them in or delete them.
- [ ] **Optional Camptocamp sets** (`c2c-snowshoe`, `-mountain`, `-rock`, `-ice` in
  `src/layers/routeSources.ts`): no data fetched and no menu row; a link with `rs=` can still switch them on.
- [ ] **Playground** is a loose block above Settings: no counter, not covered by the menu search.
- [ ] **Meteo overlay model, hour and opacity** are not saved in the address (the variable now is).
- [ ] **README feature list** covers the newer features only by a one-paragraph pointer.
- [ ] Never checked by hand: a real phone, Firefox and Safari, Mapy.com with a real key, clipboard paths.
