// Open-Meteo weather for the live check, through the app's own weather client
// (via the backtest's disk cache). Every raw reply is saved under
// scripts/live-check/cache/<run date>/, so a run can be replayed offline.
// One request per second, sent as nilas-backtest with no contact details.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FetchLike } from '../../src/core/weather';
import { USER_AGENT } from '../backtest/sources/http';
import type { WeatherSource } from '../backtest/types';
import { openMeteoWeather } from '../backtest/weather';

export const LIVE_CACHE_DIR = fileURLToPath(new URL('./cache/', import.meta.url));
export const LIVE_GAP_MS = 1000;

export type HeaderFetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Starts network requests one at a time, at least `gapMs` apart, in the order
 * they were asked for. The weather client asks for the archive and the forecast
 * at once, and a failed lake can leave a request waiting while the next lake
 * starts; a queue keeps the gap in both cases.
 */
export function throttled(inner: HeaderFetch, gapMs: number): HeaderFetch {
  let next = 0;
  let queue: Promise<void> = Promise.resolve();
  return (url, init) => {
    const turn = queue.then(async () => {
      const wait = next - Date.now();
      if (wait > 0) await sleep(wait);
      next = Date.now() + gapMs;
    });
    queue = turn;
    return turn.then(() => inner(url, init));
  };
}

/** Adds the User-Agent to every request. */
export function withUserAgent(inner: HeaderFetch): FetchLike {
  return (url, init) => inner(url, { ...init, headers: { 'User-Agent': USER_AGENT } });
}

/** The weather client's clock for a run date: noon UTC, so the request URLs are the same live and offline. */
export const runClock = (runDate: string) => () => Date.parse(`${runDate}T12:00:00Z`);

export interface LiveWeatherOptions {
  runDate: string;
  offline?: boolean;
  /** Defaults to scripts/live-check/cache/<runDate>/. */
  dir?: string;
  fetch?: HeaderFetch;
  gapMs?: number;
  retryWaitMs?: number;
  onFetch?: (url: string) => void;
}

export function liveWeather(opts: LiveWeatherOptions): WeatherSource & { stats(): { hits: number; misses: number }; dir: string } {
  const dir = opts.dir ?? join(LIVE_CACHE_DIR, opts.runDate);
  const inner: HeaderFetch = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const src = openMeteoWeather({
    dir,
    fetch: withUserAgent(throttled(inner, opts.gapMs ?? LIVE_GAP_MS)),
    offline: opts.offline,
    // The queue above keeps the gap; the disk cache's own gap would let two waiting requests start together.
    gapMs: 0,
    onFetch: opts.onFetch,
    now: runClock(opts.runDate),
    retryWaitMs: opts.retryWaitMs,
  });
  return { ...src, dir };
}
