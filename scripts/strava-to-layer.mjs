#!/usr/bin/env node
// Converts a personal Strava account export folder (activities.csv + activities/*.gpx|tcx|fit[.gz])
// or any folder of GPX/TCX/FIT tracks into a single simplified GeoJSON custom layer that can be
// dragged and dropped directly onto 3D Terrain Viewer (stored locally in browser IndexedDB).
//
// Usage:
//   node scripts/strava-to-layer.mjs <export-dir> [output.geojson] [--activity "Backcountry Ski,Hike"] [--tolerance 15]
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const args = process.argv.slice(2);
if (!args.length || args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/strava-to-layer.mjs <export-dir> [output.geojson] [--activity "Backcountry Ski,Hike"] [--tolerance 15]');
  process.exit(0);
}

const inputDir = resolve(args[0]);
let outputPath = resolve('strava-tracks.geojson');
let activityFilter = null;
let toleranceMetres = 15;

for (let i = 1; i < args.length; i++) {
  if (args[i] === '--activity' && args[i + 1]) {
    activityFilter = new Set(args[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  } else if (args[i] === '--tolerance' && args[i + 1]) {
    toleranceMetres = Math.max(1, Number(args[++i]) || 15);
  } else if (!args[i].startsWith('--')) {
    outputPath = resolve(args[i]);
  }
}

const RAD = Math.PI / 180;
const M_PER_DEG = 111320;

function simplify(points, tol) {
  if (points.length <= 2) return points;
  const cosLat = Math.cos(points[0][1] * RAD);
  const xy = points.map(([lng, lat]) => [lng * M_PER_DEG * cosLat, lat * M_PER_DEG]);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const tolSq = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a];
    const [bx, by] = xy[b];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let best = -1;
    let bestDist = tolSq;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i];
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
      const d = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      if (d > bestDist) {
        bestDist = d;
        best = i;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push([Math.round(points[i][0] * 1e5) / 1e5, Math.round(points[i][1] * 1e5) / 1e5]);
  return out;
}

function parseCsvLine(line) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else cur += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      cols.push(cur);
      cur = '';
    } else cur += ch;
  }
  cols.push(cur);
  return cols;
}

function loadActivitiesCsv(dir) {
  const csvPath = join(dir, 'activities.csv');
  const map = new Map();
  if (!existsSync(csvPath)) return map;
  const lines = readFileSync(csvPath, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return map;
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (name) => headers.findIndex((h) => h === name || h.includes(name));
  const iFile = idx('filename');
  const iName = idx('activity name');
  const iType = idx('activity type');
  const iDate = idx('activity date');
  const iDist = idx('distance');
  const iGain = idx('elevation gain');
  if (iFile < 0) return map;
  for (let r = 1; r < lines.length; r++) {
    const cols = parseCsvLine(lines[r]);
    const file = (cols[iFile] ?? '').trim();
    if (!file) continue;
    map.set(basename(file), {
      name: iName >= 0 ? cols[iName]?.trim() : '',
      activity: iType >= 0 ? cols[iType]?.trim() : '',
      date: iDate >= 0 ? cols[iDate]?.trim() : '',
      distance_km: iDist >= 0 && Number.isFinite(Number(cols[iDist])) ? Math.round((Number(cols[iDist]) / 1000) * 10) / 10 : undefined,
      ascent_m: iGain >= 0 && Number.isFinite(Number(cols[iGain])) ? Math.round(Number(cols[iGain])) : undefined,
    });
  }
  return map;
}

function parseGpx(text) {
  const points = [];
  const re = /<(?:trkpt|rtept)\b[^>]*\blat="([^"]+)"[^>]*\blon="([^"]+)"|<(?:trkpt|rtept)\b[^>]*\blon="([^"]+)"[^>]*\blat="([^"]+)"/gi;
  let m;
  while ((m = re.exec(text))) {
    const lat = Number(m[1] ?? m[4]);
    const lng = Number(m[2] ?? m[3]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) points.push([lng, lat]);
  }
  return points;
}

function parseTcx(text) {
  const points = [];
  const re = /<LatitudeDegrees>([^<]+)<\/LatitudeDegrees>\s*<LongitudeDegrees>([^<]+)<\/LongitudeDegrees>/gi;
  let m;
  while ((m = re.exec(text))) {
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) points.push([lng, lat]);
  }
  return points;
}

function parseFit(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const SEMI = 180 / 2 ** 31;
  const points = [];
  let offset = 0;
  while (offset + 12 <= view.byteLength) {
    const headerSize = view.getUint8(offset);
    const dataSize = view.getUint32(offset + 4, true);
    if (buf.subarray(offset + 8, offset + 12).toString('ascii') !== '.FIT') break;
    let p = offset + headerSize;
    const end = Math.min(p + dataSize, view.byteLength);
    const defs = new Map();
    while (p < end) {
      const header = view.getUint8(p++);
      const compressed = (header & 0x80) !== 0;
      if (!compressed && header & 0x40) {
        if (p + 5 > end) break;
        const little = view.getUint8(p + 1) === 0;
        const global = view.getUint16(p + 2, little);
        const count = view.getUint8(p + 4);
        p += 5;
        if (p + count * 3 > end) break;
        const fields = [];
        let size = 0;
        for (let i = 0; i < count; i++, p += 3) {
          const s = view.getUint8(p + 1);
          fields.push({ number: view.getUint8(p), size: s });
          size += s;
        }
        if (header & 0x20) {
          if (p >= end) break;
          const dev = view.getUint8(p++);
          if (p + dev * 3 > end) break;
          for (let i = 0; i < dev; i++, p += 3) size += view.getUint8(p + 1);
        }
        defs.set(header & 0x0f, { global, little, fields, size });
        continue;
      }
      const def = defs.get(compressed ? (header >> 5) & 0x03 : header & 0x0f);
      if (!def || p + def.size > end) break;
      if (def.global === 20) {
        let lat = NaN;
        let lng = NaN;
        let at = p;
        for (const f of def.fields) {
          if (f.size === 4 && (f.number === 0 || f.number === 1)) {
            const raw = view.getInt32(at, def.little);
            if (raw !== 0x7fffffff) {
              if (f.number === 0) lat = raw * SEMI;
              else lng = raw * SEMI;
            }
          }
          at += f.size;
        }
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
          points.push([lng, lat]);
        }
      }
      p += def.size;
    }
    offset = end + 2;
  }
  return points;
}

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectFiles(full));
    else if (/\.(gpx|tcx|fit)(\.gz)?$/i.test(entry)) out.push(full);
  }
  return out;
}

const meta = loadActivitiesCsv(inputDir);
const files = collectFiles(inputDir);
const features = [];
let skipped = 0;

for (const file of files) {
  const name = basename(file);
  const info = meta.get(name) ?? {};
  if (activityFilter && info.activity && !activityFilter.has(info.activity.toLowerCase())) {
    skipped++;
    continue;
  }
  try {
    let raw = readFileSync(file);
    const lower = name.toLowerCase();
    if (lower.endsWith('.gz')) raw = gunzipSync(raw);
    const inner = lower.replace(/\.gz$/, '');
    const pts = inner.endsWith('.fit') ? parseFit(raw) : inner.endsWith('.tcx') ? parseTcx(raw.toString('utf8')) : parseGpx(raw.toString('utf8'));
    if (pts.length < 2) continue;
    const coords = simplify(pts, toleranceMetres);
    if (coords.length < 2) continue;
    features.push({
      type: 'Feature',
      properties: {
        name: info.name || inner.replace(/\.(gpx|tcx|fit)$/i, ''),
        ...(info.activity ? { activity: info.activity } : {}),
        ...(info.date ? { date: info.date } : {}),
        ...(info.distance_km !== undefined ? { distance: `${info.distance_km} km` } : {}),
        ...(info.ascent_m !== undefined ? { ascent: `${info.ascent_m} m` } : {}),
      },
      geometry: { type: 'LineString', coordinates: coords },
    });
  } catch (err) {
    process.stderr.write(`Skipping ${name}: ${err.message}\n`);
  }
}

const fc = { type: 'FeatureCollection', name: 'Strava Activities', features };
writeFileSync(outputPath, JSON.stringify(fc));
console.log(`Wrote ${features.length} tracks (${skipped} filtered out) to ${outputPath}`);
