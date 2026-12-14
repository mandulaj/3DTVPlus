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
  it('keeps clear of the bottom sheet on a phone, not of a left panel', () => {
    const p = viewPadding(120, { width: 390, height: 844, phone: true, panelOpen: true, plannerHeight: 0, sheetHeight: 56 });
    expect(p.left).toBe(24);
    expect(p.bottom).toBe(56 + 120);
  });
  it('puts the planner above the sheet on a phone', () => {
    expect(viewPadding(0, { width: 390, height: 844, phone: true, panelOpen: false, plannerHeight: 200, sheetHeight: 56 }).bottom).toBe(56 + 270);
  });
  it('ignores the sheet height on a wide screen', () => {
    expect(viewPadding(120, { width: 1500, height: 900, phone: false, panelOpen: true, plannerHeight: 0, sheetHeight: 400 }).bottom).toBe(120);
  });
  it('never gives the whole screen to an open sheet', () => {
    const p = viewPadding(0, { width: 390, height: 844, phone: true, panelOpen: true, plannerHeight: 0, sheetHeight: 760 });
    expect(p.top + p.bottom).toBeLessThanOrEqual(Math.round((844 * 2) / 3));
  });
});
