// The demo lakes have a saved copy of the weather (src/data). The app's weather
// client gives a point on a demo lake a short deadline, so on a hung network
// the saved copy shows within 8 s instead of after the 25 s deadline.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  APP_WEATHER,
  SAVED_COPY_WEATHER,
  WEATHER_DEADLINE_MS,
  WeatherError,
  clearWeatherCache,
  createWeather,
  fetchWeather,
  savedCopyLimits,
  seasonStart,
  type FetchLike,
} from '../../src/core/weather';
import { clearLakeCache, lakeAt } from '../../src/core/lake';
import { growIce } from '../../src/core/ice';
import { loadSnapshot } from '../../src/data';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import { loadLakeStory } from '../../src/app/ui/flow';

const TODAY = '2026-12-22';
const NOW = Date.parse(`${TODAY}T15:00:00Z`);
const FROM = '2026-09-01';
const TO = '2026-12-29';
/** Not a demo lake: Lake Simcoe, Ontario. */
const SIMCOE = { lat: 44.42, lon: -79.4 };

/** A fetch that never answers until aborted; records each URL's host and the time it was asked. */
function hanging() {
  const calls: { host: string; at: number }[] = [];
  const fn = vi.fn(
    (url: string | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        calls.push({ host: new URL(String(url)).host, at: Date.now() });
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  );
  return { fn, calls };
}

/** Settles `p` into a result we can read after advancing fake timers. */
function track<T>(p: Promise<T>) {
  const r: { done: boolean; value?: T; error?: unknown } = { done: false };
  p.then(
    (v) => Object.assign(r, { done: true, value: v }),
    (e) => Object.assign(r, { done: true, error: e }),
  );
  return r;
}

beforeAll(async () => {
  // Load the saved files on the real clock; the tests then run on fake timers.
  for (const d of DEMO_LAKES) await loadSnapshot(d.name);
});
beforeEach(() => {
  clearWeatherCache();
  clearLakeCache();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('savedCopyLimits', () => {
  test('a point inside a demo lake gets the short limits; other points get none', async () => {
    for (const d of DEMO_LAKES) expect(await savedCopyLimits(d.at), d.name).toEqual(SAVED_COPY_WEATHER);
    expect(await savedCopyLimits(SIMCOE)).toBeNull();
    // In Mendota's bounding box, on land.
    expect(await savedCopyLimits({ lat: 43.08, lon: -89.37 })).toBeNull();
    expect(SAVED_COPY_WEATHER.deadlineMs).toBeLessThanOrEqual(8_000);
  });
});

describe("the app's fetchWeather with a network that never answers", () => {
  test.each(DEMO_LAKES.map((d) => [d.name, d.at] as const))('%s: kind timeout at 7 s, before 8 s', async (_name, at) => {
    const net = hanging();
    vi.stubGlobal('fetch', net.fn);
    const r = track(fetchWeather(at, FROM, TO));
    await vi.advanceTimersByTimeAsync(SAVED_COPY_WEATHER.deadlineMs - 1);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.done).toBe(true);
    expect(r.error).toBeInstanceOf(WeatherError);
    expect((r.error as WeatherError).kind).toBe('timeout');
    // Archive and forecast at once, and a second copy of each after 3 s.
    const t0 = NOW;
    expect(net.calls.map((c) => c.at - t0).sort((a, b) => a - b)).toEqual([0, 0, 3_000, 3_000]);
  });

  test('a point that is not on a demo lake keeps the 25 s deadline', async () => {
    const net = hanging();
    vi.stubGlobal('fetch', net.fn);
    const r = track(fetchWeather(SIMCOE, FROM, TO));
    await vi.advanceTimersByTimeAsync(8_000);
    expect(r.done).toBe(false);
    await vi.advanceTimersByTimeAsync(WEATHER_DEADLINE_MS - 8_000);
    expect(r.done).toBe(true);
    expect((r.error as WeatherError).kind).toBe('timeout');
  });

  test('offline: fails at once with kind offline', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(fetchWeather(DEMO_LAKES[0].at, FROM, TO)).rejects.toMatchObject({ kind: 'offline' });
  });
});

describe('createWeather limitsFor', () => {
  test('the limits it returns replace hedgeMs and deadlineMs for that point only', async () => {
    const net = hanging();
    const limitsFor = vi.fn((at: { lat: number }) => (at.lat > 50 ? { deadlineMs: 2_000 } : null));
    const w = createWeather({ fetch: net.fn as FetchLike, storage: null, ...APP_WEATHER, limitsFor });
    const short = track(w.fetchWeather({ lat: 60, lon: 10 }, FROM, TO));
    const long = track(w.fetchWeather({ lat: 40, lon: 10 }, FROM, TO));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(short.done).toBe(true);
    expect((short.error as WeatherError).kind).toBe('timeout');
    expect(long.done).toBe(false);
    await vi.advanceTimersByTimeAsync(WEATHER_DEADLINE_MS - 2_000);
    expect(long.done).toBe(true);
    expect(limitsFor).toHaveBeenCalledTimes(2);
  });
});

describe('a demo lake on a hung network, through loadLakeStory with the real modules', () => {
  test.each(DEMO_LAKES.map((d) => [d.name, d] as const))(
    '%s: saved outline at once, saved weather within 8 s, and the saved-copy note',
    async (_name, d) => {
      const net = hanging();
      vi.stubGlobal('fetch', net.fn);
      const steps: { step: string; at: number }[] = [];
      const r = track(
        loadLakeStory(d.at, TODAY, { lakeAt, seasonStart, fetchWeather, growIce }, {
          onStep: (step) => steps.push({ step, at: Date.now() - NOW }),
        }),
      );
      await vi.advanceTimersByTimeAsync(SAVED_COPY_WEATHER.deadlineMs);
      expect(r.done).toBe(true);
      expect(r.error).toBeUndefined();
      const story = r.value!;
      expect(story.lake.id).toBe(d.lakeId);
      expect(story.saved?.note).toBeTruthy();
      expect(story.story.days.length).toBeGreaterThan(100);
      // The lake step took no time on the clock, and no request went to a lake service.
      expect(steps.find((s) => s.step === 'weather')?.at).toBe(0);
      expect(net.calls.every((c) => c.host.endsWith('open-meteo.com'))).toBe(true);
    },
  );
});
