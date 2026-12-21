import { describe, expect, test, vi } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { classifyError, FORECAST_DAYS, loadLakeStory, nightWindow, NoLakeError, weatherPoint, type StoryDeps } from '../../src/app/ui/flow';
import { SAMPLE_LAKE, SAMPLE_STORY } from '../../src/app/ui/sample';

function fakes(over: Partial<StoryDeps> = {}): StoryDeps {
  return {
    lakeAt: vi.fn(async () => SAMPLE_LAKE),
    seasonStart: vi.fn(() => '2025-10-01'),
    fetchWeather: vi.fn(async () => []),
    growIce: vi.fn(() => SAMPLE_STORY),
    ...over,
  };
}

describe('loadLakeStory', () => {
  test('lake, then weather at the chosen point, then ice', async () => {
    const deps = fakes();
    const steps: string[] = [];
    const at = { lat: 43.1, lon: -89.4 };
    const r = await loadLakeStory(at, '2026-01-03', deps, { onStep: (s) => steps.push(s) });
    expect(steps).toEqual(['lake', 'weather', 'ice']);
    expect(deps.lakeAt).toHaveBeenCalledWith(at, undefined);
    expect(deps.seasonStart).toHaveBeenCalledWith(at, '2026-01-03');
    expect(deps.fetchWeather).toHaveBeenCalledWith(at, '2025-10-01', '2026-01-10', undefined);
    expect(FORECAST_DAYS).toBe(7);
    expect(deps.growIce).toHaveBeenCalledWith([], SAMPLE_LAKE, '2026-01-03');
    expect(r).toEqual({ lake: SAMPLE_LAKE, story: SAMPLE_STORY });
  });

  test('a large lake: the weather comes from the tap, not the far-off centroid', async () => {
    // Lake Winnipeg: a tap in the south basin near Gimli; the centroid is about 210 km north.
    const lake = { ...SAMPLE_LAKE, center: { lat: 52.52, lon: -97.8 }, areaKm2: 23_738 };
    const tap = { lat: 50.75, lon: -96.85 };
    const deps = fakes({ lakeAt: vi.fn(async () => lake) });
    await loadLakeStory(tap, '2026-12-21', deps);
    expect(deps.seasonStart).toHaveBeenCalledWith(tap, '2026-12-21');
    expect(deps.fetchWeather).toHaveBeenCalledWith(tap, '2025-10-01', '2026-12-28', undefined);
    expect(deps.growIce).toHaveBeenCalledWith([], lake, '2026-12-21');
  });

  test('no lake', async () => {
    const deps = fakes({ lakeAt: async () => null });
    await expect(loadLakeStory({ lat: 0, lon: 0 }, '2026-01-03', deps)).rejects.toBeInstanceOf(NoLakeError);
    expect(deps.fetchWeather).not.toHaveBeenCalled();
  });

  test('stops when aborted', async () => {
    const ctl = new AbortController();
    const deps = fakes({ lakeAt: async () => (ctl.abort(), SAMPLE_LAKE) });
    const err = await loadLakeStory({ lat: 0, lon: 0 }, '2026-01-03', deps, { signal: ctl.signal }).catch((e) => e);
    expect(classifyError(err)).toBe('aborted');
    expect(deps.fetchWeather).not.toHaveBeenCalled();
  });
});

test('weatherPoint: the chosen point, or the lake center when there is no usable point', () => {
  const lake = { center: { lat: 52.52, lon: -97.8 } };
  const tap = { lat: 50.75, lon: -96.85 };
  expect(weatherPoint(tap, lake)).toBe(tap);
  expect(weatherPoint(null, lake)).toBe(lake.center);
  expect(weatherPoint(undefined, lake)).toBe(lake.center);
  expect(weatherPoint({ lat: Number.NaN, lon: -96.85 }, lake)).toBe(lake.center);
  expect(weatherPoint({ lat: 50.75, lon: Number.POSITIVE_INFINITY }, lake)).toBe(lake.center);
  expect(weatherPoint({ lat: 120, lon: -96.85 }, lake)).toBe(lake.center);
});

test('classifyError', () => {
  expect(classifyError(new NoLakeError())).toBe('no-lake');
  expect(classifyError(new DOMException('x', 'AbortError'))).toBe('aborted');
  expect(classifyError(new TypeError('Failed to fetch'))).toBe('offline');
  expect(classifyError(Object.assign(new Error('x'), { kind: 'offline' }))).toBe('offline');
  expect(classifyError(Object.assign(new Error('x'), { kind: 'rate-limited' }))).toBe('busy');
  expect(classifyError(Object.assign(new Error('x'), { kind: 'aborted' }))).toBe('aborted');
  expect(classifyError(new Error('x'))).toBe('failed');
  expect(classifyError(null)).toBe('failed');
});


function day(date: string, frozen: boolean, forecast = false): IceDay {
  const cm = frozen ? 5 : 0;
  return { date, frozen, ice: { low: cm, mid: cm, high: cm }, whiteIceCm: 0, snowOnTopCm: 0, forecast };
}

function story(days: IceDay[], today: string | null): IceStory {
  return {
    freezeUp: { early: null, likely: null, late: null },
    days,
    today: days.find((d) => d.date === today) ?? null,
    verdict: 'not-yet',
  };
}

describe('nightWindow', () => {
  test('sample: freeze-up through today plus the forecast nights', () => {
    const w = nightWindow(SAMPLE_STORY)!;
    const { days } = SAMPLE_STORY;
    expect(days[w.first].date).toBe(SAMPLE_STORY.freezeUp.likely);
    expect(days[w.today].date).toBe(SAMPLE_STORY.today!.date);
    expect(w.last).toBe(days.length - 1);
    expect(w.last - w.today).toBe(FORECAST_DAYS);
    expect(days.slice(w.today + 1).every((d) => d.forecast)).toBe(true);
  });

  test('no ice by today: starts at the season start', () => {
    const w = nightWindow(story([day('2026-11-01', false), day('2026-11-02', false), day('2026-11-03', true, true)], '2026-11-02'));
    expect(w).toEqual({ first: 0, today: 1, last: 2 });
  });

  test('ice that formed early counts as freeze-up', () => {
    const days = [day('2026-11-01', false), day('2026-11-02', true), day('2026-11-03', false), day('2026-11-04', true), day('2026-11-05', true, true)];
    expect(nightWindow(story(days, '2026-11-04'))).toEqual({ first: 1, today: 3, last: 4 });
  });

  test('no today in the story: the last observed night stands in', () => {
    const days = [day('2026-11-01', true), day('2026-11-02', true), day('2026-11-03', true, true)];
    expect(nightWindow(story(days, null))).toEqual({ first: 0, today: 1, last: 2 });
  });

  test('empty story', () => {
    expect(nightWindow(story([], null))).toBeNull();
  });
});
