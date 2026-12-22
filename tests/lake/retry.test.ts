// Timeouts, retries with backoff, Retry-After, the overall lookup deadline,
// and errors that name what failed and which service it was.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import reverseMendota from './fixtures/nominatim-reverse-mendota.json';
import overpassMendota from './fixtures/overpass-mendota.json';
import searchMonona from './fixtures/nominatim-search-monona.json';
import { LAKE_DEADLINE_MS, LakeError, clearLakeCache, lakeAt, mainError, savedLakes, searchPlaces } from '../../src/core/lake';
import { Gate, fetchJson, gatedFetchJson, nominatimGate } from '../../src/core/lake/http';
import { deadline, parseRetryAfter, retryDelayMs, retryPolicy, serviceOf, sleep } from '../../src/core/lake/retry';
import { classifyError } from '../../src/app/ui/flow';

const APP_GAP_MS = nominatimGate.gapMs;
const APP_POLICY = { ...retryPolicy };
/** A point inside the Lake Mendota outline of the reverse fixture. */
const MENDOTA = { lat: 43.105, lon: -89.42 };
const URL_N = 'https://nominatim.openstreetmap.org/reverse?x=1';
const URL_P = 'https://photon.komoot.io/api/?q=x';

function respond(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
}

/** A fetch that never answers until aborted. */
function hangingFetch(_url: string | URL, init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
}

/** A fetch that answers from `replies` in order, the last one again after that, and records when each call came. */
function sequence(replies: (() => Promise<Response>)[]) {
  const times: number[] = [];
  const urls: string[] = [];
  const fn = vi.fn((input: string | URL, init?: RequestInit) => {
    times.push(Date.now());
    urls.push(String(input));
    const r = replies[Math.min(times.length - 1, replies.length - 1)];
    return init?.signal?.aborted ? Promise.reject(new DOMException('Aborted', 'AbortError')) : r();
  });
  vi.stubGlobal('fetch', fn);
  return { fn, times, urls };
}

/** Fakes timers and the clock only; response bodies still read on the real event loop. */
function fakeClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
}

// These tests are about the live lookup, and use points inside the saved demo
// lakes: turn off the saved outlines (tests/lake/saved.test.ts covers them).
savedLakes.use = false;

beforeEach(() => {
  clearLakeCache();
  nominatimGate.reset();
  nominatimGate.gapMs = 0;
  Object.assign(retryPolicy, APP_POLICY);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nominatimGate.gapMs = APP_GAP_MS;
  Object.assign(retryPolicy, APP_POLICY);
});

describe('which failures are retried, and after how long', () => {
  const e = (kind: string, more: { status?: number; retryAfterMs?: number } = {}) =>
    new LakeError('x', undefined, { kind: kind as LakeError['kind'], ...more });

  test('the app policy: at most 2 retries, 0.5 s then 1 s, never over 4 s', () => {
    expect(APP_POLICY).toEqual({ retries: 2, baseMs: 500, maxMs: 4000 });
  });

  test('HTTP 429 and 5xx are retried with exponential backoff, twice at most', () => {
    expect(retryDelayMs(e('rate-limited', { status: 429 }), 0)).toBe(500);
    expect(retryDelayMs(e('rate-limited', { status: 429 }), 1)).toBe(1000);
    expect(retryDelayMs(e('rate-limited', { status: 429 }), 2)).toBeNull();
    expect(retryDelayMs(e('http', { status: 503 }), 0)).toBe(500);
    expect(retryDelayMs(e('http', { status: 500 }), 1)).toBe(1000);
  });

  test('timeouts are retried unless the caller says not to', () => {
    expect(retryDelayMs(e('timeout'), 0)).toBe(500);
    expect(retryDelayMs(e('timeout'), 0, false)).toBeNull();
  });

  test('no connection, HTTP 4xx and unreadable answers are not retried', () => {
    expect(retryDelayMs(e('offline'), 0)).toBeNull();
    expect(retryDelayMs(e('http', { status: 404 }), 0)).toBeNull();
    expect(retryDelayMs(e('bad-response', { status: 200 }), 0)).toBeNull();
    expect(retryDelayMs(new Error('plain'), 0)).toBeNull();
    expect(retryDelayMs(null, 0)).toBeNull();
  });

  test('Retry-After replaces the backoff; one over the cap is not retried', () => {
    expect(retryDelayMs(e('rate-limited', { retryAfterMs: 2000 }), 0)).toBe(2000);
    expect(retryDelayMs(e('rate-limited', { retryAfterMs: 4000 }), 1)).toBe(4000);
    expect(retryDelayMs(e('rate-limited', { retryAfterMs: 60_000 }), 0)).toBeNull();
  });

  test('backoff never exceeds the cap', () => {
    retryPolicy.retries = 10;
    expect(retryDelayMs(e('http', { status: 502 }), 6)).toBe(4000);
  });

  test('Retry-After in seconds or as an HTTP date', () => {
    const now = Date.parse('2026-12-22T08:00:00Z');
    expect(parseRetryAfter('2', now)).toBe(2000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
    expect(parseRetryAfter('Tue, 22 Dec 2026 08:00:03 GMT', now)).toBe(3000);
    expect(parseRetryAfter('Tue, 22 Dec 2026 07:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter('', now)).toBeUndefined();
  });

  test('services are named from the URL', () => {
    expect(serviceOf(URL_N)).toBe('nominatim');
    expect(serviceOf(URL_P)).toBe('photon');
    expect(serviceOf('https://archive-api.open-meteo.com/v1/archive')).toBe('open-meteo');
    expect(serviceOf('https://overpass-api.de/api/interpreter')).toBe('overpass');
    expect(serviceOf('https://maps.mail.ru/osm/tools/overpass/api/interpreter')).toBe('overpass');
    expect(serviceOf('not a url')).toBeUndefined();
  });
});

describe('fetchJson errors say what failed', () => {
  test('no connection: offline, with the service', async () => {
    sequence([() => Promise.reject(new TypeError('Failed to fetch'))]);
    await expect(fetchJson(URL_P, {}, 1000)).rejects.toMatchObject({ kind: 'offline', service: 'photon' });
  });

  test('HTTP 404: http with the status, asked once', async () => {
    const f = sequence([async () => respond('gone', 404)]);
    await expect(fetchJson(URL_P, {}, 1000)).rejects.toMatchObject({ kind: 'http', status: 404, service: 'photon' });
    expect(f.fn).toHaveBeenCalledTimes(1);
  });

  test('an answer that is not JSON: bad-response', async () => {
    sequence([async () => respond('<html>', 200)]);
    await expect(fetchJson(URL_P, {}, 1000)).rejects.toMatchObject({ kind: 'bad-response', service: 'photon' });
  });

  test('a hang: timeout after the time limit, retried twice, then given up', async () => {
    fakeClock();
    const times: number[] = [];
    vi.stubGlobal('fetch', vi.fn((input: string | URL, init?: RequestInit) => {
      times.push(Date.now());
      return hangingFetch(input, init);
    }));
    const seen = fetchJson(URL_P, {}, 1000).catch((e: unknown) => e);
    // 1 s timeout, 0.5 s wait, 1 s timeout, 1 s wait, 1 s timeout.
    await vi.advanceTimersByTimeAsync(4500);
    expect(await seen).toMatchObject({ kind: 'timeout', service: 'photon' });
    expect(times.map((t) => t - times[0])).toEqual([0, 1500, 3500]);
  });

  test('retry: false asks once', async () => {
    const f = sequence([async () => respond('busy', 503)]);
    await expect(fetchJson(URL_P, {}, 1000, undefined, { retry: false })).rejects.toMatchObject({ status: 503 });
    expect(f.fn).toHaveBeenCalledTimes(1);
  });
});

describe('429 then 200', () => {
  test('waits the Retry-After, then succeeds', async () => {
    fakeClock();
    const f = sequence([async () => respond('slow down', 429, { 'Retry-After': '2' }), async () => respond({ ok: 1 })]);
    const p = fetchJson<{ ok: number }>(URL_P, {}, 5000);
    await vi.advanceTimersByTimeAsync(2000);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(f.times[1] - f.times[0]).toBe(2000);
  });

  test('a Retry-After over the cap is not waited for: the error carries it', async () => {
    const f = sequence([async () => respond('slow down', 429, { 'Retry-After': '120' })]);
    await expect(fetchJson(URL_P, {}, 5000)).rejects.toMatchObject({ kind: 'rate-limited', retryAfterMs: 120_000 });
    expect(f.fn).toHaveBeenCalledTimes(1);
  });

  test('Nominatim retries keep at most 1 request per second', async () => {
    fakeClock();
    const gate = new Gate(1100);
    const f = sequence([
      async () => respond('busy', 503),
      async () => respond('slow down', 429, { 'Retry-After': '0' }),
      async () => respond({ ok: 1 }),
    ]);
    const p = gatedFetchJson<{ ok: number }>(gate, URL_N, {}, 5000);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(f.times).toHaveLength(3);
    for (let i = 1; i < f.times.length; i++) expect(f.times[i] - f.times[i - 1]).toBeGreaterThanOrEqual(1100);
  });

  test('lakeAt: Nominatim answers 429 once, then the lake', async () => {
    fakeClock();
    const f = sequence([
      async () => respond('slow down', 429, { 'Retry-After': '1' }),
      async () => respond(reverseMendota),
    ]);
    const p = lakeAt(MENDOTA);
    // The 1 s Retry-After, then the gate's turn (a 0 ms timer).
    await vi.advanceTimersByTimeAsync(1500);
    expect((await p)?.name).toBe('Lake Mendota');
    expect(f.urls.every((u) => u.includes('nominatim.openstreetmap.org/reverse'))).toBe(true);
    expect(f.fn).toHaveBeenCalledTimes(2);
  });
});

describe('lakeAt has an overall deadline', () => {
  test('the app deadline is 12 s', () => {
    expect(LAKE_DEADLINE_MS).toBe(12_000);
  });

  test('every service hangs: a timeout error at 12 s, not before', async () => {
    fakeClock();
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    let settled = false;
    const p = lakeAt(MENDOTA).finally(() => (settled = true));
    const seen = p.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(LAKE_DEADLINE_MS - 100);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    const err = await seen;
    expect(err).toBeInstanceOf(LakeError);
    expect(err).toMatchObject({ kind: 'timeout' });
    expect(classifyError(err)).not.toBe('no-lake');
  });

  test('a short deadline holds with real timers', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    const t0 = Date.now();
    await expect(lakeAt(MENDOTA, undefined, { deadlineMs: 150 })).rejects.toMatchObject({ kind: 'timeout' });
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  test('a result cut short by the deadline is not cached', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    await expect(lakeAt(MENDOTA, undefined, { deadlineMs: 50 })).rejects.toMatchObject({ kind: 'timeout' });
    sequence([async () => respond(reverseMendota)]);
    expect((await lakeAt(MENDOTA))?.name).toBe('Lake Mendota');
  });

  test('abort still aborts, with an AbortError, not a timeout', async () => {
    const fn = vi.fn(hangingFetch);
    vi.stubGlobal('fetch', fn);
    const ctl = new AbortController();
    const p = lakeAt(MENDOTA, ctl.signal);
    await sleep(20);
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    for (const call of fn.mock.calls) expect((call[1] as RequestInit).signal?.aborted).toBe(true);
  });

  test('abort during a backoff wait stops at once, with no more requests', async () => {
    retryPolicy.baseMs = 10_000;
    retryPolicy.maxMs = 10_000;
    const f = sequence([async () => respond('busy', 503)]);
    const ctl = new AbortController();
    const p = lakeAt(MENDOTA, ctl.signal, { deadlineMs: 60_000 });
    await sleep(30);
    const calls = f.fn.mock.calls.length;
    const t0 = Date.now();
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(200);
    await sleep(30);
    expect(f.fn.mock.calls.length).toBe(calls);
  });
});

describe('an offline lookup is classified offline', () => {
  test('every request fails to connect: kind offline, and the UI reads it as offline', async () => {
    sequence([() => Promise.reject(new TypeError('Failed to fetch'))]);
    const err = await lakeAt(MENDOTA).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LakeError);
    expect(err).toMatchObject({ kind: 'offline' });
    expect(classifyError(err)).toBe('offline');
  });

  test('offline search: kind offline too', async () => {
    sequence([() => Promise.reject(new TypeError('Failed to fetch'))]);
    const err = await searchPlaces('Lake Mendota').catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'offline' });
    expect(classifyError(err)).toBe('offline');
  });

  test('a rate-limited lookup reads as busy', async () => {
    retryPolicy.retries = 0;
    sequence([async () => respond('slow down', 429)]);
    const err = await lakeAt(MENDOTA).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'rate-limited' });
    expect(classifyError(err)).toBe('busy');
  });
});

describe('search has an overall deadline', () => {
  test('Photon and Nominatim hang: timeout, naming the service that was running', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    await expect(searchPlaces('Lake Mendota', undefined, 100)).rejects.toMatchObject({ kind: 'timeout', service: 'photon' });
  });
});

describe('a Photon that never answers does not use up the deadline', () => {
  /** Answers each host from `by`; Photon hangs. Records when each host was asked. */
  function routed(by: Record<string, () => Promise<Response>>) {
    const calls: { host: string; path: string; at: number }[] = [];
    const t0 = Date.now();
    const fn = vi.fn((input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      calls.push({ host: u.host, path: u.pathname, at: Date.now() - t0 });
      if (u.host.includes('photon')) return hangingFetch(input, init);
      const key = Object.keys(by).find((k) => u.host.includes(k));
      return key ? by[key]() : Promise.reject(new TypeError('Failed to fetch'));
    });
    vi.stubGlobal('fetch', fn);
    return calls;
  }

  test('search: Photon hangs, Nominatim answers: results before the 10 s deadline, one Photon request', async () => {
    fakeClock();
    const calls = routed({ nominatim: async () => respond(searchMonona) });
    const p = searchPlaces('Lake Monona');
    await vi.advanceTimersByTimeAsync(7000);
    const places = await p;
    expect(places[0].label).toContain('Lake Monona');
    expect(calls.filter((c) => c.host.includes('photon'))).toHaveLength(1);
    const nom = calls.find((c) => c.host.includes('nominatim'));
    // Photon times out at 6 s; Nominatim follows at once (the gate adds a 0 ms timer).
    expect(nom!.at).toBeLessThan(6500);
  });

  test('lakeAt: Photon hangs after a reverse lookup with no water: Overpass is still asked and finds the lake', async () => {
    fakeClock();
    const calls = routed({
      nominatim: async () => respond({ error: 'Unable to geocode' }),
      'overpass-api.de': async () => respond(overpassMendota),
    });
    const p = lakeAt(MENDOTA);
    await vi.advanceTimersByTimeAsync(LAKE_DEADLINE_MS);
    expect((await p)?.name).toBe('Lake Mendota');
    expect(calls.filter((c) => c.host.includes('photon'))).toHaveLength(1);
    const over = calls.find((c) => c.host.includes('overpass'));
    expect(over).toBeDefined();
    expect(over!.at).toBeLessThan(LAKE_DEADLINE_MS);
  });
});

describe('mainError picks the failure that explains the most', () => {
  const e = (kind: LakeError['kind'], service: 'nominatim' | 'photon' | 'overpass') =>
    new LakeError(kind, undefined, { kind, service });

  test('all offline: offline', () => {
    expect(mainError([e('offline', 'nominatim'), e('offline', 'overpass')]).kind).toBe('offline');
  });

  test('one offline, one HTTP error: the HTTP error, with its service', () => {
    expect(mainError([e('offline', 'nominatim'), e('http', 'overpass')])).toMatchObject({ kind: 'http', service: 'overpass' });
  });

  test('rate-limited wins over timeout, timeout over http', () => {
    expect(mainError([e('http', 'overpass'), e('timeout', 'photon')]).kind).toBe('timeout');
    expect(mainError([e('timeout', 'photon'), e('rate-limited', 'nominatim')])).toMatchObject({
      kind: 'rate-limited',
      service: 'nominatim',
    });
  });

  test('a single error passes through unchanged', () => {
    const one = e('http', 'overpass');
    expect(mainError([one])).toBe(one);
  });
});

describe('deadline', () => {
  test('expired is true only when the deadline, not the parent, aborted', async () => {
    const parent = new AbortController();
    const a = deadline(10, parent.signal);
    parent.abort();
    await sleep(20);
    expect(a.signal.aborted).toBe(true);
    expect(a.expired()).toBe(false);
    a.done();

    const b = deadline(10);
    await sleep(20);
    expect(b.signal.aborted).toBe(true);
    expect(b.expired()).toBe(true);
    b.done();
  });
});
