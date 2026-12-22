import { describe, expect, test } from 'vitest';
import { addDays } from '../../scripts/backtest/harness';
import {
  applyOverrides,
  combineOverrides,
  formatScore,
  memoWeather,
  parseSet,
  regionGroup,
  scoreParams,
} from '../../scripts/backtest/score';
import type { LakeRef, RecordSet, WeatherSource } from '../../scripts/backtest/types';
import { MODEL } from '../../src/core/ice';
import type { DayWeather } from '../../src/core/types';

// Made-up lakes and weather throughout.
const FIN: LakeRef = { id: 't:fin', name: 'Test A', center: { lat: 62, lon: 26 }, depthClass: 'small', areaKm2: 2, region: 'Finland' };
const NA: LakeRef = { id: 't:na', name: 'Test B', center: { lat: 46, lon: -93 }, depthClass: 'large', areaKm2: 40, region: 'Minnesota' };

/** 60 days at +5 °C from the season start, then −10 °C every day, no snow. */
function coldWeather(counter: { calls: number }): WeatherSource {
  return {
    async get(_at, from, to) {
      counter.calls++;
      const out: DayWeather[] = [];
      for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) {
        const t = d < addDays(from, 60) ? 5 : -10;
        out.push({ date: d, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: 0, snowDepthCm: 0, source: 'archive' });
      }
      return out;
    },
  };
}

describe('overrides', () => {
  test('a copy with the numbers changed; the app model is untouched', () => {
    const before = JSON.stringify(MODEL);
    const p = applyOverrides(MODEL, { tracks: { mid: { stefanA: 3.1 } }, freezeUp: { '*': { warmBack: 0.3 } } });
    expect(p.tracks.mid.stefanA).toBe(3.1);
    expect(p.tracks.low.stefanA).toBe(MODEL.tracks.low.stefanA);
    for (const c of ['pond', 'small', 'large'] as const) expect(p.freezeUp[c].warmBack).toBe(0.3);
    expect(JSON.stringify(MODEL)).toBe(before);
  });

  test('typos and non-numbers are errors', () => {
    expect(() => applyOverrides(MODEL, { tracks: { mid: { stefanB: 3 } } })).toThrow(/no such parameter/);
    expect(() => applyOverrides(MODEL, { tracks: { mid: { stefanA: '3' } } })).toThrow(/expected a number/);
    expect(() => applyOverrides(MODEL, { tracks: 3 })).toThrow(/expected an object/);
  });

  test('--set paths fold into one override object; later ones win', () => {
    expect(parseSet('tracks.mid.stefanA=2.5')).toEqual({ tracks: { mid: { stefanA: 2.5 } } });
    expect(() => parseSet('tracks.mid.stefanA')).toThrow();
    expect(() => parseSet('tracks..x=1')).toThrow();
    expect(() => parseSet('a=abc')).toThrow();
    const o = combineOverrides([{ tracks: { mid: { stefanA: 2 }, low: { stefanA: 1.5 } } }, parseSet('tracks.mid.stefanA=2.6')]);
    expect(o).toEqual({ tracks: { mid: { stefanA: 2.6 }, low: { stefanA: 1.5 } } });
  });
});

describe('scoring', () => {
  test('regions: Finland, North America, the rest of Europe', () => {
    expect(regionGroup(FIN)).toBe('Finland');
    expect(regionGroup(NA)).toBe('North America');
    expect(regionGroup({ region: 'Sweden', center: { lat: 68, lon: 19 } })).toBe('Europe outside Finland');
  });

  test('the weather memo reads each season once', async () => {
    const counter = { calls: 0 };
    const w = memoWeather(coldWeather(counter));
    await w.get(FIN.center, '2020-10-01', '2021-01-01');
    await w.get(FIN.center, '2020-10-01', '2021-01-01');
    expect(counter.calls).toBe(1);
  });

  test('scores the app model by default and changed numbers when given; 0 cm readings count', async () => {
    const records: RecordSet = {
      thickness: [
        { lake: FIN, date: '2021-01-20', iceCm: 30, source: 't' },
        { lake: FIN, date: '2020-11-15', iceCm: 0, source: 't' },
        { lake: NA, date: '2021-01-20', iceCm: 25, source: 't' },
      ],
      iceOn: [{ lake: NA, iceOn: '2020-12-05', source: 'o' }],
      skipped: [],
    };
    const counter = { calls: 0 };
    const weather = memoWeather(coldWeather(counter));
    const base = await scoreParams(records, weather, '2021-06-01');
    expect(base.score.thickness.n).toBe(3);
    expect(base.score.lakes).toBe(2);
    expect(base.score.runs).toBe(2);
    expect(base.score.thicknessByRegion.Finland.n).toBe(2);
    expect(base.score.thicknessByMonth['11'].n).toBe(1);
    expect(base.score.iceOnByClass.large.n).toBe(1);

    const faster = await scoreParams(records, weather, '2021-06-01', applyOverrides(MODEL, { tracks: { '*': { stefanA: 4 } } }));
    expect(faster.score.thickness.biasCm!).toBeGreaterThan(base.score.thickness.biasCm!);
    expect(counter.calls).toBe(2);

    const text = formatScore('TEST', base.score);
    expect(text).toContain('== TEST: 2 lakes, 2 lake-seasons, 0 failed');
    expect(text).toContain('0 cm included');
    expect(text).not.toMatch(/\bsafe\b/i);
  });
});
