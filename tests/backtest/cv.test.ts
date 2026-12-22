import { describe, expect, test } from 'vitest';
import { crossValidate, foldRecords, foldsOf } from '../../scripts/backtest/cv';
import { addDays } from '../../scripts/backtest/harness';
import { applyOverrides, memoWeather, scoreParams } from '../../scripts/backtest/score';
import { splitKey } from '../../scripts/backtest/split';
import type { LakeRef, RecordSet, ThicknessRecord, WeatherSource } from '../../scripts/backtest/types';
import { MODEL } from '../../src/core/ice';
import type { DayWeather } from '../../src/core/types';

// Made-up lakes and weather, except the two Madison ids, which share a split group.
const lake = (id: string, lat: number, lon: number): LakeRef => ({ id, name: id, center: { lat, lon }, depthClass: 'small', areaKm2: 2, region: 'Test' });
const LAKES = [
  lake('wisc:mendota', 43.1, -89.4),
  lake('wisc:monona', 43.06, -89.36),
  lake('t:a', 60, 20),
  lake('t:b', 61, 22),
  lake('t:c', 62, 24),
  lake('t:d', 63, 26),
  lake('t:e', 64, 28),
];

function readings(l: LakeRef, n: number): ThicknessRecord[] {
  return Array.from({ length: n }, (_, i) => ({ lake: l, date: addDays('2021-01-01', i * 7), iceCm: 20 + i, source: 't' }));
}

const RECORDS: RecordSet = {
  thickness: LAKES.flatMap((l, i) => readings(l, 1 + i)),
  iceOn: LAKES.map((l) => ({ lake: l, iceOn: '2020-12-01', source: 't' })),
  skipped: [],
};

describe('lake-grouped folds', () => {
  test('every group lands in one fold; folds are balanced by record count; deterministic', () => {
    const f = foldsOf(RECORDS, 3);
    expect(f.get(splitKey('wisc:mendota'))).toBeDefined();
    expect(f.has('wisc:monona')).toBe(false); // monona hashes under the Madison group key
    expect(splitKey('wisc:monona')).toBe(splitKey('wisc:mendota'));
    expect(f.size).toBe(6);
    const load = [0, 0, 0];
    for (const r of [...RECORDS.thickness, ...RECORDS.iceOn]) load[f.get(splitKey(r.lake.id))!]++;
    expect(load.reduce((a, b) => a + b, 0)).toBe(35);
    expect(Math.max(...load) - Math.min(...load)).toBeLessThanOrEqual(7);
    expect([...foldsOf(RECORDS, 3)]).toEqual([...f]);
  });

  test('train and test split the records with no lake on both sides', () => {
    const f = foldsOf(RECORDS, 3);
    for (let k = 0; k < 3; k++) {
      const test = foldRecords(RECORDS, f, k, 'test');
      const train = foldRecords(RECORDS, f, k, 'train');
      expect(test.thickness.length + train.thickness.length).toBe(RECORDS.thickness.length);
      expect(test.iceOn.length + train.iceOn.length).toBe(RECORDS.iceOn.length);
      const a = new Set(test.thickness.map((r) => r.lake.id));
      for (const r of train.thickness) expect(a.has(r.lake.id)).toBe(false);
      const mad = test.thickness.filter((r) => r.lake.id.startsWith('wisc:')).map((r) => r.lake.id);
      if (mad.length) expect(new Set(mad).size).toBe(2);
    }
  });

  test('too few folds or groups is an error', () => {
    expect(() => foldsOf(RECORDS, 1)).toThrow(/at least 2 folds/);
    expect(() => foldsOf(RECORDS, 7)).toThrow(/at least 7 lake groups/);
  });
});

/** 60 days at +5 °C from the season start, then −10 °C every day, no snow. */
const cold: WeatherSource = {
  async get(_at, from, to) {
    const out: DayWeather[] = [];
    for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) {
      const t = d < addDays(from, 60) ? 5 : -10;
      out.push({ date: d, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: 0, snowDepthCm: 0, source: 'archive' });
    }
    return out;
  },
};

describe('crossValidate', () => {
  test('fits on the other folds only and scores the left-out fold against the reference', async () => {
    const weather = memoWeather(cold);
    const seen: number[] = [];
    const cv = await crossValidate(
      RECORDS,
      3,
      (train) => {
        seen.push(train.thickness.length + train.iceOn.length);
        return MODEL;
      },
      async (r, p) => (await scoreParams(r, weather, '2021-06-01', p)).result,
      MODEL,
    );
    expect(cv.folds).toHaveLength(3);
    expect(seen.every((n) => n < 35)).toBe(true);
    // The reference against itself on every fold: loss 1, and no limit set by the reference is passed.
    // (Coverage is an absolute limit, so the reference itself can miss it on made-up weather.)
    for (const f of cv.folds) {
      expect(f.objective.loss).toBeCloseTo(1, 10);
      for (const v of f.objective.violations) expect(v.rule).toMatch(/^low edge/);
    }
    expect(cv.feasibleFolds).toBe(cv.folds.filter((f) => f.objective.feasible).length);
    expect(cv.meanLoss).toBeCloseTo(1, 10);
    // Pooled: every record once, each predicted from a fold that did not see its lake.
    expect(cv.pooled.loss).toBeCloseTo(1, 10);
    for (const v of cv.pooled.violations) expect(v.rule).toMatch(/^low edge/);
  });

  test('a fit that changes the numbers moves the left-out loss', async () => {
    const weather = memoWeather(cold);
    const thick = applyOverrides(MODEL, { tracks: { '*': { stefanA: 4 } } });
    const cv = await crossValidate(RECORDS, 2, () => thick, async (r, p) => (await scoreParams(r, weather, '2021-06-01', p)).result, MODEL);
    expect(cv.meanLoss).not.toBeCloseTo(1, 3);
    expect(cv.pooled.loss).not.toBeCloseTo(1, 3);
  });
});
