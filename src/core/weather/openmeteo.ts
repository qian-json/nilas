// Open-Meteo requests and parsing. Keyless, CORS-enabled.
import type { DayWeather, LatLon } from '../types';
import { WeatherError } from './errors';
import { parseRetryAfter, withRetries } from '../lake/retry';

export const ARCHIVE_URL = 'https://archive-api.open-meteo.com/v1/archive';
export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const MAX_PAST_DAYS = 92;
export const MAX_FORECAST_DAYS = 16;

const DAILY = 'temperature_2m_mean,temperature_2m_min,temperature_2m_max,snowfall_sum,snow_depth_mean';

/** Two decimals is about 1 km, finer than the model grid, and keeps requests and cache keys stable. */
export function roundCoord(x: number): number {
  return Math.round(x * 100) / 100;
}

function base(at: LatLon): URLSearchParams {
  return new URLSearchParams({
    latitude: String(roundCoord(at.lat)),
    longitude: String(roundCoord(at.lon)),
    daily: DAILY,
    timezone: 'auto',
  });
}

export function archiveUrl(at: LatLon, from: string, to: string): string {
  const q = base(at);
  q.set('start_date', from);
  q.set('end_date', to);
  return `${ARCHIVE_URL}?${q}`;
}

export function forecastUrl(at: LatLon, pastDays: number, forecastDays: number): string {
  const q = base(at);
  q.set('past_days', String(pastDays));
  q.set('forecast_days', String(forecastDays));
  return `${FORECAST_URL}?${q}`;
}

type Source = DayWeather['source'];

export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

function isAbort(e: unknown, signal?: AbortSignal): boolean {
  return signal?.aborted === true || (e instanceof Error && e.name === 'AbortError');
}

/**
 * In the app, a request with no answer after this long (ms) gets a second
 * copy sent alongside it, and the first answer wins. The 22 Dec sweep
 * (notes/reliability.md) measured archive answers at 90th percentile 6.3 s
 * and up to 19.5 s, and 5 of 236 requests that never answered; a second
 * copy catches a stuck request without cutting off a slow one.
 */
export const HEDGE_MS = 8_000;

export interface GetJsonOptions {
  /** Per attempt, in ms. Default: no limit (the caller's signal still ends it). */
  timeoutMs?: number;
  /** Retry after HTTP 429, 5xx or a timeout (see retryPolicy in src/core/lake/retry.ts). Default false. */
  retry?: boolean;
  /** Send a second copy of the request if the first has no answer after this long, in ms. Default: never. */
  hedgeMs?: number;
}

/**
 * GET + JSON from Open-Meteo, with an optional timeout per attempt,
 * optional retries and an optional second copy (hedgeMs). Every failure is
 * a WeatherError; an abort of `signal` gives kind 'aborted'.
 */
export async function getJson(
  fetchFn: FetchLike,
  url: string,
  signal?: AbortSignal,
  opts: GetJsonOptions = {},
): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? Number.POSITIVE_INFINITY;
  const copy = (s?: AbortSignal) => {
    const once = () => getJsonOnce(fetchFn, url, timeoutMs, s);
    return opts.retry ? withRetries(once, s) : once();
  };
  try {
    return await (opts.hedgeMs !== undefined && Number.isFinite(opts.hedgeMs)
      ? hedged(copy, opts.hedgeMs, signal)
      : copy(signal));
  } catch (e) {
    if (signal?.aborted && !(e instanceof WeatherError && e.kind === 'aborted')) {
      throw new WeatherError('aborted', { cause: e });
    }
    throw e;
  }
}

/**
 * Starts `run`; if it has not settled after `hedgeMs`, starts a second copy
 * alongside it. The first success wins and the other copy is aborted. A
 * failure of the first copy before the second starts fails at once (no
 * second copy is sent); otherwise the call fails only when both copies
 * have, with the first copy's error.
 */
export function hedged<T>(run: (signal: AbortSignal) => Promise<T>, hedgeMs: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) return reject(new WeatherError('aborted'));
    const controllers: AbortController[] = [];
    const errors: unknown[] = [];
    let running = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      controllers.forEach((c) => c.abort());
      fn();
    };
    const onAbort = () => finish(() => reject(new WeatherError('aborted')));
    const start = () => {
      const ctl = new AbortController();
      controllers.push(ctl);
      running++;
      run(ctl.signal).then(
        (v) => finish(() => resolve(v)),
        (e) => {
          running--;
          errors.push(e);
          if (running === 0) finish(() => reject(errors[0]));
        },
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      if (!settled) start();
    }, hedgeMs);
    start();
  });
}

async function getJsonOnce(fetchFn: FetchLike, url: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  if (signal?.aborted) throw new WeatherError('aborted');
  const ctl = new AbortController();
  const onAbort = () => ctl.abort(signal?.reason);
  signal?.addEventListener('abort', onAbort, { once: true });
  let timedOut = false;
  const timer = Number.isFinite(timeoutMs)
    ? setTimeout(() => {
        timedOut = true;
        ctl.abort();
      }, timeoutMs)
    : undefined;
  const fail = (e: unknown, other: () => WeatherError): WeatherError => {
    if (signal?.aborted) return new WeatherError('aborted', { cause: e });
    if (timedOut) return new WeatherError('timeout', { detail: `no answer after ${timeoutMs} ms`, cause: e });
    if (isAbort(e, signal)) return new WeatherError('aborted', { cause: e });
    return other();
  };
  try {
    let res: Response;
    try {
      res = await fetchFn(url, { signal: ctl.signal });
    } catch (e) {
      throw fail(e, () => new WeatherError('offline', { detail: String(e), cause: e }));
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch (e) {
      throw fail(e, () =>
        !res.ok
          ? httpError(res, undefined)
          : new WeatherError('bad-response', { status: res.status, detail: 'body is not JSON', cause: e }),
      );
    }
    if (!res.ok) throw httpError(res, body);
    return body;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function httpError(res: Response, body: unknown): WeatherError {
  const status = res.status;
  const reason =
    body && typeof body === 'object' && typeof (body as { reason?: unknown }).reason === 'string'
      ? (body as { reason: string }).reason
      : undefined;
  if (status === 429) {
    const retryAfterMs = parseRetryAfter(res.headers?.get?.('Retry-After'));
    return new WeatherError('rate-limited', { status, retryAfterMs, detail: reason });
  }
  if (status === 400) return new WeatherError('bad-input', { status, detail: reason });
  return new WeatherError('http', { status, detail: reason });
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Daily rows keyed by date. Days with any missing temperature are left out so the
 * other source, or interpolation, can fill them.
 */
export function parseDaily(body: unknown, source: Source): Map<string, DayWeather> {
  const daily = (body as { daily?: Record<string, unknown> } | null)?.daily;
  const time = daily?.time;
  if (!daily || !Array.isArray(time)) {
    throw new WeatherError('bad-response', { detail: `${source}: missing daily.time` });
  }
  const col = (k: string): unknown[] => {
    const c = daily[k];
    return Array.isArray(c) ? c : [];
  };
  const mean = col('temperature_2m_mean');
  const min = col('temperature_2m_min');
  const max = col('temperature_2m_max');
  const snow = col('snowfall_sum');
  const depth = col('snow_depth_mean');

  const out = new Map<string, DayWeather>();
  time.forEach((date, i) => {
    if (typeof date !== 'string') return;
    let tMin = num(min[i]);
    let tMax = num(max[i]);
    let tMean = num(mean[i]);
    if (tMean === null && tMin !== null && tMax !== null) tMean = (tMin + tMax) / 2;
    if (tMean === null) return;
    tMin ??= tMean;
    tMax ??= tMean;
    const d = num(depth[i]);
    out.set(date, {
      date,
      tMean,
      tMin,
      tMax,
      snowfallCm: Math.max(0, num(snow[i]) ?? 0),
      snowDepthCm: d === null ? null : round1(Math.max(0, d) * 100), // metres to cm
      source,
    });
  });
  return out;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;
