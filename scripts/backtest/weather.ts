// Open-Meteo weather for the backtest, through the app's own weather client so the
// model sees the same inputs it gets in the browser. Raw responses are kept on disk.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWeather, isWeatherError, type FetchLike } from '../../src/core/weather';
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
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function cacheFile(dir: string, url: string): string {
  return join(dir, `${createHash('sha1').update(url).digest('hex')}.json`);
}

/** A fetch that answers from files in `dir` and saves every 200 reply it gets. */
export function diskCachedFetch(opts: DiskCacheOptions): FetchLike & { hits: number; misses: number } {
  const inner: FetchLike = opts.fetch ?? ((url, init) => globalThis.fetch(url, init));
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
