// Official swisstopo/SAC ski touring routes (open data, ch.swisstopo-karto.skitouren) as static
// quarter-degree cells: public/data/routes/ch-ski/<cell>.json plus index.json.
//
//   node scripts/fetch-ski-ch.mjs
//
// Carries full official OGD metadata (difficulty_en, ascent/descent, ascent_time_label, SAC portal link).
// Needs `unzip` and Node 22+ (`node:sqlite`).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fromLv95, wkbLines } from './projections.mjs';

const STAC = 'https://data.geo.admin.ch/api/stac/v1/collections/ch.swisstopo-karto.skitouren/items?limit=1';
const CELL = 0.25;
const root = new URL('../', import.meta.url);
const cache = new URL('.cache/ski-ch/', root);
mkdirSync(cache, { recursive: true });

let gpkg = readdirSync(cache).find((f) => f.endsWith('.gpkg'));
if (!gpkg) {
  const item = (await (await fetch(STAC)).json()).features[0];
  const asset = Object.entries(item.assets).find(([name]) => name.endsWith('gpkg.zip'))[1];
  process.stderr.write(`downloading ${asset.href}\n`);
  const zip = new URL('ski.zip', cache);
  writeFileSync(zip, Buffer.from(await (await fetch(asset.href)).arrayBuffer()));
  execFileSync('unzip', ['-o', '-q', zip.pathname, '-d', cache.pathname]);
  gpkg = readdirSync(cache).find((f) => f.endsWith('.gpkg'));
}
if (!gpkg) throw new Error('No .gpkg found in swisstopo skitouren archive');

function lines(blob) {
  const buffer = Buffer.from(blob);
  const envelope = [0, 32, 48, 48, 64][(buffer.readUInt8(3) >> 1) & 7] ?? 0;
  return wkbLines(buffer.subarray(8 + envelope));
}

const cellOf = (lng, lat) => `${(Math.floor(lng / CELL) * CELL).toFixed(2)}_${(Math.floor(lat / CELL) * CELL).toFixed(2)}`;
const db = new DatabaseSync(new URL(gpkg, cache).pathname, { readOnly: true });
const tableRow = db.prepare("select table_name from gpkg_contents where data_type = 'features' limit 1").get();
const table = tableRow?.table_name ?? 'ski_routes_2056';
const cells = new Map();
let count = 0;

for (const row of db.prepare(`select * from "${table}"`).all()) {
  const parts = lines(row.geom).map((line) => line.map(([x, y]) => fromLv95(x, y).map((v) => +v.toFixed(5))));
  if (!parts.length) continue;
  const properties = {
    id: Number(row.sacid ?? row.fid),
    name: row.name ?? null,
    target: row.target_name ?? null,
    top: row.target_altitude ? Math.round(row.target_altitude) : null,
    grade: row.difficulty_en ?? null,
    up: row.ascent_altitude ?? null,
    down: row.descent_altitude ?? null,
    time: row.ascent_time_label ?? null,
    url: row.url_sac_en ?? null,
  };
  const feature = { type: 'Feature', id: properties.id, properties, geometry: { type: 'MultiLineString', coordinates: parts } };
  const touched = new Set();
  for (const part of parts) for (const [lng, lat] of part) touched.add(cellOf(lng, lat));
  for (const name of touched) {
    if (!cells.has(name)) cells.set(name, []);
    cells.get(name).push(feature);
  }
  count++;
}
db.close();

const dir = new URL('public/data/routes/ch-ski/', root);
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
  JSON.stringify({ cell: CELL, fetched: new Date().toISOString().slice(0, 10), licence: 'Ski routes: © swisstopo / SAC (open data)', cells: [...cells.keys()].sort() }),
);
process.stderr.write(`${count} official swisstopo ski routes in ${cells.size} cells, ${(bytes / 1e6).toFixed(1)} MB\n`);
