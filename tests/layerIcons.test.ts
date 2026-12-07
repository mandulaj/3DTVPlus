import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/layers/catalog';
import { baseIconKey, baseOptionGlyph, LAYER_ICON_SVG, layerIconEl, overlayIconKey } from '../src/ui/layerIcons';

describe('layerIcons unified SVG system', () => {
  it('resolves every catalog base map and overlay to valid SVG markup', () => {
    for (const def of CATALOG) {
      const key = def.role === 'base' ? baseIconKey(def.id) : overlayIconKey(def.id);
      const svg = LAYER_ICON_SVG[key];
      expect(svg, `missing SVG for ${def.id} (${key})`).toBeTruthy();
      expect(svg).toContain('<svg');
      expect(svg).toContain('</svg>');
      if (def.role === 'base') {
        expect(baseOptionGlyph(def.id).length).toBeGreaterThan(0);
      }
    }
    expect(baseIconKey(null)).toBe('baseRelief');
    expect(baseOptionGlyph(null)).toBe('⛰');
  });

  it('renders an <i> element (preserving .row > span:first-of-type flex) with aria-hidden', () => {
    const el = layerIconEl('slope', 'Slope angle');
    expect(el.tagName).toBe('I');
    expect(el.className).toBe('layer-icon');
    expect(el.getAttribute('aria-hidden')).toBe('true');
    expect(el.querySelector('svg')).not.toBeNull();
  });
});
