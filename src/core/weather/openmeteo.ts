// Open-Meteo requests and parsing. Keyless, CORS-enabled.
import type { DayWeather, LatLon } from '../types';
import { WeatherError } from './errors';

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

export async function getJson(fetchFn: FetchLike, url: string, signal?: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, { signal });
  } catch (e) {
    if (isAbort(e, signal)) throw new WeatherError('aborted', { cause: e });
    throw new WeatherError('offline', { detail: String(e), cause: e });
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch (e) {
    if (isAbort(e, signal)) throw new WeatherError('aborted', { cause: e });
    if (!res.ok) throw httpError(res.status, undefined);
    throw new WeatherError('bad-response', { status: res.status, detail: 'body is not JSON', cause: e });
  }
  if (!res.ok) throw httpError(res.status, body);
  return body;
}

function httpError(status: number, body: unknown): WeatherError {
  const reason =
    body && typeof body === 'object' && typeof (body as { reason?: unknown }).reason === 'string'
      ? (body as { reason: string }).reason
      : undefined;
  if (status === 429) return new WeatherError('rate-limited', { status, detail: reason });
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
