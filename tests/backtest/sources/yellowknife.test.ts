// Yellowknife evidence functions. The YZF rows are real rows of the converted ECCC
// Ice Thickness Program CSV (season 1980-81), copied below unchanged; climate days and
// other inputs are written for the test and say so.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { ClimateDay } from '../../../scripts/backtest/sources/eccc-climate';
import { ECCC_ITP_CSV, ECCC_ITP_LAKES, ecccItpLakeRef, parseItpCsv } from '../../../scripts/backtest/sources/eccc-itp';
import {
  compareWeather,
  growthCoefficient,
  onDay,
  rankPercent,
  seasonDate,
  seasonRows,
  spread,
  type DailyPair,
} from '../../../scripts/backtest/sources/yellowknife';

describe('onDay', () => {
  const r = [
    { date: '1980-11-24', iceCm: 28, snowCm: 8 },
    { date: '1980-12-01', iceCm: 33, snowCm: 7 },
    { date: '1980-12-08', iceCm: 41, snowCm: null },
  ];

  test('a reading on the day is used as it is', () => {
    expect(onDay(r, '1980-12-01')).toEqual({ iceCm: 33, snowCm: 7, from: ['1980-12-01'] });
  });

  test('between two readings: a straight line; snow only when both have it', () => {
    expect(onDay(r, '1980-11-29')).toEqual({ iceCm: 31.6, snowCm: 7.3, from: ['1980-11-24', '1980-12-01'] });
    expect(onDay(r, '1980-12-07')).toEqual({ iceCm: 39.9, snowCm: null, from: ['1980-12-01', '1980-12-08'] });
  });

  test('no value when a side is missing or further than the gap allows', () => {
    expect(onDay(r, '1980-11-20')).toBeNull();
    expect(onDay(r, '1980-12-10')).toBeNull();
    expect(onDay([r[0], r[2]], '1980-12-01', 7)).toEqual({ iceCm: 34.5, snowCm: null, from: ['1980-11-24', '1980-12-08'] }); // 7 days each side is allowed
    expect(onDay([r[0], r[2]], '1980-12-02', 7)).toBeNull(); // 8 days back
  });
});

describe('spread and rankPercent', () => {
  test('quartiles interpolate between ranked values', () => {
    expect(spread([4, 1, 3, 2])).toEqual({ n: 4, min: 1, p25: 1.8, median: 2.5, p75: 3.3, max: 4 });
    expect(spread([])).toBeNull();
  });

  test('share at or below a value', () => {
    expect(rankPercent([1, 2, 3, 4], 2)).toBe(50);
    expect(rankPercent([1, 2, 3, 4], 0.5)).toBe(0);
  });
});

describe('growthCoefficient', () => {
  test('a from h2² - h1² = a²·FDD', () => {
    // 30 cm to 40 cm with 175 °C·day: sqrt(700 / 175) = 2
    expect(growthCoefficient(30, 40, 175)).toBe(2);
  });
  test('no value without growth or without frost', () => {
    expect(growthCoefficient(40, 40, 100)).toBeNull();
    expect(growthCoefficient(30, 40, 0)).toBeNull();
  });
});

test('seasonDate puts autumn days in the start year and winter days in the next', () => {
  expect(seasonDate(1980, '12-07')).toBe('1980-12-07');
  expect(seasonDate(1980, '01-15')).toBe('1981-01-15');
});

describe('seasonRows', () => {
  // Real rows of scripts/backtest/data/eccc-itp-lakes.csv, unchanged.
  const real = parseItpCsv(readFileSync(ECCC_ITP_CSV, 'utf8')).rows.filter(
    (r) => r.station === 'YZF' && r.date >= '1980-09-01' && r.date < '1981-01-01',
  );

  test('the 1980-81 rows are the ones this test expects', () => {
    expect(real.slice(0, 4).map((r) => [r.date, r.iceCm, r.snowCm])).toEqual([
      ['1980-11-16', 21, 10],
      ['1980-11-22', 28, 10],
      ['1980-12-01', 33, 7],
      ['1980-12-08', 41, 9],
    ]);
  });

  test('ice on the days asked, degree-days and the growth coefficient', () => {
    // Climate written for this test: -10 °C every day from 1 Oct to 7 Dec 1980, 20 cm of snow.
    const climate = new Map<string, ClimateDay>();
    for (let t = Date.UTC(1980, 9, 1); t <= Date.UTC(1980, 11, 7); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      climate.set(date, { date, meanC: -10, minC: null, maxC: null, snowfallCm: 0, snowOnGroundCm: 20, climateId: 'test' });
    }
    const [row] = seasonRows(real, 'YZF', climate, { days: ['11-22', '11-29', '12-07'] });
    expect(row.season).toBe(1980);
    expect(row.firstReading).toBe('1980-11-16');
    expect(row.on['11-22']).toEqual({ iceCm: 28, snowCm: 10, from: ['1980-11-22'] });
    expect(row.on['11-29']).toEqual({ iceCm: 31.9, snowCm: 7.7, from: ['1980-11-22', '1980-12-01'] });
    expect(row.on['12-07']?.iceCm).toBe(39.9);
    expect(row.fddFromOct).toBe(680); // 68 days at 10 °C below
    expect(row.fddFromNov).toBe(370);
    expect(row.stationSnowCm).toBe(20);
    // 23 Nov to 7 Dec: 15 days, 150 °C·day; sqrt((39.9² - 28²) / 150) = 2.32
    expect(row.growthA).toBe(2.32);
  });

  test('too many days without a temperature give no degree-day sum', () => {
    const climate = new Map<string, ClimateDay>([
      ['1980-12-07', { date: '1980-12-07', meanC: -10, minC: null, maxC: null, snowfallCm: 0, snowOnGroundCm: 5, climateId: 'test' }],
    ]);
    const [row] = seasonRows(real, 'YZF', climate, { days: ['11-22', '12-07'] });
    expect(row.fddFromOct).toBeNull();
    expect(row.growthA).toBeNull();
  });
});

describe('compareWeather', () => {
  const p = (date: string, s: number | null, m: number | null, sf = 0, mf = 0): DailyPair => ({
    date,
    stationMeanC: s,
    modelMeanC: m,
    stationSnowCm: null,
    modelSnowCm: null,
    stationSnowfallCm: sf,
    modelSnowfallCm: mf,
  });

  test('degree-days on both sides over the days both have, differences and snowfall', () => {
    const c = compareWeather(
      [p('2026-12-01', -10, -8, 1, 0.5), p('2026-12-02', -4, -5), p('2026-12-03', null, -9, 2, 1), p('2026-12-04', 1, 2)],
      '2026-12-01',
      '2026-12-04',
    );
    expect(c).toMatchObject({
      fddStation: 14,
      fddModel: 13,
      missing: 1,
      meanDiffC: 0.7, // (2 - 1 + 1) / 3
      maxAbsDiffC: 2,
      maxAbsDiffDate: '2026-12-01',
      snowfallStationCm: 3,
      snowfallModelCm: 1.5,
    });
  });
});

describe('YZF station', () => {
  test('is Back Bay of Great Slave Lake, scored by the bay outline, sharing its id with Fort Reliance', () => {
    const at = { lat: 62.47, lon: -114.45, from: 'test' };
    const ref = ecccItpLakeRef('YZF', ECCC_ITP_LAKES.YZF, at);
    expect(ref.name).toBe('Back Bay (Great Slave Lake)');
    expect(ref.depthClass).toBe('small');
    expect(ref.id).toBe(ecccItpLakeRef('YFL', ECCC_ITP_LAKES.YFL, at).id);
    expect(ref.note).toContain('named in a study');
    expect(ref.note).toContain('https://doi.org/10.1002/hyp.1230');
    expect(ecccItpLakeRef('YFL', ECCC_ITP_LAKES.YFL, at).depthClass).toBe('large');
  });
});
