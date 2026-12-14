import { beforeAll, describe, expect, it, vi } from 'vitest';

let host: typeof import('../src/ui/sheetHost');

beforeAll(async () => {
  // A phone: every width query matches.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('max-width'), addEventListener: () => {} }));
  host = await import('../src/ui/sheetHost');
});

describe('sheetHost on a phone', () => {
  it('shows one card at a time; the planner is hidden, not closed, and comes back', () => {
    const closed: string[] = [];
    const cover = vi.fn();
    const card = (id: string) => ({ close: () => { closed.push(id); host.sheetClosed(id); } });
    host.registerSheet('weather', card('weather'));
    host.registerSheet('section', card('section'));
    host.registerSheet('planner', { close: () => host.sheetClosed('planner'), cover });

    host.sheetOpened('planner');
    host.sheetOpened('weather');
    expect(cover).toHaveBeenLastCalledWith(true);
    host.sheetOpened('section');
    expect(closed).toEqual(['weather']);
    expect(host.openSheets()).toEqual(['planner', 'section']);

    host.sheetClosed('section');
    expect(cover).toHaveBeenLastCalledWith(false);
    expect(host.openSheets()).toEqual(['planner']);
    host.sheetClosed('planner');
    expect(host.openSheets()).toEqual([]);
  });
});
