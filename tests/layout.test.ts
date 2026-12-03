import { describe, expect, it } from 'vitest';
import { viewPadding } from '../src/ui/layout';

describe('viewPadding', () => {
  it('leaves room for the open panel on a desktop', () => {
    const p = viewPadding(120, { width: 1500, height: 900, panelOpen: true, plannerHeight: 0 });
    expect(p.left).toBe(340);
    expect(p.bottom).toBe(120);
  });
  it('clears the planner when it is open', () => {
    expect(viewPadding(120, { width: 1500, height: 900, panelOpen: false, plannerHeight: 260 }).bottom).toBe(330);
  });
  it('never asks for more than a phone screen has', () => {
    const p = viewPadding(300, { width: 375, height: 667, panelOpen: true, plannerHeight: 320 });
    expect(p.left + p.right).toBeLessThanOrEqual(250);
    expect(p.top + p.bottom).toBeLessThanOrEqual(445);
    expect(p.left).toBeLessThan(60);
  });
});
