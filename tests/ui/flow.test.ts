import { OtherWaterError } from '../../src/core/lake';
import { describe, expect, test, vi } from 'vitest';
import type { DayWeather, IceDay, IceStory } from '../../src/core/types';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import {
  classifyError, FORECAST_DAYS, loadLakeStory, nightWindow, NoLakeError, savedDemoCopy, savedNote, weatherPoint, type StoryDeps,
} from '../../src/app/ui/flow';
import { SAMPLE_LAKE, SAMPLE_STORY } from '../../src/app/ui/sample';
import { SAY } from '../../src/app/ui/words';
import { growIce } from '../../src/core/ice';
import type { Snapshot } from '../../src/data';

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
    expect(r).toEqual({ lake: SAMPLE_LAKE, story: SAMPLE_STORY, today: '2026-01-03' });
    expect(r.saved).toBeUndefined();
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

  test('a search result: its OSM id goes to lakeAt with the result\'s centre', async () => {
    const deps = fakes();
    const ctl = new AbortController();
    const at = { lat: 43.1066, lon: -89.4198 };
    await loadLakeStory(at, '2026-12-21', deps, { signal: ctl.signal, osmId: 'osm:relation/1997948' });
    expect(deps.lakeAt).toHaveBeenCalledTimes(1);
    expect(deps.lakeAt).toHaveBeenCalledWith(at, ctl.signal, { osmId: 'osm:relation/1997948' });
  });

  test('no OSM id: lakeAt gets the point and the signal only', async () => {
    const deps = fakes();
    const ctl = new AbortController();
    await loadLakeStory({ lat: 43.1, lon: -89.4 }, '2026-12-21', deps, { signal: ctl.signal });
    await loadLakeStory({ lat: 43.1, lon: -89.4 }, '2026-12-21', deps, { signal: ctl.signal, osmId: '' });
    for (const call of vi.mocked(deps.lakeAt).mock.calls) expect(call).toEqual([{ lat: 43.1, lon: -89.4 }, ctl.signal]);
  });

  test('stops when aborted', async () => {
    const ctl = new AbortController();
    const deps = fakes({ lakeAt: async () => (ctl.abort(), SAMPLE_LAKE) });
    const err = await loadLakeStory({ lat: 0, lon: 0 }, '2026-01-03', deps, { signal: ctl.signal }).catch((e) => e);
    expect(classifyError(err)).toBe('aborted');
    expect(deps.fetchWeather).not.toHaveBeenCalled();
  });
});

describe('saved copy of a demo lake', () => {
  const frame = DEMO_LAKES[2];
  const copyWeather: DayWeather[] = [{ date: '2026-12-21', tMean: -20, tMin: -25, tMax: -15, snowfallCm: 0, snowDepthCm: 10, source: 'forecast' }];
  const copy: Snapshot = {
    name: frame.name,
    savedOn: '2026-12-21',
    at: frame.at,
    lake: { ...SAMPLE_LAKE, id: frame.lakeId, name: frame.name },
    weather: copyWeather,
  };
  const offline = () => Object.assign(new Error('offline'), { kind: 'offline' });

  test('the weather fails: the estimate uses the saved weather, for the day it was saved, with a line saying so', async () => {
    const live = { ...SAMPLE_LAKE, id: frame.lakeId };
    const savedCopy = vi.fn(async () => copy);
    const deps = fakes({ lakeAt: vi.fn(async () => live), fetchWeather: vi.fn(async () => { throw offline(); }), savedCopy });
    const steps: string[] = [];
    const r = await loadLakeStory(frame.at, '2026-12-25', deps, { onStep: (s) => steps.push(s) });
    expect(steps).toEqual(['lake', 'weather', 'ice']);
    expect(savedCopy).toHaveBeenCalledWith(frame.at, frame.lakeId);
    expect(deps.growIce).toHaveBeenCalledWith(copyWeather, live, '2026-12-21');
    expect(r.today).toBe('2026-12-21');
    expect(r.lake).toBe(live);
    expect(r.saved).toEqual({ on: '2026-12-21', note: savedNote('2026-12-21') });
    expect(r.saved!.note.length).toBeGreaterThan(0);
  });

  test('the lookup fails at a demo point: the saved outline stands in and the live weather is still asked for', async () => {
    const deps = fakes({ lakeAt: vi.fn(async () => { throw offline(); }), savedCopy: vi.fn(async () => copy) });
    const r = await loadLakeStory(frame.at, '2026-12-25', deps);
    expect(deps.savedCopy).toHaveBeenCalledWith(frame.at, null);
    expect(r.lake).toBe(copy.lake);
    expect(deps.fetchWeather).toHaveBeenCalledWith(frame.at, '2025-10-01', '2027-01-01', undefined);
    expect(r.today).toBe('2026-12-25');
    expect(r.saved).toBeUndefined();
  });

  test('no network at all at a demo point: outline and weather both come from the copy', async () => {
    const deps = fakes({
      lakeAt: vi.fn(async () => null),
      fetchWeather: vi.fn(async () => { throw new TypeError('Failed to fetch'); }),
      savedCopy: vi.fn(async () => copy),
    });
    const r = await loadLakeStory(frame.at, '2026-12-25', deps);
    expect(r.lake).toBe(copy.lake);
    expect(r.saved?.on).toBe('2026-12-21');
    expect(deps.growIce).toHaveBeenCalledWith(copyWeather, copy.lake, '2026-12-21');
  });

  test('any other lake: the failure stands', async () => {
    const err = offline();
    const deps = fakes({ fetchWeather: vi.fn(async () => { throw err; }), savedCopy: vi.fn(async () => null) });
    await expect(loadLakeStory({ lat: 44, lon: -93 }, '2026-12-25', deps)).rejects.toBe(err);
    expect(deps.growIce).not.toHaveBeenCalled();

    const lookupErr = offline();
    const deps2 = fakes({ lakeAt: vi.fn(async () => { throw lookupErr; }), savedCopy: vi.fn(async () => null) });
    await expect(loadLakeStory({ lat: 44, lon: -93 }, '2026-12-25', deps2)).rejects.toBe(lookupErr);
    const deps3 = fakes({ lakeAt: vi.fn(async () => null), savedCopy: vi.fn(async () => null) });
    await expect(loadLakeStory({ lat: 44, lon: -93 }, '2026-12-25', deps3)).rejects.toBeInstanceOf(NoLakeError);
  });

  test('an abort is never replaced by the copy', async () => {
    const ctl = new AbortController();
    const savedCopy = vi.fn(async () => copy);
    const deps = fakes({
      fetchWeather: vi.fn(async () => { ctl.abort(); throw new DOMException('Aborted', 'AbortError'); }),
      savedCopy,
    });
    const err = await loadLakeStory(frame.at, '2026-12-25', deps, { signal: ctl.signal }).catch((e) => e);
    expect(classifyError(err)).toBe('aborted');
    expect(savedCopy).not.toHaveBeenCalled();
  });

  test('a copy saved after today (a wrong clock) is used as of today', async () => {
    const deps = fakes({ fetchWeather: vi.fn(async () => { throw offline(); }), savedCopy: vi.fn(async () => copy) });
    const r = await loadLakeStory(frame.at, '2026-12-20', deps);
    expect(r.today).toBe('2026-12-20');
    expect(deps.growIce).toHaveBeenCalledWith(copyWeather, SAMPLE_LAKE, '2026-12-20');
  });

  test('the real saved files: each demo lake offline gives a dated estimate', async () => {
    for (const d of DEMO_LAKES) {
      const deps = fakes({
        lakeAt: vi.fn(async () => null),
        fetchWeather: vi.fn(async () => { throw new TypeError('Failed to fetch'); }),
        growIce,
      });
      const r = await loadLakeStory(d.at, '2026-12-25', deps);
      expect(r.lake.id).toBe(d.lakeId);
      expect(r.saved?.on).toMatch(/^2026-12-\d{2}$/);
      expect(r.today).toBe(r.saved!.on);
      expect(r.story.today?.date).toBe(r.today);
    }
  });

  test('savedDemoCopy: only demo lakes have one', async () => {
    expect(await savedDemoCopy({ lat: 44, lon: -93 }, 'osm:way/1')).toBeNull();
    expect((await savedDemoCopy({ lat: 0, lon: 0 }, frame.lakeId))?.name).toBe(frame.name);
    expect((await savedDemoCopy(DEMO_LAKES[0].at, null))?.name).toBe(DEMO_LAKES[0].name);
  });

  test('the saved line comes from words.ts and names the saved day with its year', () => {
    expect(savedNote('2026-12-21')).toBe(SAY.savedWeather('21 December 2026'));
    expect(savedNote('2026-12-21')).toBe(
      'Nilas could not reach the weather service, so it used a copy of the weather that it saved on 21 December 2026. ' +
        'This estimate is for 21 December 2026. The ice today can be thinner.',
    );
    // A clock behind the saved day: the estimate is for today, and the note says so.
    expect(savedNote('2026-12-21', '2026-12-20')).toMatch(/saved on 21 December 2026\. This estimate is for 20 December 2026\./);
  });

  test('a copy saved after today: the note names the day the estimate is for', async () => {
    const deps = fakes({ fetchWeather: vi.fn(async () => { throw offline(); }), savedCopy: vi.fn(async () => copy) });
    const r = await loadLakeStory(frame.at, '2026-12-20', deps);
    expect(r.saved?.note).toBe(savedNote('2026-12-21', '2026-12-20'));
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
  expect(classifyError(Object.assign(new Error('x'), { kind: 'timeout' }))).toBe('timeout');
  expect(classifyError(new OtherWaterError({ id: 'osm:way/1', name: 'Rideau Canal', type: 'canal', evidence: 'line', distanceM: 27, sure: false }))).toBe('river');
  // Salt or tidal water is its own answer, not a river (reliability R4).
  expect(classifyError(new OtherWaterError({ id: 'osm:relation/1', name: 'Gulf of Bothnia', type: 'bay', evidence: 'salt' }, 'sea'))).toBe('sea');
  expect(classifyError(new OtherWaterError({ id: 'sea', name: null, type: 'sea', evidence: 'sea-level', elevationM: 0 }, 'sea'))).toBe('sea');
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
