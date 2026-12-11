import { describe, expect, it } from 'vitest';
import { bulletinEdition } from '../src/layers/slf';

describe('bulletinEdition', () => {
  // Winter: Zurich is UTC+1, so 08:00 local = 07:00Z and 17:00 local = 16:00Z (plus 5 min grace).
  const at = (iso: string) => bulletinEdition(Date.parse(iso));

  it('changes at the 08:00 and 17:00 Swiss publications', () => {
    expect(at('2026-01-15T07:04:00Z')).toBe(at('2026-01-14T20:00:00Z'));
    expect(at('2026-01-15T07:06:00Z')).toBe(at('2026-01-15T07:04:00Z') + 1);
    expect(at('2026-01-15T16:04:00Z')).toBe(at('2026-01-15T07:06:00Z'));
    expect(at('2026-01-15T16:06:00Z')).toBe(at('2026-01-15T16:04:00Z') + 1);
    expect(at('2026-01-15T23:30:00Z')).toBe(at('2026-01-15T16:06:00Z'));
  });

  it('follows summer time', () => {
    // UTC+2: 08:00 local = 06:00Z.
    expect(at('2026-07-15T06:06:00Z')).toBe(at('2026-07-15T06:04:00Z') + 1);
  });
});
