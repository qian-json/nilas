import { expect, test } from 'vitest';
import { NAME } from '../../src/brand';
import { summarizeIceOn, summarizeThickness } from '../../scripts/backtest/harness';
import { toMarkdown } from '../../scripts/backtest/report';
import type { BacktestResult, IceOnResult, LakeRef, ThicknessResult } from '../../scripts/backtest/types';

// Made-up results.
const A: LakeRef = { id: 'a', name: 'Lake | A', center: { lat: 45, lon: -93 }, depthClass: 'small', areaKm2: 1 };
const B: LakeRef = { id: 'b', name: null, center: { lat: 46, lon: -94 }, depthClass: 'large', areaKm2: 90 };

const thickness: ThicknessResult[] = [
  { record: { lake: A, date: '2020-01-05', iceCm: 4, source: 's' }, band: { low: 11, mid: 14, high: 18 }, errorCm: 10, position: 'below', verdict: 'maybe-drill' },
  { record: { lake: A, date: '2020-01-15', iceCm: 20, source: 's' }, band: { low: 15, mid: 19, high: 24 }, errorCm: -1, position: 'inside', verdict: 'maybe-drill' },
  { record: { lake: B, date: '2020-02-01', iceCm: 40, source: 's' }, band: null, errorCm: null, position: 'no-data', verdict: null },
];
const iceOn: IceOnResult[] = [
  { record: { lake: B, iceOn: '2019-12-10', source: 's' }, early: '2019-12-01', likely: '2019-12-05', late: '2019-12-20', errorDays: -5, inWindow: true, noData: false },
];

function result(over: Partial<BacktestResult> = {}): BacktestResult {
  return {
    thickness,
    iceOn,
    skipped: [
      { source: 'f.csv', line: 3, reason: 'no depth class' },
      { source: 'f.csv', line: 4, reason: 'no depth class' },
    ],
    failures: [{ lakeId: 'c', season: '2019-09-01', reason: 'x'.repeat(400), records: 2 }],
    summary: { thickness: summarizeThickness(thickness, 10), iceOn: summarizeIceOn(iceOn) },
    byLake: [
      { lakeId: 'a', name: 'Lake | A', thickness: summarizeThickness(thickness.slice(0, 2), 10), iceOn: summarizeIceOn([]) },
      { lakeId: 'b', name: null, thickness: summarizeThickness(thickness.slice(2), 10), iceOn: summarizeIceOn(iceOn) },
    ],
    runs: 3,
    ...over,
  };
}

test('report sections and numbers', () => {
  const md = toMarkdown(result(), { generatedAt: '2026-12-21', sources: ['f.csv'] });
  expect(md.startsWith(`# ${NAME} backtest`)).toBe(true);
  expect(md).toContain('3 lake-seasons run, 1 failed');
  expect(md).toContain("| Below the band's low edge (the side that overstates the ice) | 50% |");
  expect(md).toContain('| Bias (model middle minus measured) | +4.5 cm |');
  expect(md).toContain('| "Maybe: drill" while measured ice was under the walking threshold | 1 |');
  expect(md).toContain('| Lake \\| A (a) | 2020-01-05 | 4 cm | 11–14–18 | 7.0 cm |');
  expect(md).toContain('| b | 2019-12-10 | 2019-12-01 | 2019-12-05 | 2019-12-20 | -5.0 d |');
  expect(md).toContain('## By lake');
  expect(md).toContain('| f.csv | no depth class | 2 |');
  expect(md).toMatch(/x{100,}…/);
  expect(md).not.toMatch(/x{200}/);
  expect(md).not.toMatch(/safe/i);
});

test('lasting-ice dates stay out of the largest ice-on misses', () => {
  const lasting: IceOnResult = {
    record: { lake: A, iceOn: '2020-02-20', source: 's lasting ice', kind: 'lasting' },
    early: '2019-12-01',
    likely: '2019-12-05',
    late: '2019-12-20',
    errorDays: -77,
    inWindow: false,
    noData: false,
  };
  const md = toMarkdown(result({ iceOn: [...iceOn, lasting] }), { generatedAt: '2026-12-21' });
  expect(md).toContain('| b | 2019-12-10 |');
  expect(md).not.toContain('2020-02-20');
});

test('empty runs say so plainly', () => {
  const empty = result({
    thickness: [],
    iceOn: [],
    skipped: [],
    failures: [],
    summary: { thickness: summarizeThickness([], 10), iceOn: summarizeIceOn([]) },
    byLake: [],
    runs: 0,
  });
  const md = toMarkdown(empty, { generatedAt: '2026-12-21' });
  expect(md).toContain('No thickness measurements.');
  expect(md).toContain('No ice-on dates.');
  expect(md).not.toContain('## By lake');
  expect(md).not.toContain('## Runs that failed');
});
