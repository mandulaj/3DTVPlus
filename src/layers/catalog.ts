// Declarative catalogue of open map layers. All endpoints are keyless and
// CORS-enabled unless `needsProxy` is set.
import { REGION, REGION_COUNTRY, type BBox, type MenuTheme } from './regions';

export type LayerParam =
  | { kind: 'date'; daysAgo: number }
  | { kind: 'select'; options: { value: string; label: string }[]; default: string };

/** Providers whose data needs a personal API key (entered under Settings, kept in the browser); `url`: where to get one. */
export const KEY_PROVIDERS = {
  mapy: { name: 'Mapy.com', help: 'Free key from developer.mapy.com', url: 'https://developer.mapy.com/' },
  windy: { name: 'Windy webcams', help: 'Free Webcams API key from api.windy.com (webcams with preview pictures)', url: 'https://api.windy.com/keys' },
  openaip: { name: 'OpenAIP', help: 'Free API key from openaip.net (3D airspace volumes & vertical stack)', url: 'https://www.openaip.net/' },
  cdse: { name: 'Copernicus CDSE', help: 'Free Sentinel Hub Instance ID from dataspace.copernicus.eu (20 m HR-WSI snow cover & SAR wet snow)', url: 'https://shapps.dataspace.copernicus.eu/dashboard/' },
  os: { name: 'Ordnance Survey', help: 'Free OS Maps API key from osdatahub.os.uk (OpenData plan): the UK Outdoor map', url: 'https://osdatahub.os.uk/' },
  mml: { name: 'Maanmittauslaitos', help: 'Free API key from the MML self-service (maanmittauslaitos.fi): the Finnish topographic map', url: 'https://www.maanmittauslaitos.fi/en/rajapinnat/api-avaimen-ohje' },
  sdfi: { name: 'Dataforsyningen (SDFI)', help: 'Free token from dataforsyningen.dk: the Danish topographic map', url: 'https://dataforsyningen.dk/' },
} as const;
export type KeyProvider = keyof typeof KEY_PROVIDERS;

export interface LayerDef {
  id: string;
  name: string;
  group: string;
  role: 'base' | 'overlay';
  /** raster: XYZ tiles; style: external MapLibre vector style merged into the map */
  kind: 'raster' | 'style';
  /** XYZ template. May contain {param} (see `param`). */
  tiles?: string;
  /** Resolve the template at runtime (e.g. RainViewer needs a lookup first). */
  resolveTiles?: () => Promise<string>;
  styleUrl?: string;
  tileSize?: number;
  scheme?: 'xyz' | 'tms';
  minzoom?: number;
  maxzoom?: number;
  attribution: string;
  opacity?: number;
  param?: LayerParam;
  /** Needs the user's own API key for this provider: `{key}` in the template is replaced by it. */
  needsKey?: KeyProvider;
  /** Server sends no CORS headers: only works via dev server or a CORS proxy. */
  needsProxy?: boolean;
  note?: string;
  /** Geographic coverage bounding box; omitted means global. */
  coverage?: BBox;
  /** The country it is the national map of (ISO 3166 code), shown as a flag; defaults to the coverage's country. */
  country?: string;
  /** Sidebar themes this layer belongs to. */
  themes?: MenuTheme[];
  /** Extra thematic search keywords (space-separated). */
  keywords?: string;
}

const SWISSTOPO = '© <a href="https://www.swisstopo.admin.ch" target="_blank">swisstopo</a>';
const OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors';

const swiss = (layer: string, ext: 'jpeg' | 'png', time = 'current') =>
  `https://wmts.geo.admin.ch/1.0.0/${layer}/default/${time}/3857/{z}/{x}/{y}.${ext}`;

const MAPY = '<a href="https://mapy.com" target="_blank">Mapy.com</a> © <a href="https://api.mapy.com/copyright" target="_blank">Seznam.cz a.s. and others</a>';
const mapy = (mapset: string) => `https://api.mapy.com/v1/maptiles/${mapset}/256/{z}/{x}/{y}?apikey={key}`;

const ign = (layer: string, format: string) =>
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM' +
  `&LAYER=${layer}&FORMAT=${format}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;

const basemapAt = (layer: string, style: string, ext: string) =>
  `https://mapsneu.wien.gv.at/basemap/${layer}/${style}/google3857/{z}/{y}/{x}.${ext}`;

const slfMap = (layer: string) =>
  `https://map.slf.ch/mapcache/wmts/1.0.0/${layer}/default/GoogleMapsCompatible/{z}/{y}/{x}.png`;

// SWISSIMAGE time travel: years with at least some coverage (1928 was never flown).
const photoYears: { value: string; label: string }[] = [];
for (let y = 2025; y >= 1926; y--) if (y !== 1928) photoYears.push({ value: String(y), label: String(y) });

const zeitreihenYears: { value: string; label: string }[] = [];
for (let y = 2021; y >= 1844; y--) zeitreihenYears.push({ value: `${y}1231`, label: String(y) });

function base(def: Omit<LayerDef, 'role' | 'kind'> & { kind?: LayerDef['kind'] }): LayerDef {
  return { kind: 'raster', ...def, role: 'base' };
}
function overlay(def: Omit<LayerDef, 'role' | 'kind'>): LayerDef {
  return { kind: 'raster', ...def, role: 'overlay' };
}

export const CATALOG: LayerDef[] = [
  // ───────────── Base maps ─────────────
  base({ id: 'ch-map', group: 'Switzerland', name: 'swisstopo national map', tiles: swiss('ch.swisstopo.pixelkarte-farbe', 'jpeg'), maxzoom: 19, attribution: SWISSTOPO, coverage: REGION.CH }),
  base({ id: 'ch-map-winter', group: 'Switzerland', name: 'swisstopo national map (winter)', tiles: swiss('ch.swisstopo.pixelkarte-farbe-winter', 'jpeg'), maxzoom: 19, attribution: SWISSTOPO, coverage: REGION.CH }),
  base({ id: 'ch-map-grey', group: 'Switzerland', name: 'swisstopo national map (grey)', tiles: swiss('ch.swisstopo.pixelkarte-grau', 'jpeg'), maxzoom: 19, attribution: SWISSTOPO, coverage: REGION.CH }),
  base({ id: 'ch-ortho', group: 'Switzerland', name: 'SWISSIMAGE aerial (10 cm)', tiles: swiss('ch.swisstopo.swissimage', 'jpeg'), maxzoom: 20, attribution: SWISSTOPO, coverage: REGION.CH }),
  base({ id: 'ch-vt-light', group: 'Switzerland', name: 'swisstopo light base map (vector)', kind: 'style', styleUrl: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.leichte-basiskarte.vt/style.json', attribution: SWISSTOPO, coverage: REGION.CH }),
  base({ id: 'ch-vt-base', group: 'Switzerland', name: 'swisstopo base map (vector)', kind: 'style', styleUrl: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.basemap.vt/style.json', attribution: SWISSTOPO, coverage: REGION.CH }),
  base({ id: 'ch-vt-winter', group: 'Switzerland', name: 'swisstopo winter base map (vector)', kind: 'style', styleUrl: 'https://vectortiles.geo.admin.ch/styles/ch.swisstopo.basemap-winter.vt/style.json', attribution: SWISSTOPO, coverage: REGION.CH }),

  base({ id: 'opentopo', group: 'OpenStreetMap', name: 'OpenTopoMap', tiles: 'https://tile.opentopomap.org/{z}/{x}/{y}.png', maxzoom: 17, attribution: `${OSM}, SRTM | style © <a href="https://opentopomap.org" target="_blank">OpenTopoMap</a> (CC-BY-SA)` }),
  base({ id: 'osm', group: 'OpenStreetMap', name: 'OSM standard', tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxzoom: 19, attribution: OSM }),
  base({ id: 'cyclosm', group: 'OpenStreetMap', name: 'CyclOSM', tiles: 'https://a.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png', maxzoom: 19, attribution: `${OSM} | CyclOSM` }),
  base({ id: 'osm-hot', group: 'OpenStreetMap', name: 'Humanitarian', tiles: 'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', maxzoom: 19, attribution: `${OSM} | HOT` }),
  base({ id: 'ofm-liberty', group: 'OpenStreetMap', name: 'OpenFreeMap Liberty (vector)', kind: 'style', styleUrl: 'https://tiles.openfreemap.org/styles/liberty', attribution: `<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © OpenMapTiles, ${OSM}` }),
  base({ id: 'ofm-positron', group: 'OpenStreetMap', name: 'OpenFreeMap Positron (vector)', kind: 'style', styleUrl: 'https://tiles.openfreemap.org/styles/positron', attribution: `<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> © OpenMapTiles, ${OSM}` }),

  base({ id: 'mapy-outdoor', group: 'Mapy.com (API key)', name: 'Mapy.com outdoor', tiles: mapy('outdoor'), tileSize: 256, maxzoom: 19, attribution: MAPY, needsKey: 'mapy' }),
  base({ id: 'mapy-winter', group: 'Mapy.com (API key)', name: 'Mapy.com winter', tiles: mapy('winter'), tileSize: 256, maxzoom: 19, attribution: MAPY, needsKey: 'mapy' }),

  base({ id: 'esri-imagery', group: 'Satellite', name: 'Esri World Imagery', tiles: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false', maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }),
  base({ id: 's2cloudless', group: 'Satellite', name: 'Sentinel-2 cloudless 2024 (EOX)', tiles: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg', maxzoom: 15, attribution: '<a href="https://s2maps.eu" target="_blank">Sentinel-2 cloudless</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0' }),
  base({
    id: 'gibs-hls', group: 'Satellite', name: 'Satellite by date, incl. winter (NASA HLS, 30 m)',
    tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/HLS_S30_Nadir_BRDF_Adjusted_Reflectance/default/{param}/GoogleMapsCompatible_Level12/{z}/{y}/{x}.png',
    maxzoom: 12, param: { kind: 'date', daysAgo: 6 }, attribution: 'NASA EOSDIS GIBS, HLS',
    note: 'One satellite pass per day: only a strip of the map is covered on any given date. Try neighbouring dates.',
  }),
  base({ id: 'gibs-truecolor', group: 'Satellite', name: 'NASA MODIS true colour (daily)', tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/{param}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg', maxzoom: 9, param: { kind: 'date', daysAgo: 1 }, attribution: 'NASA EOSDIS GIBS' }),

  base({ id: 'at-map', group: 'National maps', name: 'Austria basemap.at', tiles: basemapAt('geolandbasemap', 'normal', 'png'), maxzoom: 19, attribution: '<a href="https://basemap.at" target="_blank">basemap.at</a>', coverage: REGION.AT }),
  base({ id: 'at-ok50', group: 'National maps', name: 'Austria BEV AustrianMap (ÖK50)', tiles: 'https://maps.bev.gv.at/tiles/karte/{z}/{x}/{y}.png', maxzoom: 16, attribution: '© <a href="https://www.bev.gv.at" target="_blank">BEV</a> (CC BY 4.0)', coverage: REGION.AT }),
  base({
    id: 'at-tirol-ortho', group: 'National maps', name: 'Tyrol aerial 20 cm (Land Tirol)',
    tiles: 'https://gis.tirol.gv.at/arcgis/services/Service_Public/orthofoto/MapServer/WMSServer?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Image_Aktuell_RGB&STYLES=&FORMAT=image/jpeg&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 19, attribution: '© <a href="https://data.tirol.gv.at" target="_blank">Land Tirol (TIRIS)</a> (CC BY 4.0)', coverage: REGION.AT_TIROL,
  }),
  base({ id: 'at-ortho', group: 'National maps', name: 'Austria aerial (30 cm)', tiles: basemapAt('bmaporthofoto30cm', 'normal', 'jpeg'), maxzoom: 19, attribution: '<a href="https://basemap.at" target="_blank">basemap.at</a>', coverage: REGION.AT }),
  base({ id: 'fr-plan', group: 'National maps', name: 'France IGN Plan', tiles: ign('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'), maxzoom: 19, attribution: '© IGN-F/Géoportail', coverage: REGION.FR }),
  base({ id: 'fr-ortho', group: 'National maps', name: 'France IGN aerial', tiles: ign('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg'), maxzoom: 19, attribution: '© IGN-F/Géoportail', coverage: REGION.FR }),
  base({ id: 'de-topplus', group: 'National maps', name: 'Germany TopPlusOpen', tiles: 'https://sgx.geodatenzentrum.de/wmts_topplus_open/tile/1.0.0/web/default/WEBMERCATOR/{z}/{y}/{x}.png', maxzoom: 18, attribution: '© <a href="https://www.bkg.bund.de" target="_blank">BKG</a>', coverage: REGION.DE }),
  base({
    id: 'de-by-dtk25', group: 'National maps', name: 'Bavaria DTK25 (BayernAtlas)',
    tiles: 'https://geoservices.bayern.de/od/wms/dtk/v1/dtk25?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=by_dtk25&STYLES=&FORMAT=image/png&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 17, attribution: '© <a href="https://www.ldbv.bayern.de" target="_blank">Bayerische Vermessungsverwaltung</a> (CC BY 4.0)', coverage: REGION.DE_BY,
  }),
  base({
    id: 'it-bz-topo', group: 'National maps', name: 'South Tyrol BaseMap topo',
    // The province's cached WMTS (its old GeoServer WMS layer is gone: "LayerNotDefined"). JPEG only.
    tiles: 'https://geoservices.buergernetz.bz.it/mapproxy/ows?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=p_bz-BaseMap:Basemap-Standard&STYLE=default&TILEMATRIXSET=EPSG_3857&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    maxzoom: 18, attribution: '© Autonome Provinz Bozen (CC0)', coverage: REGION.IT_BZ,
  }),
  base({ id: 'it-bz-ortho', group: 'National maps', name: 'South Tyrol aerial 2023', tiles: 'https://geoservices.buergernetz.bz.it/mapproxy/root/wmts/p_bz-Orthoimagery:Aerial-2023-RGB/EPSG_3857/{z}/{x}/{y}.png', maxzoom: 20, attribution: '© Autonome Provinz Bozen', coverage: REGION.IT_BZ }),
  base({ id: 'no-topo', group: 'National maps', name: 'Norway Kartverket topo', tiles: 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png', maxzoom: 18, attribution: '© <a href="https://www.kartverket.no" target="_blank">Kartverket</a>', coverage: REGION.NO }),

  base({ id: 'se-topo', group: 'National maps', name: 'Sweden Lantmäteriet topo', tiles: 'https://maps.lantmateriet.se/open/topowebb-ccby/v1/wmts/1.0.0/topowebb/default/3857/{z}/{y}/{x}.png', maxzoom: 15, attribution: '© <a href="https://www.lantmateriet.se" target="_blank">Lantmäteriet</a> (CC BY 4.0)', coverage: REGION.SE }),
  base({ id: 'us-topo', group: 'National maps', name: 'USA USGS National Map topo', tiles: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', maxzoom: 16, attribution: 'USGS National Map (Public Domain)', coverage: REGION.US }),
  base({ id: 'jp-gsi', group: 'National maps', name: 'Japan GSI topo', tiles: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png', maxzoom: 18, attribution: '© <a href="https://maps.gsi.go.jp" target="_blank">GSI Japan</a>', coverage: REGION.JP }),
  base({ id: 'fr-scan25', group: 'National maps', name: 'France IGN SCAN 25 (TOP 25)', tiles: 'https://data.geopf.fr/private/wmts?apikey=ign_scan_ws&SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS.SCAN25TOUR&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', minzoom: 6, maxzoom: 16, attribution: '© <a href="https://www.ign.fr" target="_blank">IGN</a>', coverage: REGION.FR, note: 'Served with IGN\'s public demonstration key.' }),
  base({ id: 'es-mtn', group: 'National maps', name: 'Spain IGN MTN topo', tiles: 'https://www.ign.es/wmts/mapa-raster?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=MTN&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', maxzoom: 18, attribution: '<a href="https://www.scne.es" target="_blank">CC BY 4.0 scne.es</a>', coverage: REGION.ES }),
  base({ id: 'it-veneto-ctr', group: 'National maps', name: 'Veneto CTR topo (Dolomites)', tiles: 'https://idt2.regione.veneto.it/gwc/service/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=rv:ctr_col&STYLE=&TILEMATRIXSET=EPSG:900913&FORMAT=image/jpeg&TILEMATRIX=EPSG:900913:{z}&TILEROW={y}&TILECOL={x}', maxzoom: 18, attribution: '© <a href="https://idt2.regione.veneto.it" target="_blank">Regione del Veneto</a>', coverage: REGION.IT_VENETO }),
  base({ id: 'it-lombardia-ctr', group: 'National maps', name: 'Lombardy CTR topo (Valtellina)', tiles: 'https://www.cartografia.servizirl.it/arcgis2/rest/services/BaseMap/CTR_DBT_WM/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png&f=image', maxzoom: 18, attribution: '© <a href="https://www.geoportale.regione.lombardia.it" target="_blank">Regione Lombardia</a>', coverage: REGION.IT_LOMBARDY }),
  base({ id: 'ca-toporama', group: 'National maps', name: 'Canada NRCan Toporama', tiles: 'https://maps.geogratis.gc.ca/wms/toporama_en?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=WMS-Toporama&STYLES=&SRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png', maxzoom: 17, attribution: '© Natural Resources Canada (<a href="https://open.canada.ca/en/open-government-licence-canada" target="_blank">OGL-Canada</a>)', coverage: REGION.CA }),
  base({ id: 'ca-cbmt', group: 'National maps', name: 'Canada NRCan base map (CBMT)', tiles: 'https://maps-cartes.services.geo.ca/server2_serveur2/rest/services/BaseMaps/CBMT_CBCT_GEOM_3857/MapServer/tile/{z}/{y}/{x}', maxzoom: 15, attribution: '© Natural Resources Canada (<a href="https://open.canada.ca/en/open-government-licence-canada" target="_blank">OGL-Canada</a>)', coverage: REGION.CA }),
  base({ id: 'gb-os-outdoor', group: 'National maps', name: 'UK Ordnance Survey Outdoor', tiles: 'https://api.os.uk/maps/raster/v1/zxy/Outdoor_3857/{z}/{x}/{y}.png?key={key}', minzoom: 7, maxzoom: 16, attribution: 'Contains OS data © Crown copyright and database rights', coverage: REGION.GB, needsKey: 'os' }),
  base({ id: 'fi-mml', group: 'National maps', name: 'Finland MML maastokartta', tiles: 'https://avoin-karttakuva.maanmittauslaitos.fi/avoin/wmts/1.0.0/maastokartta/default/WGS84_Pseudo-Mercator/{z}/{y}/{x}.png?api-key={key}', maxzoom: 16, attribution: '© <a href="https://www.maanmittauslaitos.fi" target="_blank">Maanmittauslaitos</a> (CC BY 4.0)', coverage: REGION.FI, needsKey: 'mml' }),
  base({ id: 'dk-skaermkort', group: 'National maps', name: 'Denmark SDFI skærmkort', tiles: 'https://api.dataforsyningen.dk/topo_skaermkort_webmercator_DAF?token={key}&SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=topo_skaermkort&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', maxzoom: 18, attribution: '© <a href="https://sdfi.dk" target="_blank">SDFI</a>', coverage: REGION.DK, needsKey: 'sdfi', note: 'Not yet tested with a token: if it stays blank, the service name may differ.' }),

  // ───────────── Overlays ─────────────
  overlay({ id: 'ch-hiking', group: 'Routes (CH)', name: 'Hiking trails', tiles: swiss('ch.swisstopo.swisstlm3d-wanderwege', 'png'), maxzoom: 18, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['hiking', 'mountaineering'], keywords: 'hiking trail path mountain alpine switzerland wanderweg' }),
  overlay({ id: 'ch-winter-hiking', group: 'Routes (CH)', name: 'Winter hiking trails', tiles: swiss('ch.astra.winterwanderwege', 'png'), maxzoom: 18, attribution: '© ASTRA / SchweizMobil', coverage: REGION.CH, themes: ['ski', 'hiking'], keywords: 'winter hiking snow trail switzerland' }),
  overlay({
    id: 'ch-hiking-closures', group: 'Routes (CH)', name: 'Hiking closures & detours (live)',
    tiles: 'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.astra.wanderland-sperrungen_umleitungen&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 18, attribution: '© ASTRA / SchweizMobil', coverage: REGION.CH, themes: ['hiking', 'mountaineering'], keywords: 'hiking trail closure detour alert switzerland',
  }),
  overlay({ id: 'ch-skitouren', group: 'Routes (CH)', name: 'Ski touring routes', tiles: swiss('ch.swisstopo-karto.skitouren', 'png'), maxzoom: 17, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski'], keywords: 'ski touring backcountry swisstopo route winter map' }),
  overlay({ id: 'ch-snowshoe', group: 'Routes (CH)', name: 'Snowshoe routes', tiles: swiss('ch.swisstopo-karto.schneeschuhrouten', 'png'), maxzoom: 17, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski'], keywords: 'snowshoe winter ski route swisstopo map' }),
  overlay({ id: 'ch-wanderland', group: 'Routes (CH)', name: 'Hiking in Switzerland', tiles: swiss('ch.astra.wanderland', 'png'), maxzoom: 18, attribution: '© ASTRA / SchweizMobil', coverage: REGION.CH, themes: ['hiking'], keywords: 'hiking wanderland trail schweizmobil switzerland' }),
  overlay({ id: 'ch-veloland', group: 'Routes (CH)', name: 'Cycling in Switzerland', tiles: swiss('ch.astra.veloland', 'png'), maxzoom: 18, attribution: '© ASTRA / SchweizMobil', coverage: REGION.CH, themes: ['cycling'], keywords: 'cycling bike bicycle road veloland schweizmobil switzerland' }),
  overlay({ id: 'ch-mtbland', group: 'Routes (CH)', name: 'Mountain biking in Switzerland', tiles: swiss('ch.astra.mountainbikeland', 'png'), maxzoom: 18, attribution: '© ASTRA / SchweizMobil', coverage: REGION.CH, themes: ['cycling'], keywords: 'mtb mountain bike cycling trail schweizmobil switzerland' }),
  overlay({ id: 'ch-winter-huts', group: 'Routes (CH)', name: 'Winter accommodation', tiles: swiss('ch.swisstopo.unterkuenfte-winter', 'png'), maxzoom: 18, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski', 'mountaineering'], keywords: 'winter hut shelter accommodation ski touring switzerland' }),
  overlay({ id: 'ch-winter-lifts', group: 'Routes (CH)', name: 'Lifts in winter', tiles: swiss('ch.swisstopo.bahnen-winter', 'png'), maxzoom: 18, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski'], keywords: 'ski lift cable car gondola resort winter switzerland' }),

  overlay({ id: 'ch-slope30', group: 'Avalanche terrain', name: 'Slope > 30° (swisstopo)', tiles: swiss('ch.swisstopo.hangneigung-ueber_30', 'png'), maxzoom: 17, opacity: 0.6, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope steepness 30 degrees angle snow terrain switzerland' }),
  overlay({ id: 'ch-slope-classes', group: 'Avalanche terrain', name: 'Slope classes (swisstopo)', tiles: swiss('ch.swisstopo-karto.hangneigung', 'png'), maxzoom: 17, opacity: 0.6, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope steepness classes angle snow terrain switzerland' }),
  overlay({ id: 'topo-slope', group: 'Avalanche terrain', name: 'Slope angle (DEM, global)', tiles: 'topo://slope/{z}/{x}/{y}', minzoom: 8, maxzoom: 15, opacity: 0.6, attribution: 'Computed from Mapterhorn DEM', themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope steepness angle dem global snow terrain' }),
  overlay({ id: 'topo-aspect', group: 'Avalanche terrain', name: 'Slope aspect (DEM, global)', tiles: 'topo://aspect/{z}/{x}/{y}', minzoom: 8, maxzoom: 15, opacity: 0.55, attribution: 'Computed from Mapterhorn DEM', themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope aspect orientation north south dem global snow' }),
  overlay({ id: 'topo-contours', group: 'Avalanche terrain', name: 'Contour lines (DEM, global)', tiles: 'topo://contours/{z}/{x}/{y}', minzoom: 10, maxzoom: 16, opacity: 0.85, attribution: 'Computed from Mapterhorn DEM', themes: ['ski', 'hiking', 'mountaineering', 'cycling'], keywords: 'contour lines elevation isolines topo aerial dem global' }),
  overlay({ id: 'ch-forest-height', group: 'Avalanche terrain', name: 'Forest & canopy height 1 m (BAFU CH)', tiles: swiss('ch.bafu.landesforstinventar-vegetationshoehenmodell', 'png'), maxzoom: 18, opacity: 0.55, attribution: '© BAFU / WSL (Swiss OGD)', coverage: REGION.CH, themes: ['ski', 'hiking', 'mountaineering'], keywords: 'forest canopy tree height density glades woods ski touring switzerland' }),
  overlay({ id: 'ch-forest', group: 'Avalanche terrain', name: 'Forest cover & glades (swisstopo CH)', tiles: swiss('ch.swisstopo.swisstlm3d-wald', 'png'), maxzoom: 18, opacity: 0.45, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski', 'hiking', 'mountaineering'], keywords: 'forest trees woodland density glades swisstopo switzerland' }),
  overlay({ id: 'ch-protect-forest', group: 'Avalanche terrain', name: 'Avalanche protection forest', tiles: swiss('ch.bafu.silvaprotect-lawinen', 'png'), maxzoom: 18, opacity: 0.6, attribution: '© BAFU', coverage: REGION.CH, themes: ['ski', 'mountaineering'], keywords: 'ski avalanche forest trees protection snow switzerland' }),
  overlay({ id: 'slf-cat', group: 'Avalanche terrain', name: 'Classified avalanche terrain CAT (SLF)', tiles: slfMap('ch.slf.global-terrainclassification-cat'), maxzoom: 16, opacity: 0.6, needsProxy: true, attribution: '© <a href="https://www.slf.ch" target="_blank">WSL-SLF</a> (unofficial use)', themes: ['ski', 'mountaineering'], keywords: 'ski avalanche terrain cat slf snow hazard' }),
  overlay({ id: 'slf-ath', group: 'Avalanche terrain', name: 'Avalanche terrain hazard ATH (SLF)', tiles: slfMap('ch.slf.global-terrainclassification-ath'), maxzoom: 16, opacity: 0.6, needsProxy: true, attribution: '© <a href="https://www.slf.ch" target="_blank">WSL-SLF</a> (unofficial use)', themes: ['ski', 'mountaineering'], keywords: 'ski avalanche terrain ath slf snow hazard' }),
  overlay({ id: 'slf-slope', group: 'Avalanche terrain', name: 'Slope angle (SLF, global)', tiles: slfMap('ch.slf.globalslope'), maxzoom: 16, opacity: 0.6, needsProxy: true, attribution: '© <a href="https://www.slf.ch" target="_blank">WSL-SLF</a> (unofficial use)', themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope steepness slf global snow' }),
  overlay({ id: 'fr-slopes', group: 'Avalanche terrain', name: 'Mountain slopes (France IGN)', tiles: ign('GEOGRAPHICALGRIDSYSTEMS.SLOPES.MOUNTAIN', 'image/png'), maxzoom: 17, opacity: 0.6, attribution: '© IGN-F/Géoportail', coverage: REGION.FR, themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope steepness france ign snow' }),
  overlay({ id: 'fr-lidar-mnt', group: 'Avalanche terrain', name: 'LiDAR HD 0.5 m relief — bare earth (IGN FR)', tiles: ign('IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'image/png'), maxzoom: 18, opacity: 0.5, attribution: '© IGN-F LiDAR HD (Licence Ouverte)', coverage: REGION.FR, themes: ['ski', 'mountaineering', 'hiking', 'geology'], keywords: 'lidar hd 0.5m hillshade relief couloir rock chamonix mont blanc france ign' }),
  overlay({ id: 'fr-lidar-mns', group: 'Avalanche terrain', name: 'LiDAR HD 0.5 m surface — seracs & trees (IGN FR)', tiles: ign('IGNF_LIDAR-HD_MNS_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'image/png'), maxzoom: 18, opacity: 0.5, attribution: '© IGN-F LiDAR HD (Licence Ouverte)', coverage: REGION.FR, themes: ['ski', 'mountaineering', 'hiking'], keywords: 'lidar hd surface mns glacier serac crevasse trees chamonix france ign' }),
  overlay({ id: 'fr-lidar-canopy', group: 'Avalanche terrain', name: 'LiDAR HD forest canopy height (IGN FR)', tiles: ign('IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'image/png'), maxzoom: 18, opacity: 0.55, attribution: '© IGN-F LiDAR HD (Licence Ouverte)', coverage: REGION.FR, themes: ['ski', 'hiking', 'mountaineering'], keywords: 'lidar hd forest canopy tree height density glades france ign' }),
  overlay({
    id: 'at-tirol-slope', group: 'Avalanche terrain', name: 'Slope angle 5 m winter sports (Land Tirol)',
    tiles: 'https://gis.tirol.gv.at/arcgis/services/Service_Public/terrain/MapServer/WMSServer?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Image_Gelaendeneigung_Wintersport&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 17, opacity: 0.6, attribution: '© <a href="https://data.tirol.gv.at" target="_blank">Land Tirol (TIRIS)</a> (CC BY 4.0)', coverage: REGION.AT_TIROL, themes: ['ski', 'mountaineering'], keywords: 'tyrol tirol tiris slope angle hangneigung wintersport avalanche austria ski',
  }),
  overlay({
    id: 'at-tirol-lidar', group: 'Avalanche terrain', name: 'LiDAR 50 cm shaded relief (Land Tirol)',
    tiles: 'https://gis.tirol.gv.at/arcgis/services/Service_Public/terrain/MapServer/WMSServer?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Image_Schummerung_multi_DGM&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 18, opacity: 0.45, attribution: '© <a href="https://data.tirol.gv.at" target="_blank">Land Tirol (TIRIS)</a> (CC BY 4.0)', coverage: REGION.AT_TIROL, themes: ['ski', 'mountaineering', 'hiking', 'geology'], keywords: 'tyrol tirol tiris lidar hillshade relief dgm austria',
  }),
  overlay({ id: 'no-varsom-runout', group: 'Avalanche terrain', name: 'Steepness & avalanche runout (Norway Varsom)', tiles: 'https://gis3.nve.no/arcgis/rest/services/wmts/Bratthet_med_utlop_2024/MapServer/tile/{z}/{y}/{x}', maxzoom: 16, opacity: 0.65, attribution: '© <a href="https://www.varsom.no" target="_blank">NVE / Varsom</a> (NLOD)', coverage: REGION.NO, themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope steepness runout norway varsom snow' }),
  overlay({ id: 'jp-slope', group: 'Avalanche terrain', name: 'Slope gradient (Japan GSI)', tiles: 'https://cyberjapandata.gsi.go.jp/xyz/slopemap/{z}/{x}/{y}.png', maxzoom: 15, opacity: 0.55, attribution: '© <a href="https://maps.gsi.go.jp" target="_blank">GSI Japan</a>', coverage: REGION.JP, themes: ['ski', 'mountaineering'], keywords: 'ski avalanche slope gradient japan gsi' }),
  overlay({ id: 'ch-permafrost', group: 'Avalanche terrain', name: 'Permafrost potential (CH)', tiles: swiss('ch.bafu.permafrost', 'png'), maxzoom: 17, opacity: 0.6, attribution: '© BAFU / swisstopo', coverage: REGION.CH, themes: ['mountaineering', 'geology'], keywords: 'permafrost rockfall alpine climbing glacier geology switzerland' }),
  overlay({
    id: 'ch-glaciers', group: 'Avalanche terrain', name: 'Glacier extent (swisstopo CH)',
    tiles: 'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.swisstopo.geologie-gletscherausdehnung&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 16, opacity: 0.65, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['ski', 'mountaineering', 'geology'], keywords: 'glacier ice snow extent swisstopo switzerland mountaineering ski',
  }),

  overlay({ id: 'ch-wildlife', group: 'Protected areas (CH)', name: 'Wildlife quiet zones', tiles: swiss('ch.bafu.wrz-wildruhezonen_portal', 'png'), maxzoom: 18, opacity: 0.7, attribution: '© BAFU', coverage: REGION.CH, themes: ['ski', 'hiking', 'mountaineering'], keywords: 'wildlife quiet zone protected nature winter ski touring switzerland' }),
  overlay({ id: 'ch-huntingban', group: 'Protected areas (CH)', name: 'Hunting ban areas', tiles: swiss('ch.bafu.wrz-jagdbanngebiete_select', 'png'), maxzoom: 18, opacity: 0.7, attribution: '© BAFU', coverage: REGION.CH, themes: ['hiking', 'mountaineering', 'ski'], keywords: 'hunting ban protected wildlife nature hiking switzerland' }),

  overlay({ id: 'ch-geology', group: 'Geology', name: 'Geology (GeoCover CH)', tiles: swiss('ch.swisstopo.geologie-geocover', 'png'), maxzoom: 16, opacity: 0.7, attribution: SWISSTOPO, coverage: REGION.CH, themes: ['geology'], keywords: 'geology rock stone lithology formation age granite limestone gneiss fault geocover switzerland' }),
  overlay({
    id: 'global-geology',
    group: 'Geology',
    name: 'Geology — World & US (Macrostrat)',
    tiles: 'https://tiles.macrostrat.org/carto/{z}/{x}/{y}.png',
    maxzoom: 14,
    opacity: 0.7,
    attribution: '© <a href="https://macrostrat.org" target="_blank">Macrostrat</a> / USGS (CC BY 4.0)',
    note: 'Global geological map (full USGS coverage in the US, Europe & worldwide). Right-click any point for exact rock type, formation and age.',
    themes: ['geology'],
    keywords: 'geology rock stone lithology formation age usgs macrostrat granite basalt limestone tectonic world us',
  }),
  overlay({
    id: 'ch-photos', group: 'Historic & reference', name: 'Historic aerial photos (year)',
    // "blankless" (map.ts) drops the empty white tiles served where a year has no photos, so the map shows through.
    tiles: `blankless://${swiss('ch.swisstopo.swissimage-product', 'jpeg', '{param}').replace('https://', '')}`,
    maxzoom: 19, param: { kind: 'select', options: photoYears, default: '1946' }, attribution: SWISSTOPO,
    note: 'Each year covers only the parts of Switzerland flown that year; the map shows through elsewhere.',
    coverage: REGION.CH, keywords: 'historic aerial photo old glacier time switzerland',
  }),
  overlay({ id: 'ch-historic', group: 'Historic & reference', name: 'Historic maps (journey through time)', tiles: swiss('ch.swisstopo.zeitreihen', 'png', '{param}'), maxzoom: 18, param: { kind: 'select', options: zeitreihenYears, default: '19001231' }, attribution: SWISSTOPO, coverage: REGION.CH, keywords: 'historic map siegfried dufour old zeitreihen switzerland' }),
  overlay({ id: 'ch-icao', group: 'Paragliding & aviation', name: 'ICAO aeronautical chart (CH)', tiles: swiss('ch.bazl.luftfahrtkarten-icao', 'png'), maxzoom: 12, attribution: '© BAZL / swisstopo', coverage: REGION.CH, themes: ['paragliding'], keywords: 'paragliding flying airspace icao aviation chart switzerland' }),
  overlay({ id: 'ch-glider', group: 'Paragliding & aviation', name: 'Glider chart (CH)', tiles: swiss('ch.bazl.segelflugkarte', 'png'), maxzoom: 13, opacity: 0.85, attribution: '© BAZL / swisstopo', coverage: REGION.CH, themes: ['paragliding'], keywords: 'paragliding flying glider airspace segelflug switzerland' }),
  overlay({ id: 'ch-obstacles', group: 'Paragliding & aviation', name: 'Aviation obstacles & cables (CH)', tiles: swiss('ch.bazl.luftfahrthindernis', 'png'), maxzoom: 18, attribution: '© BAZL / swisstopo', coverage: REGION.CH, themes: ['paragliding'], keywords: 'paragliding cable wire obstacle powerline aviation switzerland' }),
  overlay({ id: 'kk7-skyways', group: 'Paragliding & aviation', name: 'Skyways (thermal.kk7.ch)', tiles: 'https://thermal.kk7.ch/tiles/skyways_all/{z}/{x}/{y}.png', scheme: 'tms', maxzoom: 14, opacity: 0.75, attribution: '© <a href="https://thermal.kk7.ch" target="_blank">thermal.kk7.ch</a> (CC BY-NC-SA)', themes: ['paragliding'], keywords: 'paragliding xc skyway flying thermal kk7 soar' }),
  overlay({ id: 'kk7-thermals', group: 'Paragliding & aviation', name: 'Thermals (thermal.kk7.ch)', tiles: 'https://thermal.kk7.ch/tiles/thermals_all/{z}/{x}/{y}.png', scheme: 'tms', maxzoom: 14, opacity: 0.75, attribution: '© <a href="https://thermal.kk7.ch" target="_blank">thermal.kk7.ch</a> (CC BY-NC-SA)', themes: ['paragliding'], keywords: 'paragliding thermal updraft flying kk7 soar' }),
  overlay({ id: 'ch-boundaries', group: 'Historic & reference', name: 'Municipal boundaries', tiles: swiss('ch.swisstopo.swissboundaries3d-gemeinde-flaeche.fill', 'png'), maxzoom: 18, attribution: SWISSTOPO, coverage: REGION.CH, keywords: 'municipal boundary border canton reference switzerland' }),

  overlay({ id: 'osm-pistes', group: 'OpenStreetMap overlays', name: 'Ski pistes (OpenSnowMap)', tiles: 'https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', maxzoom: 18, attribution: `${OSM} | <a href="https://www.opensnowmap.org" target="_blank">OpenSnowMap</a>`, themes: ['ski'], keywords: 'ski piste resort alpine winter slopes lift' }),
  overlay({ id: 'wmt-hiking', group: 'OpenStreetMap overlays', name: 'Hiking routes (Waymarked Trails)', tiles: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', maxzoom: 18, attribution: `${OSM} | <a href="https://waymarkedtrails.org" target="_blank">Waymarked Trails</a>`, themes: ['hiking', 'mountaineering'], keywords: 'hiking trail route waymarked mountaineering footpath' }),
  overlay({ id: 'wmt-cycling', group: 'OpenStreetMap overlays', name: 'Cycling routes (Waymarked Trails)', tiles: 'https://tile.waymarkedtrails.org/cycling/{z}/{x}/{y}.png', maxzoom: 18, attribution: `${OSM} | Waymarked Trails`, themes: ['cycling'], keywords: 'cycling bike bicycle route waymarked' }),
  overlay({ id: 'wmt-mtb', group: 'OpenStreetMap overlays', name: 'MTB routes (Waymarked Trails)', tiles: 'https://tile.waymarkedtrails.org/mtb/{z}/{x}/{y}.png', maxzoom: 18, attribution: `${OSM} | Waymarked Trails`, themes: ['cycling'], keywords: 'mtb mountain bike cycling route waymarked' }),
  overlay({ id: 'wmt-slopes', group: 'OpenStreetMap overlays', name: 'Winter sport slopes (Waymarked Trails)', tiles: 'https://tile.waymarkedtrails.org/slopes/{z}/{x}/{y}.png', maxzoom: 18, attribution: `${OSM} | Waymarked Trails`, themes: ['ski'], keywords: 'ski winter slopes piste sledding waymarked' }),
  overlay({ id: 'openrailway', group: 'Historic & reference', name: 'Railways (OpenRailwayMap)', tiles: 'https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png', maxzoom: 19, attribution: `${OSM} | <a href="https://www.openrailwaymap.org" target="_blank">OpenRailwayMap</a> (CC-BY-SA)`, keywords: 'railway train rail transit reference' }),

  overlay({
    id: 'no-trails', group: 'Global routes (live)', name: 'Norway hiking & ski trails (Kartverket)',
    tiles: 'https://wms.geonorge.no/skwms1/wms.friluftsruter2?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Fotrute,Skiloype&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 17, attribution: '© <a href="https://www.kartverket.no" target="_blank">Kartverket</a> (CC BY 4.0)',
    coverage: REGION.NO, themes: ['hiking', 'mountaineering', 'ski'], keywords: 'norway hiking ski trail route kartverket',
  }),
  overlay({
    id: 'us-trails', group: 'Global routes (live)', name: 'USA National Digital Trails (USGS)',
    tiles: 'https://carto.nationalmap.gov/arcgis/rest/services/transportation/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:27,28,29,30&f=image',
    maxzoom: 16, attribution: 'USGS National Map (Public Domain)',
    coverage: REGION.US, themes: ['hiking', 'mountaineering'], keywords: 'usa usgs hiking trail route backcountry',
  }),

  overlay({
    id: 'ch-radar', group: 'Snow & weather (global)', name: 'MeteoSwiss 1 km precipitation radar (CH)',
    tiles: 'https://wms.geo.admin.ch/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ch.meteoschweiz.radarmessung-niederschlag&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 15, opacity: 0.72, attribution: '© <a href="https://www.meteoswiss.admin.ch" target="_blank">MeteoSwiss</a> (Swiss OGD)',
    coverage: REGION.CH, themes: ['ski', 'hiking', 'mountaineering', 'cycling', 'paragliding'], keywords: 'weather rain snow precipitation radar meteoswiss switzerland',
  }),
  overlay({
    id: 'gibs-viirs-snow', group: 'Snow & weather (global)', name: 'VIIRS 375 m snow cover NDSI (daily)',
    tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_NDSI_Snow_Cover/default/{param}/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
    maxzoom: 8, opacity: 0.72, param: { kind: 'date', daysAgo: 1 }, attribution: 'NASA EOSDIS GIBS (VIIRS NOAA-20)',
    themes: ['ski', 'mountaineering'], keywords: 'snow cover satellite viirs ndsi 375m nasa ski winter global',
  }),
  overlay({
    id: 'gibs-modis-8day', group: 'Snow & weather (global)', name: 'MODIS 8-day snow extent (cloud-reduced)',
    tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_L3_Snow_Extent_8Day/default/{param}/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
    maxzoom: 8, opacity: 0.68, param: { kind: 'date', daysAgo: 8 }, attribution: 'NASA EOSDIS GIBS (MODIS 8-Day)',
    themes: ['ski', 'mountaineering'], keywords: 'snow cover extent 8-day composite cloud free modis nasa ski global',
  }),
  overlay({
    id: 'gibs-amsr2-swe', group: 'Snow & weather (global)', name: 'AMSR2 snow water equiv. (cloud-free)',
    tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/AMSRU2_Snow_Water_Equivalent_Daily/default/{param}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png',
    maxzoom: 6, opacity: 0.65, param: { kind: 'date', daysAgo: 2 }, attribution: 'NASA EOSDIS GIBS (AMSR2)',
    themes: ['ski', 'mountaineering'], keywords: 'snow water equivalent swe microwave cloud free amsr2 nasa ski global',
  }),
  overlay({ id: 'gibs-snow', group: 'Snow & weather (global)', name: 'MODIS snow cover NDSI (daily)', tiles: 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_NDSI_Snow_Cover/default/{param}/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png', maxzoom: 8, opacity: 0.7, param: { kind: 'date', daysAgo: 1 }, attribution: 'NASA EOSDIS GIBS', themes: ['ski', 'mountaineering'], keywords: 'snow cover satellite modis nasa ski winter global' }),
  overlay({
    id: 'dwd-snowfall', group: 'Snow & weather (global)', name: 'DWD ICON-EU forecast snowfall',
    tiles: 'https://maps.dwd.de/geoserver/dwd/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=dwd:Icon-eu_reg00625_fd_sl_TOTSNOW&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 12, opacity: 0.65, attribution: '© <a href="https://www.dwd.de" target="_blank">DWD</a> (CC BY 4.0)',
    coverage: REGION.EU, themes: ['ski', 'mountaineering'], keywords: 'dwd icon snowfall forecast snow storm alps germany europe winter',
  }),
  overlay({
    id: 'us-snodas-depth', group: 'Snow & weather (global)', name: 'NOAA SNODAS 1 km snow depth (US/CA)',
    tiles: 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:0&f=image',
    maxzoom: 12, opacity: 0.7, attribution: 'NOAA NOHRSC SNODAS (Public Domain)',
    coverage: REGION.US, themes: ['ski', 'mountaineering'], keywords: 'noaa snodas nohrsc snow depth usa north america ski winter',
  }),
  overlay({
    id: 'us-snodas-swe', group: 'Snow & weather (global)', name: 'NOAA SNODAS 1 km snow water equiv. (US/CA)',
    tiles: 'https://mapservices.weather.noaa.gov/raster/rest/services/snow/NOHRSC_Snow_Analysis/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png32&transparent=true&layers=show:4&f=image',
    maxzoom: 12, opacity: 0.68, attribution: 'NOAA NOHRSC SNODAS (Public Domain)',
    coverage: REGION.US, themes: ['ski', 'mountaineering'], keywords: 'noaa snodas swe snow water equivalent usa north america ski',
  }),
  overlay({
    id: 'no-senorge-depth', group: 'Snow & weather (global)', name: 'seNorge 1 km snow depth (Norway)',
    tiles: 'https://kart.nve.no/enterprise/services/seNorgeGrid_png/ImageServer/WMSServer?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=sd&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 13, opacity: 0.72, attribution: '© <a href="https://www.senorge.no" target="_blank">NVE seNorge</a> (NLOD)',
    coverage: REGION.NO, themes: ['ski', 'mountaineering'], keywords: 'senorge nve snow depth norway ski winter',
  }),
  overlay({
    id: 'no-senorge-fresh', group: 'Snow & weather (global)', name: 'seNorge 3-day fresh snow (Norway)',
    tiles: 'https://kart.nve.no/enterprise/services/seNorgeGrid_png/ImageServer/WMSServer?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=sdfsw3d&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 13, opacity: 0.72, attribution: '© <a href="https://www.senorge.no" target="_blank">NVE seNorge</a> (NLOD)',
    coverage: REGION.NO, themes: ['ski', 'mountaineering'], keywords: 'senorge nve fresh new snow powder norway ski winter',
  }),
  overlay({
    id: 'copernicus-gfsc', group: 'Snow & weather (global)', name: 'Copernicus HR-WSI 20 m Snow Cover (CDSE)',
    tiles: 'https://sh.dataspace.copernicus.eu/ogc/wms/{key}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=GFSC&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 14, opacity: 0.65, needsKey: 'cdse', attribution: '© <a href="https://dataspace.copernicus.eu" target="_blank">Copernicus CLMS HR-WSI</a>',
    coverage: REGION.EU, themes: ['ski', 'mountaineering'], keywords: 'snow cover satellite 20m sentinel ski avalanche winter europe copernicus cdse',
  }),
  overlay({
    id: 'copernicus-sws', group: 'Snow & weather (global)', name: 'Copernicus SAR Wet Snow (CDSE)',
    tiles: 'https://sh.dataspace.copernicus.eu/ogc/wms/{key}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=SWS&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256',
    maxzoom: 14, opacity: 0.65, needsKey: 'cdse', attribution: '© <a href="https://dataspace.copernicus.eu" target="_blank">Copernicus CLMS HR-WSI</a>',
    coverage: REGION.EU, themes: ['ski', 'mountaineering'], keywords: 'wet snow spring ski avalanche sar sentinel europe copernicus cdse',
  }),
];

export const DEFAULT_BASE = 'ch-map';
export const byId = new Map(CATALOG.map((l) => [l.id, l]));

/** The country a layer is the national map of (its flag in the menu), if any. */
export function countryOf(def: LayerDef): string | undefined {
  return def.country ?? (def.coverage ? REGION_COUNTRY.get(def.coverage) : undefined);
}

export function defaultParam(def: LayerDef): string | undefined {
  if (!def.param) return undefined;
  if (def.param.kind === 'select') return def.param.default;
  const d = new Date(Date.now() - def.param.daysAgo * 86400_000);
  return d.toISOString().slice(0, 10);
}
