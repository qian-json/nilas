// Replays the raw answers the sweep (scripts/sweep/lakes.ts) saved for every
// point that failed, through the app's own lakeAt and searchPlaces, and
// checks that the replay gives the outcome the sweep recorded.
//
// This pins today's behaviour of failing cases, wrong answers included. A
// fix to the lake lookup changes some of these outcomes on purpose: run the
// sweep again (it rewrites tests/lake/fixtures/sweep/) and this file then
// checks the new outcomes. A request the fixture does not hold fails the
// test, so a fixture always covers the whole lookup it describes.
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { retryPolicy } from '../../src/core/lake/retry';
import { OtherWaterError, clearLakeCache, lakeAt, searchPlaces, type Place } from '../../src/core/lake';
import { nominatimGate } from '../../src/core/lake/http';
import { cacheKey } from '../../scripts/sweep/net';
import { judgeLake, judgeSearch } from '../../scripts/sweep/classify';
import type { ExpectKind } from '../../scripts/sweep/points';
import type { Lake } from '../../src/core/types';

interface FixtureRequest { method: string; url: string; body?: string; outcome: string; status?: number; text?: string }
interface Fixture {
  slug: string;
  label: string;
  at: { lat: number; lon: number };
  expect: ExpectKind;
  name: string | null;
  query: string | null;
  recordedFor: string;
  /** Set when the tap lookup failed; then `lake` holds its requests. */
  outcome: string | null;
  /** Set when the search failed; then `search` holds its requests. */
  searchOutcome: string | null;
  lake: FixtureRequest[] | null;
  search: FixtureRequest[] | null;
}

/** How fine the outline is says nothing about which water it is, and the app may ask for a finer one than was recorded. */
const coarse = (url: string) => url.replace(/polygon_threshold=[\d.]+/, 'polygon_threshold=');

const DIR = new URL('./fixtures/sweep/', import.meta.url);
const files = (() => {
  try {
    return readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
})();
const load = (f: string) => JSON.parse(readFileSync(new URL(f, DIR), 'utf8')) as Fixture;

/** A fetch that answers from the fixture's requests and notes any it lacks. */
function replayFetch(reqs: FixtureRequest[], missing: string[]) {
  const byKey = new Map(reqs.map((r) => [cacheKey(r.method, coarse(r.url), r.body), r]));
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const r = byKey.get(cacheKey(method, coarse(url), body));
    if (!r) {
      missing.push(`${method} ${url}`);
      throw new TypeError('not in fixture');
    }
    // A saved network failure fails at once. A saved hang never answers and
    // ends only when the caller aborts (its timeout, the lookup's deadline or
    // a lost hedge), as in the sweep, so the time limits play out as they did.
    if (r.outcome === 'hang') {
      return new Promise<Response>((_, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    }
    if (r.outcome !== 'answer') throw new TypeError(`saved ${r.outcome}`);
    return new Response(r.text ?? '', { status: r.status ?? 200 });
  };
}

/**
 * Settles `p` with fake timers running: saved hangs wait for timeouts and
 * deadlines of up to 12 s, which pass here in no real time.
 */
async function settle<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const q = p.finally(() => { done = true; });
  q.catch(() => {});
  for (let i = 0; i < 400 && !done; i++) await vi.advanceTimersByTimeAsync(100);
  return q;
}

beforeEach(() => {
  vi.useFakeTimers();
  // These tests read HTTP 503 as a service being down; retries have their own tests in retry.test.ts.
  retryPolicy.retries = 0;
  clearLakeCache();
  nominatimGate.reset();
  nominatimGate.gapMs = 0;
});
afterEach(() => {
  retryPolicy.retries = 2;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('sweep fixtures', () => {
  test('exist', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const f of files) {
    const fx = load(f);
    const name = fx.name ? new RegExp(fx.name, 'i') : undefined;

    if (fx.lake && fx.outcome) test(`${fx.slug}: tap replays to "${fx.outcome}" (recorded for ${fx.recordedFor})`, async () => {
      const missing: string[] = [];
      vi.stubGlobal('fetch', replayFetch(fx.lake!, missing));
      let lake: Lake | null = null;
      let threw = false;
      let refusal: 'river' | 'sea' | null = null;
      try {
        lake = await settle(lakeAt(fx.at));
      } catch (e) {
        if (e instanceof OtherWaterError) refusal = e.kind;
        else threw = true;
      }
      expect(missing).toEqual([]);
      expect(judgeLake(fx.expect, name, lake, threw, refusal)).toBe(fx.outcome);
    });

    if (fx.search && fx.query && fx.searchOutcome) {
      test(`${fx.slug}: search "${fx.query}" replays to "${fx.searchOutcome}"`, async () => {
        const missing: string[] = [];
        vi.stubGlobal('fetch', replayFetch(fx.search!, missing));
        let places: Place[] = [];
        let threw = false;
        try {
          places = await settle(searchPlaces(fx.query!));
        } catch {
          threw = true;
        }
        const top = places[0] ?? null;
        let picked: Lake | null = null;
        if (top) {
          clearLakeCache();
          picked = await settle(lakeAt(top.center, undefined, top.osmId ? { osmId: top.osmId } : {})).catch(() => null);
        }
        expect(missing).toEqual([]);
        expect(judgeSearch(top, picked, name, threw, fx.at)).toBe(fx.searchOutcome);
      });
    }
  }
});
