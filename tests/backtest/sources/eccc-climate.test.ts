// ECCC daily climate loader. The fixtures are real rows of ECCC bulk files, unchanged
// (header plus a few days): YELLOWKNIFE 2204101 in Nov-Dec 2026, and both Yellowknife
// station ids around the switch on 16-17 Jan 2013.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  addDays,
  ecccDailyUrl,
  fetchEcccDaily,
  freezingDegreeDays,
  mergeDay,
  parseEcccDaily,
  YELLOWKNIFE_CLIMATE,
} from '../../../scripts/backtest/sources/eccc-climate';
import type { Downloader } from '../../../scripts/backtest/sources/http';

const fx = (name: string) => readFileSync(new URL(`../fixtures/eccc-climate/${name}`, import.meta.url), 'utf8');

describe('parseEcccDaily', () => {
  test('reads temperatures, snowfall and snow on the ground; drops empty future days', () => {
    const days = parseEcccDaily(fx('yellowknife-2204101-2026-excerpt.csv'));
    expect(days.map((d) => d.date)).toEqual(['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01']);
    expect(days[2]).toEqual({
      date: '2026-11-29',
      meanC: -18,
      minC: -20.9,
      maxC: -15.1,
      snowfallCm: 1,
      snowOnGroundCm: 8,
      climateId: '2204101',
    });
  });

  test('the mean comes from the low and high when ECCC leaves it blank', () => {
    const csv = fx('yellowknife-2204101-2026-excerpt.csv').replace('"-18.0"', '""');
    const d = parseEcccDaily(csv).find((x) => x.date === '2026-11-29')!;
    expect(d.meanC).toBe(-18); // (-15.1 + -20.9) / 2
  });

  test('a file without the expected columns is an error', () => {
    expect(() => parseEcccDaily('"Date/Time","Mean Temp (°C)"\n"2026-11-27","-1"\n')).toThrow(/no column/);
  });
});

describe('fetchEcccDaily', () => {
  const files: Record<string, string> = {
    [ecccDailyUrl(1706, 2013)]: fx('yellowknife-a-2204100-2013-excerpt.csv'),
    [ecccDailyUrl(51058, 2013)]: fx('yellowknife-2204101-2013-excerpt.csv'),
  };
  const asked: string[] = [];
  const dl: Downloader = {
    async text(url) {
      asked.push(url);
      if (!(url in files)) throw new Error(`unexpected ${url}`);
      return files[url];
    },
    async json() {
      throw new Error('not used');
    },
    fetched: 0,
    fromDisk: 0,
  };

  test('joins the two Yellowknife station ids across the switch in January 2013', async () => {
    const m = await fetchEcccDaily(dl, YELLOWKNIFE_CLIMATE, [2013]);
    expect(asked).toEqual([ecccDailyUrl(1706, 2013), ecccDailyUrl(51058, 2013)]);
    expect([...m.keys()].sort()).toEqual(['2013-01-15', '2013-01-16', '2013-01-17', '2013-01-18']);
    expect(m.get('2013-01-16')).toMatchObject({ meanC: -31.6, climateId: '2204100' });
    expect(m.get('2013-01-17')).toMatchObject({ meanC: -33.4, snowOnGroundCm: 30, climateId: '2204101' });
  });

  test('the first station keeps its values; the second fills its gaps', () => {
    const a = { date: 'd', meanC: -5, minC: null, maxC: null, snowfallCm: null, snowOnGroundCm: 3, climateId: 'A' };
    const b = { date: 'd', meanC: -9, minC: -12, maxC: -6, snowfallCm: 1, snowOnGroundCm: 4, climateId: 'B' };
    expect(mergeDay(a, b)).toEqual({ date: 'd', meanC: -5, minC: -12, maxC: -6, snowfallCm: 1, snowOnGroundCm: 3, climateId: 'A' });
  });
});

describe('freezingDegreeDays', () => {
  test('sums the mean below 0 °C, adds nothing for warm days and counts gaps', () => {
    const means: Record<string, number | null> = {
      '2026-11-28': -17.2,
      '2026-11-29': -18,
      '2026-11-30': 1.5,
      '2026-12-01': null,
    };
    expect(freezingDegreeDays((d) => means[d], '2026-11-28', '2026-12-01')).toEqual({ sum: 35.2, days: 4, missing: 1 });
  });

  test('addDays crosses months and years', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
  });
});

test('registered as station weather in the sources index', async () => {
  const { STATION_CLIMATE } = await import('../../../scripts/backtest/sources');
  expect(STATION_CLIMATE.ecccDaily.fetch).toBe(fetchEcccDaily);
  expect(STATION_CLIMATE.ecccDaily.yellowknife.map((s) => s.climateId)).toEqual(['2204100', '2204101']);
});
