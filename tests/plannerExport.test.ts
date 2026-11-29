import { describe, expect, it } from 'vitest';
import { angleColour, buildGpx, gradeColour } from '../src/plannerExport';

describe('plannerExport', () => {
  it('maps slope gradient and terrain steepness to expected colours', () => {
    expect(gradeColour(-0.3)).toBe('#123a85');
    expect(gradeColour(0)).toBe('#3fbf5a');
    expect(gradeColour(0.35)).toBe('#8e0f1f');
    expect(angleColour(25)).toBe('#cdd5dc');
    expect(angleColour(37)).toBe('#ff9800');
    expect(angleColour(48)).toBe('#9c27b0');
  });

  it('builds valid XML-escaped GPX with terrain or recorded elevations & timestamps', () => {
    const gpx = buildGpx('A & B <Tour>', [[7.5, 46.5], [7.6, 46.6]], { terrain: [1200.4, 1500.6] });
    expect(gpx).toContain('<name>A &amp; B &lt;Tour&gt;</name>');
    expect(gpx).toContain('<trkpt lat="46.500000" lon="7.500000"><ele>1200.4</ele></trkpt>');
    const rec = buildGpx('Rec', [[7.5, 46.5]], { recordedEle: [2000], recordedTime: [Date.UTC(2026, 0, 1, 10, 0, 0)] });
    expect(rec).toContain('<ele>2000.0</ele><time>2026-01-01T10:00:00.000Z</time>');
  });
});
