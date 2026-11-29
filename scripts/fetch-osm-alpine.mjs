// Compact ODbL Alpine Vector Pack from OpenStreetMap (Overpass API):
//   - via_ferrata (K1–K6)
//   - alpine_huts (tourism=alpine_hut / wilderness_hut)
//   - alpine_trails (sac_scale T4–T6)
//   - climbing_crags (sport=climbing)
//   - free_flying (sport=free_flying launches)
//
// Usage:
//   node scripts/fetch-osm-alpine.mjs [west south east north] [pack]
//   node scripts/fetch-osm-alpine.mjs 5.8 45.7 10.6 47.9 via_ferrata
//
// Output: public/data/osm-alpine/<pack>/<cell>.json + index.json (ODbL 1.0 isolated).
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const OVERPASS = 'https://overpass-api.de/api/interpreter';
const CELL = 0.5;
const args = process.argv.slice(2);
const [west, south, east, north] = (args.length >= 4 ? args.slice(0, 4) : ['5.8', '45.7', '10.6', '47.9']).map(Number);
const pack = args[args.length >= 4 ? 4 : 0] ?? 'via_ferrata';

const QUERIES = {
  via_ferrata: (b) => `way["highway"="via_ferrata"](${b});`,
  alpine_huts: (b) => `node["tourism"~"^(alpine_hut|wilderness_hut)$"](${b});way["tourism"~"^(alpine_hut|wilderness_hut)$"](${b});`,
  alpine_trails: (b) => `way["sac_scale"~"^(alpine_hiking|demanding_alpine_hiking|difficult_alpine_hiking)$"](${b});`,
  climbing_crags: (b) => `node["sport"="climbing"](${b});`,
  free_flying: (b) => `node["sport"="free_flying"](${b});`,
};

if (!(pack in QUERIES)) {
  console.error(`Unknown pack "${pack}". Choose one of: ${Object.keys(QUERIES).join(', ')}`);
  process.exit(1);
}

const bbox = `${south},${west},${north},${east}`;
const ql = `[out:json][timeout:60];(${QUERIES[pack](bbox)});out geom;`;
process.stderr.write(`fetching OSM pack "${pack}" for ${bbox}...\n`);
const res = await fetch(OVERPASS, { method: 'POST', body: `data=${encodeURIComponent(ql)}`, headers: { 'User-Agent': '3d-terrain-viewer/1.0' } });
if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
const data = await res.json();

const cellOf = (lng, lat) => `${(Math.floor(lng / CELL) * CELL).toFixed(1)}_${(Math.floor(lat / CELL) * CELL).toFixed(1)}`;
const cells = new Map();
let count = 0;

for (const el of data.elements ?? []) {
  const t = el.tags ?? {};
  let geometry = null;
  const touched = new Set();
  if (el.type === 'node' && Number.isFinite(el.lon) && Number.isFinite(el.lat)) {
    const pt = [+el.lon.toFixed(5), +el.lat.toFixed(5)];
    geometry = { type: 'Point', coordinates: pt };
    touched.add(cellOf(pt[0], pt[1]));
  } else if (el.type === 'way' && Array.isArray(el.geometry) && el.geometry.length >= 2) {
    const coords = el.geometry.map((p) => [+p.lon.toFixed(5), +p.lat.toFixed(5)]);
    geometry = { type: 'LineString', coordinates: coords };
    for (const [lng, lat] of coords) touched.add(cellOf(lng, lat));
  }
  if (!geometry) continue;
  const feature = {
    type: 'Feature',
    id: el.id,
    properties: {
      id: el.id,
      name: t.name ?? null,
      grade: t.via_ferrata_scale ?? t.sac_scale ?? t['climbing:grade:french:max'] ?? null,
      ele: t.ele ? Number(t.ele) || null : null,
      website: t.website ?? null,
    },
    geometry,
  };
  for (const name of touched) {
    if (!cells.has(name)) cells.set(name, []);
    cells.get(name).push(feature);
  }
  count++;
}

const root = new URL('../', import.meta.url);
const dir = new URL(`public/data/osm-alpine/${pack}/`, root);
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
let bytes = 0;
for (const [name, features] of cells) {
  const body = JSON.stringify({ type: 'FeatureCollection', features });
  bytes += body.length;
  writeFileSync(new URL(`${name}.json`, dir), body);
}
writeFileSync(
  new URL('index.json', dir),
  JSON.stringify({ cell: CELL, fetched: new Date().toISOString().slice(0, 10), licence: '© OpenStreetMap contributors (ODbL 1.0)', cells: [...cells.keys()].sort() }),
);
process.stderr.write(`${count} features in ${cells.size} cells (${(bytes / 1e6).toFixed(2)} MB)\n`);
