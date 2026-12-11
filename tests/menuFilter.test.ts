import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/layers/catalog';
import { REGION, intersectsViewport, matchesQuery, matchesThemes, type MenuTheme } from '../src/layers/regions';
import { ROUTE_SOURCES } from '../src/layers/routeSources';
import panelSource from '../src/ui/panel.ts?raw';

const ZERMATT = { west: 7.5, south: 45.9, east: 8.0, north: 46.2 };
const YOSEMITE = { west: -119.8, south: 37.6, east: -119.3, north: 37.9 };
const TROMSO = { west: 18.5, south: 69.4, east: 19.4, north: 69.8 };

describe('intersectsViewport', () => {
  it('always matches global layers (undefined coverage)', () => {
    expect(intersectsViewport(undefined, ZERMATT)).toBe(true);
    expect(intersectsViewport(undefined, YOSEMITE)).toBe(true);
    expect(intersectsViewport(undefined, null)).toBe(true);
  });

  it('shows Swiss layers in Zermatt and hides US, Norway, Japan, NZ, and Austria layers', () => {
    expect(intersectsViewport(REGION.CH, ZERMATT)).toBe(true);
    expect(intersectsViewport(REGION.ALPS, ZERMATT)).toBe(true);
    expect(intersectsViewport(REGION.EU, ZERMATT)).toBe(true);
    expect(intersectsViewport(REGION.US, ZERMATT)).toBe(false);
    expect(intersectsViewport(REGION.NO, ZERMATT)).toBe(false);
    expect(intersectsViewport(REGION.JP, ZERMATT)).toBe(false);
    expect(intersectsViewport(REGION.NZ, ZERMATT)).toBe(false);
    expect(intersectsViewport(REGION.AT, ZERMATT)).toBe(false);
  });

  it('shows US layers in Yosemite and hides Swiss/European layers', () => {
    expect(intersectsViewport(REGION.US, YOSEMITE)).toBe(true);
    expect(intersectsViewport(REGION.CH, YOSEMITE)).toBe(false);
    expect(intersectsViewport(REGION.ALPS, YOSEMITE)).toBe(false);
    expect(intersectsViewport(REGION.EU, YOSEMITE)).toBe(false);
  });

  it('shows Norway & Europe layers in Tromso and hides Swiss/US layers', () => {
    expect(intersectsViewport(REGION.NO, TROMSO)).toBe(true);
    expect(intersectsViewport(REGION.EU, TROMSO)).toBe(true);
    expect(intersectsViewport(REGION.CH, TROMSO)).toBe(false);
    expect(intersectsViewport(REGION.US, TROMSO)).toBe(false);
  });
});

describe('matchesThemes', () => {
  it('shows everything when no theme pills are active', () => {
    const empty = new Set<MenuTheme>();
    expect(matchesThemes(['ski'], empty)).toBe(true);
    expect(matchesThemes(['geology'], empty)).toBe(true);
    expect(matchesThemes(undefined, empty)).toBe(true);
  });

  it('matches union of selected themes and hides non-matching items', () => {
    const active = new Set<MenuTheme>(['ski', 'hiking']);
    expect(matchesThemes(['ski'], active)).toBe(true);
    expect(matchesThemes(['hiking'], active)).toBe(true);
    expect(matchesThemes(['mountaineering'], active)).toBe(false);
    expect(matchesThemes(['cycling'], active)).toBe(false);
    expect(matchesThemes(['paragliding'], active)).toBe(false);
    expect(matchesThemes(['geology'], active)).toBe(false);
    expect(matchesThemes(undefined, active)).toBe(false);
  });
});

describe('matchesQuery & catalog thematic tags', () => {
  it('matches multi-word queries case-insensitively', () => {
    expect(matchesQuery('ski slope', 'Slope > 30° ski avalanche steepness')).toBe(true);
    expect(matchesQuery('granite', 'Geology Macrostrat rock granite basalt')).toBe(true);
    expect(matchesQuery('ski geology', 'Geology Macrostrat rock granite')).toBe(false);
  });

  it('matches thematic synonyms via item themes (e.g. "ski" / "skiing" / "skitour" match ski-themed items like gipfelbuch)', () => {
    expect(matchesQuery('ski', 'Condition reports (gipfelbuch.ch)', ['ski', 'hiking', 'mountaineering'])).toBe(true);
    expect(matchesQuery('skiing', 'Condition reports (gipfelbuch.ch)', ['ski', 'hiking', 'mountaineering'])).toBe(true);
    expect(matchesQuery('skitour', 'Condition reports (gipfelbuch.ch)', ['ski', 'hiking', 'mountaineering'])).toBe(true);
    expect(matchesQuery('ski report', 'Condition reports (gipfelbuch.ch)', ['ski', 'hiking', 'mountaineering'])).toBe(true);
    expect(matchesQuery('cycling', 'Condition reports (gipfelbuch.ch)', ['ski', 'hiking', 'mountaineering'])).toBe(false);
    expect(matchesQuery('rock', 'Geology (GeoCover CH)', ['geology'])).toBe(true);
  });

  it('finds thematic ski, avalanche, and route layers when searching "ski"', () => {
    const overlayHits = CATALOG.filter(
      (l) => l.role === 'overlay' && matchesQuery('ski', `${l.name} ${l.group} ${l.keywords ?? ''}`),
    ).map((l) => l.id);
    expect(overlayHits).toContain('ch-skitouren');
    expect(overlayHits).toContain('ch-slope30');
    expect(overlayHits).toContain('topo-slope');
    expect(overlayHits).toContain('osm-pistes');
    expect(overlayHits).not.toContain('ch-veloland');
    expect(overlayHits).not.toContain('ch-geology');
  });

  it('finds both Swiss and World/US geology when searching "rock" or "granite"', () => {
    const rockHits = CATALOG.filter(
      (l) => l.role === 'overlay' && matchesQuery('granite', `${l.name} ${l.group} ${l.keywords ?? ''}`),
    ).map((l) => l.id);
    expect(rockHits).toContain('ch-geology');
    expect(rockHits).toContain('global-geology');
  });

  it('filters regional route sources cleanly in Zermatt vs Yosemite', () => {
    const chRoutes = ROUTE_SOURCES.filter((r) => intersectsViewport(r.bounds, ZERMATT)).map((r) => r.id);
    expect(chRoutes).toContain('stg-ch');
    expect(chRoutes).toContain('ch-snowshoe');
    expect(chRoutes).toContain('c2c');
    expect(chRoutes).not.toContain('stg-at');

    const usRoutes = ROUTE_SOURCES.filter((r) => intersectsViewport(r.bounds, YOSEMITE));
    expect(usRoutes).toHaveLength(0);
  });
});

describe('menu search after shortening row labels', () => {
  // Row labels keep only the noun; sources and regions moved into the ⓘ. The search text of each row
  // (registered in the panel) must still carry those words, so searching for a source finds its row.
  const searchTexts = [...panelSource.matchAll(/searchText:\s*(?:'([^']*)'|`([^`]*)`)/g)].map((m) => m[1] ?? m[2]);

  it.each(['rainviewer', 'refuges', 'gipfelbuch', 'skitour.fr', 'camptocamp', 'postauto', 'sbb', 'aineva', 'regobs', 'avcan', 'new zealand', 'windy', 'steep lines'])('"%s" still finds a row', (word) => {
    expect(searchTexts.some((text) => matchesQuery(word, text))).toBe(true);
  });
});
