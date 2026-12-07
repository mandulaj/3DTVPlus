// Descriptions and official reference links for catalog layers, shown in each layer's (i) details bubble.
import type { LayerDef } from './catalog';

export interface InfoLink {
  label: string;
  href: string;
}

export interface LayerMeta {
  text: string;
  links: InfoLink[];
}

const SWISSTOPO_LINK: InfoLink = { label: 'map.geo.admin.ch', href: 'https://map.geo.admin.ch' };
const SCHWEIZMOBIL_LINK: InfoLink = { label: 'SchweizMobil', href: 'https://schweizmobil.ch' };
const SLF_LINK: InfoLink = { label: 'SLF / WhiteRisk', href: 'https://whiterisk.ch' };
const BAFU_WRZ_LINK: InfoLink = { label: 'respektiere-deine-grenzen.ch', href: 'https://www.respektiere-deine-grenzen.ch' };
const OSM_LINK: InfoLink = { label: 'OpenStreetMap', href: 'https://www.openstreetmap.org' };
const WMT_LINK: InfoLink = { label: 'Waymarked Trails', href: 'https://waymarkedtrails.org' };
const KK7_LINK: InfoLink = { label: 'thermal.kk7.ch', href: 'https://thermal.kk7.ch' };
const GIBS_LINK: InfoLink = { label: 'NASA Worldview', href: 'https://worldview.earthdata.nasa.gov' };

const LAYER_META: Record<string, LayerMeta> = {
  // Base maps
  'ch-map': { text: 'Official Swiss National Map (1:10k–1:1M) by swisstopo with contour lines, rock shading and trails.', links: [SWISSTOPO_LINK] },
  'ch-map-winter': { text: 'Winter edition of the Swiss National Map with muted colours optimised for ski touring and snow overlays.', links: [SWISSTOPO_LINK] },
  'ch-map-grey': { text: 'Greyscale Swiss National Map — ideal high-contrast backdrop for coloured route and hazard overlays.', links: [SWISSTOPO_LINK] },
  'ch-ortho': { text: 'High-resolution 10 cm aerial orthophoto mosaic of Switzerland (SWISSIMAGE).', links: [SWISSTOPO_LINK] },
  'ch-vt-light': { text: 'Lightweight vector base map of Switzerland by swisstopo with crisp labels at any tilt.', links: [SWISSTOPO_LINK] },
  'ch-vt-base': { text: 'Full vector base map of Switzerland by swisstopo.', links: [SWISSTOPO_LINK] },
  'ch-vt-winter': { text: 'Winter-styled vector base map of Switzerland by swisstopo.', links: [SWISSTOPO_LINK] },
  opentopo: { text: 'Global topographic map rendered from OpenStreetMap and SRTM contours.', links: [{ label: 'OpenTopoMap', href: 'https://opentopomap.org' }, OSM_LINK] },
  osm: { text: 'Standard global OpenStreetMap cartography.', links: [OSM_LINK] },
  cyclosm: { text: 'OpenStreetMap style tailored for cycling, bike lanes, surfaces and mountain-bike trails.', links: [{ label: 'CyclOSM', href: 'https://www.cyclosm.org' }, OSM_LINK] },
  'osm-hot': { text: 'Humanitarian OpenStreetMap Team style with clear road and path hierarchy.', links: [OSM_LINK] },
  'ofm-liberty': { text: 'Global open vector base map (Liberty style) hosted by OpenFreeMap.', links: [{ label: 'OpenFreeMap', href: 'https://openfreemap.org' }, OSM_LINK] },
  'ofm-positron': { text: 'Minimal light global vector base map hosted by OpenFreeMap.', links: [{ label: 'OpenFreeMap', href: 'https://openfreemap.org' }, OSM_LINK] },
  'mapy-outdoor': { text: 'Mapy.com outdoor topographic map with marked trails and contours across Europe and worldwide (requires free API key).', links: [{ label: 'Mapy.com', href: 'https://mapy.com' }, { label: 'Get API key', href: 'https://developer.mapy.com' }] },
  'mapy-winter': { text: 'Mapy.com winter map highlighting ski trails, pistes and winter routes (requires free API key).', links: [{ label: 'Mapy.com', href: 'https://mapy.com' }, { label: 'Get API key', href: 'https://developer.mapy.com' }] },
  'esri-imagery': { text: 'Global high-resolution satellite and aerial imagery mosaic by Esri / Maxar.', links: [{ label: 'Esri Imagery', href: 'https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9' }] },
  s2cloudless: { text: 'Cloud-free global Sentinel-2 10 m satellite mosaic (2024) by EOX.', links: [{ label: 's2maps.eu', href: 'https://s2maps.eu' }] },
  'gibs-hls': { text: 'Daily 30 m Harmonized Landsat/Sentinel-2 satellite passes (shows real snow cover on chosen date; each pass covers a strip).', links: [GIBS_LINK] },
  'gibs-truecolor': { text: 'Daily global NASA MODIS Terra true-colour satellite imagery (~250 m resolution).', links: [GIBS_LINK] },
  'at-map': { text: 'Official Austrian administrative base map (basemap.at).', links: [{ label: 'basemap.at', href: 'https://basemap.at' }] },
  'at-ok50': { text: 'Official 1:50,000 Austrian topographic map (ÖK50) by BEV with contours, rock/glacier depiction, alpine huts and trails.', links: [{ label: 'BEV AustrianMap', href: 'https://maps.bev.gv.at' }] },
  'at-tirol-ortho': { text: 'Official Land Tirol (TIRIS) 20 cm aerial orthophoto covering North & East Tyrol (CC BY 4.0) — sharper than basemap.at 30 cm.', links: [{ label: 'Land Tirol OGD', href: 'https://data.tirol.gv.at' }] },
  'at-ortho': { text: 'Official Austrian 30 cm aerial orthophoto (basemap.at).', links: [{ label: 'basemap.at', href: 'https://basemap.at' }] },
  'fr-plan': { text: 'Official French IGN Plan v2 topographic map.', links: [{ label: 'Géoportail', href: 'https://www.geoportail.gouv.fr' }] },
  'fr-ortho': { text: 'Official French IGN high-resolution aerial orthophoto.', links: [{ label: 'Géoportail', href: 'https://www.geoportail.gouv.fr' }] },
  'de-topplus': { text: 'Official German BKG TopPlusOpen topographic map (Germany & Europe).', links: [{ label: 'BKG', href: 'https://www.bkg.bund.de' }] },
  'de-by-dtk25': { text: 'Official 1:25,000 Bavarian Alps topographic map (DTK25) by Bayerische Vermessungsverwaltung.', links: [{ label: 'BayernAtlas', href: 'https://atlas.bayern.de' }] },
  'it-bz-topo': { text: 'Official South Tyrol / Dolomites topographic BaseMap (CC0, Autonomous Province of Bozen).', links: [{ label: 'GeoBrowser South Tyrol', href: 'https://maps.civis.bz.it' }] },
  'it-bz-ortho': { text: 'Official 2023 aerial orthophoto of South Tyrol (Autonome Provinz Bozen).', links: [{ label: 'GeoBrowser South Tyrol', href: 'https://maps.civis.bz.it' }] },
  'no-topo': { text: 'Official Norwegian Kartverket topographic map.', links: [{ label: 'Kartverket', href: 'https://www.kartverket.no' }] },
  'se-topo': { text: 'Official Swedish Lantmäteriet topographic map with mountain huts and winter trails.', links: [{ label: 'Lantmäteriet', href: 'https://minkarta.lantmateriet.se' }] },
  'us-topo': { text: 'Official USGS National Map topographic basemap covering the United States.', links: [{ label: 'USGS National Map', href: 'https://apps.nationalmap.gov' }] },
  'jp-gsi': { text: 'Official Geospatial Information Authority of Japan (GSI) topographic map (Hokkaido, Japanese Alps).', links: [{ label: 'GSI Maps', href: 'https://maps.gsi.go.jp' }] },

  // Overlays
  'ch-hiking': { text: 'Official Swiss hiking trail network: yellow (hiking), red-white (mountain T2–T3), blue-white (alpine T4–T6).', links: [SWISSTOPO_LINK, SCHWEIZMOBIL_LINK] },
  'ch-winter-hiking': { text: 'Marked and groomed winter hiking trails across Switzerland (ASTRA / SchweizMobil).', links: [SCHWEIZMOBIL_LINK, SWISSTOPO_LINK] },
  'ch-hiking-closures': { text: 'Live official hiking trail closures, landslides, construction detours and seasonal restrictions in Switzerland.', links: [SCHWEIZMOBIL_LINK] },
  'ch-skitouren': { text: 'Official swisstopo/SAC ski touring routes drawn as a map picture (with route numbers). The planner does not follow these lines; click a route for its details and elevation profile.', links: [SWISSTOPO_LINK, { label: 'SAC Portal', href: 'https://www.sac-cas.ch' }] },
  'ch-snowshoe': { text: 'Official swisstopo/SAC snowshoe routes drawn as a raster map layer.', links: [SWISSTOPO_LINK] },
  'ch-wanderland': { text: 'Official national, regional and local SchweizMobil Hiking in Switzerland signposted routes.', links: [SCHWEIZMOBIL_LINK] },
  'ch-veloland': { text: 'Official SchweizMobil Cycling in Switzerland signposted routes.', links: [SCHWEIZMOBIL_LINK] },
  'ch-mtbland': { text: 'Official SchweizMobil Mountainbikeland signposted MTB routes.', links: [SCHWEIZMOBIL_LINK] },
  'ch-winter-huts': { text: 'Mountain huts and winter accommodation across Switzerland (swisstopo).', links: [SWISSTOPO_LINK] },
  'ch-winter-lifts': { text: 'Cable cars, gondolas, chairlifts and ski lifts operating in winter (swisstopo).', links: [SWISSTOPO_LINK] },
  'ch-slope30': { text: 'Official swisstopo slope steepness > 30° in 4 classes (30–35°, 35–40°, 40–45°, >45°). Orientation only, not a risk assessment.', links: [SWISSTOPO_LINK, SLF_LINK] },
  'ch-slope-classes': { text: 'Continuous swisstopo terrain slope angle classification across Switzerland.', links: [SWISSTOPO_LINK] },
  'topo-slope': { text: 'Global slope angle in 5° steps (30–35° yellow, 35–40° orange, 40–45° red, 45–50° crimson, 50–55° purple, 55°+ indigo) computed live in your browser from Mapterhorn DEM.', links: [{ label: 'Mapterhorn DEM', href: 'https://mapterhorn.com' }] },
  'topo-aspect': { text: 'Global slope aspect (N/NE/E/SE/S/SW/W/NW) computed live in your browser from Mapterhorn DEM — useful with avalanche bulletin aspects.', links: [{ label: 'Mapterhorn DEM', href: 'https://mapterhorn.com' }] },
  'topo-contours': { text: 'Global anti-aliased topographic contour lines (10/50 m at high zoom, 20/100 m at mid zoom) computed live from Mapterhorn DEM — ideal over aerial imagery & Estimated snow.', links: [{ label: 'Mapterhorn DEM', href: 'https://mapterhorn.com' }] },
  'ch-forest-height': { text: '1 m Swiss National Forest Inventory vegetation height model (BAFU / WSL) — reveals exact canopy density and open glades for tree skiing.', links: [SWISSTOPO_LINK] },
  'ch-forest': { text: 'Official swisstopo swissTLM3D forest cover, open woodland and brush zones across Switzerland.', links: [SWISSTOPO_LINK] },
  'ch-protect-forest': { text: 'Swiss avalanche protection forests (BAFU SilvaProtect) — avoid skiing through young forest and regeneration zones.', links: [SWISSTOPO_LINK, BAFU_WRZ_LINK] },
  'slf-cat': { text: 'SLF Classified Avalanche Terrain (CAT) model showing potential release and runout zones (requires proxy/dev server).', links: [SLF_LINK] },
  'slf-ath': { text: 'SLF Avalanche Terrain Hazard (ATH) global model (requires proxy/dev server).', links: [SLF_LINK] },
  'slf-slope': { text: 'SLF global slope angle layer (requires proxy/dev server).', links: [SLF_LINK] },
  'fr-slopes': { text: 'Official French IGN mountain slope steepness (>30°, >35°, >40°, >45°) for avalanche terrain orientation.', links: [{ label: 'Géoportail', href: 'https://www.geoportail.gouv.fr' }] },
  'fr-lidar-mnt': { text: 'Ultra-sharp 0.5 m bare-earth LiDAR HD shaded relief from IGN France — reveals micro-couloirs, rock ribs and moraines under aerials or Estimated snow.', links: [{ label: 'IGN LiDAR HD', href: 'https://geoservices.ign.fr/lidarhd' }] },
  'fr-lidar-mns': { text: '0.5 m IGN France LiDAR HD surface model relief including glaciers, seracs, crevasses and tree crowns.', links: [{ label: 'IGN LiDAR HD', href: 'https://geoservices.ign.fr/lidarhd' }] },
  'fr-lidar-canopy': { text: '0.5 m IGN France LiDAR HD forest canopy height model (MNH) — highlights dense timber vs. skiable open glades.', links: [{ label: 'IGN LiDAR HD', href: 'https://geoservices.ign.fr/lidarhd' }] },
  'at-tirol-slope': { text: 'Official Land Tirol (TIRIS) 5 m winter-sports slope steepness map across Tyrol (CC BY 4.0).', links: [{ label: 'Land Tirol OGD', href: 'https://data.tirol.gv.at' }] },
  'at-tirol-lidar': { text: 'Official Land Tirol (TIRIS) 50 cm multi-directional bare-earth LiDAR shaded relief across Tyrol (CC BY 4.0).', links: [{ label: 'Land Tirol OGD', href: 'https://data.tirol.gv.at' }] },
  'no-varsom-runout': { text: 'Official Norwegian NVE Varsom steepness classes (27°–50°+) combined with modeled short/medium/long avalanche runout zones.', links: [{ label: 'Varsom.no', href: 'https://www.varsom.no' }] },
  'jp-slope': { text: 'GSI Japan high-detail terrain slope gradient shading across Hokkaido and the Japanese Alps.', links: [{ label: 'GSI Maps', href: 'https://maps.gsi.go.jp' }] },
  'ch-permafrost': { text: 'Swiss BAFU potential permafrost distribution map — valuable for high-alpine summer rockfall hazard awareness.', links: [SWISSTOPO_LINK] },
  'ch-glaciers': { text: 'Official swisstopo glacier extent inventory across the Swiss Alps.', links: [SWISSTOPO_LINK] },
  'ch-radar': { text: 'Official MeteoSwiss 1 km Alpine precipitation & snowfall composite radar (Swiss OGD).', links: [{ label: 'MeteoSwiss', href: 'https://www.meteoswiss.admin.ch' }] },
  'copernicus-gfsc': { text: '20 m Sentinel-2 / VIIRS gap-filled daily fractional snow cover across Europe via Copernicus Data Space Ecosystem (requires free CDSE Sentinel Hub Instance ID in Settings).', links: [{ label: 'Copernicus Data Space', href: 'https://dataspace.copernicus.eu' }] },
  'copernicus-sws': { text: 'Sentinel-1 SAR Wet Snow in High Mountains via Copernicus Data Space Ecosystem — detects wet/melting spring snowpack through clouds (requires free CDSE Instance ID in Settings).', links: [{ label: 'Copernicus Data Space', href: 'https://dataspace.copernicus.eu' }] },
  'gibs-viirs-snow': { text: 'Daily global NASA VIIRS NOAA-20 snow cover index (NDSI, 375 m native resolution — sharper than MODIS).', links: [GIBS_LINK] },
  'gibs-modis-8day': { text: 'Cloud-reduced 8-day composite NASA MODIS snow extent — fills gaps left by cloudy days.', links: [GIBS_LINK] },
  'gibs-amsr2-swe': { text: 'Daily global AMSR2 passive-microwave snow water equivalent — penetrates clouds to map snow mass.', links: [GIBS_LINK] },
  'dwd-snowfall': { text: 'German Weather Service (DWD) ICON-EU forecast total snowfall across Central Europe and the Alps.', links: [{ label: 'DWD OpenData', href: 'https://www.dwd.de' }] },
  'us-snodas-depth': { text: 'Daily 1 km NOAA NOHRSC SNODAS modeled snow depth across the United States and southern Canada.', links: [{ label: 'NOAA NOHRSC', href: 'https://www.nohrsc.noaa.gov' }] },
  'us-snodas-swe': { text: 'Daily 1 km NOAA NOHRSC SNODAS snow water equivalent across North America.', links: [{ label: 'NOAA NOHRSC', href: 'https://www.nohrsc.noaa.gov' }] },
  'no-senorge-depth': { text: 'Daily 1 km Norwegian NVE seNorge modeled snow depth across Norway.', links: [{ label: 'seNorge.no', href: 'https://www.senorge.no' }] },
  'no-senorge-fresh': { text: '1 km Norwegian NVE seNorge 3-day fresh snowfall accumulation across Norway.', links: [{ label: 'seNorge.no', href: 'https://www.senorge.no' }] },
  'ch-wildlife': { text: 'Official Swiss winter wildlife quiet zones (BAFU): legally binding or recommended off-limits areas and permitted corridors.', links: [BAFU_WRZ_LINK, SWISSTOPO_LINK] },
  'ch-huntingban': { text: 'Federal Swiss hunting ban areas (Eidgenössische Jagdbanngebiete) protecting alpine wildlife year-round.', links: [BAFU_WRZ_LINK, SWISSTOPO_LINK] },
  'ch-geology': { text: 'Geological vector map of Switzerland (GeoCover, 1:25,000) by swisstopo.', links: [SWISSTOPO_LINK] },
  'ch-photos': { text: 'Historic Swiss aerial photography archive (1926–2025). Each year covers only the regions flown that year.', links: [SWISSTOPO_LINK] },
  'ch-historic': { text: 'Journey through time: historical Swiss topographic maps from 1844 (Dufour & Siegfried maps) to present.', links: [SWISSTOPO_LINK] },
  'ch-icao': { text: 'Official Swiss ICAO 1:500,000 aeronautical chart (BAZL / swisstopo) showing airspaces, frequencies and airfields.', links: [{ label: 'BAZL / FOCA', href: 'https://www.bazl.admin.ch' }, SWISSTOPO_LINK] },
  'ch-glider': { text: 'Official Swiss 1:300,000 Glider & Free-Flying chart (BAZL / swisstopo) with gliding sectors and airspace rules.', links: [{ label: 'BAZL / FOCA', href: 'https://www.bazl.admin.ch' }, SWISSTOPO_LINK] },
  'ch-obstacles': { text: 'Official Swiss aviation obstacles database (BAZL): cableways, power lines, antennas and transport cables.', links: [{ label: 'BAZL Obstacles', href: 'https://www.bazl.admin.ch' }, SWISSTOPO_LINK] },
  'kk7-skyways': { text: 'Crowdsourced paragliding/gliding XC skyways showing the most frequently flown ridges and valley crossings.', links: [KK7_LINK] },
  'kk7-thermals': { text: 'Crowdsourced thermal hotspots derived from hundreds of thousands of real paraglider/glider flights.', links: [KK7_LINK] },
  'ch-boundaries': { text: 'Swiss municipal boundaries (swissBOUNDARIES3D).', links: [SWISSTOPO_LINK] },
  'osm-pistes': { text: 'Global ski pistes, Nordic cross-country trails, sled runs and lifts from OpenSnowMap / OpenStreetMap.', links: [{ label: 'OpenSnowMap', href: 'https://www.opensnowmap.org' }, OSM_LINK] },
  'wmt-hiking': { text: 'Global signposted hiking routes from OpenStreetMap rendered by Waymarked Trails.', links: [WMT_LINK, OSM_LINK] },
  'wmt-cycling': { text: 'Global signposted cycling routes from OpenStreetMap rendered by Waymarked Trails.', links: [WMT_LINK, OSM_LINK] },
  'wmt-mtb': { text: 'Global signposted mountain-bike routes from OpenStreetMap rendered by Waymarked Trails.', links: [WMT_LINK, OSM_LINK] },
  'wmt-slopes': { text: 'Global winter sport slopes and ski touring routes from OpenStreetMap rendered by Waymarked Trails.', links: [WMT_LINK, OSM_LINK] },
  openrailway: { text: 'Global railway infrastructure, mountain railways and funiculars from OpenRailwayMap.', links: [{ label: 'OpenRailwayMap', href: 'https://www.openrailwaymap.org' }, OSM_LINK] },
  'no-trails': { text: 'Official Norwegian Kartverket Turrutebasen hiking trails and groomed ski tracks (CC BY 4.0).', links: [{ label: 'Kartverket', href: 'https://www.kartverket.no' }, { label: 'UT.no', href: 'https://ut.no' }] },
  'us-trails': { text: 'Official US Geological Survey (USGS) National Digital Trails (Public Domain).', links: [{ label: 'USGS National Map', href: 'https://www.usgs.gov/programs/national-geospatial-program/national-map' }] },
  'gibs-snow': { text: 'Daily global NASA MODIS snow cover index (NDSI, ~500 m) showing where snow is on the ground on the chosen date.', links: [GIBS_LINK] },
};

/** Extract any `<a href="...">label</a>` links from an attribution string as fallback links. */
function linksFromAttribution(attribution: string): InfoLink[] {
  const out: InfoLink[] = [];
  const re = /<a\s+[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attribution))) {
    if (/^https?:\/\//i.test(m[1])) out.push({ href: m[1], label: m[2].trim() });
  }
  return out;
}

export function layerMeta(def: LayerDef, overrideText?: string): LayerMeta {
  const preset = LAYER_META[def.id];
  if (preset) {
    return {
      text: overrideText ?? (def.note && !preset.text.includes(def.note) ? `${preset.text} ${def.note}` : preset.text),
      links: preset.links,
    };
  }
  const plainCredit = def.attribution.replace(/<[^>]+>/g, '').trim();
  const text = overrideText ?? (def.note ? `${def.note} (${plainCredit})` : `${def.name}. Source: ${plainCredit}.`);
  return { text, links: linksFromAttribution(def.attribution) };
}
