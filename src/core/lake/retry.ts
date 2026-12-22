// Retries with backoff, Retry-After, and overall deadlines, shared by the
// lake lookup (Nominatim, Photon) and the weather (Open-Meteo).

/** The outside services Nilas asks. */
export type Service = 'nominatim' | 'photon' | 'overpass' | 'open-meteo';

/** The service behind a URL, from its host. */
export function serviceOf(url: string): Service | undefined {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return undefined;
  }
  if (host.includes('nominatim')) return 'nominatim';
  if (host.includes('photon')) return 'photon';
  if (host.includes('open-meteo')) return 'open-meteo';
  if (host.includes('overpass') || url.includes('/overpass/')) return 'overpass';
  return undefined;
}

/**
 * How failed requests are retried. At most `retries` more attempts, after
 * `baseMs`, then 2 x `baseMs`, never more than `maxMs`. A Retry-After from the
 * server replaces the backoff; one longer than `maxMs` is not retried, so the
 * error reaches the person with the wait the server asked for.
 * Mutable so that tests can shorten the waits.
 */
export const retryPolicy = { retries: 2, baseMs: 500, maxMs: 4000 };

/** The fields of an error that decide whether it is retried. */
export interface RetryInfo {
  kind: string;
  status?: number;
  retryAfterMs?: number;
}

function retryInfo(e: unknown): RetryInfo | null {
  if (!e || typeof e !== 'object') return null;
  const k = (e as { kind?: unknown }).kind;
  return typeof k === 'string' ? (e as RetryInfo) : null;
}

/**
 * Milliseconds to wait before retry number `n` (0 for the first retry), or
 * null if the error is not worth retrying. Retried: HTTP 429, HTTP 5xx, and
 * timeouts when `retryTimeouts` is set. Not retried: no connection, other
 * HTTP errors, answers that cannot be read.
 */
export function retryDelayMs(e: unknown, n: number, retryTimeouts = true): number | null {
  const info = retryInfo(e);
  if (!info || n >= retryPolicy.retries) return null;
  const ok =
    info.kind === 'rate-limited' ||
    (info.kind === 'http' && (info.status ?? 0) >= 500) ||
    (info.kind === 'timeout' && retryTimeouts);
  if (!ok) return null;
  if (info.retryAfterMs !== undefined) return info.retryAfterMs <= retryPolicy.maxMs ? info.retryAfterMs : null;
  return Math.min(retryPolicy.maxMs, retryPolicy.baseMs * 2 ** n);
}

/** Retry-After as milliseconds: a number of seconds or an HTTP date. Undefined if absent or unreadable. */
export function parseRetryAfter(value: string | null | undefined, nowMs = Date.now()): number | undefined {
  if (value == null) return undefined;
  const s = value.trim();
  if (s === '') return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const t = Date.parse(s);
  return Number.isFinite(t) ? Math.max(0, t - nowMs) : undefined;
}

export function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

/** Waits `ms`; rejects with an AbortError as soon as `signal` aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Runs `attempt` until it succeeds, or fails in a way retryDelayMs does not
 * retry, or the retries run out. The last error is thrown as is. An abort
 * during a wait rejects with an AbortError.
 */
export async function withRetries<T>(
  attempt: () => Promise<T>,
  signal?: AbortSignal,
  opts: { retryTimeouts?: boolean } = {},
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt();
    } catch (e) {
      if (signal?.aborted) throw e;
      const wait = retryDelayMs(e, n, opts.retryTimeouts ?? true);
      if (wait === null) throw e;
      await sleep(wait, signal);
    }
  }
}

/**
 * A signal that aborts when `parent` does or `ms` after now, whichever is
 * first (no limit if `ms` is Infinity). `expired()` is true only when the deadline, not the parent, aborted
 * it. Call `done()` when the work ends.
 */
export function deadline(ms: number, parent?: AbortSignal): {
  signal: AbortSignal;
  expired: () => boolean;
  done: () => void;
} {
  const ctl = new AbortController();
  let hit = false;
  const onParent = () => ctl.abort(parent?.reason);
  if (parent?.aborted) ctl.abort(parent.reason);
  else parent?.addEventListener('abort', onParent, { once: true });
  // An infinite limit sets no timer (setTimeout would fire at once).
  const timer = Number.isFinite(ms)
    ? setTimeout(() => {
        if (ctl.signal.aborted) return;
        hit = true;
        ctl.abort();
      }, ms)
    : undefined;
  return {
    signal: ctl.signal,
    expired: () => hit && !parent?.aborted,
    done: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onParent);
    },
  };
}
