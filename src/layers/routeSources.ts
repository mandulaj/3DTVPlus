// The stored route collections the viewer knows (see storedRoutes.ts): where their files are
// and how a route of each is described.
import { gradeRank, SCALES } from './routeFilter';
import { REGION, type BBox } from './regions';
import type { RouteSpec } from './storedRoutes';

const ACTIVITY_NAMES: Record<string, string> = {
  skitouring: 'Ski tour',
  snowshoeing: 'Snowshoe tour',
  hiking: 'Hike',
  mountain_climbing: 'Mountaineering',
  rock_climbing: 'Rock climbing',
  ice_climbing: 'Ice climbing',
};

function c2cSpec(id: string, activity: string, name: string, colour: string, topic: 'ski' | 'hiking', optional = false): RouteSpec {
  return {
    about: `${name} described by the Camptocamp community: an independent Alps-wide collection, with dots for routes that have no drawn line.`,
    id,
    name,
    colour,
    topic,
    bounds: REGION.ALPS,
    themes: topic === 'ski' ? ['ski'] : ['mountaineering'],
    keywords: topic === 'ski' ? 'ski touring snowshoe camptocamp route alps winter' : 'mountaineering climbing hiking rock ice camptocamp route alps',
    optional,
    cellPath: `./data/camptocamp/${activity}`,
    indexPath: './data/camptocamp/index.json',
    readIndex: (json) => {
      const entry = json.activities?.[activity];
      return entry ? { fetched: entry.fetched, cells: entry.cells, size: json.cell } : { fetched: '', cells: [], size: json.cell ?? 0.5 };
    },
    coverage: 'Alps (Camptocamp)',
    attribution: 'Routes © <a href="https://www.camptocamp.org" target="_blank">Camptocamp</a> contributors, CC BY-SA',
    credit: 'Camptocamp: © contributors, CC BY-SA',
    chip: (p) => ACTIVITY_NAMES[p.activity] ?? 'Route',
    title: (p) => String(p.title ?? ''),
    facts: (p) => [p.rating && `grade ${p.rating}`, p.ski && `ski ${p.ski}`, p.up && `↑ ${p.up} m`, p.top && `top ${p.top} m`, p.aspects && `faces ${String(p.aspects).replace(/,/g, ', ')}`],
    links: (p) => [
      { label: 'Open on Camptocamp', href: `https://www.camptocamp.org/routes/${Number(p.id)}` },
      { label: 'authors', href: String(p.credit ?? ''), muted: true },
    ],
    scale: 'french',
    rank: (p) => gradeRank('french', p.rating),
    up: (p) => (p.up ? Number(p.up) : null),
    top: (p) => (p.top ? Number(p.top) : null),
    recorded: true,
  };
}

/**
 * Skitourenguru's route network numbers difficulty in thirds of the SAC ski scale:
 * 1 = L, 3 = WS-, 4 = WS, 5 = WS+, 6 = ZS-, 7 = ZS … (checked against the SAC portal's grades).
 */
export function networkGrade(value: unknown): { rank: number; label: string } | null {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return null;
  const rank = (n - 1) / 3;
  const base = Math.round(rank);
  const name = SCALES.alpine[Math.min(base, SCALES.alpine.length - 1)];
  const step = Math.round((rank - base) * 3);
  return { rank, label: `${name}${step > 0 ? '+' : step < 0 ? '-' : ''}` };
}

const SAC_PORTAL = 'https://www.sac-cas.ch/en/huts-and-tours/sac-route-portal';

function network(id: string, name: string, colour: string, folder: string, coverage: string, bounds: BBox, attribution: string, credit: string, about: string): RouteSpec {
  return {
    about,
    id,
    name,
    colour,
    topic: 'ski',
    bounds,
    themes: ['ski'],
    keywords: `ski touring backcountry route winter ${coverage.toLowerCase()}`,
    cellPath: `./data/routes/${folder}`,
    indexPath: `./data/routes/${folder}/index.json`,
    readIndex: (json) => ({ fetched: json.fetched, cells: json.cells, size: json.cell }),
    coverage,
    attribution,
    credit,
    chip: () => 'Ski tour',
    title: (p) => (p.start && p.stop ? `${p.stop}, from ${p.start}` : String(p.name ?? p.stop ?? p.start ?? 'Ski route')),
    facts: (p) => [networkGrade(p.grade) && `grade ${networkGrade(p.grade)!.label}`, p.name && p.start && p.stop && p.name !== `${p.stop}, von ${p.start}` ? String(p.name) : ''],
    // Swiss routes carry the SAC portal's ids: the destination's and the route's.
    links: (p) => (p.sacid && p.sactid ? [{ label: 'Open in SAC route portal', href: `${SAC_PORTAL}/${Number(p.sactid)}/ski_tour/${Number(p.sacid)}` }] : []),
    scale: 'alpine',
    rank: (p) => networkGrade(p.grade)?.rank ?? null,
    up: () => undefined,
    recorded: false,
  };
}

const snowshoe: RouteSpec = {
  about: 'The official swisstopo/SAC snowshoe routes as open data. Filterable and planner-snappable (replaces the static swisstopo map picture).',
  id: 'ch-snowshoe',
  backupFor: 'snowshoe_tour',
  name: 'Snowshoe routes Switzerland (open data)',
  colour: '#0891b2',
  topic: 'ski',
  bounds: REGION.CH,
  themes: ['ski'],
  keywords: 'snowshoe winter ski route switzerland swisstopo sac',
  cellPath: './data/routes/ch-snowshoe',
  indexPath: './data/routes/ch-snowshoe/index.json',
  readIndex: (json) => ({ fetched: json.fetched, cells: json.cells, size: json.cell }),
  coverage: 'Switzerland',
  attribution: 'Snowshoe routes © <a href="https://www.swisstopo.admin.ch" target="_blank">swisstopo</a> / SAC',
  credit: 'Snowshoe routes: © swisstopo / SAC (open data)',
  chip: () => 'Snowshoe tour',
  title: (p) => [p.target, p.top && `${p.top} m`].filter(Boolean).join(', ') || String(p.name ?? 'Snowshoe route'),
  facts: (p) => [p.grade && `grade ${p.grade}`, p.up && `↑ ${p.up} m`, p.down && `↓ ${p.down} m`, p.time && `ascent ${p.time}`, p.name],
  links: (p) => (/^https:\/\/www\.sac-cas\.ch\//.test(String(p.url)) ? [{ label: 'Open in SAC route portal', href: String(p.url) }] : []),
  scale: 'snowshoe',
  rank: (p) => gradeRank('snowshoe', p.grade),
  up: (p) => (p.up ? Number(p.up) : null),
  top: (p) => (p.top ? Number(p.top) : null),
  recorded: false,
};

export const ROUTE_SOURCES: RouteSpec[] = [
  { ...network('stg-ch', 'Ski routes Switzerland (open data)', '#0ea5e9', 'stg-ch', 'Switzerland and Liechtenstein', REGION.CH, 'Ski routes © <a href="https://www.swisstopo.admin.ch" target="_blank">swisstopo</a> / SAC, via <a href="https://github.com/skitourenguru/Routes" target="_blank">Skitourenguru</a>', 'Ski routes: © swisstopo / SAC (open data), via the Skitourenguru route network', 'The official swisstopo/SAC ski routes as open data (filterable and planner-snappable; replaces the static swisstopo map picture).'), backupFor: 'ski_tour' },
  snowshoe,
  c2cSpec('c2c', 'skitouring', 'Camptocamp ski tours', '#ea580c', 'ski', false),
  c2cSpec('c2c-snowshoe', 'snowshoeing', 'Camptocamp snowshoe', '#f59e0b', 'ski', true),
  c2cSpec('c2c-mountain', 'mountain_climbing', 'Camptocamp mountaineering', '#7c3aed', 'hiking', true),
  c2cSpec('c2c-rock', 'rock_climbing', 'Camptocamp rock climbing', '#e11d48', 'hiking', true),
  c2cSpec('c2c-ice', 'ice_climbing', 'Camptocamp ice climbing', '#0284c7', 'hiking', true),
  network('stg-at', 'Ski routes Austria, Bavaria, South Tyrol', '#0d9488', 'stg-at', 'Austria, Bavaria and South Tyrol', REGION.AT_BY_BZ, '© ÖAV, DAV, AVS – Ski Touring Routes for Austria, Germany and South Tyrol, <a href="https://creativecommons.org/licenses/by-nd/4.0/" target="_blank">CC BY-ND 4.0</a>', '© ÖAV, DAV, AVS – Ski Touring Routes for Austria, Germany and South Tyrol, CC BY-ND 4.0', 'Ski routes of the alpine clubs, from Skitourenguru\'s route network.'),
  network('stg-fr', 'Ski routes French Alps, Pyrenees', '#db2777', 'stg-fr', 'French Alps and Pyrenees', REGION.FR_ALPS_PYR, 'Ski routes: <a href="https://www.petzl.com" target="_blank">Petzl Foundation</a> with <a href="https://www.skitourenguru.com" target="_blank">Skitourenguru GmbH</a>, <a href="https://creativecommons.org/licenses/by-nd/4.0/" target="_blank">CC BY-ND 4.0</a>', 'Ski routes created and maintained by the Petzl Foundation in cooperation with Skitourenguru GmbH, CC BY-ND 4.0', 'Ski routes from Skitourenguru\'s route network (their smoothed lines).'),
];
