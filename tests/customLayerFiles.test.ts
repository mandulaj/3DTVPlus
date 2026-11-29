import { describe, expect, it } from 'vitest';
import { isCustomLayerFile, parseCustomLayer } from '../src/layers/customLayerFiles';

describe('customLayerFiles', () => {
  it('recognizes GeoJSON, JSON, and KML filenames', () => {
    expect(isCustomLayerFile('strava.geojson')).toBe(true);
    expect(isCustomLayerFile('overlay.json')).toBe(true);
    expect(isCustomLayerFile('airspace.kml')).toBe(true);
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
});
