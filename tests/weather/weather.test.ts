import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { DayWeather } from '../../src/core/types';
import {
  WeatherError,
  createWeather,
  isWeatherError,
  seasonStart,
  stitch,
  type FetchLike,
  type StorageLike,
} from '../../src/core/weather';
import { addDays, daysBetween } from '../../src/core/weather/dates';
import { retryPolicy } from '../../src/core/lake/retry';

// These tests read one HTTP error as the final answer; retries have their own tests in retry.test.ts.
beforeEach(() => {
  retryPolicy.retries = 0;
});
afterEach(() => {
  retryPolicy.retries = 2;
});

// Captured from Open-Meteo on 2026-12-21 for Lake Mendota.
const load = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const ARCHIVE = load('mendota-archive.json'); // 2026-09-01 .. 2026-12-20
const FORECAST = load('mendota-forecast.json'); // past_days=92, forecast_days=7: 2026-09-20 .. 2026-12-27

const MENDOTA = { lat: 43.1, lon: -89.4 };
const NOW = Date.parse('2026-12-21T18:00:00Z');

type Reply = { status?: number; body: unknown } | Error;

function fakeFetch(route: (url: URL) => Reply) {
  const calls: URL[] = [];
  const fn: FetchLike = async (raw, init) => {
    const url = new URL(raw);
    calls.push(url);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const r = route(url);
    if (r instanceof Error) throw r;
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(text, { status: r.status ?? 200 });
  };
  return { fn, calls };
}

const fixtures = (url: URL): Reply =>
  url.hostname.startsWith('archive') ? { body: ARCHIVE } : { body: FORECAST };

function memStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
  };
}

/** Copy of a fixture with chosen days blanked out, as the archive does while it lags. */
function blank(body: Record<string, unknown>, dates: string[]): Record<string, unknown> {
  const copy = structuredClone(body) as { daily: Record<string, unknown[]> };
  const time = copy.daily.time as string[];
  for (const d of dates) {
    const i = time.indexOf(d);
    for (const k of Object.keys(copy.daily)) if (k !== 'time') copy.daily[k][i] = null;
  }
  return copy;
}

function expectContiguous(days: DayWeather[], from: string, to: string) {
  expect(days[0].date).toBe(from);
  expect(days.at(-1)!.date).toBe(to);
  expect(days.length).toBe(daysBetween(from, to) + 1);
  days.forEach((d, i) => expect(d.date).toBe(addDays(from, i)));
}

describe('seasonStart', () => {
  test('north: 1 September of the season holding today', () => {
    expect(seasonStart(MENDOTA, '2026-12-21')).toBe('2026-09-01');
    expect(seasonStart(MENDOTA, '2027-02-10')).toBe('2026-09-01');
    expect(seasonStart(MENDOTA, '2026-09-01')).toBe('2026-09-01');
    expect(seasonStart(MENDOTA, '2026-08-31')).toBe('2025-09-01');
  });
  test('south: 1 March', () => {
    const at = { lat: -45, lon: 170 };
    expect(seasonStart(at, '2026-07-15')).toBe('2026-03-01');
    expect(seasonStart(at, '2026-02-28')).toBe('2025-03-01');
    expect(seasonStart(at, '2026-03-01')).toBe('2026-03-01');
  });
});

describe('fetchWeather with Lake Mendota fixtures', () => {
  test('stitches archive and forecast into one run, archive first', async () => {
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const days = await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27');

    expectContiguous(days, '2026-09-01', '2026-12-27');
    expect(days.filter((d) => d.source === 'archive').at(-1)!.date).toBe('2026-12-20');
    expect(days.filter((d) => d.source === 'forecast')[0].date).toBe('2026-12-21');
    expect(days.find((d) => d.date === '2026-11-15')!.source).toBe('archive');

    // archive values win where both sources have the day
    const dec18 = days.find((d) => d.date === '2026-12-18')!;
    expect(dec18).toMatchObject({ tMean: -3.5, tMin: -6.6, tMax: -0.7, source: 'archive' });
    // snow depth comes in metres and goes out in cm
    expect(days.find((d) => d.date === '2026-12-17')).toMatchObject({ snowfallCm: 2.59, snowDepthCm: 3 });

    for (const d of days) {
      expect(d.tMin).toBeLessThanOrEqual(d.tMean);
      expect(d.tMax).toBeGreaterThanOrEqual(d.tMean);
      expect(d.snowfallCm).toBeGreaterThanOrEqual(0);
    }

    expect(f.calls).toHaveLength(2);
    const a = f.calls.find((u) => u.hostname === 'archive-api.open-meteo.com')!;
    expect(a.pathname).toBe('/v1/archive');
    expect(a.searchParams.get('start_date')).toBe('2026-09-01');
    expect(a.searchParams.get('end_date')).toBe('2026-12-20');
    expect(a.searchParams.get('timezone')).toBe('auto');
    expect(a.searchParams.get('daily')).toContain('snow_depth_mean');
    const fc = f.calls.find((u) => u.hostname === 'api.open-meteo.com')!;
    expect(fc.pathname).toBe('/v1/forecast');
    expect(fc.searchParams.get('past_days')).toBe('92');
    expect(fc.searchParams.get('forecast_days')).toBe('7');
  });

  test('forecast fills the days the archive has not caught up on', async () => {
    const lag = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
    const f = fakeFetch((u) => (u.hostname.startsWith('archive') ? { body: blank(ARCHIVE, lag) } : { body: FORECAST }));
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const days = await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27');
    expectContiguous(days, '2026-09-01', '2026-12-27');
    expect(days.find((d) => d.date === '2026-12-15')!.source).toBe('archive');
    for (const d of lag) expect(days.find((x) => x.date === d)!.source).toBe('forecast');
    expect(days.find((d) => d.date === '2026-12-18')!.tMean).toBe(-2.9); // forecast's value
  });

  test('a day neither source has is filled in, not skipped', async () => {
    const f = fakeFetch((u) =>
      u.hostname.startsWith('archive') ? { body: blank(ARCHIVE, ['2026-09-10']) } : { body: FORECAST },
    );
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const days = await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27');
    expectContiguous(days, '2026-09-01', '2026-12-27');
    const [d9, d10, d11] = days.slice(8, 11);
    expect(d10.date).toBe('2026-09-10');
    expect(d10.tMean).toBeCloseTo((d9.tMean + d11.tMean) / 2, 1);
    expect(d10.snowfallCm).toBe(0);
  });

  test('an old range only asks the archive', async () => {
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const days = await w.fetchWeather(MENDOTA, '2026-09-01', '2026-10-31');
    expectContiguous(days, '2026-09-01', '2026-10-31');
    expect(f.calls.map((u) => u.hostname)).toEqual(['archive-api.open-meteo.com']);
    expect(days.every((d) => d.source === 'archive')).toBe(true);
  });

  test('a future range only asks the forecast and is cut to the range', async () => {
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const days = await w.fetchWeather(MENDOTA, '2026-12-22', '2026-12-24');
    expectContiguous(days, '2026-12-22', '2026-12-24');
    expect(f.calls.map((u) => u.hostname)).toEqual(['api.open-meteo.com']);
    expect(f.calls[0].searchParams.get('past_days')).toBe('0');
    expect(f.calls[0].searchParams.get('forecast_days')).toBe('4');
  });

  test('days past the forecast horizon are dropped, not invented', async () => {
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const days = await w.fetchWeather(MENDOTA, '2026-12-01', '2027-01-15');
    expect(days.at(-1)!.date).toBe('2026-12-27');
    expect(f.calls.find((u) => u.hostname === 'api.open-meteo.com')!.searchParams.get('forecast_days')).toBe('16');
  });

  test('coordinates are rounded to two decimals', async () => {
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    await w.fetchWeather({ lat: 43.104999, lon: -89.398765 }, '2026-09-01', '2026-10-01');
    expect(f.calls[0].searchParams.get('latitude')).toBe('43.1');
    expect(f.calls[0].searchParams.get('longitude')).toBe('-89.4');
  });
});

describe('cache', () => {
  test('a repeat call is served from memory', async () => {
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    const a = await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27');
    const b = await w.fetchWeather({ lat: 43.1001, lon: -89.4001 }, '2026-09-01', '2026-12-27');
    expect(b).toEqual(a);
    expect(f.calls).toHaveLength(2);
    // callers cannot change the cached copy
    b[0].tMean = 99;
    expect((await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27'))[0].tMean).not.toBe(99);
  });

  test('persists to storage and survives a reload', async () => {
    const storage = memStorage();
    const f1 = fakeFetch(fixtures);
    await createWeather({ fetch: f1.fn, now: () => NOW, storage }).fetchWeather(MENDOTA, '2026-09-01', '2026-12-27');
    expect([...storage.data.keys()]).toEqual(['wx1:43.1,-89.4:2026-09-01:2026-12-27']);

    const f2 = fakeFetch(() => new TypeError('should not fetch'));
    const days = await createWeather({ fetch: f2.fn, now: () => NOW + 60_000, storage }).fetchWeather(
      MENDOTA,
      '2026-09-01',
      '2026-12-27',
    );
    expect(days).toHaveLength(118);
    expect(f2.calls).toHaveLength(0);
  });

  test('recent ranges expire after a few hours, old ones do not', async () => {
    let now = NOW;
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => now, storage: memStorage() });
    await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27'); // 2 calls
    await w.fetchWeather(MENDOTA, '2026-09-01', '2026-10-31'); // 1 call
    now += 4 * 3_600_000;
    await w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27'); // expired: 2 more
    await w.fetchWeather(MENDOTA, '2026-09-01', '2026-10-31'); // still fresh
    expect(f.calls).toHaveLength(5);
  });

  test('broken or full storage never breaks a fetch', async () => {
    const bad: StorageLike = {
      getItem: () => '{not json',
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
      length: 0,
      key: () => null,
    };
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: bad });
    expect(await w.fetchWeather(MENDOTA, '2026-09-01', '2026-10-01')).toHaveLength(31);
  });

  test('clearCache forgets everything', async () => {
    const storage = memStorage();
    const f = fakeFetch(fixtures);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage });
    await w.fetchWeather(MENDOTA, '2026-09-01', '2026-10-01');
    storage.setItem('other-app', 'keep');
    w.clearCache();
    expect([...storage.data.keys()]).toEqual(['other-app']);
    await w.fetchWeather(MENDOTA, '2026-09-01', '2026-10-01');
    expect(f.calls).toHaveLength(2);
  });
});

describe('errors', () => {
  async function failure(route: (u: URL) => Reply, from = '2026-09-01', to = '2026-12-27', signal?: AbortSignal) {
    const f = fakeFetch(route);
    const w = createWeather({ fetch: f.fn, now: () => NOW, storage: null });
    try {
      await w.fetchWeather(MENDOTA, from, to, signal);
    } catch (e) {
      expect(isWeatherError(e)).toBe(true);
      return { err: e as WeatherError, calls: f.calls };
    }
    throw new Error('expected a failure');
  }

  test('bad input is refused before any request', async () => {
    for (const [from, to] of [
      ['2026-12-27', '2026-09-01'],
      ['2026-13-01', '2026-12-01'],
      ['yesterday', '2026-12-01'],
    ]) {
      const { err, calls } = await failure(fixtures, from, to);
      expect(err.kind).toBe('bad-input');
      expect(calls).toHaveLength(0);
    }
    const w = createWeather({ fetch: fakeFetch(fixtures).fn, now: () => NOW, storage: null });
    await expect(w.fetchWeather({ lat: 95, lon: 0 }, '2026-09-01', '2026-10-01')).rejects.toMatchObject({
      kind: 'bad-input',
    });
  });

  test('network failure is offline', async () => {
    const { err } = await failure(() => new TypeError('Failed to fetch'));
    expect(err.kind).toBe('offline');
    expect(err.message).toMatch(/connection/);
  });

  test('429 is rate-limited', async () => {
    const { err } = await failure((u) =>
      u.hostname.startsWith('archive') ? { status: 429, body: { error: true, reason: 'Too many' } } : { body: FORECAST },
    );
    expect(err).toMatchObject({ kind: 'rate-limited', status: 429, detail: 'Too many' });
  });

  test('400 carries the service reason as detail', async () => {
    const { err } = await failure(() => ({ status: 400, body: { error: true, reason: 'Parameter x is out of range' } }));
    expect(err).toMatchObject({ kind: 'bad-input', status: 400, detail: 'Parameter x is out of range' });
  });

  test('500 with an HTML page is an http error', async () => {
    const { err } = await failure(() => ({ status: 502, body: '<html>Bad gateway</html>' }));
    expect(err).toMatchObject({ kind: 'http', status: 502 });
  });

  test('odd bodies are bad-response', async () => {
    expect((await failure(() => ({ body: 'not json' }))).err.kind).toBe('bad-response');
    expect((await failure(() => ({ body: { hourly: {} } }))).err.kind).toBe('bad-response');
  });

  test('empty data is no-data', async () => {
    const empty = { daily: { time: ['2026-09-01'], temperature_2m_mean: [null] } };
    expect((await failure(() => ({ body: empty }))).err.kind).toBe('no-data');
  });

  test('aborting gives an aborted error', async () => {
    const ac = new AbortController();
    ac.abort();
    const { err, calls } = await failure(fixtures, undefined, undefined, ac.signal);
    expect(err.kind).toBe('aborted');
    expect(calls).toHaveLength(0);

    const ac2 = new AbortController();
    const f = fakeFetch(fixtures);
    const slow: FetchLike = (url, init) => {
      ac2.abort();
      return f.fn(url, init);
    };
    const w = createWeather({ fetch: slow, now: () => NOW, storage: null });
    await expect(w.fetchWeather(MENDOTA, '2026-09-01', '2026-12-27', ac2.signal)).rejects.toMatchObject({
      kind: 'aborted',
    });
  });

  test('every message is plain text fit for the UI', async () => {
    const { err } = await failure(() => ({ status: 503, body: {} }));
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('WeatherError');
    expect(err.message.length).toBeGreaterThan(10);
    expect(err.message).not.toMatch(/503|open-meteo|json/i);
  });
});

describe('stitch', () => {
  const row = (date: string, t: number, source: DayWeather['source']): DayWeather => ({
    date, tMean: t, tMin: t - 2, tMax: t + 2, snowfallCm: 1, snowDepthCm: 5, source,
  });

  test('trims to the range and to the days that exist', () => {
    const a = new Map([['2026-11-02', row('2026-11-02', 1, 'archive')]]);
    const f = new Map([
      ['2026-10-30', row('2026-10-30', 9, 'forecast')],
      ['2026-11-04', row('2026-11-04', 3, 'forecast')],
    ]);
    const out = stitch(a, f, '2026-11-01', '2026-11-10', '2026-11-03');
    expect(out.map((d) => [d.date, d.tMean, d.source])).toEqual([
      ['2026-11-02', 1, 'archive'],
      ['2026-11-03', 2, 'forecast'],
      ['2026-11-04', 3, 'forecast'],
    ]);
  });

  test('nothing in range gives an empty list', () => {
    expect(stitch(new Map(), new Map(), '2026-11-01', '2026-11-02', '2026-11-01')).toEqual([]);
  });
});
