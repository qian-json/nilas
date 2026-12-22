// Open-Meteo requests: a second copy of a request with no answer after 8 s,
// retries after 429, 5xx and timeouts, a 25 s limit for the whole call, and
// errors that say what failed.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { APP_WEATHER, WEATHER_DEADLINE_MS, WeatherError, createWeather, type FetchLike } from '../../src/core/weather';
import { HEDGE_MS } from '../../src/core/weather/openmeteo';
import { retryPolicy } from '../../src/core/lake/retry';
import { classifyError } from '../../src/app/ui/flow';

const load = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const ARCHIVE = load('mendota-archive.json');
const FORECAST = load('mendota-forecast.json');
const MENDOTA = { lat: 43.1, lon: -89.4 };
const NOW = Date.parse('2026-12-21T18:00:00Z');
const FROM = '2026-09-01';
const TO = '2026-12-28';
const APP_POLICY = { ...retryPolicy };

type Kind = 'archive' | 'forecast';
type Reply = (signal?: AbortSignal) => Promise<Response>;

const ok = (kind: Kind): Reply => async () => new Response(JSON.stringify(kind === 'archive' ? ARCHIVE : FORECAST));
const status = (code: number, headers: Record<string, string> = {}): Reply => async () =>
  new Response(JSON.stringify({ error: true, reason: 'test' }), { status: code, headers });
const hang: Reply = (signal) =>
  new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
/** Answers after `ms`, unless aborted first. */
const slow = (kind: Kind, ms: number): Reply => (signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(new Response(JSON.stringify(kind === 'archive' ? ARCHIVE : FORECAST))), ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
const offline: Reply = async () => {
  throw new TypeError('Failed to fetch');
};

/** A fetch that answers each service from its own list, in order, repeating the last reply. */
function fakeFetch(script: Record<Kind, Reply[]>) {
  const calls: { kind: Kind; at: number }[] = [];
  const fn: FetchLike = (raw, init) => {
    const kind: Kind = new URL(raw).hostname.startsWith('archive') ? 'archive' : 'forecast';
    const n = calls.filter((c) => c.kind === kind).length;
    calls.push({ kind, at: Date.now() });
    const list = script[kind];
    return list[Math.min(n, list.length - 1)](init?.signal);
  };
  const of = (kind: Kind) => calls.filter((c) => c.kind === kind);
  return { fn, calls, of };
}

function client(fn: FetchLike, more: { timeoutMs?: number; deadlineMs?: number; hedgeMs?: number } = {}) {
  return createWeather({ fetch: fn, now: () => NOW, storage: null, ...APP_WEATHER, ...more });
}

/** Fakes timers and the clock only; response bodies still read on the real event loop. */
function fakeClock(): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW });
}

beforeEach(() => Object.assign(retryPolicy, APP_POLICY));
afterEach(() => {
  vi.useRealTimers();
  Object.assign(retryPolicy, APP_POLICY);
});

describe('timeouts', () => {
  test('the app limits: a second copy after 8 s, 25 s for the whole call, with retries, no per-request cut', () => {
    expect(HEDGE_MS).toBe(8_000);
    expect(WEATHER_DEADLINE_MS).toBe(25_000);
    expect(APP_WEATHER).toEqual({ hedgeMs: 8_000, deadlineMs: 25_000, retry: true });
  });

  test('without the app limits, createWeather keeps one attempt and no time limit, for bulk callers', async () => {
    const f = fakeFetch({ archive: [status(503)], forecast: [ok('forecast')] });
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    await expect(w.fetchWeather(MENDOTA, FROM, TO)).rejects.toMatchObject({ kind: 'http', status: 503 });
    expect(f.of('archive')).toHaveLength(1);
  });

  test('with a per-request timeoutMs, a request that hangs times out at that limit', async () => {
    fakeClock();
    retryPolicy.retries = 0;
    const f = fakeFetch({ archive: [hang], forecast: [ok('forecast')] });
    const seen = client(f.fn, { timeoutMs: 10_000, hedgeMs: undefined }).fetchWeather(MENDOTA, FROM, TO).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    const err = await seen;
    expect(err).toBeInstanceOf(WeatherError);
    expect(err).toMatchObject({ kind: 'timeout', service: 'open-meteo' });
  });

  test('a slow answer (19.5 s, the slowest in the sweep) is not cut off', async () => {
    fakeClock();
    const f = fakeFetch({ archive: [slow('archive', 19_500), hang], forecast: [ok('forecast')] });
    const p = client(f.fn).fetchWeather(MENDOTA, FROM, TO);
    await vi.advanceTimersByTimeAsync(19_500);
    const days = await p;
    expect(days[0].date).toBe(FROM);
    // The first request at 0 s, a second copy at 8 s; the first one answered.
    expect(f.of('archive').map((c) => c.at - NOW)).toEqual([0, HEDGE_MS]);
  });

  test('a stuck request: the second copy sent at 8 s gives the weather', async () => {
    fakeClock();
    const f = fakeFetch({ archive: [hang, ok('archive')], forecast: [ok('forecast')] });
    let settled = false;
    const p = client(f.fn)
      .fetchWeather(MENDOTA, FROM, TO)
      .finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(HEDGE_MS - 100);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    const days = await p;
    expect(days[0].date).toBe(FROM);
    expect(f.of('archive').map((c) => c.at - NOW)).toEqual([0, HEDGE_MS]);
    // The forecast answered at once, so it got no second copy.
    expect(f.of('forecast')).toHaveLength(1);
  });

  test('both copies hang: the call gives up at the 25 s limit, not before', async () => {
    fakeClock();
    const f = fakeFetch({ archive: [hang], forecast: [hang] });
    let settled = false;
    const seen = client(f.fn)
      .fetchWeather(MENDOTA, FROM, TO)
      .finally(() => (settled = true))
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(WEATHER_DEADLINE_MS - 100);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await seen).toMatchObject({ kind: 'timeout', service: 'open-meteo' });
    expect(f.of('archive').map((c) => c.at - NOW)).toEqual([0, HEDGE_MS]);
  });

  test('the first copy fails while the second still runs: the second gives the weather', async () => {
    fakeClock();
    // Copy 1 hangs until 9 s, then the connection drops; copy 2 (sent at 8 s) answers at 10 s.
    const drop: Reply = (signal) =>
      new Promise((_, reject) => {
        const t = setTimeout(() => reject(new TypeError('Failed to fetch')), 9_000);
        signal?.addEventListener('abort', () => clearTimeout(t));
      });
    const f = fakeFetch({ archive: [drop, slow('archive', 2_000)], forecast: [ok('forecast')] });
    const p = client(f.fn).fetchWeather(MENDOTA, FROM, TO);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await p)[0].date).toBe(FROM);
  });

  test('a short limit holds with real timers', async () => {
    const f = fakeFetch({ archive: [hang], forecast: [hang] });
    const t0 = Date.now();
    await expect(client(f.fn, { deadlineMs: 100 }).fetchWeather(MENDOTA, FROM, TO)).rejects.toMatchObject({
      kind: 'timeout',
    });
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('retries', () => {
  test('429 then 200: waits the Retry-After, then succeeds', async () => {
    fakeClock();
    const f = fakeFetch({ archive: [status(429, { 'Retry-After': '3' }), ok('archive')], forecast: [ok('forecast')] });
    const p = client(f.fn).fetchWeather(MENDOTA, FROM, TO);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await p).length).toBeGreaterThan(100);
    expect(f.of('archive').map((c) => c.at - NOW)).toEqual([0, 3000]);
  });

  test('503, 503, 200: two retries after 0.5 s and 1 s', async () => {
    fakeClock();
    const f = fakeFetch({ archive: [status(503), status(503), ok('archive')], forecast: [ok('forecast')] });
    const p = client(f.fn).fetchWeather(MENDOTA, FROM, TO);
    await vi.advanceTimersByTimeAsync(1500);
    expect((await p).length).toBeGreaterThan(100);
    expect(f.of('archive').map((c) => c.at - NOW)).toEqual([0, 500, 1500]);
  });

  test('503 three times: an http error with the status, after 3 requests', async () => {
    fakeClock();
    const f = fakeFetch({ archive: [status(503)], forecast: [ok('forecast')] });
    const seen = client(f.fn).fetchWeather(MENDOTA, FROM, TO).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await seen).toMatchObject({ kind: 'http', status: 503, service: 'open-meteo' });
    expect(f.of('archive')).toHaveLength(3);
  });

  test('a Retry-After over 4 s is not waited for: rate-limited, with the wait', async () => {
    const f = fakeFetch({ archive: [status(429, { 'Retry-After': '60' })], forecast: [ok('forecast')] });
    const err = await client(f.fn).fetchWeather(MENDOTA, FROM, TO).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'rate-limited', retryAfterMs: 60_000 });
    expect(classifyError(err)).toBe('busy');
    expect(f.of('archive')).toHaveLength(1);
  });

  test('HTTP 400 is not retried', async () => {
    const f = fakeFetch({ archive: [status(400)], forecast: [ok('forecast')] });
    await expect(client(f.fn).fetchWeather(MENDOTA, FROM, TO)).rejects.toMatchObject({ kind: 'bad-input' });
    expect(f.of('archive')).toHaveLength(1);
  });

  test('offline: not retried, kind offline, and the UI reads it as offline', async () => {
    const f = fakeFetch({ archive: [offline], forecast: [offline] });
    const err = await client(f.fn).fetchWeather(MENDOTA, FROM, TO).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'offline', service: 'open-meteo' });
    expect(classifyError(err)).toBe('offline');
    expect(f.calls).toHaveLength(2);
  });
});

describe('abort still aborts', () => {
  test('during a hang', async () => {
    const f = fakeFetch({ archive: [hang], forecast: [hang] });
    const ctl = new AbortController();
    const p = client(f.fn).fetchWeather(MENDOTA, FROM, TO, ctl.signal);
    setTimeout(() => ctl.abort(), 10);
    const err = await p.catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'aborted' });
    expect(classifyError(err)).toBe('aborted');
  });

  test('during a backoff wait: at once, with no more requests', async () => {
    retryPolicy.baseMs = 10_000;
    retryPolicy.maxMs = 10_000;
    const f = fakeFetch({ archive: [status(503)], forecast: [status(503)] });
    const ctl = new AbortController();
    const p = client(f.fn, { deadlineMs: 60_000 }).fetchWeather(MENDOTA, FROM, TO, ctl.signal);
    await new Promise((r) => setTimeout(r, 30));
    const t0 = Date.now();
    ctl.abort();
    await expect(p).rejects.toMatchObject({ kind: 'aborted' });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(f.calls).toHaveLength(2);
  });
});
