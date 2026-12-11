// Small network helpers shared by every fetch in the app.

/**
 * A signal that aborts when `signal` aborts or after `ms`, whichever comes first.
 * Uses AbortSignal.any/timeout where available; falls back to a manual controller
 * (Safari before 17.4 has no AbortSignal.any).
 */
export function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const S = AbortSignal as typeof AbortSignal & { any?: (signals: AbortSignal[]) => AbortSignal; timeout?: (ms: number) => AbortSignal };
  if (typeof S.timeout === 'function') {
    const timer = S.timeout(ms);
    if (!signal) return timer;
    if (typeof S.any === 'function') return S.any([signal, timer]);
  }
  const ctrl = new AbortController();
  if (signal?.aborted) {
    ctrl.abort(signal.reason);
    return ctrl.signal;
  }
  const id = setTimeout(() => ctrl.abort(new DOMException('The operation timed out.', 'TimeoutError')), ms);
  const onAbort = (): void => {
    clearTimeout(id);
    ctrl.abort(signal?.reason);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  ctrl.signal.addEventListener('abort', () => {
    clearTimeout(id);
    signal?.removeEventListener('abort', onAbort);
  }, { once: true });
  return ctrl.signal;
}

/** Thrown by openMeteoFetch while Open-Meteo is rate-limiting us. */
export class RateLimitedError extends Error {
  constructor(readonly retryAt: number) {
    super('Open-Meteo rate limit');
    this.name = 'RateLimitedError';
  }
  /** Seconds left until requests are allowed again. */
  get waitSeconds(): number {
    return Math.max(1, Math.ceil((this.retryAt - Date.now()) / 1000));
  }
}

let meteoBlockedUntil = 0;

/** When Open-Meteo requests are allowed again (ms epoch; 0 or past = now). */
export function openMeteoRetryAt(): number {
  return meteoBlockedUntil;
}

/**
 * fetch() for Open-Meteo with one shared 429 cooldown: after a 429 every caller fails fast
 * with RateLimitedError for Retry-After (or 60 s) instead of hammering the API.
 */
export async function openMeteoFetch(url: string, init?: RequestInit): Promise<Response> {
  if (Date.now() < meteoBlockedUntil) throw new RateLimitedError(meteoBlockedUntil);
  const res = await fetch(url, init);
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after'));
    meteoBlockedUntil = Date.now() + (Number.isFinite(after) && after > 0 ? after : 60) * 1000;
    throw new RateLimitedError(meteoBlockedUntil);
  }
  return res;
}

/** Test hook. */
export function resetOpenMeteoCooldown(): void {
  meteoBlockedUntil = 0;
}
