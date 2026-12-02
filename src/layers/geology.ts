// Geology legends, point-identify (swisstopo GeoCover + Macrostrat), and GPU vector-tile age colouring.
import type * as maplibregl from 'maplibre-gl';
import { SLOT } from '../map';
import type { Legend } from './slf';

export interface GeologyInfo {
  name: string;
  lithology?: string;
  rockClass?: string;
  age?: string;
  ageMa?: string;
  tectonic?: string;
  color?: string;
  description?: string;
  source: string;
  sourceRef?: string;
  links: { label: string; href: string }[];
}

const escapeHtml = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const safeHref = (url: unknown): string | undefined => {
  const s = String(url ?? '').trim();
  return /^https?:\/\//i.test(s) ? s : undefined;
};

const fmtMa = (v: number): string => (v >= 100 ? String(Math.round(v)) : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(2).replace(/\.?0+$/, ''));

/** Geological era / rock-family legend shown in the sidebar when a geology overlay is active. */
export function geologyLegend(kind: 'ch' | 'global' | 'age'): Legend {
  if (kind === 'age') {
    return {
      title: 'Geology by Rock Age (Ma)',
      subtitle: 'Viridis scale · right-click for exact Ma & formation',
      entries: [
        { color: '#fde725', label: '0–2.6 Ma (Quaternary)' },
        { color: '#aadc32', label: '2.6–66 Ma (Cenozoic)' },
        { color: '#5ec962', label: '66–145 Ma (Cretaceous)' },
        { color: '#21918c', label: '145–252 Ma (Jurassic–Triassic)' },
        { color: '#3b528b', label: '252–541 Ma (Paleozoic)' },
        { color: '#472d7b', label: '541–1600 Ma (Proterozoic)' },
        { color: '#440154', label: '> 1600 Ma (Archean / Shield)' },
      ],
    };
  }
  return {
    title: kind === 'ch' ? 'Geology (swisstopo GeoCover)' : 'Geology (Macrostrat · World/US)',
    subtitle: 'Right-click any point for exact rock, age & formation',
    entries: [
      { color: '#fff3b0', label: 'Quaternary (moraine, scree, alluvium)' },
      { color: '#f5b841', label: 'Cenozoic (molasse, flysch)' },
      { color: '#6ec46e', label: 'Cretaceous (limestone, marl)' },
      { color: '#4da6d9', label: 'Jurassic (dolomite, limestone)' },
      { color: '#9c78c4', label: 'Triassic (dolomite, evaporite)' },
      { color: '#8ca69e', label: 'Paleozoic (schist, slate, sandstone)' },
      { color: '#e06b6b', label: 'Plutonic / Volcanic (granite, basalt)' },
      { color: '#d48cb0', label: 'Metamorphic (gneiss, amphibolite)' },
    ],
  };
}

const AGE_SOURCE = 'macrostrat-age-mvt';
const AGE_FILL = 'macrostrat-age-fill';
const AGE_LINE = 'macrostrat-age-line';

/** GPU vector-tile layer colouring Macrostrat rock polygons continuously by mean age (Ma). */
export class GeologyAgeLayer {
  enabled = false;
  private opacity = 0.7;

  constructor(private map: maplibregl.Map) {}

  setEnabled(on: boolean, opacity = this.opacity): void {
    this.enabled = on;
    this.opacity = opacity;
    if (!on) {
      if (this.map.getLayer(AGE_FILL)) this.map.setLayoutProperty(AGE_FILL, 'visibility', 'none');
      if (this.map.getLayer(AGE_LINE)) this.map.setLayoutProperty(AGE_LINE, 'visibility', 'none');
      return;
    }
    if (!this.map.getSource(AGE_SOURCE)) {
      this.map.addSource(AGE_SOURCE, {
        type: 'vector',
        tiles: ['https://tiles.macrostrat.org/carto/{z}/{x}/{y}.mvt'],
        maxzoom: 12,
        attribution: '© <a href="https://macrostrat.org" target="_blank">Macrostrat</a> / USGS (CC BY 4.0)',
      });
      const midAge = ['/', ['+', ['coalesce', ['get', 'best_age_top'], 0], ['coalesce', ['get', 'best_age_bottom'], 0]], 2];
      this.map.addLayer(
        {
          id: AGE_FILL,
          type: 'fill',
          source: AGE_SOURCE,
          'source-layer': 'units',
          paint: {
            'fill-color': [
              'interpolate',
              ['linear'],
              midAge,
              0,
              '#fde725',
              2.6,
              '#d2e21b',
              23,
              '#aadc32',
              66,
              '#7ad151',
              100,
              '#5ec962',
              145,
              '#35b779',
              201,
              '#21918c',
              252,
              '#2c728e',
              400,
              '#3b528b',
              541,
              '#472d7b',
              1600,
              '#481567',
              3000,
              '#440154',
            ] as never,
            'fill-opacity': this.opacity,
          },
        },
        SLOT.overlay,
      );
      this.map.addLayer(
        {
          id: AGE_LINE,
          type: 'line',
          source: AGE_SOURCE,
          'source-layer': 'units',
          paint: { 'line-color': 'rgba(15, 23, 42, 0.25)', 'line-width': 0.6 },
        },
        SLOT.overlay,
      );
    } else {
      this.map.setLayoutProperty(AGE_FILL, 'visibility', 'visible');
      this.map.setLayoutProperty(AGE_LINE, 'visibility', 'visible');
      this.map.setPaintProperty(AGE_FILL, 'fill-opacity', this.opacity);
    }
  }
}

/** Pure parser for Macrostrat `/api/v2/mobile/map_query_v2` responses. */
export function parseMacrostratResponse(json: any, lng: number, lat: number): GeologyInfo | null {
  const entry = json?.success?.data?.mapData?.[0];
  if (!entry) return null;
  const name = String(entry.name || entry.strat_name || '').trim();
  const lithObjs = Array.isArray(entry.liths) ? (entry.liths as any[]) : [];
  const lithNames = [...new Set(lithObjs.map((l) => String(l?.lith ?? '').trim()).filter(Boolean))];
  const lithTypes = [...new Set(lithObjs.map((l) => [l?.lith_type, l?.lith_class].filter(Boolean).join(' ')).filter(Boolean))];
  const lithology = lithNames.length ? lithNames.join(', ') : String(entry.lith ?? '').trim() || undefined;
  const rockClass = lithTypes.length ? lithTypes.join(', ') : undefined;

  const bInt = entry.b_int;
  const tInt = entry.t_int;
  const ageName =
    String(entry.age ?? '').trim() ||
    (bInt?.int_name && tInt?.int_name && bInt.int_name !== tInt.int_name ? `${bInt.int_name} – ${tInt.int_name}` : String(bInt?.int_name || tInt?.int_name || '').trim()) ||
    undefined;
  const bAge = Number(bInt?.b_age);
  const tAge = Number(tInt?.t_age);
  const ageMa =
    Number.isFinite(bAge) && Number.isFinite(tAge) && (bAge > 0 || tAge > 0)
      ? Math.abs(bAge - tAge) < 0.05
        ? `~${fmtMa(bAge)} Ma`
        : `${fmtMa(bAge)}–${fmtMa(tAge)} Ma`
      : undefined;

  const tectonic = String(entry.comments ?? '').trim() || undefined;
  const description = String(entry.descrip ?? '').trim() || undefined;
  const color = typeof entry.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(entry.color) ? entry.color : undefined;
  const ref = entry.ref;
  const sourceRef = ref?.ref_title ? `${ref.ref_title}${ref.ref_year ? ` (${ref.ref_year})` : ''}` : undefined;
  const links: { label: string; href: string }[] = [
    { label: 'Macrostrat map ↗', href: `https://macrostrat.org/map/loc/${lat.toFixed(4)}/${lng.toFixed(4)}` },
  ];
  const refUrl = safeHref(ref?.url);
  if (refUrl) links.push({ label: 'Source map ↗', href: refUrl });

  if (!name && !lithology && !description) return null;
  return {
    name: name || lithology || 'Geological unit',
    lithology: lithology && lithology !== name ? lithology : undefined,
    rockClass,
    age: ageName,
    ageMa,
    tectonic,
    color,
    description,
    source: 'Macrostrat (CC BY 4.0)',
    sourceRef,
    links,
  };
}

/** Pure parser for swisstopo `ch.swisstopo.geologie-geocover` MapServer/identify responses. */
export function parseGeoCoverResponse(json: any): GeologyInfo | null {
  const attrs = json?.results?.[0]?.attributes;
  if (!attrs) return null;
  const name = String(attrs.description_en || attrs.description_de || attrs.description_fr || attrs.description_it || attrs.label || '').trim();
  if (!name) return null;
  const lithology = String(attrs.litho_en || attrs.litho_de || attrs.litho_fr || attrs.kind || '').trim() || undefined;
  const age = String(attrs.chrono_en || attrs.chrono_de || attrs.chrono_fr || '').trim() || undefined;
  const tectonic = String(attrs.tecto_en || attrs.tecto_de || attrs.tecto_fr || '').trim() || undefined;
  const description = String(attrs.orig_description_en || attrs.orig_description_de || attrs.orig_description_fr || '').trim() || undefined;

  const links: { label: string; href: string }[] = [];
  const strati = safeHref(attrs.litstrat_link_de || attrs.litstrat_link_fr);
  if (strati) links.push({ label: 'Stratigraphy (strati.ch) ↗', href: strati });
  const atlas = safeHref(attrs.erl_num);
  if (atlas) links.push({ label: 'Atlas notes (PDF) ↗', href: atlas });

  return {
    name,
    lithology: lithology && lithology !== name ? lithology : undefined,
    age,
    tectonic,
    description: description && description !== name ? description : undefined,
    source: 'swisstopo GeoCover',
    links,
  };
}

/** Queries geology at `(lng, lat)` for whichever geology overlay is currently enabled. */
export async function geologyAt(
  lng: number,
  lat: number,
  active: { ch: boolean; global: boolean },
  zoom: number,
  signal?: AbortSignal,
): Promise<GeologyInfo | null> {
  if (!active.ch && !active.global) return null;
  const sig = signal ? AbortSignal.any([signal, AbortSignal.timeout(7000)]) : AbortSignal.timeout(7000);

  if (active.ch && lng >= 5.9 && lng <= 10.6 && lat >= 45.7 && lat <= 47.9) {
    try {
      const url = `https://api3.geo.admin.ch/rest/services/api/MapServer/identify?geometryType=esriGeometryPoint&geometry=${lng.toFixed(5)},${lat.toFixed(5)}&sr=4326&layers=all:ch.swisstopo.geologie-geocover&tolerance=0&returnGeometry=false&lang=en`;
      const res = await fetch(url, { signal: sig });
      if (res.ok) {
        const gc = parseGeoCoverResponse(await res.json());
        if (gc) return gc;
      }
    } catch {
      /* fall through to Macrostrat */
    }
  }

  if (active.global || active.ch) {
    try {
      const z = Math.max(4, Math.min(14, Math.round(zoom)));
      const url = `https://macrostrat.org/api/v2/mobile/map_query_v2?lng=${lng.toFixed(5)}&lat=${lat.toFixed(5)}&z=${z}`;
      const res = await fetch(url, { signal: sig });
      if (res.ok) return parseMacrostratResponse(await res.json(), lng, lat);
    } catch {
      /* ignore network errors */
    }
  }
  return null;
}

/** Renders rich, compact geology info HTML for the right-click Location dialogue. */
export function formatGeologyHtml(info: GeologyInfo): string {
  const swatch = info.color ? `<i class="context-geo-swatch" style="background:${escapeHtml(info.color)}"></i>` : '🪨 ';
  const ageText = [info.age, info.ageMa ? `(${info.ageMa})` : ''].filter(Boolean).join(' ');
  const rockText = [info.lithology, info.rockClass ? `· ${info.rockClass}` : ''].filter(Boolean).join(' ');

  const rows: [string, string][] = [];
  if (rockText) rows.push(['Rock', rockText]);
  if (ageText) rows.push(['Age', ageText]);
  if (info.tectonic) rows.push(['Unit', info.tectonic]);
  const tableHtml = rows.length
    ? `<table class="context-geo-table">${rows.map(([k, v]) => `<tr><td class="muted">${k}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>`
    : '';

  const hasDetails = Boolean(info.description || info.sourceRef || info.links.length);
  const details = hasDetails
    ? `<details class="context-avy-details"><summary>Formation details &amp; references</summary>` +
      (info.description ? `<p style="margin:4px 0">${escapeHtml(info.description)}</p>` : '') +
      (info.sourceRef ? `<div class="muted" style="font-size:11px;margin:3px 0">${escapeHtml(info.sourceRef)}</div>` : '') +
      (info.links.length
        ? `<div class="popup-links" style="margin-top:4px">${info.links.map((l) => `<a class="button" href="${escapeHtml(l.href)}" target="_blank" rel="noopener">${escapeHtml(l.label)}</a>`).join('')}</div>`
        : '') +
      `<div class="muted" style="font-size:11px;margin-top:3px">Source: ${escapeHtml(info.source)}</div></details>`
    : `<div class="muted" style="font-size:11px;margin-top:2px">Source: ${escapeHtml(info.source)}</div>`;

  return (
    `<div class="context-avy-head"><span class="muted">Geology</span></div>` +
    `<div class="context-geo-title">${swatch}<b>${escapeHtml(info.name)}</b></div>` +
    tableHtml +
    details
  );
}
