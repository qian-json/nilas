// Daily weather for a point: Open-Meteo archive for older days, forecast API for
// recent days the archive lacks and the week ahead, stitched into one gapless run.
import type { DayWeather, LatLon } from '../types';
import { WeatherCache, defaultStorage, type StorageLike } from './cache';
import { addDays, daysBetween, isIsoDate, isoDay, maxDate, minDate } from './dates';
import { WeatherError } from './errors';
import { deadline } from '../lake/retry';
import { savedCopyAt } from '../../data';
import {
  MAX_FORECAST_DAYS,
  MAX_PAST_DAYS,
  HEDGE_MS,
  archiveUrl,
  forecastUrl,
  getJson,
  parseDaily,
  roundCoord,
  type FetchLike,
} from './openmeteo';

export { WeatherError, isWeatherError, type WeatherErrorKind } from './errors';
export type { StorageLike } from './cache';
export type { FetchLike } from './openmeteo';

/** Ranges ending this close to today also ask the forecast API, since the archive can lag a few days. */
const RECENT_DAYS = 10;
const HOUR_MS = 3_600_000;
/** Recent ranges change as forecasts update; old ones never do. */
const RECENT_TTL_MS = 3 * HOUR_MS;
const OLD_TTL_MS = 30 * 24 * HOUR_MS;

export interface WeatherDeps {
  fetch?: FetchLike;
  /** Clock in ms; sets what "today" is. */
  now?: () => number;
  /** null turns off the persistent cache. */
  storage?: StorageLike | null;
  /** Per request, in ms. Default: no limit. The app sets none: the deadline ends a request that never answers. */
  timeoutMs?: number;
  /**
   * Send a second copy of a request that has no answer after this long, in ms;
   * the first answer wins. Default: never. The app uses APP_WEATHER (8 s).
   */
  hedgeMs?: number;
  /** For the whole fetchWeather call, retries included, in ms. Default: no limit. The app uses APP_WEATHER (25 s). */
  deadlineMs?: number;
  /**
   * Retry after HTTP 429, 5xx or a timeout (see retryPolicy in src/core/lake/retry.ts).
   * Default false, so bulk callers such as the backtest keep their own retry rules. The app uses APP_WEATHER (true).
   */
  retry?: boolean;
  /**
   * Other limits for some points, asked once per fetchWeather call that
   * misses the cache: the fields it returns replace hedgeMs and deadlineMs.
   * The app's default client uses it for the demo lakes (SAVED_COPY_WEATHER).
   */
  limitsFor?: (at: LatLon) => WeatherLimits | null | Promise<WeatherLimits | null>;
}

export interface WeatherLimits {
  hedgeMs?: number;
  deadlineMs?: number;
}

/**
 * fetchWeather in the app gives up after this long (ms) and says it timed
 * out. The slowest answer in the 22 Dec sweep took 19.5 s (an archive
 * request for a 304-day southern run); this leaves room above it.
 */
export const WEATHER_DEADLINE_MS = 25_000;

/**
 * The limits the app's weather client uses. Pass them to createWeather to
 * behave as the app does. No per-request timeout: a slow answer is not cut
 * off; a stuck one gets a second copy after HEDGE_MS, and the deadline
 * ends the call.
 */
export const APP_WEATHER = { hedgeMs: HEDGE_MS, deadlineMs: WEATHER_DEADLINE_MS, retry: true } as const;

/**
 * Limits for a point inside a demo lake, which has a saved copy of the
 * weather (src/data): the app stops waiting after 7 s and shows the saved
 * copy, so a hung network costs a judge 7 s, not 25 s. A second copy of a
 * request goes out after 3 s. The 22 Dec sweep measured the three demo
 * lakes' weather at 136 ms, 145 ms and 474 ms (notes/reliability.md).
 */
export const SAVED_COPY_WEATHER = { hedgeMs: 3_000, deadlineMs: 7_000 } as const;

/** SAVED_COPY_WEATHER for a point inside a saved demo lake's outline, else null. */
export async function savedCopyLimits(at: LatLon): Promise<WeatherLimits | null> {
  return (await savedCopyAt(at)) ? SAVED_COPY_WEATHER : null;
}

export interface WeatherClient {
  fetchWeather(at: LatLon, from: string, to: string, signal?: AbortSignal): Promise<DayWeather[]>;
  clearCache(): void;
}

export function createWeather(deps: WeatherDeps = {}): WeatherClient {
  const fetchFn: FetchLike = deps.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const now = deps.now ?? Date.now;
  const cache = new WeatherCache(deps.storage === undefined ? defaultStorage() : deps.storage);
  const { timeoutMs, retry = false, limitsFor } = deps;

  async function fetchWeather(at: LatLon, from: string, to: string, signal?: AbortSignal): Promise<DayWeather[]> {
    validate(at, from, to);
    if (signal?.aborted) throw new WeatherError('aborted');

    const nowMs = now();
    const today = isoDay(nowMs);
    const key = `${roundCoord(at.lat)},${roundCoord(at.lon)}:${from}:${to}`;
    const recent = to >= addDays(today, -RECENT_DAYS);
    const ttl = recent ? RECENT_TTL_MS : OLD_TTL_MS;
    const hit = cache.get(key, nowMs, ttl);
    if (hit) return hit;

    const limits = limitsFor ? await limitsFor(at) : null;
    if (signal?.aborted) throw new WeatherError('aborted');
    const hedgeMs = limits?.hedgeMs ?? deps.hedgeMs;
    const deadlineMs = limits?.deadlineMs ?? deps.deadlineMs ?? Number.POSITIVE_INFINITY;
    const dl = deadline(deadlineMs, signal);
    const get = (url: string) => getJson(fetchFn, url, dl.signal, { timeoutMs, retry, hedgeMs });
    const archiveEnd = minDate(to, addDays(today, -1));
    const wantArchive = from <= archiveEnd;
    const pending: Promise<Map<string, DayWeather>>[] = [];

    if (wantArchive) {
      pending.push(get(archiveUrl(at, from, archiveEnd)).then((b) => parseDaily(b, 'archive')));
    } else {
      pending.push(Promise.resolve(new Map()));
    }
    if (recent) {
      const start = maxDate(from, addDays(today, -MAX_PAST_DAYS));
      const pastDays = clamp(daysBetween(start, today), 0, MAX_PAST_DAYS);
      const forecastDays = clamp(daysBetween(today, to) + 1, 1, MAX_FORECAST_DAYS);
      pending.push(get(forecastUrl(at, pastDays, forecastDays)).then((b) => parseDaily(b, 'forecast')));
    } else {
      pending.push(Promise.resolve(new Map()));
    }

    let archive: Map<string, DayWeather>;
    let forecast: Map<string, DayWeather>;
    try {
      [archive, forecast] = await Promise.all(pending);
    } catch (e) {
      if (signal?.aborted) throw new WeatherError('aborted', { cause: e });
      if (dl.expired()) {
        throw new WeatherError('timeout', { detail: `no full answer after ${deadlineMs} ms`, cause: e });
      }
      throw e;
    } finally {
      dl.done();
    }

    const days = stitch(archive, forecast, from, to, today);
    if (days.length === 0) throw new WeatherError('no-data', { detail: `${key} today=${today}` });
    cache.set(key, days, nowMs);
    return days;
  }

  return { fetchWeather, clearCache: () => cache.clear() };
}

/**
 * One row per day from the first to the last day either source has, inside [from, to].
 * Archive wins where both have a day. Gaps inside the run are filled by straight-line
 * temperatures and no new snow, so callers can step day by day.
 */
export function stitch(
  archive: Map<string, DayWeather>,
  forecast: Map<string, DayWeather>,
  from: string,
  to: string,
  today: string,
): DayWeather[] {
  const pick = (d: string): DayWeather | undefined => archive.get(d) ?? forecast.get(d);
  const n = daysBetween(from, to);
  let first = -1;
  let last = -1;
  for (let i = 0; i <= n; i++) {
    if (pick(addDays(from, i))) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return [];

  const out: DayWeather[] = [];
  let prev: DayWeather | null = null;
  for (let i = first; i <= last; i++) {
    const date = addDays(from, i);
    const row = pick(date);
    if (row) {
      out.push({ ...row });
      prev = row;
      continue;
    }
    // prev is set because the run starts on a known day
    let j = i + 1;
    while (!pick(addDays(from, j))) j++;
    const next = pick(addDays(from, j))!;
    const p = prev!;
    const f = daysBetween(p.date, date) / daysBetween(p.date, next.date);
    const lerp = (a: number, b: number): number => Math.round((a + (b - a) * f) * 10) / 10;
    out.push({
      date,
      tMean: lerp(p.tMean, next.tMean),
      tMin: lerp(p.tMin, next.tMin),
      tMax: lerp(p.tMax, next.tMax),
      snowfallCm: 0,
      snowDepthCm: p.snowDepthCm,
      source: date < today ? 'archive' : 'forecast',
    });
  }
  return out;
}

/**
 * Start of the ice season holding `today`: 1 September in the north, 1 March in the south.
 */
export function seasonStart(at: LatLon, today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const startMonth = at.lat >= 0 ? 9 : 3;
  const y = month >= startMonth ? year : year - 1;
  return `${y}-${String(startMonth).padStart(2, '0')}-01`;
}

function validate(at: LatLon, from: string, to: string): void {
  const okCoord =
    Number.isFinite(at.lat) && Number.isFinite(at.lon) && Math.abs(at.lat) <= 90 && Math.abs(at.lon) <= 180;
  if (!okCoord) throw new WeatherError('bad-input', { detail: `coords ${at.lat},${at.lon}` });
  if (!isIsoDate(from) || !isIsoDate(to) || from > to) {
    throw new WeatherError('bad-input', { detail: `range ${from}..${to}` });
  }
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

const defaultClient = createWeather({ ...APP_WEATHER, limitsFor: savedCopyLimits });

export function fetchWeather(at: LatLon, from: string, to: string, signal?: AbortSignal): Promise<DayWeather[]> {
  return defaultClient.fetchWeather(at, from, to, signal);
}

export function clearWeatherCache(): void {
  defaultClient.clearCache();
}
