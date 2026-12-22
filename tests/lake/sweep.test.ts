// The sweep script's own parts: the saving, spacing fetch and the judging.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cacheKey, createSweepFetch, isFailure, replay, USER_AGENT, type Saved } from '../../scripts/sweep/net';
import {
  cellInLake, checkWeather, distanceKm, gridCell, judgeLake, localDate, reverseSaid, type GridCell,
} from '../../scripts/sweep/classify';
import { POINTS } from '../../scripts/sweep/points';
import type { DayWeather, Lake } from '../../src/core/types';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'nilas-sweep-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A clock that only moves when the sweep fetch sleeps. */
function fakeClock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
}

describe('createSweepFetch', () => {
  test('saves an answer, sends nilas-backtest as User-Agent, and replays it with no request', async () => {
    const seen: { url: string; ua: string | null }[] = [];
    const live = async (input: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(input), ua: new Headers(init?.headers).get('User-Agent') });
      return new Response('{"ok":1}', { status: 200 });
    };
    const a = createSweepFetch({ dir, live, ...fakeClock() });
    const r1 = await a.fetch('https://nominatim.openstreetmap.org/reverse?lat=1&lon=2');
    expect(await r1.json()).toEqual({ ok: 1 });
    expect(seen).toEqual([{ url: 'https://nominatim.openstreetmap.org/reverse?lat=1&lon=2', ua: USER_AGENT }]);
    expect(a.liveCount()).toBe(1);

    const b = createSweepFetch({ dir, live, offline: true, ...fakeClock() });
    const r2 = await b.fetch('https://nominatim.openstreetmap.org/reverse?lat=1&lon=2');
    expect(await r2.json()).toEqual({ ok: 1 });
    expect(seen).toHaveLength(1);
    expect(b.liveCount()).toBe(0);
    expect(b.log[0].fromCache).toBe(true);
  });

  test('offline: a request with no saved answer throws and sends nothing', async () => {
    let calls = 0;
    const f = createSweepFetch({ dir, offline: true, live: async () => { calls++; return new Response('{}'); } });
    await expect(f.fetch('https://photon.komoot.io/api/?q=x')).rejects.toThrow(/no saved answer/);
    expect(calls).toBe(0);
  });

  test('POST bodies are part of the key', async () => {
    expect(cacheKey('POST', 'https://overpass-api.de/api/interpreter', 'data=a'))
      .not.toBe(cacheKey('POST', 'https://overpass-api.de/api/interpreter', 'data=b'));
    expect(cacheKey('GET', 'https://x/', undefined)).toBe(cacheKey('GET', 'https://x/', ''));
  });

  test('live requests to one host start at least 1.1 s apart; other hosts do not wait', async () => {
    const clock = fakeClock();
    const starts: { host: string; t: number }[] = [];
    const live = async (input: string | URL | Request) => {
      starts.push({ host: new URL(String(input)).host, t: clock.now() });
      return new Response('[]');
    };
    const f = createSweepFetch({ dir, live, ...clock });
    await Promise.all([
      f.fetch('https://nominatim.openstreetmap.org/a'),
      f.fetch('https://nominatim.openstreetmap.org/b'),
      f.fetch('https://nominatim.openstreetmap.org/c'),
    ]);
    await f.fetch('https://photon.komoot.io/a');
    await f.fetch('https://photon.komoot.io/b');
    const nom = starts.filter((s) => s.host.startsWith('nominatim')).map((s) => s.t);
    const pho = starts.filter((s) => s.host.startsWith('photon')).map((s) => s.t);
    expect(nom[1] - nom[0]).toBeGreaterThanOrEqual(1100);
    expect(nom[2] - nom[1]).toBeGreaterThanOrEqual(1100);
    expect(pho[1] - pho[0]).toBeGreaterThanOrEqual(1100);
    // Photon's first request did not wait for Nominatim's lane.
    expect(pho[0]).toBe(nom[2]);
  });

  test('saved answers are replayed without waiting for the host gap', async () => {
    const clock = fakeClock();
    const live = async () => new Response('[]');
    const a = createSweepFetch({ dir, live, ...clock });
    await a.fetch('https://nominatim.openstreetmap.org/a');
    await a.fetch('https://nominatim.openstreetmap.org/b');
    const before = clock.now();
    const b = createSweepFetch({ dir, live, ...clock });
    await b.fetch('https://nominatim.openstreetmap.org/a');
    await b.fetch('https://nominatim.openstreetmap.org/b');
    expect(clock.now()).toBe(before);
  });

  test('a request the caller gave up on is saved as a hang and replays as one', async () => {
    const live = (_: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    const a = createSweepFetch({ dir, live });
    const ctl = new AbortController();
    const p = a.fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=q', signal: ctl.signal });
    setTimeout(() => ctl.abort(), 5);
    await expect(p).rejects.toThrow();
    expect(a.log[0].saved.outcome).toBe('hang');

    const b = createSweepFetch({ dir, offline: true });
    const ctl2 = new AbortController();
    const q = b.fetch('https://overpass-api.de/api/interpreter', { method: 'POST', body: 'data=q', signal: ctl2.signal });
    let settled = false;
    q.catch(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 10));
    expect(settled).toBe(false);
    ctl2.abort();
    await expect(q).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('a second copy that answered is not overwritten when the first copy is aborted', async () => {
    // The copy with a signal hangs until aborted; the one without answers.
    const live = (_: string | URL | Request, init?: RequestInit) =>
      init?.signal
        ? new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
        : Promise.resolve(new Response('{"ok":2}', { status: 200 }));
    const a = createSweepFetch({ dir, live, ...fakeClock() });
    const url = 'https://archive-api.open-meteo.com/v1/archive?latitude=1';
    const ctl = new AbortController();
    const first = a.fetch(url, { signal: ctl.signal });
    const second = await a.fetch(url);
    expect(await second.json()).toEqual({ ok: 2 });
    ctl.abort();
    await expect(first).rejects.toThrow();

    const b = createSweepFetch({ dir, offline: true });
    expect(await (await b.fetch(url)).json()).toEqual({ ok: 2 });
  });

  test('a network error is saved; --retry-failed asks again', async () => {
    let calls = 0;
    const failing = async () => { calls++; throw new TypeError('fetch failed'); };
    const a = createSweepFetch({ dir, live: failing });
    await expect(a.fetch('https://photon.komoot.io/x')).rejects.toThrow('fetch failed');
    const b = createSweepFetch({ dir, live: failing });
    await expect(b.fetch('https://photon.komoot.io/x')).rejects.toThrow(/saved/);
    expect(calls).toBe(1);
    const skip = createSweepFetch({ dir, retryFailed: (h) => h.includes('open-meteo'), live: failing });
    await expect(skip.fetch('https://photon.komoot.io/x')).rejects.toThrow(/saved/);
    expect(calls).toBe(1);
    const c = createSweepFetch({ dir, retryFailed: () => true, live: async () => { calls++; return new Response('{"features":[]}'); } });
    expect(await (await c.fetch('https://photon.komoot.io/x')).json()).toEqual({ features: [] });
    expect(calls).toBe(2);
    expect((await readdir(dir)).length).toBe(1);
  });

  test('isFailure: no answer, 429 and 5xx count; 200 and 404 do not', () => {
    const s = (o: Partial<Saved>): Saved => ({ v: 1, method: 'GET', url: 'u', outcome: 'answer', ms: 1, fetchedAt: '', ...o });
    expect(isFailure(s({ outcome: 'hang' }))).toBe(true);
    expect(isFailure(s({ outcome: 'network' }))).toBe(true);
    expect(isFailure(s({ status: 429 }))).toBe(true);
    expect(isFailure(s({ status: 502 }))).toBe(true);
    expect(isFailure(s({ status: 200 }))).toBe(false);
    expect(isFailure(s({ status: 404 }))).toBe(false);
  });

  test('replay keeps the status and Retry-After', async () => {
    const r = await replay({ v: 1, method: 'GET', url: 'u', outcome: 'answer', status: 429, retryAfter: '30', text: '{}', ms: 1, fetchedAt: '' });
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('30');
  });
});

const lake = (name: string | null, ring = [] as Lake['ring']): Lake => ({
  id: 'osm:way/1', name, center: { lat: 0, lon: 0 }, ring, areaKm2: 1, depthClass: 'small',
});

describe('judgeLake', () => {
  test('lakes', () => {
    expect(judgeLake('lake', /Mendota/, lake('Lake Mendota'), false)).toBe('pass');
    expect(judgeLake('lake', /Mendota/, lake('Yahara River'), false)).toBe('wrong-water');
    expect(judgeLake('lake', /Mendota/, lake(null), false)).toBe('wrong-water');
    expect(judgeLake('lake', /Mendota/, null, false)).toBe('miss');
    expect(judgeLake('lake', /Mendota/, null, true)).toBe('error');
  });
  test('rivers, sea and land', () => {
    expect(judgeLake('river', undefined, lake('Neva'), false)).toBe('river-as-lake');
    expect(judgeLake('river', undefined, null, false)).toBe('no-reason');
    expect(judgeLake('sea', undefined, lake('Chesapeake Bay'), false)).toBe('salt-as-lake');
    expect(judgeLake('sea', undefined, null, false)).toBe('no-reason');
    expect(judgeLake('land', undefined, null, false)).toBe('pass');
    expect(judgeLake('land', undefined, lake('X'), false)).toBe('land-as-lake');
  });
});

const day = (date: string, snow: number | null = 0, source: DayWeather['source'] = 'archive'): DayWeather => ({
  date, tMean: -1, tMin: -2, tMax: 0, snowfallCm: 0, snowDepthCm: snow, source,
});
const cell = (lat: number, lon: number, utcOffsetS = 0): GridCell => ({ lat, lon, elevationM: 100, utcOffsetS, timezone: 'UTC', rows: 3, nulls: {} });

describe('checkWeather', () => {
  const at = { lat: 47.5, lon: -87.5 };
  test('a full run with today and no gaps has no issues', () => {
    const days = [day('2026-12-21'), day('2026-12-22', 1, 'forecast'), day('2026-12-23', 1, 'forecast')];
    const c = checkWeather(days, '2026-12-21', '2026-12-23', '2026-12-22', [cell(47.5, -87.45)], at, '2026-12-22');
    expect(c).toMatchObject({ dayCount: 3, expectedDays: 3, todaySource: 'forecast', snowDepthNulls: 0, issues: [] });
  });
  test('finds a far cell, a short run, a late start, a missing today, snow nulls and a date shift', () => {
    const days = [day('2026-12-22', null)];
    const c = checkWeather(days, '2026-12-20', '2026-12-25', '2026-12-23', [cell(48.5, -87.5)], at, '2026-12-24');
    expect(c.issues.sort()).toEqual(['date-shift', 'far-cell', 'late-start', 'no-today', 'short-run', 'snow-nulls']);
  });
  test('a failed request', () => {
    expect(checkWeather(null, '2026-09-01', '2026-12-29', '2026-12-22', [], at, null).issues).toEqual(['weather-error']);
  });
});

describe('helpers', () => {
  test('distanceKm: 1 degree of latitude is about 111 km', () => {
    expect(distanceKm({ lat: 45, lon: 10 }, { lat: 46, lon: 10 })).toBeCloseTo(111.2, 0);
  });
  test('localDate crosses the date line by the UTC offset', () => {
    const noonUtc = Date.parse('2026-12-22T12:00:00Z');
    expect(localDate(noonUtc, 13 * 3600)).toBe('2026-12-23');
    expect(localDate(noonUtc, -9 * 3600)).toBe('2026-12-22');
    expect(localDate(noonUtc, null)).toBeNull();
  });
  test('gridCell reads the cell, offset and nulls of an Open-Meteo answer', () => {
    const c = gridCell({
      latitude: 47.5, longitude: -87.4, elevation: 183, utc_offset_seconds: -18000, timezone: 'America/Detroit',
      daily: { time: ['a', 'b'], snow_depth_mean: [null, 0.1], temperature_2m_mean: [1, 2] },
    })!;
    expect(c).toMatchObject({ lat: 47.5, lon: -87.4, elevationM: 183, utcOffsetS: -18000, rows: 2 });
    expect(c.nulls).toEqual({ snow_depth_mean: 1, temperature_2m_mean: 0 });
    expect(gridCell({ error: true })).toBeNull();
  });
  test('cellInLake needs an outline', () => {
    const ring = [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }, { lat: 1, lon: 0 }];
    expect(cellInLake(cell(0.5, 0.5), lake('x', ring))).toBe(true);
    expect(cellInLake(cell(2, 2), lake('x', ring))).toBe(false);
    expect(cellInLake(cell(0.5, 0.5), lake('x'))).toBeNull();
  });
  test('reverseSaid', () => {
    expect(reverseSaid({ category: 'waterway', type: 'river', name: 'Neva' })).toBe('waterway=river "Neva"');
    expect(reverseSaid({ error: 'Unable to geocode' })).toBe('error: Unable to geocode');
  });
});

describe('POINTS', () => {
  test('at least 80 points, unique slugs, every lake has a name pattern, coordinates in range', () => {
    expect(POINTS.length).toBeGreaterThanOrEqual(80);
    expect(new Set(POINTS.map((p) => p.slug)).size).toBe(POINTS.length);
    for (const p of POINTS) {
      expect(Math.abs(p.at.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(p.at.lon)).toBeLessThanOrEqual(180);
      if (p.expect === 'lake') expect(p.name, p.slug).toBeInstanceOf(RegExp);
    }
  });
  test('covers rivers, salt water, land, the southern hemisphere and the Arctic', () => {
    const n = (f: (p: (typeof POINTS)[number]) => boolean) => POINTS.filter(f).length;
    expect(n((p) => p.expect === 'river')).toBeGreaterThanOrEqual(5);
    expect(n((p) => p.expect === 'sea')).toBeGreaterThanOrEqual(10);
    expect(n((p) => p.expect === 'land')).toBeGreaterThanOrEqual(3);
    expect(n((p) => p.at.lat < 0)).toBeGreaterThanOrEqual(8);
    expect(n((p) => p.at.lat > 66.5)).toBeGreaterThanOrEqual(5);
  });
  test('no point in Texas', () => {
    // Texas lies roughly inside 25.8 to 36.5 N, 93.5 to 106.6 W.
    for (const p of POINTS) {
      const inTexasBox = p.at.lat > 25.8 && p.at.lat < 36.5 && p.at.lon > -106.6 && p.at.lon < -93.5;
      expect(inTexasBox, p.slug).toBe(false);
      expect(p.label).not.toMatch(/Texas|Houston/i);
    }
  });
});
