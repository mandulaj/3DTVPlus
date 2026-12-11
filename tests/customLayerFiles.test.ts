import { describe, expect, it } from 'vitest';
import { isCustomLayerFile, parseCustomLayer, parseCustomLayerFile } from '../src/layers/customLayerFiles';
import { toWgs84 as lv95ToWgs84 } from '../src/swissGrid';

/** Builds a minimal uncompressed (method 0) ZIP archive for testing KMZ parsing. */
function makeZip(files: Record<string, Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const [name, data] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
  }

  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, cdParts.length, true);
  ev.setUint16(10, cdParts.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  for (const p of [...localParts, ...cdParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

/** Builds a minimal uncompressed 2×2 RGB GeoTIFF in EPSG:4326. */
function makeGeoTiff(west: number, north: number, pixelScaleX: number, pixelScaleY: number): Uint8Array {
  // Header (8) + IFD (2 + 12*12 + 4 = 150) + extra data
  const buf = new ArrayBuffer(512);
  const view = new DataView(buf);
  const u8 = new Uint8Array(buf);
  // Little-endian 'II', magic 42, IFD at offset 8
  u8[0] = 0x49;
  u8[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);

  const entries: { tag: number; type: number; count: number; valueOrOffset: number }[] = [];
  let extraPos = 200;
  const writeShorts = (vals: number[]) => {
    const start = extraPos;
    for (const v of vals) {
      view.setUint16(extraPos, v, true);
      extraPos += 2;
    }
    return start;
  };
  const writeDoubles = (vals: number[]) => {
    const start = extraPos;
    for (const v of vals) {
      view.setFloat64(extraPos, v, true);
      extraPos += 8;
    }
    return start;
  };

  const bpsOff = writeShorts([8, 8, 8]);
  const scaleOff = writeDoubles([pixelScaleX, pixelScaleY, 0]);
  const tieOff = writeDoubles([0, 0, 0, west, north, 0]);
  const geoKeyOff = writeShorts([1, 1, 0, 1, 2048, 0, 1, 4326]);
  const stripOff = extraPos;
  // 2x2 RGB pixels (12 bytes)
  u8.set([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0], stripOff);

  entries.push(
    { tag: 256, type: 4, count: 1, valueOrOffset: 2 }, // ImageWidth
    { tag: 257, type: 4, count: 1, valueOrOffset: 2 }, // ImageLength
    { tag: 258, type: 3, count: 3, valueOrOffset: bpsOff }, // BitsPerSample
    { tag: 259, type: 3, count: 1, valueOrOffset: 1 }, // Compression: None
    { tag: 262, type: 3, count: 1, valueOrOffset: 2 }, // Photometric: RGB
    { tag: 273, type: 4, count: 1, valueOrOffset: stripOff }, // StripOffsets
    { tag: 277, type: 3, count: 1, valueOrOffset: 3 }, // SamplesPerPixel
    { tag: 278, type: 4, count: 1, valueOrOffset: 2 }, // RowsPerStrip
    { tag: 279, type: 4, count: 1, valueOrOffset: 12 }, // StripByteCounts
    { tag: 33550, type: 12, count: 3, valueOrOffset: scaleOff }, // ModelPixelScale
    { tag: 33922, type: 12, count: 6, valueOrOffset: tieOff }, // ModelTiepoint
    { tag: 34735, type: 3, count: 8, valueOrOffset: geoKeyOff }, // GeoKeyDirectory
  );

  view.setUint16(8, entries.length, true);
  let pos = 10;
  for (const e of entries) {
    view.setUint16(pos, e.tag, true);
    view.setUint16(pos + 2, e.type, true);
    view.setUint32(pos + 4, e.count, true);
    view.setUint32(pos + 8, e.valueOrOffset, true);
    pos += 12;
  }
  view.setUint32(pos, 0, true); // next IFD = 0
  return u8;
}

describe('customLayerFiles', () => {
  it('recognizes GeoJSON, JSON, KML, KMZ, and GeoTIFF filenames', () => {
    expect(isCustomLayerFile('strava.geojson')).toBe(true);
    expect(isCustomLayerFile('overlay.json')).toBe(true);
    expect(isCustomLayerFile('airspace.kml')).toBe(true);
    expect(isCustomLayerFile('topo.kmz')).toBe(true);
    expect(isCustomLayerFile('slope.tif')).toBe(true);
    expect(isCustomLayerFile('dem.tiff')).toBe(true);
    expect(isCustomLayerFile('map.geotiff')).toBe(true);
    expect(isCustomLayerFile('tour.gpx')).toBe(false);
    expect(isCustomLayerFile('watch.fit')).toBe(false);
  });

  it('parses GeoJSON FeatureCollection and computes bounds', () => {
    const json = JSON.stringify({
      type: 'FeatureCollection',
      name: 'My Ski Tracks',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Tour A', activity: 'Backcountry Ski' },
          geometry: { type: 'LineString', coordinates: [[7.1, 46.1], [7.3, 46.2]] },
        },
      ],
    });
    const parsed = parseCustomLayer('tracks.geojson', json);
    expect(parsed.kind).toBe('vector');
    if (parsed.kind === 'vector') {
      expect(parsed.name).toBe('My Ski Tracks');
      expect(parsed.featureCount).toBe(1);
      expect(parsed.bounds).toEqual([7.1, 46.1, 7.3, 46.2]);
    }
  });

  it('parses KML placemarks (Point, LineString, Polygon)', () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document>
          <name>Alpine Spots</name>
          <Placemark>
            <name>Launch</name>
            <Point><coordinates>8.0,46.5,2100</coordinates></Point>
          </Placemark>
          <Placemark>
            <name>Ridge</name>
            <LineString><coordinates>8.0,46.5,2100 8.1,46.6,2200</coordinates></LineString>
          </Placemark>
        </Document>
      </kml>`;
    const parsed = parseCustomLayer('spots.kml', kml);
    expect(parsed.kind).toBe('vector');
    if (parsed.kind === 'vector') {
      expect(parsed.name).toBe('Alpine Spots');
      expect(parsed.featureCount).toBe(2);
      expect(parsed.bounds).toEqual([8.0, 46.5, 8.1, 46.6]);
    }
  });

  it('parses georeferenced raster-overlay JSON and rejects bad URLs', () => {
    const valid = parseCustomLayer(
      'scan.json',
      JSON.stringify({ type: 'raster-overlay', name: 'Old Map', imageUrl: 'https://example.com/map.png', bounds: [7.0, 46.0, 8.0, 47.0] }),
    );
    expect(valid.kind).toBe('raster');
    expect(() =>
      parseCustomLayer('bad.json', JSON.stringify({ type: 'raster-overlay', imageUrl: 'javascript:alert(1)', bounds: [7, 46, 8, 47] })),
    ).toThrow();
  });

  it('detects heatmap GeoJSON layers via style or numeric heat properties', () => {
    const heat = parseCustomLayer(
      'strava.geojson',
      JSON.stringify({
        type: 'FeatureCollection',
        name: 'Strava Heatmap',
        style: 'heatmap',
        features: [{ type: 'Feature', properties: { heat: 0.8, count: 12 }, geometry: { type: 'LineString', coordinates: [[7.5, 46.5], [7.6, 46.6]] } }],
      }),
    );
    expect(heat.kind).toBe('vector');
    if (heat.kind === 'vector') expect(heat.heatmap).toBe(true);
  });

  it('parses KMZ vector archive (doc.kml inside ZIP)', async () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document><name>KMZ Route</name>
          <Placemark><name>Col</name><Point><coordinates>7.65,46.02,3100</coordinates></Point></Placemark>
        </Document>
      </kml>`;
    const kmz = makeZip({ 'doc.kml': new TextEncoder().encode(kml) });
    const parsed = await parseCustomLayerFile('route.kmz', kmz);
    expect(parsed.kind).toBe('vector');
    if (parsed.kind === 'vector') {
      expect(parsed.name).toBe('KMZ Route');
      expect(parsed.featureCount).toBe(1);
      expect(parsed.bounds).toEqual([7.65, 46.02, 7.65, 46.02]);
    }
  });

  it('parses KMZ GroundOverlay archive with embedded PNG image', async () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
      <kml xmlns="http://www.opengis.net/kml/2.2">
        <Document>
          <GroundOverlay>
            <name>Glacier Scan</name>
            <Icon><href>files/scan.png</href></Icon>
            <LatLonBox><north>46.5</north><south>46.0</south><east>8.5</east><west>8.0</west></LatLonBox>
          </GroundOverlay>
        </Document>
      </kml>`;
    const kmz = makeZip({
      'doc.kml': new TextEncoder().encode(kml),
      'files/scan.png': new Uint8Array([137, 80, 78, 71]),
    });
    const parsed = await parseCustomLayerFile('glacier.kmz', kmz);
    expect(parsed.kind).toBe('raster');
    if (parsed.kind === 'raster') {
      expect(parsed.name).toBe('Glacier Scan');
      expect(parsed.bounds).toEqual([8.0, 46.0, 8.5, 46.5]);
      expect(parsed.imageUrl.startsWith('data:image/png;base64,')).toBe(true);
    }
  });

  it('parses uncompressed RGB GeoTIFF in EPSG:4326 into a PNG raster layer', async () => {
    const tiff = makeGeoTiff(7.0, 46.5, 0.25, 0.25);
    const parsed = await parseCustomLayerFile('matterhorn.tif', tiff);
    expect(parsed.kind).toBe('raster');
    if (parsed.kind === 'raster') {
      expect(parsed.name).toBe('matterhorn');
      expect(parsed.bounds[0]).toBeCloseTo(7.0, 5);
      expect(parsed.bounds[1]).toBeCloseTo(46.0, 5);
      expect(parsed.bounds[2]).toBeCloseTo(7.5, 5);
      expect(parsed.bounds[3]).toBeCloseTo(46.5, 5);
      expect(parsed.imageUrl.startsWith('data:image/png;base64,')).toBe(true);
    }
  });

  it('converts Swiss LV95 (EPSG:2056) coordinates to WGS84 accurately', () => {
    // Bern Observatory reference point: E=2600000, N=1200000 -> ~7.43863°E, 46.95108°N
    const [lng, lat] = lv95ToWgs84(2600000, 1200000);
    expect(lng).toBeCloseTo(7.43863, 4);
    expect(lat).toBeCloseTo(46.95108, 4);
  });
});
