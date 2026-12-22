// The app's whole lake lookup (lakeAt) run outside the browser, with every
// reply saved so it can be replayed with no network. The CLI is lookup.ts.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USER_AGENT } from '../backtest/sources/http';
import { clearLakeCache, lakeAt } from '../../src/core/lake';
import type { LatLon } from '../../src/core/types';

export const LOOKUP_DIR = fileURLToPath(new URL('./data/raw/lookup/', import.meta.url));

export interface SavedReply {
  url: string;
  status: number;
  body: string;
}

export const replyFile = (url: string) => `${createHash('sha1').update(url).digest('hex')}.json`;

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * A fetch that saves every reply under `dir` and, offline, answers only from
 * what was saved (a URL with no saved reply throws). Live requests carry the
 * nilas-backtest User-Agent and nothing else that names a person.
 */
export function recordingFetch(dir: string, opts: { offline?: boolean; fetch?: FetchFn } = {}): FetchFn & { urls: string[] } {
  const urls: string[] = [];
  // Taken now: lookupAll swaps the global fetch for this one, so a lookup at call time would call itself.
  const real: FetchFn = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const fn = async (url: string, init?: RequestInit): Promise<Response> => {
    urls.push(url);
    const path = join(dir, replyFile(url));
    let saved: SavedReply | null = null;
    try {
      saved = JSON.parse(await readFile(path, 'utf-8')) as SavedReply;
    } catch {
      saved = null;
    }
    if (!saved) {
      if (opts.offline) throw new TypeError(`offline: no saved reply for ${url}`);
      const res = await real(url, { signal: init?.signal, headers: { 'User-Agent': USER_AGENT } });
      saved = { url, status: res.status, body: await res.text() };
      await mkdir(dir, { recursive: true });
      await writeFile(path, `${JSON.stringify(saved)}\n`);
    }
    return new Response(saved.body, { status: saved.status, headers: { 'Content-Type': 'application/json' } });
  };
  return Object.assign(fn, { urls });
}

export interface LookupOut {
  key: string;
  point: LatLon;
  /** null: the app finds no still water at the point. */
  lake: { id: string; name: string | null; areaKm2: number; depthClass: string } | null;
  error?: string;
  requests: number;
}

/** lakeAt at each point, with `fetchFn` standing in for the global fetch while it runs. */
export async function lookupAll(points: { key: string; lat: number; lon: number }[], fetchFn: FetchFn): Promise<LookupOut[]> {
  const before = globalThis.fetch;
  globalThis.fetch = fetchFn as typeof globalThis.fetch;
  const out: LookupOut[] = [];
  try {
    for (const pt of points) {
      clearLakeCache();
      const point = { lat: Number(pt.lat), lon: Number(pt.lon) };
      let n = 0;
      const counted: FetchFn = (u, i) => {
        n++;
        return fetchFn(u, i);
      };
      globalThis.fetch = counted as typeof globalThis.fetch;
      try {
        const lake = await lakeAt(point, undefined, { deadlineMs: 60_000 });
        out.push({
          key: pt.key,
          point,
          lake: lake ? { id: lake.id, name: lake.name, areaKm2: Math.round(lake.areaKm2 * 1000) / 1000, depthClass: lake.depthClass } : null,
          requests: n,
        });
      } catch (e) {
        out.push({ key: pt.key, point, lake: null, error: e instanceof Error ? e.message : String(e), requests: n });
      }
    }
  } finally {
    globalThis.fetch = before;
  }
  return out;
}
