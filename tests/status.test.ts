import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '../src/ui/dom';
import { status } from '../src/ui/status';

describe('status line', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows hints at once and work only when it takes a while', () => {
    status.hint('huts', 'Zoom in to see huts.');
    status.busy('snow', 'Loading snow map…');
    expect(status.lines()).toEqual(['Zoom in to see huts.']);
    vi.advanceTimersByTime(500);
    expect(status.lines()).toEqual(['Zoom in to see huts.', 'Loading snow map…']);
    status.busy('snow', null);
    status.hint('huts', null);
    expect(status.lines()).toEqual([]);
  });

  it('never shows work that finished quickly', () => {
    status.busy('path', 'Looking for a path…');
    vi.advanceTimersByTime(100);
    status.busy('path', null);
    vi.advanceTimersByTime(1000);
    expect(status.lines()).toEqual([]);
  });

  it('shows at most three lines, work in progress first', () => {
    status.hint('a', 'Zoom in to see huts');
    status.hint('b', 'No webcams here');
    status.hint('c', 'Zoom in to see airspace');
    status.busy('d', 'Loading…');
    vi.advanceTimersByTime(500);
    expect(document.getElementById('status')?.children.length).toBe(3);
    expect(document.getElementById('status')?.firstElementChild?.textContent).toBe('Loading…');
    for (const key of ['a', 'b', 'c']) status.hint(key, null);
    status.busy('d', null);
  });
});

describe('toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="toast"></div>';
  });
  afterEach(() => vi.useRealTimers());
  const shown = () => [...document.querySelectorAll('.toast-item span')].map((item) => item.textContent);

  it('stacks messages, keeps three, and does not repeat one within a minute', () => {
    toast('Weather could not be loaded');
    toast('Weather could not be loaded');
    expect(shown()).toEqual(['Weather could not be loaded']);
    toast('b');
    toast('c');
    toast('d');
    expect(shown()).toEqual(['b', 'c', 'd']);
    vi.advanceTimersByTime(6000);
    expect(shown()).toEqual([]);
    vi.advanceTimersByTime(60000);
    toast('Weather could not be loaded');
    expect(shown()).toEqual(['Weather could not be loaded']);
  });

  it('is dismissed by a click and can carry an action', () => {
    let undone = 0;
    toast('Track removed', 'info', { label: 'Undo', run: () => undone++ });
    toast('Track removed', 'info', { label: 'Undo', run: () => undone++ }); // with an action it is never swallowed
    expect(shown().length).toBe(2);
    document.querySelector<HTMLButtonElement>('.toast-item button')!.click();
    expect(undone).toBe(1);
    document.querySelector<HTMLElement>('.toast-item')!.click();
    expect(shown()).toEqual([]);
  });
});
