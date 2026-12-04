#!/usr/bin/env node
// Fetches recent Skitour.fr ski-touring & pente raide outings via the official REST API
// into public/data/skitour.json for static hosting on GitHub Pages.
// Usage: SKITOUR_API_KEY=... [DATA_DIR=…] node scripts/fetch-skitour.mjs [days=14]
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const API = 'https://skitour.fr/api';
const KEY = process.env.SKITOUR_API_KEY?.trim() ?? '';
const DAYS = Math.max(1, Math.min(30, Number(process.argv[2] ?? 14) || 14));
const OUT = resolve(process.env.DATA_DIR || 'public/data', 'skitour.json');

if (!KEY) {
  console.log('SKITOUR_API_KEY is not set; skipping Skitour.fr fetch.');
  process.exit(0);
}

const headers = { cle: KEY, Accept: 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apiGet(path) {
  const res = await fetch(`${API}${path}`, { headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Skitour API ${path}: HTTP ${res.status}`);
  return res.json();
}

function stripExcerpt(raw, maxLen = 220) {
  const clean = String(raw ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

const cutoffDate = new Date(Date.now() - DAYS * 86400_000).toISOString().slice(0, 10);
let existing = [];
if (existsSync(OUT)) {
  try {
    const parsed = JSON.parse(readFileSync(OUT, 'utf8'));
    if (Array.isArray(parsed.outings)) existing = parsed.outings;
  } catch {
    /* start fresh */
  }
}

const byId = new Map(existing.filter((o) => o.date >= cutoffDate).map((o) => [o.id, o]));
const summitCache = new Map();

const rawOutings = await apiGet(`/sorties?j=${DAYS}&c=1&l=500`);
const list = Array.isArray(rawOutings) ? rawOutings : [];
let fetchedCoords = 0;

function parseDate(raw) {
  if (raw == null) return '';
  const s = String(raw).trim();
  if (/^\d{9,10}$/.test(s)) return new Date(Number(s) * 1000).toISOString().slice(0, 10);
  if (/^\d{13}$/.test(s)) return new Date(Number(s)).toISOString().slice(0, 10);
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return '';
}

function extractLatLng(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj.latlon) && obj.latlon.length >= 2) {
    const lat = Number(obj.latlon[0]);
    const lng = Number(obj.latlon[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) return [lat, lng];
  }
  const lat = Number(obj.lat ?? obj.latitude);
  const lng = Number(obj.lon ?? obj.lng ?? obj.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) return [lat, lng];
  return null;
}

for (const item of list) {
  const id = Number(item.id);
  if (!Number.isFinite(id) || byId.has(id)) continue;
  const date = parseDate(item.date);
  if (!date || date < cutoffDate) continue;

  const firstSommet = Array.isArray(item.sommets) ? item.sommets[0] : item.sommet;
  let coords =
    extractLatLng(firstSommet) ??
    extractLatLng(item.depart) ??
    extractLatLng(item.topo?.sommet) ??
    extractLatLng(item.topo?.depart) ??
    extractLatLng(item);

  const summitId = firstSommet?.id ?? item.sommet?.id ?? item.topo?.sommet?.id;
  if (!coords && summitId) {
    if (summitCache.has(summitId)) {
      coords = summitCache.get(summitId);
    } else if (fetchedCoords < 150) {
      try {
        await sleep(1100); // stay comfortably below 60 req/min
        const s = await apiGet(`/sommet/${summitId}`);
        fetchedCoords++;
        coords = extractLatLng(s);
        if (coords) summitCache.set(summitId, coords);
      } catch {
        /* skip */
      }
    }
  }
  if (!coords) continue;
  const [lat, lng] = coords;

  const ski = item.ski ?? item.dif_ski ?? item.topo?.dif_ski ?? item.topo?.ski;
  const expo = item.expo ?? item.dif_expo ?? item.topo?.dif_expo ?? item.topo?.expo;
  const dplusRaw = Number(item.denivele ?? item.dplus ?? item.topo?.dplus);
  const skiabRaw = Number(item.skiabilite);

  byId.set(id, {
    id,
    topoId: Number.isFinite(Number(item.topo?.id)) ? Number(item.topo.id) : undefined,
    title: String(item.titre || firstSommet?.nom || item.topo?.nom || 'Sortie Skitour'),
    massif: String(item.massif?.nom || item.topo?.massif?.nom || ''),
    date,
    ski: ski ? String(ski) : undefined,
    expo: expo ? String(expo) : undefined,
    dplus: Number.isFinite(dplusRaw) && dplusRaw > 0 ? dplusRaw : undefined,
    skiability: Number.isFinite(skiabRaw) && skiabRaw >= 1 && skiabRaw <= 5 ? skiabRaw : undefined,
    text: stripExcerpt(item.conditions || item.recit || ''),
    author: item.auteur?.pseudo ? String(item.auteur.pseudo) : undefined,
    at: [Number(lng.toFixed(5)), Number(lat.toFixed(5))],
  });
}

if (byId.size === 0 && list.length > 0) {
  console.warn('Warning: 0 outings parsed from', list.length, 'raw items. Sample keys:', Object.keys(list[0]));
  console.warn('Sample item:', JSON.stringify(list[0]).slice(0, 600));
}

const outings = [...byId.values()].sort((a, b) => (b.date > a.date ? 1 : b.id - a.id));
mkdirSync(dirname(OUT), { recursive: true });
// Written beside the file, then renamed: a web server never hands out half a file.
writeFileSync(`${OUT}.tmp`, JSON.stringify({ updated: new Date().toISOString(), days: DAYS, outings }));
renameSync(`${OUT}.tmp`, OUT);
console.log(`Fetched ${list.length} raw items; saved ${outings.length} Skitour.fr outings (${DAYS}d window) to ${OUT}`);
