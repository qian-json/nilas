import { expect, test } from 'vitest';
import { baselineMarkdown } from '../../../scripts/backtest/baseline-report';
import { summarizeIceOn, summarizeThickness } from '../../../scripts/backtest/harness';
import type { BacktestResult, IceOnResult, LakeRef, ThicknessResult } from '../../../scripts/backtest/types';

const lake: LakeRef = { id: 'x:1', name: 'Test Lake', center: { lat: 61, lon: 25 }, depthClass: 'small', areaKm2: 2, region: 'Finland', note: 'made up' };
const th = (date: string, iceCm: number, low: number, mid: number, high: number): ThicknessResult => ({
  record: { lake, date, iceCm, source: 'SYKE' },
  band: { low, mid, high },
  errorCm: mid - iceCm,
  position: iceCm < low ? 'below' : iceCm > high ? 'above' : 'inside',
  verdict: low < 10 ? 'not-yet' : 'maybe-drill',
});
const on: IceOnResult = {
  record: { lake, iceOn: '2020-11-20', source: 'SYKE freeze-up' },
  early: '2020-11-18', likely: '2020-11-25', late: '2020-12-01', errorDays: 5, inWindow: true, noData: false,
};

test('the baseline report shows the sample, the splits and the dangerous misses', () => {
  const thickness = [th('2021-01-10', 8, 12, 15, 20), th('2021-02-10', 30, 20, 25, 35), th('2021-05-10', 0, 11, 20, 30)];
  const result: BacktestResult = {
    thickness,
    iceOn: [on],
    skipped: [],
    failures: [],
    summary: { thickness: summarizeThickness(thickness, 10), iceOn: summarizeIceOn([on]) },
    byLake: [],
    runs: 1,
  };
  const md = baselineMarkdown(result, {
    today: '2026-12-21',
    walkCm: 10,
    weatherFetched: 1,
    weatherCached: 0,
    sampleRules: { syke: 'rule text' },
  });
  expect(md).toContain('| SYKE | 1 | 1 | 3 | 1 |');
  expect(md).toContain('- syke: rule text');
  expect(md).toContain('| Class: small | 3 |');
  expect(md).toContain('| Region: Finland | 1 | 1 | 1 | +5.0 d |');
  expect(md).toContain('Readings of 0 cm (open water at the hole): 1. On 1 of them');
  expect(md).toMatch(/\| Test Lake \(Finland\) \| small \| 2021-01-10 \| 8 cm \| 12 \/ 15 \/ 20 \| SYKE \|/);
  expect(md).toMatch(/\| Test Lake \(Finland\) \| small \| 2021-05-10 \| 0 cm \|/);
  // 0 cm readings are scored, so the open hole under a low edge of 11 cm is this season's worst miss.
  expect(md).toMatch(/\| 1 \| Test Lake \(Finland\) \| small \| 2021-05-10 \| 0 cm \| 11 \/ 20 \/ 30 \| 11\.0 cm \|/);
  expect(md).not.toMatch(/\bsafe\b/i);
});
