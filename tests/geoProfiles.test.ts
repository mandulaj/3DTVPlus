import { describe, expect, it } from 'vitest';
import { describeProfile, profileFacts, profileTitle } from '../src/layers/geoProfiles';

describe('geological cross-sections', () => {
  const attributes = { ga25_name: 'Elm (LK 1174)', plate_no: 'I', section_no: '3', section_type_en: 'Geological', scale: '1:25000', vert_exag: 1, author: 'B. den Brok', ga25_edition: 2021, link_original: 'https://api3.geo.admin.ch/featureattachments/x/profile/GA25_173_Plate_I_Section_3.pdf', swissgeol_link_en: 'https://viewer.swissgeol.ch/?lang=en' };
  it('names a section and lists its facts', () => {
    const profile = describeProfile('GA25_173_Plate_I_Section_3', attributes);
    expect(profileTitle(profile)).toBe('Elm (LK 1174), section 3 (plate I)');
    expect(profileFacts(profile)).toBe('Geological · 1:25000 · B. den Brok · 2021');
    expect(profileFacts(describeProfile('x', { ...attributes, vert_exag: 2.5 }))).toContain('heights ×2.5');
  });
  it('keeps only swisstopo addresses for the plate and the viewer', () => {
    expect(describeProfile('x', attributes).pdf).toMatch(/^https:\/\/api3\.geo\.admin\.ch\//);
    expect(describeProfile('x', { ...attributes, link_original: 'https://evil.example/geo.admin.ch/a.pdf' }).pdf).toBeNull();
    expect(describeProfile('x', { ...attributes, link_original: 'javascript:alert(1)', swissgeol_link_en: 'http://viewer.swissgeol.ch/' }).viewer).toBeNull();
  });
});
