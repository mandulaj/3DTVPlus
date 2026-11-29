// Pure parsers for user-imported custom map layers: GeoJSON, KML, and georeferenced raster overlays.

export type BBox = [west: number, south: number, east: number, north: number];

export type ParsedCustomLayer =
  | {
      kind: 'vector';
      name: string;
      data: GeoJSON.FeatureCollection;
      bounds: BBox;
      featureCount: number;
      heatmap?: boolean;
    }
  | {
      kind: 'raster';
      name: string;
      imageUrl: string;
      bounds: BBox;
    };

export function isCustomLayerFile(filename: string): boolean {
  return /\.(geojson|json|kml)$/i.test(filename);
}

const stripExt = (name: string) => name.replace(/\.(geojson|json|kml)$/i, '').trim() || 'Custom layer';

function extendCoords(coords: unknown, box: [number, number, number, number]): void {
  if (!Array.isArray(coords) || !coords.length) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const lng = coords[0];
    const lat = coords[1];
    if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90) {
      box[0] = Math.min(box[0], lng);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], lng);
      box[3] = Math.max(box[3], lat);
    }
    return;
  }
  for (const child of coords) extendCoords(child, box);
}

function extendGeometry(geom: GeoJSON.Geometry | null | undefined, box: [number, number, number, number]): void {
  if (!geom) return;
  if (geom.type === 'GeometryCollection') {
    for (const g of geom.geometries ?? []) extendGeometry(g, box);
  } else {
    extendCoords(geom.coordinates, box);
  }
}

export function geoJsonBounds(fc: GeoJSON.FeatureCollection): BBox | null {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of fc.features) extendGeometry(f.geometry, box);
  if (!Number.isFinite(box[0])) return null;
  return box;
}

const GEOMETRY_TYPES = new Set(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection']);

function parseGeoJsonOrRaster(filename: string, text: string): ParsedCustomLayer {
  let raw: any;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('not valid JSON');
  }
  if (!raw || typeof raw !== 'object') throw new Error('unsupported JSON layer');

  // Georeferenced raster overlay JSON: { type: 'raster-overlay', name?, imageUrl|dataUrl, bounds: [w, s, e, n] }
  if (raw.type === 'raster-overlay') {
    const imageUrl = String(raw.imageUrl ?? raw.dataUrl ?? '');
    if (!/^(https?:\/\/|data:image\/)/i.test(imageUrl)) throw new Error('raster overlay requires an https:// or data:image/ URL');
    const b = raw.bounds;
    if (!Array.isArray(b) || b.length !== 4 || !b.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new Error('raster overlay requires bounds: [west, south, east, north]');
    }
    const [w, s, e, n] = b as BBox;
    if (w >= e || s >= n || Math.abs(w) > 180 || Math.abs(e) > 180 || Math.abs(s) > 90 || Math.abs(n) > 90) {
      throw new Error('raster overlay bounds are out of range');
    }
    return { kind: 'raster', name: String(raw.name || stripExt(filename)), imageUrl, bounds: [w, s, e, n] };
  }

  let features: GeoJSON.Feature[];
  if (raw.type === 'FeatureCollection' && Array.isArray(raw.features)) {
    features = raw.features.filter((f: any) => f && f.type === 'Feature' && f.geometry && GEOMETRY_TYPES.has(f.geometry.type));
  } else if (raw.type === 'Feature' && raw.geometry && GEOMETRY_TYPES.has(raw.geometry.type)) {
    features = [raw as GeoJSON.Feature];
  } else if (GEOMETRY_TYPES.has(raw.type)) {
    features = [{ type: 'Feature', properties: {}, geometry: raw as GeoJSON.Geometry }];
  } else {
    throw new Error('not a GeoJSON or raster-overlay file');
  }

  const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
  const bounds = geoJsonBounds(data);
  if (!bounds || !features.length) throw new Error('no valid map features found');
  const heatmap = raw.style === 'heatmap' || features.some((f) => typeof f.properties?.heat === 'number' && Number.isFinite(f.properties.heat));
  return { kind: 'vector', name: String(raw.name || stripExt(filename)), data, bounds, featureCount: features.length, ...(heatmap ? { heatmap: true } : {}) };
}

function parseKmlCoords(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const token of text.trim().split(/\s+/)) {
    const parts = token.split(',').map(Number);
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) && Math.abs(parts[0]) <= 180 && Math.abs(parts[1]) <= 90) {
      out.push([parts[0], parts[1]]);
    }
  }
  return out;
}

function kmlElements(parent: Element | Document, localName: string): Element[] {
  const out: Element[] = [];
  for (const el of parent.getElementsByTagName('*')) {
    if (el.localName === localName) out.push(el);
  }
  return out;
}

function kmlDirectText(parent: Element, localName: string): string {
  for (const child of parent.children) {
    if (child.localName === localName) return (child.textContent ?? '').trim();
  }
  return '';
}

function parseKmlGeometries(container: Element): GeoJSON.Geometry[] {
  const geoms: GeoJSON.Geometry[] = [];
  for (const child of container.children) {
    if (child.localName === 'Point') {
      const coords = parseKmlCoords(kmlDirectText(child, 'coordinates'));
      if (coords.length) geoms.push({ type: 'Point', coordinates: coords[0] });
    } else if (child.localName === 'LineString') {
      const coords = parseKmlCoords(kmlDirectText(child, 'coordinates'));
      if (coords.length >= 2) geoms.push({ type: 'LineString', coordinates: coords });
    } else if (child.localName === 'Polygon') {
      const rings: [number, number][][] = [];
      for (const boundary of kmlElements(child, 'LinearRing')) {
        const ring = parseKmlCoords(kmlDirectText(boundary, 'coordinates'));
        if (ring.length >= 3) rings.push(ring);
      }
      if (rings.length) geoms.push({ type: 'Polygon', coordinates: rings });
    } else if (child.localName === 'MultiGeometry') {
      geoms.push(...parseKmlGeometries(child));
    }
  }
  return geoms;
}

function parseKml(filename: string, text: string): ParsedCustomLayer {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('not valid KML');
  const features: GeoJSON.Feature[] = [];
  for (const placemark of kmlElements(doc, 'Placemark')) {
    const name = kmlDirectText(placemark, 'name');
    const description = kmlDirectText(placemark, 'description');
    const properties: Record<string, string> = {};
    if (name) properties.name = name;
    if (description) properties.description = description;
    for (const geometry of parseKmlGeometries(placemark)) {
      features.push({ type: 'Feature', properties, geometry });
    }
  }
  const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
  const bounds = geoJsonBounds(data);
  if (!bounds || !features.length) throw new Error('no KML placemarks found');
  const docName = kmlElements(doc, 'Document')[0];
  const title = (docName && kmlDirectText(docName, 'name')) || stripExt(filename);
  return { kind: 'vector', name: title, data, bounds, featureCount: features.length };
}

/** Parses a dropped/imported custom layer file (.geojson, .json, or .kml). */
export function parseCustomLayer(filename: string, text: string): ParsedCustomLayer {
  if (/\.kml$/i.test(filename)) return parseKml(filename, text);
  return parseGeoJsonOrRaster(filename, text);
}
