// A fetch for the sweep: every answer is saved to disk and replayed on the
// next run, live requests to one host leave at least a set gap apart, and
// every live request says it comes from nilas-backtest.
//
// What is saved for a request (keyed by method, URL and body):
//   answer   the status and body text the server sent
//   hang     no answer before the caller gave up (a timeout or a lost hedge);
//            replayed as a request that ends only when the caller aborts
//   network  the request failed before any answer (DNS, refused, reset)
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const USER_AGENT = 'nilas-backtest';

/** Least time (ms) between the starts of two live requests to one host. */
export const HOST_GAP_MS: Record<string, number> = {
  // Nominatim's usage policy: at most 1 request per second.
  'nominatim.openstreetmap.org': 1100,
  // Photon (komoot) asks for fair use; held to the same 1 per second.
  'photon.komoot.io': 1100,
  'overpass-api.de': 1100,
  'maps.mail.ru': 1100,
  'archive-api.open-meteo.com': 250,
  'api.open-meteo.com': 250,
};
const DEFAULT_GAP_MS = 1100;

export interface Saved {
  v: 1;
  method: string;
  url: string;
  body?: string;
  outcome: 'answer' | 'hang' | 'network';
  status?: number;
  retryAfter?: string | null;
  text?: string;
  /** Time from sending to the full answer, or to giving up. */
  ms: number;
  fetchedAt: string;
  error?: string;
}

/** One request as the sweep saw it. */
export interface Exchange {
  host: string;
  key: string;
  fromCache: boolean;
  saved: Saved;
}

export function cacheKey(method: string, url: string, body?: string): string {
  return createHash('sha1').update(`${method} ${url}\n${body ?? ''}`).digest('hex');
}

/** True for a saved answer worth asking again: no answer, 429 or 5xx. */
export function isFailure(s: Saved): boolean {
  return s.outcome !== 'answer' || s.status === 429 || (s.status ?? 0) >= 500;
}

type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface SweepFetchOptions {
  /** Folder for saved answers. */
  dir: string;
  /** The real fetch. Defaults to globalThis.fetch at creation time. */
  live?: FetchFn;
  /** A request with no saved answer throws instead of going out. */
  offline?: boolean;
  /** Saved failures (hang, network, 429, 5xx) from hosts this accepts are asked again. */
  retryFailed?: (host: string) => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  gaps?: Record<string, number>;
}

export interface SweepFetch {
  fetch: FetchFn;
  /** Every request so far, in order. */
  log: Exchange[];
  /** Requests that went to the network in this run. */
  liveCount(): number;
}

function urlOf(input: string | URL | Request): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

function bodyOf(init?: RequestInit): string | undefined {
  const b = init?.body;
  if (b === undefined || b === null) return undefined;
  if (typeof b === 'string') return b;
  if (b instanceof URLSearchParams) return b.toString();
  throw new TypeError('sweep fetch: only string or URLSearchParams bodies are supported');
}

const abortError = () => new DOMException('Aborted', 'AbortError');

/** A Response, or a rejection, that plays back a saved answer. */
export function replay(s: Saved, signal?: AbortSignal | null): Promise<Response> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (s.outcome === 'network') return Promise.reject(new TypeError(`fetch failed (saved): ${s.error ?? ''}`));
  if (s.outcome === 'hang') {
    // Without a signal nothing would ever end it, so fail at once.
    if (!signal) return Promise.reject(new TypeError('fetch failed (saved hang, no signal)'));
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(abortError()), { once: true }));
  }
  const status = s.status ?? 200;
  const noBody = status === 204 || status === 205 || status === 304;
  const headers = new Headers({ 'content-type': 'application/json' });
  if (s.retryAfter) headers.set('retry-after', s.retryAfter);
  return Promise.resolve(new Response(noBody ? null : (s.text ?? ''), { status, headers }));
}

export function createSweepFetch(opts: SweepFetchOptions): SweepFetch {
  const live: FetchFn = opts.live ?? globalThis.fetch.bind(globalThis);
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const gaps = opts.gaps ?? HOST_GAP_MS;
  const log: Exchange[] = [];
  let liveCount = 0;
  // Per host: when the last live request started, and the queue of waiters.
  const lanes = new Map<string, { last: number; chain: Promise<void> }>();

  const turn = (host: string): Promise<void> => {
    const lane = lanes.get(host) ?? { last: Number.NEGATIVE_INFINITY, chain: Promise.resolve() };
    lanes.set(host, lane);
    const mine = lane.chain.then(async () => {
      const wait = lane.last + (gaps[host] ?? DEFAULT_GAP_MS) - now();
      if (wait > 0) await sleep(wait);
      lane.last = now();
    });
    lane.chain = mine.catch(() => {});
    return mine;
  };

  const fileFor = (key: string) => join(opts.dir, `${key}.json`);

  const read = async (key: string): Promise<Saved | null> => {
    try {
      return JSON.parse(await readFile(fileFor(key), 'utf8')) as Saved;
    } catch {
      return null;
    }
  };

  const save = async (key: string, s: Saved): Promise<void> => {
    await mkdir(opts.dir, { recursive: true });
    await writeFile(fileFor(key), JSON.stringify(s));
  };

  const fetchFn: FetchFn = async (input, init) => {
    const url = urlOf(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = bodyOf(init);
    const host = new URL(url).host;
    const key = cacheKey(method, url, body);
    const signal = init?.signal ?? undefined;

    let saved = await read(key);
    if (saved && opts.retryFailed?.(host) && isFailure(saved)) saved = null;
    if (saved) {
      log.push({ host, key, fromCache: true, saved });
      return replay(saved, signal);
    }
    if (opts.offline) {
      throw new TypeError(`sweep offline: no saved answer for ${method} ${url}`);
    }

    await turn(host);
    if (signal?.aborted) throw abortError();
    liveCount++;
    const headers = new Headers(init?.headers);
    headers.set('User-Agent', USER_AGENT);
    const t0 = now();
    const base = { v: 1 as const, method, url, ...(body === undefined ? {} : { body }), fetchedAt: new Date(t0).toISOString() };
    try {
      const res = await live(url, { ...init, headers });
      const text = await res.text();
      saved = { ...base, outcome: 'answer', status: res.status, retryAfter: res.headers.get('retry-after'), text, ms: now() - t0 };
    } catch (e) {
      const ms = now() - t0;
      if (signal?.aborted) {
        // The weather sends a second copy of a slow request and aborts the
        // loser; its abort must not overwrite the winner's saved answer.
        const other = await read(key);
        if (other?.outcome === 'answer') throw e;
      }
      saved = signal?.aborted
        ? { ...base, outcome: 'hang', ms }
        : { ...base, outcome: 'network', ms, error: e instanceof Error ? e.message : String(e) };
      await save(key, saved);
      log.push({ host, key, fromCache: false, saved });
      throw e;
    }
    await save(key, saved);
    log.push({ host, key, fromCache: false, saved });
    return replay(saved, signal);
  };

  return { fetch: fetchFn, log, liveCount: () => liveCount };
}
