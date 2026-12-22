import { describe, expect, test } from 'vitest';
import { addDays, daysBetween, planRuns, positionOf, runBacktest, verdictOf } from '../../scripts/backtest/harness';
import type { GrowFn, LakeRef, RecordSet, WeatherSource } from '../../scripts/backtest/types';
import type { DayWeather, IceDay, LatLon } from '../../src/core/types';

// Made-up lakes and numbers throughout.
const POND: LakeRef = { id: 'p', name: 'Pond', center: { lat: 45, lon: -93 }, depthClass: 'pond', areaKm2: 0.05 };
const BIG: LakeRef = { id: 'b', name: null, center: { lat: 46, lon: -94 }, depthClass: 'large', areaKm2: 80 };

function steadyWeather(from: string, to: string, tMean: number): DayWeather[] {
  const out: DayWeather[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    out.push({ date: d, tMean, tMin: tMean - 3, tMax: tMean + 3, snowfallCm: 0, snowDepthCm: 0, source: 'archive' });
  }
  return out;
}

function fakeWeather(tMean = -10): WeatherSource & { calls: { at: LatLon; from: string; to: string }[] } {
  const calls: { at: LatLon; from: string; to: string }[] = [];
  return {
    calls,
    async get(at, from, to) {
      calls.push({ at, from, to });
      return steadyWeather(from, to, tMean);
    },
  };
}

/** Ice starts 2019-12-01 and the band grows 1 cm a day: low = n - 5, mid = n, high = n + 5. */
const fakeGrow: GrowFn = (weather) => {
  const start = '2019-12-01';
  const days: IceDay[] = weather.map((w) => {
    const n = Math.max(0, daysBetween(start, w.date));
    const ice = { low: Math.max(0, n - 5), mid: n, high: n === 0 ? 0 : n + 5 };
    return { date: w.date, frozen: ice.high > 0, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: false };
  });
  return {
    freezeUp: { early: '2019-11-25', likely: start, late: '2019-12-08' },
    days,
    today: days.at(-1) ?? null,
    verdict: 'not-yet',
  };
};

const records = (r: Partial<RecordSet>): RecordSet => ({ thickness: [], iceOn: [], skipped: [], ...r });

describe('the lake each run hands to grow', () => {
  const MAPPED: LakeRef = {
    id: 'mndnr:27013300',
    name: 'Made-up Lake',
    center: { lat: 44.9, lon: -93.6 },
    depthClass: 'large',
    areaKm2: 20,
    meanDepthM: 9,
    depthSource: 'made up',
    region: 'Minnesota',
    note: 'made up',
  };
  const rs = () => records({ thickness: [{ lake: MAPPED, date: '2019-12-20', iceCm: 10, source: 's' }, { lake: POND, date: '2019-12-20', iceCm: 10, source: 's' }] });

  async function lakesSeen(depth?: 'survey' | 'area-only'): Promise<LakeRef[]> {
    const seen: LakeRef[] = [];
    const grow: GrowFn = (w, lake, to) => {
      seen.push(lake);
      return fakeGrow(w, lake, to);
    };
    await runBacktest(rs(), { weather: fakeWeather(), grow, today: '2026-12-21', depth });
    return seen.sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  test('grow receives the record lake id, name, region and note, so runs can be keyed by lake', async () => {
    const seen = await lakesSeen();
    expect(seen.map((l) => l.id)).toEqual(['mndnr:27013300', 'p']);
    expect(seen[0]).toMatchObject({ id: 'mndnr:27013300', name: 'Made-up Lake', region: 'Minnesota', note: 'made up', areaKm2: 20, depthClass: 'large' });
  });

  test('by default grow gets no surveyed depth (the app has none); with survey it does', async () => {
    expect((await lakesSeen())[0].meanDepthM).toBeUndefined();
    expect((await lakesSeen())[0].depthSource).toBeUndefined();
    expect((await lakesSeen('survey'))[0]).toEqual(MAPPED);
  });
});

describe('helpers', () => {
  test('positionOf', () => {
    const band = { low: 10, mid: 15, high: 20 };
    expect(positionOf(9.9, band)).toBe('below');
    expect(positionOf(10, band)).toBe('inside');
    expect(positionOf(20, band)).toBe('inside');
    expect(positionOf(21, band)).toBe('above');
  });

  test('verdictOf never answers anything but the three verdicts', () => {
    expect(verdictOf({ low: 0, mid: 0, high: 0 }, 10)).toBe('open-water');
    expect(verdictOf({ low: 9, mid: 12, high: 15 }, 10)).toBe('not-yet');
    expect(verdictOf({ low: 10, mid: 12, high: 15 }, 10)).toBe('maybe-drill');
  });

  test('planRuns groups by lake and season', () => {
    const runs = planRuns({
      thickness: [
        { lake: POND, date: '2020-01-10', iceCm: 1, source: 's' },
        { lake: POND, date: '2020-02-10', iceCm: 1, source: 's' },
        { lake: POND, date: '2020-12-20', iceCm: 1, source: 's' },
        { lake: BIG, date: '2020-01-10', iceCm: 1, source: 's' },
      ],
      iceOn: [{ lake: POND, iceOn: '2019-11-30', source: 's' }],
    });
    expect(runs.map((r) => [r.lake.id, r.season, r.thickness.length, r.iceOn.length])).toEqual([
      ['b', '2019-09-01', 1, 0],
      ['p', '2019-09-01', 2, 1],
      ['p', '2020-09-01', 1, 0],
    ]);
  });
});

describe('runBacktest with a fake model', () => {
  const thickness = [
    { lake: POND, date: '2020-01-01', iceCm: 20, source: 's' }, // band 26-31-36: below, error +11
    { lake: POND, date: '2020-01-11', iceCm: 40, source: 's' }, // band 36-41-46: inside, error +1
    { lake: POND, date: '2020-01-21', iceCm: 70, source: 's' }, // band 46-51-56: above, error -19
    { lake: POND, date: '2019-12-16', iceCm: 5, source: 's' }, //  band 10-15-20: below, error +10, maybe-drill on 5 cm
  ];
  const iceOn = [{ lake: POND, iceOn: '2019-12-05', source: 's' }]; // likely 4 days early, inside window

  test('scores and summaries', async () => {
    const weather = fakeWeather();
    const res = await runBacktest(records({ thickness, iceOn }), { weather, grow: fakeGrow, today: '2026-12-21', walkCm: 10 });

    expect(weather.calls).toEqual([{ at: POND.center, from: '2019-09-01', to: '2020-02-03' }]);
    expect(res.runs).toBe(1);
    expect(res.thickness.map((t) => [t.position, t.errorCm, t.verdict])).toEqual([
      ['below', 11, 'maybe-drill'],
      ['inside', 1, 'maybe-drill'],
      ['above', -19, 'maybe-drill'],
      ['below', 10, 'maybe-drill'],
    ]);
    const s = res.summary.thickness;
    expect(s).toMatchObject({ n: 4, scored: 4, biasCm: 0.75, maeCm: 10.25, belowShare: 0.5, insideShare: 0.25, aboveShare: 0.25, verdictMisses: 1 });
    expect(s.rmseCm).toBeCloseTo(Math.sqrt((121 + 1 + 361 + 100) / 4));

    expect(res.iceOn[0]).toMatchObject({ errorDays: -4, inWindow: true, noData: false, likely: '2019-12-01' });
    expect(res.summary.iceOn).toEqual({ n: 1, predicted: 1, biasDays: -4, maeDays: 4, inWindowShare: 1, earlyShare: 1 });
    expect(res.byLake).toHaveLength(1);
    expect(res.byLake[0].thickness.n).toBe(4);
  });

  test('a measurement with no model day is counted but not scored', async () => {
    const grow: GrowFn = (w, l, t) => {
      const s = fakeGrow(w, l, t);
      return { ...s, days: s.days.filter((d) => d.date !== '2020-01-11') };
    };
    const res = await runBacktest(records({ thickness }), { weather: fakeWeather(), grow, today: '2026-12-21' });
    expect(res.thickness[1].position).toBe('no-data');
    expect(res.summary.thickness).toMatchObject({ n: 4, scored: 3 });
  });

  test('weather failure becomes a failed run, not a crash', async () => {
    const weather: WeatherSource = {
      async get() {
        throw Object.assign(new Error('Could not reach the weather service.'), { detail: 'test' });
      },
    };
    const res = await runBacktest(records({ thickness, iceOn }), { weather, grow: fakeGrow, today: '2026-12-21' });
    expect(res.failures).toEqual([{ lakeId: 'p', season: '2019-09-01', reason: 'Could not reach the weather service. (test)', records: 5 }]);
    expect(res.thickness.every((t) => t.position === 'no-data')).toBe(true);
    expect(res.summary.thickness.scored).toBe(0);
    expect(res.summary.iceOn).toMatchObject({ n: 1, predicted: 0, inWindowShare: null });
  });

  test('ice-on runs ask for a tail after the observed date, capped at yesterday and the season end', async () => {
    const weather = fakeWeather();
    await runBacktest(records({ iceOn: [{ lake: POND, iceOn: '2019-12-05', source: 's' }] }), { weather, grow: fakeGrow, today: '2026-12-21', iceOnTailDays: 30 });
    expect(weather.calls[0].to).toBe('2020-01-04');

    const w2 = fakeWeather();
    await runBacktest(records({ iceOn: [{ lake: POND, iceOn: '2019-12-05', source: 's' }] }), { weather: w2, grow: fakeGrow, today: '2019-12-20' });
    expect(w2.calls[0].to).toBe('2019-12-19');

    const w3 = fakeWeather();
    const res = await runBacktest(records({ thickness: [{ lake: POND, date: '2019-09-01', iceCm: 0, source: 's' }] }), { weather: w3, grow: fakeGrow, today: '2019-09-01' });
    expect(w3.calls).toHaveLength(0);
    expect(res.failures[0].reason).toBe('season has not started yet');
  });

  test('a predicted freeze-up that never came is not counted as an error in days', async () => {
    const grow: GrowFn = (w, l, t) => ({ ...fakeGrow(w, l, t), freezeUp: { early: null, likely: null, late: null } });
    const res = await runBacktest(records({ iceOn }), { weather: fakeWeather(), grow, today: '2026-12-21' });
    expect(res.summary.iceOn).toEqual({ n: 1, predicted: 0, biasDays: null, maeDays: null, inWindowShare: 0, earlyShare: null });
  });
});

describe('runBacktest with the real model', () => {
  test('a pond in a steady hard freeze grows ice and freezes up', async () => {
    const res = await runBacktest(
      records({
        thickness: [{ lake: POND, date: '2020-01-15', iceCm: 30, source: 'made-up' }],
        iceOn: [{ lake: POND, iceOn: '2019-09-05', source: 'made-up' }],
      }),
      { weather: fakeWeather(-15), today: '2026-12-21' },
    );
    expect(res.failures).toEqual([]);
    const t = res.thickness[0];
    expect(t.band).not.toBeNull();
    expect(t.band!.mid).toBeGreaterThan(0);
    expect(t.band!.low).toBeLessThanOrEqual(t.band!.mid);
    expect(t.band!.mid).toBeLessThanOrEqual(t.band!.high);
    expect(res.iceOn[0].likely).not.toBeNull();
  });
});
