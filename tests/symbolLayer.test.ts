import { describe, expect, it, vi } from 'vitest';
import { interaction } from '../src/interaction';
import { SymbolPointLayer } from '../src/layers/symbolLayer';

function createMockMap() {
  const sources = new Map<string, { data: any; setData: ReturnType<typeof vi.fn> }>();
  const layers = new Map<string, { spec: any; visibility: string }>();
  const handlers = new Map<string, ((ev: any) => void)[]>();
  const canvas = { style: { cursor: '' } };

  const map: any = {
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: any) => {
      const entry = {
        data: spec.data,
        setData: vi.fn((d: any) => {
          entry.data = d;
        }),
      };
      sources.set(id, entry);
    },
    getLayer: (id: string) => layers.get(id),
    addLayer: (spec: any) => {
      layers.set(spec.id, { spec, visibility: 'visible' });
    },
    setLayoutProperty: (id: string, prop: string, val: string) => {
      const layer = layers.get(id);
      if (layer && prop === 'visibility') layer.visibility = val;
    },
    on: (event: string, layerId: string, fn: (ev: any) => void) => {
      const key = `${event}:${layerId}`;
      handlers.set(key, [...(handlers.get(key) ?? []), fn]);
    },
    getCanvas: () => canvas,
    emit: (event: string, layerId: string, payload: any = {}) => {
      for (const fn of handlers.get(`${event}:${layerId}`) ?? []) fn(payload);
    },
  };
  return { map, sources, layers, canvas };
}

describe('SymbolPointLayer', () => {
  it('lazily mounts source and symbol layer, updates features, and handles clicks', async () => {
    const { map, sources, layers } = createMockMap();
    const clicked: string[] = [];
    const layer = new SymbolPointLayer<{ label: string }>(map, {
      id: 'test-symbols',
      onClick: (item) => clicked.push(item.label),
    });

    // Empty initial clear does not mount
    layer.clear();
    expect(layers.size).toBe(0);

    // Adding items mounts source & layer
    layer.setItems([
      { id: 'a', at: [7.5, 46.5], icon: 'pin:a', sortKey: 1, data: { label: 'Summit A' } },
      { id: 'b', at: [7.6, 46.6], icon: 'pin:b', sortKey: 2, data: { label: 'Summit B' } },
    ]);
    expect(layers.get('test-symbols')?.visibility).toBe('visible');
    expect(sources.get('test-symbols')?.data.features).toHaveLength(2);

    // Click dispatches matching item data
    interaction.setMode('explore');
    map.emit('click', 'test-symbols', { features: [{ properties: { id: 'b' } }] });
    await new Promise<void>((done) => queueMicrotask(done)); // clicks are answered once every layer has had its say
    expect(clicked).toEqual(['Summit B']);

    // Click is suppressed while drawing
    interaction.setMode('draw-route');
    map.emit('click', 'test-symbols', { features: [{ properties: { id: 'a' } }] });
    await new Promise<void>((done) => queueMicrotask(done));
    expect(clicked).toEqual(['Summit B']);
    interaction.setMode('explore');

    // Clear hides layer and empties features
    layer.clear();
    expect(layers.get('test-symbols')?.visibility).toBe('none');
    expect(sources.get('test-symbols')?.data.features).toHaveLength(0);
  });
});
