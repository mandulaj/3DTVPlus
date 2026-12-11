import { afterEach, describe, expect, it, vi } from 'vitest';
import { openMeteoFetch, RateLimitedError, resetOpenMeteoCooldown, withTimeout } from '../src/net';

type Statics = { any?: unknown; timeout?: unknown };
const statics = AbortSignal as unknown as Statics;
const saved = { any: statics.any, timeout: statics.timeout };

afterEach(() => {
  statics.any = saved.any;
  statics.timeout = saved.timeout;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetOpenMeteoCooldown();
});

describe('withTimeout', () => {
  it('aborts with the caller signal (native path)', () => {
    const ctrl = new AbortController();
    const signal = withTimeout(ctrl.signal, 10000);
    expect(signal.aborted).toBe(false);
    ctrl.abort();
    expect(signal.aborted).toBe(true);
  });

  describe('without AbortSignal.any / timeout', () => {
    it('aborts when the caller aborts', () => {
      statics.any = undefined;
      statics.timeout = undefined;
      const ctrl = new AbortController();
      const signal = withTimeout(ctrl.signal, 10000);
      expect(signal.aborted).toBe(false);
      ctrl.abort('stop');
      expect(signal.aborted).toBe(true);
      expect(signal.reason).toBe('stop');
    });

    it('aborts after the timeout, with or without a caller signal', () => {
      statics.any = undefined;
      statics.timeout = undefined;
      vi.useFakeTimers();
      const a = withTimeout(new AbortController().signal, 500);
      const b = withTimeout(undefined, 500);
      vi.advanceTimersByTime(499);
      expect(a.aborted || b.aborted).toBe(false);
      vi.advanceTimersByTime(1);
      expect(a.aborted && b.aborted).toBe(true);
      expect((a.reason as DOMException).name).toBe('TimeoutError');
    });

    it('is aborted at once for an already aborted signal', () => {
      statics.any = undefined;
      const ctrl = new AbortController();
      ctrl.abort();
      expect(withTimeout(ctrl.signal, 1000).aborted).toBe(true);
    });
  });
});

describe('openMeteoFetch', () => {
  it('blocks every caller for Retry-After after a 429', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '30' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(openMeteoFetch('https://api.open-meteo.com/a')).rejects.toBeInstanceOf(RateLimitedError);
    const second = openMeteoFetch('https://api.open-meteo.com/b');
    await expect(second).rejects.toBeInstanceOf(RateLimitedError);
    await second.catch((err: RateLimitedError) => expect(err.waitSeconds).toBeGreaterThan(25));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('passes ordinary responses through', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
    expect((await openMeteoFetch('https://api.open-meteo.com/c')).ok).toBe(true);
  });
});
