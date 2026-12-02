import { describe, expect, it } from 'vitest';
import { formatGeologyHtml, geologyLegend, parseGeoCoverResponse, parseMacrostratResponse } from '../src/layers/geology';

describe('geology', () => {
  it('parses Macrostrat Yosemite granodiorite response with Ma age, rock class, suite & reference', () => {
    const info = parseMacrostratResponse(
      {
        success: {
          data: {
            mapData: [
              {
                name: 'Half Dome Granodiorite',
                age: 'Late Cretaceous',
                color: '#f28b82',
                descrip: 'Medium-grained biotite-hornblende granodiorite',
                comments: 'Tuolumne Intrusive Suite',
                liths: [{ lith: 'granodiorite', lith_type: 'plutonic', lith_class: 'igneous' }],
                b_int: { int_name: 'Late Cretaceous', b_age: 100.5, t_age: 66 },
                t_int: { int_name: 'Late Cretaceous', b_age: 100.5, t_age: 66 },
                ref: { ref_title: 'Geologic Map of Yosemite National Park', ref_year: '2003', url: 'https://pubs.usgs.gov/imap/i1874/' },
              },
            ],
          },
        },
      },
      -119.5383,
      37.7459,
    );
    expect(info).not.toBeNull();
    expect(info?.name).toBe('Half Dome Granodiorite');
    expect(info?.lithology).toBe('granodiorite');
    expect(info?.rockClass).toBe('plutonic igneous');
    expect(info?.age).toBe('Late Cretaceous');
    expect(info?.ageMa).toBe('101–66 Ma');
    expect(info?.tectonic).toBe('Tuolumne Intrusive Suite');
    expect(info?.links).toHaveLength(2);
    const html = formatGeologyHtml(info!);
    expect(html).toContain('101–66 Ma');
    expect(html).toContain('plutonic igneous');
    expect(html).toContain('Tuolumne Intrusive Suite');
  });

  it('parses swisstopo GeoCover response with lithology, age, tectonic unit, description & links', () => {
    const info = parseGeoCoverResponse({
      results: [
        {
          attributes: {
            description_de: 'Valpelline-Einheit',
            litho_de: 'Granulit: Biotit-Granat - Gneis: granulitisch',
            chrono_de: 'Paläogen - Proterozoikum',
            tecto_de: 'Salassikum',
            orig_description_de: 'Biotit, Silimanit, Granat und Cordierit führende metapelitische Gneise',
            litstrat_link_de: 'https://www.strati.ch/fr/stratigraphic/valpelline-gruppe',
            erl_num: 'https://data.geo.admin.ch/ch.swisstopo.geologie-geologischer_atlas/erlaeuterungen/GA25-ERL-107.pdf',
          },
        },
      ],
    });
    expect(info?.name).toBe('Valpelline-Einheit');
    expect(info?.lithology).toContain('Granulit');
    expect(info?.age).toBe('Paläogen - Proterozoikum');
    expect(info?.tectonic).toBe('Salassikum');
    expect(info?.links).toHaveLength(2);
    const html = formatGeologyHtml(info!);
    expect(html).toContain('Valpelline-Einheit');
    expect(html).toContain('Paläogen - Proterozoikum');
    expect(html).toContain('Salassikum');
    expect(html).toContain('strati.ch');
    expect(html).toContain('GA25-ERL-107.pdf');
  });

  it('returns legends for CH and Global geology overlays', () => {
    expect(geologyLegend('ch').entries.length).toBeGreaterThan(5);
    expect(geologyLegend('global').title).toContain('Macrostrat');
  });
});
