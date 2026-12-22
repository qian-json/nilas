// Open-Meteo weather for the backtest, through the app's own weather client so the
// model sees the same inputs it gets in the browser. Raw responses are kept on disk.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWeather, isWeatherError, type FetchLike } from '../../src/core/weather';
import { USER_AGENT } from './sources/http';
import type { WeatherSource } from './types';

export const DEFAULT_CACHE_DIR = fileURLToPath(new URL('./cache/', import.meta.url));

export interface DiskCacheOptions {
  dir: string;
  fetch?: FetchLike;
  /** Never touch the network; a cache miss is an error. */
  offline?: boolean;
  /** Smallest gap between network requests, ms. */
  gapMs?: number;
  /** Called on every network request, for progress output. */
  onFetch?: (url: string) => void;
  /** Most network requests this fetch may send; one more is an error and is not sent. */
  maxFetches?: number;
}

/** Plain fetch that names the backtest in the User-Agent and sends nothing else about the caller. */
export const identifiedFetch: FetchLike = (url, init) =>
  globalThis.fetch(url, { ...init, headers: { 'User-Agent': USER_AGENT } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function cacheFile(dir: string, url: string): string {
  return join(dir, `${createHash('sha1').update(url).digest('hex')}.json`);
}

/** A fetch that answers from files in `dir` and saves every 200 reply it gets. */
export function diskCachedFetch(opts: DiskCacheOptions): FetchLike & { hits: number; misses: number } {
  const inner: FetchLike = opts.fetch ?? identifiedFetch;
  const gap = opts.gapMs ?? 300;
  let last = 0;

  const fn = (async (url: string, init?: { signal?: AbortSignal }) => {
    const file = cacheFile(opts.dir, url);
    try {
      const saved = JSON.parse(await readFile(file, 'utf8')) as { body: unknown };
      fn.hits++;
      return jsonResponse(saved.body, 200);
    } catch {
      // not cached yet
    }
    if (opts.offline) throw new Error(`offline and not cached: ${url}`);
    if (opts.maxFetches !== undefined && fn.misses >= opts.maxFetches) {
      throw new Error(`request budget of ${opts.maxFetches} spent; not sent: ${url}`);
    }
    fn.misses++;
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    opts.onFetch?.(url);
    const res = await inner(url, init);
    if (res.status !== 200) return res;
    const body = (await res.json()) as unknown;
    await mkdir(opts.dir, { recursive: true });
    await writeFile(file, JSON.stringify({ url, savedAt: new Date().toISOString(), body }));
    return jsonResponse(body, 200);
  }) as FetchLike & { hits: number; misses: number };
  fn.hits = 0;
  fn.misses = 0;
  return fn;
}

export interface PatientOptions {
  /** Longest single wait after a 429, ms. */
  maxWaitMs?: number;
  /** Longest total waiting across all 429s, ms; after that the 429 is passed on. */
  maxTotalWaitMs?: number;
  /** Wait used when a 429 has no Retry-After header, ms. */
  defaultWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onWait?: (ms: number, status: number) => void;
  onHeaders?: (headers: Headers) => void;
}

/**
 * Wraps a fetch so that an HTTP 429 waits for the Retry-After the server gives (or a
 * default) and asks again, instead of failing the run. Open-Meteo's free limits are
 * per hour and per day, so a long run waits out the hour rather than giving up.
 */
export function patientFetch(inner: FetchLike, o: PatientOptions = {}): FetchLike {
  const maxWait = o.maxWaitMs ?? 65 * 60_000;
  const maxTotal = o.maxTotalWaitMs ?? 3 * 60 * 60_000;
  const fallback = o.defaultWaitMs ?? 60_000;
  const nap = o.sleep ?? sleep;
  let waited = 0;
  return async (url, init) => {
    for (;;) {
      const res = await inner(url, init);
      o.onHeaders?.(res.headers);
      if (res.status !== 429) return res;
      const after = Number(res.headers.get('retry-after'));
      const ms = Math.min(maxWait, Number.isFinite(after) && after > 0 ? after * 1000 : fallback);
      if (waited + ms > maxTotal) return res;
      waited += ms;
      o.onWait?.(ms, res.status);
      await nap(ms);
    }
  };
}

/**
 * The Open-Meteo requests the weather client would send for each planned run that are not
 * on disk yet, in plan order. Nothing is sent: the probe answers cached URLs from disk and
 * records the rest.
 */
export async function uncachedRequests(
  plan: { at: { lat: number; lon: number }; from: string; to: string }[],
  dir: string = DEFAULT_CACHE_DIR,
  now?: () => number,
): Promise<string[]> {
  const missing: string[] = [];
  const probe: FetchLike = async (url) => {
    try {
      const saved = JSON.parse(await readFile(cacheFile(dir, url), 'utf8')) as { body: unknown };
      return jsonResponse(saved.body, 200);
    } catch {
      if (!missing.includes(url)) missing.push(url);
      return jsonResponse({ daily: { time: [] } }, 200);
    }
  };
  const client = createWeather({ fetch: probe, storage: null, now });
  for (const p of plan) {
    try {
      await client.fetchWeather(p.at, p.from, p.to);
    } catch {
      // a missing reply shows up as no data; the URL is already recorded
    }
  }
  return missing;
}

/**
 * Open-Meteo's own cost of one archive request, estimated from its length. Note 04 measured
 * 2.9 calls for 81 days and 19.2 calls for 447 days of these 5 daily variables; this is the
 * straight line through those two points, never under 1.
 */
export function estimatedCalls(url: string): number {
  const q = new URL(url).searchParams;
  const a = q.get('start_date');
  const b = q.get('end_date');
  if (!a || !b) return 1;
  const days = Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
  return Math.max(1, 2.9 + ((19.2 - 2.9) * (days - 81)) / (447 - 81));
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export interface ArchiveOptions extends Partial<DiskCacheOptions> {
  /** Clock in ms, passed to the weather client. */
  now?: () => number;
  /** Tries after a 429 before giving up. */
  retries?: number;
  retryWaitMs?: number;
}

/** Weather from Open-Meteo, cached on disk under scripts/backtest/cache/ by default. */
export function openMeteoWeather(opts: ArchiveOptions = {}): WeatherSource & { stats(): { hits: number; misses: number } } {
  const fetch = diskCachedFetch({ ...opts, dir: opts.dir ?? DEFAULT_CACHE_DIR });
  const client = createWeather({ fetch, storage: null, now: opts.now });
  const retries = opts.retries ?? 3;
  const waitMs = opts.retryWaitMs ?? 20_000;

  return {
    async get(at, from, to) {
      for (let attempt = 0; ; attempt++) {
        try {
          return await client.fetchWeather(at, from, to);
        } catch (e) {
          if (isWeatherError(e) && e.kind === 'rate-limited' && attempt < retries) {
            await sleep(waitMs * (attempt + 1));
            continue;
          }
          throw e;
        }
      }
    },
    stats: () => ({ hits: fetch.hits, misses: fetch.misses }),
  };
}
