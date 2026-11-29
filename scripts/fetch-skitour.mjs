#!/usr/bin/env node
// Fetches recent Skitour.fr ski-touring & pente raide outings via the official REST API
// into public/data/skitour.json for static hosting on GitHub Pages.
// Usage: SKITOUR_API_KEY=... node scripts/fetch-skitour.mjs [days=14]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const API = 'https://skitour.fr/api';
const KEY = process.env.SKITOUR_API_KEY?.trim() ?? '';
const DAYS = Math.max(1, Math.min(30, Number(process.argv[2] ?? 14) || 14));
const OUT = resolve('public/data/skitour.json');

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

const rawOutings = await apiGet(`/sorties?days=${DAYS}`);
const list = Array.isArray(rawOutings) ? rawOutings : [];
let fetchedCoords = 0;

for (const item of list) {
  const id = Number(item.id);
  if (!Number.isFinite(id) || byId.has(id)) continue;
  const date = item.date
    ? typeof item.date === 'number'
      ? new Date(item.date * 1000).toISOString().slice(0, 10)
      : String(item.date).slice(0, 10)
    : '';
  if (!date || date < cutoffDate) continue;

  let lat = Number(item.sommet?.lat ?? item.depart?.lat ?? item.lat);
  let lng = Number(item.sommet?.lon ?? item.depart?.lon ?? item.lon);
  const summitId = item.sommet?.id;
  if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && summitId) {
    if (summitCache.has(summitId)) {
      [lng, lat] = summitCache.get(summitId);
    } else if (fetchedCoords < 150) {
      try {
        await sleep(1100); // stay comfortably below 60 req/min
        const s = await apiGet(`/sommet/${summitId}`);
        fetchedCoords++;
        lat = Number(s.lat);
        lng = Number(s.lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) summitCache.set(summitId, [lng, lat]);
      } catch {
        /* skip */
      }
    }
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

  byId.set(id, {
    id,
    topoId: Number.isFinite(Number(item.topo?.id)) ? Number(item.topo.id) : undefined,
    title: String(item.titre || item.sommet?.nom || 'Sortie Skitour'),
    massif: String(item.massif?.nom || ''),
    date,
    ski: item.ski ? String(item.ski) : undefined,
    expo: item.expo ? String(item.expo) : undefined,
    dplus: Number.isFinite(Number(item.denivele)) ? Number(item.denivele) : undefined,
    skiability: Number.isFinite(Number(item.skiabilite)) ? Number(item.skiabilite) : undefined,
    text: stripExcerpt(item.conditions || item.recit || ''),
    author: item.auteur?.pseudo ? String(item.auteur.pseudo) : undefined,
    at: [Number(lng.toFixed(5)), Number(lat.toFixed(5))],
  });
}

const outings = [...byId.values()].sort((a, b) => (b.date > a.date ? 1 : b.id - a.id));
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString(), days: DAYS, outings }));
console.log(`Saved ${outings.length} Skitour.fr outings (${DAYS}d window) to ${OUT}`);
