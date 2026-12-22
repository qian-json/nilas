import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { FREEZE_UP, growIce } from '../../src/core/ice';
import type { FreezeUpParams } from '../../src/core/ice/params';
import type { DayWeather } from '../../src/core/types';
import { appStory } from '../../scripts/live-check/check';
import {
  SMALLER,
  causeOf,
  compareAir,
  coolingFacts,
  modelMean,
  renderNeverFroze,
  renderOtherModel,
  reportedText,
  withStationAir,
  type NeverFrozeFacts,
} from '../../scripts/live-check/never-froze';
import type { ObservationFile } from '../../scripts/live-check/observations';
import { liveWeather } from '../../scripts/live-check/weather';
import type { LakeResult, RowResult } from '../../scripts/live-check/check';
import { scoreIceOn } from '../../scripts/live-check/score';

const fp: FreezeUpParams = { baseC: 0, coolingDegreeDays: { early: 5, likely: 10, late: 15 }, warmBack: 1, snowRetention: 0.6 };
const wx = (date: string, tMean: number): DayWeather => ({ date, tMean, tMin: tMean - 2, tMax: tMean + 2, snowfallCm: 0, snowDepthCm: 0, source: 'archive' });

describe('cooling sum', () => {
  test('adds cold, takes warmth back, stops at 0 and at the late threshold; a day with no mean changes nothing', () => {
    const days = [
      { date: '2026-12-01', tMean: -3 },
      { date: '2026-12-02', tMean: -3 },
      { date: '2026-12-03', tMean: 2 },
      { date: '2026-12-04', tMean: -6 },
      { date: '2026-12-05', tMean: -10 },
      { date: '2026-12-06', tMean: null },
      { date: '2026-12-07', tMean: 30 },
    ];
    const f = coolingFacts(days, fp, '2026-12-03', '2026-12-02', '2026-12-06');
    expect(f.onObserved).toBe(4);
    expect(f.peakToObserved).toEqual({ sum: 6, date: '2026-12-02' });
    expect(f.peakToUntil).toEqual({ sum: 15, date: '2026-12-05' });
    expect(f.thresholds).toEqual({ early: 5, likely: 10, late: 15 });
    // From 2 Dec to 3 Dec: one cold day of two, mean -0.5 °C.
    expect(f).toMatchObject({ coldDays: 1, days: 2, meanC: -0.5 });
  });

  test('the model mean falls back to the min/max midpoint', () => {
    expect(modelMean(wx('2026-12-01', -4))).toBe(-4);
    expect(modelMean({ ...wx('2026-12-01', -4), tMean: Number.NaN })).toBe(-4);
  });
});

describe('station air', () => {
  const w = [wx('2026-12-01', 1), wx('2026-12-02', 2), wx('2026-12-03', 3)];
  test('replaces the mean only where the station has one and moves min and max with it', () => {
    const out = withStationAir(w, [{ date: '2026-12-02', meanC: -1 }]);
    expect(out[0]).toEqual(w[0]);
    expect(out[1]).toMatchObject({ tMean: -1, tMin: -3, tMax: 1, snowDepthCm: 0 });
    expect(out[2]).toEqual(w[2]);
  });

  test('cell minus station over the span, with missing station days counted', () => {
    const st = [
      { date: '2026-12-01', meanC: 0 },
      { date: '2026-12-03', meanC: 1 },
    ];
    expect(compareAir(w, st, '2026-12-01', '2026-12-03')).toEqual({
      days: 2,
      missing: 1,
      cellMeanC: 2,
      stationMeanC: 0.5,
      cellMinusStationC: 1.5,
      last7CellMinusStationC: null,
    });
    expect(compareAir(w, [], '2026-12-01', '2026-12-03')).toBeNull();
  });
});

const base = (p: Partial<NeverFrozeFacts>): NeverFrozeFacts => ({
  lakeId: 'x',
  name: 'Lake X',
  region: 'Finland',
  areaKm2: 20,
  depthClass: 'large',
  observed: '2026-12-10',
  observedText: reportedText('whole-view-frozen', 'SYKE'),
  sourceUrl: 'https://example.org/x',
  freezeUp: { early: null, likely: null, late: null },
  cell: { lat: 61, lon: 25, elevationM: 80, km: 3 },
  cooling: { thresholds: { early: 45, likely: 80, late: 140 }, onObserved: 10, peakToObserved: { sum: 12, date: '2026-12-08' }, peakToUntil: { sum: 30, date: '2026-12-15' }, coldDays: 8, days: 40, meanC: 1.5 },
  station: null,
  smaller: null,
  ...p,
});
const none = { early: null, likely: null, late: null };
const froze = { early: '2026-12-12', likely: null, late: null };
const st = (freezeUp: NeverFrozeFacts['freezeUp'], diff: number): NeverFrozeFacts['station'] => ({
  ref: { agency: 'FMI', id: '1', name: 'Station', lat: 61, lon: 25.2, elevationM: null, listUrl: 'https://example.org/l', meanKind: 'daily mean' },
  km: 12,
  url: 'https://example.org/s',
  air: { days: 40, missing: 0, cellMeanC: 1.5, stationMeanC: 1.5 - diff, cellMinusStationC: diff, last7CellMinusStationC: diff },
  cooling: { thresholds: { early: 45, likely: 80, late: 140 }, onObserved: 12, peakToObserved: { sum: 12, date: '2026-12-10' }, peakToUntil: { sum: 50, date: '2026-12-12' }, coldDays: 9, days: 40, meanC: 1.5 - diff },
  freezeUp,
});
const sm = (freezeUp: NeverFrozeFacts['freezeUp']): NeverFrozeFacts['smaller'] => ({ depthClass: 'small', thresholds: { early: 15, likely: 30, late: 55 }, freezeUp });

describe('cause', () => {
  test('is read from the two diagnostic runs only', () => {
    expect(causeOf(base({ station: st(froze, 1), smaller: sm(froze) }))).toBe('both');
    expect(causeOf(base({ station: st(froze, 1), smaller: sm(none) }))).toBe('cell-warmer');
    expect(causeOf(base({ station: st(none, 1), smaller: sm(froze) }))).toBe('threshold');
    expect(causeOf(base({ station: st(none, -1), smaller: sm(none) }))).toBe('neither');
    expect(causeOf(base({ smaller: sm(froze) }))).toBe('threshold');
    expect(SMALLER).toEqual({ large: 'small', small: 'pond', pond: null });
  });
});

const section = (lakes: NeverFrozeFacts[]) =>
  renderNeverFroze({
    runDate: '2026-12-22',
    until: '2026-12-29',
    from: '2026-11-01',
    modelNote: 'Model: test.',
    lakes,
    openOnFrozen: { rowsWithIce: 10, shownOpen: 4, lakeSitesOpenOnRunDate: lakes.length },
  });

function wording(text: string): void {
  const prose = text.replace(/\]\([^)]*\)/g, ']');
  expect(prose.toLowerCase()).not.toMatch(/safe|solid|good to go|trust|guarantee/);
  expect(prose).not.toMatch(/[—–→←…~]/);
  expect(prose.toLowerCase()).not.toMatch(/\b(just|simply|really|truly|magic|stunning|powerful|seamless|maybe|mystery)\b/);
  const ly = (prose.toLowerCase().match(/\b[a-z]+ly\b/g) ?? []).filter((w) => !['only', 'early', 'daily', 'nightly', 'weekly', 'hourly', 'july', 'italy'].includes(w));
  expect(ly).toEqual([]);
}

describe('section', () => {
  const lakes = [
    base({ lakeId: 'a', name: 'Alpha', station: st(none, 0.3), smaller: sm(froze) }),
    base({ lakeId: 'b', name: 'Beta', station: st(froze, 1.2), smaller: sm(none), cooling: { ...base({}).cooling, onObserved: 20, peakToUntil: { sum: 40, date: '2026-12-14' } } }),
    base({ lakeId: 'c', name: 'Gamma', depthClass: 'small', station: null, smaller: { depthClass: 'pond', thresholds: { early: 3, likely: 6, late: 12 }, freezeUp: none }, cooling: { ...base({}).cooling, thresholds: { early: 15, likely: 30, late: 55 }, onObserved: 7, peakToUntil: { sum: 12, date: '2026-12-19' } } }),
  ];
  const text = section(lakes);

  test('counts the class and every cause from the numbers, with no fixed claim', () => {
    expect(text).toContain('On 22 Dec 2026 Nilas answered open water for 3 lake sites that agencies had reported frozen.');
    expect(text).toContain('of 10 scored observations that report ice, Nilas showed open water on 4 on the day of the report.');
    expect(text).toContain('Of the 3 lakes, only the next smaller size class freezes 1 (Alpha); only the station\'s air freezes 1 (Beta); either change freezes 0; and 1 lake stays open with either change (Gamma).');
    expect(text).toContain('The cell was warmer than the station at 2 of 2 lakes; the mean difference from 1 Nov 2026 to the reported day ranges from +0.3 °C to +1.2 °C.');
    expect(text).toContain('was between 10 °C·days and 20 °C·days at the 2 large lakes, under the early threshold of 45 °C·days at 2 of 2.');
    expect(text).toContain('was 7 °C·days at the 1 small lake, under the early threshold of 15 °C·days at 1 of 1.');
    expect(text).toContain('By 29 Dec 2026 the peak cooling sum on the cell\'s air was 3 °C·days to 15 °C·days short of the early threshold.');
    expect(text).toContain('No agency weather station with daily means was found near this lake.');
    expect(text).toContain('15 °C·days short of the 45 °C·days the early track needs');
    expect(text).toContain('the early track freezes on 12 Dec 2026, 2 days after the reported day');
  });

  test('one table row per lake, with the source link', () => {
    const rows = text.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Lake '));
    expect(rows.length).toBe(3);
    expect(rows[0]).toContain('[10 Dec 2026](https://example.org/x)');
    expect(rows[1]).toContain('the grid cell is warmer than the station');
  });

  test('follows the wording rules, here and in the saved section', () => {
    wording(text);
    wording(readFileSync(new URL('../../scripts/live-check/data/never-froze-2026-12-22.md', import.meta.url), 'utf-8'));
  });
});

describe('on the saved weather of 22 Dec 2026', () => {
  const obs = JSON.parse(readFileSync(new URL('../../scripts/live-check/data/observations-2026-12-22.json', import.meta.url), 'utf-8')) as ObservationFile;
  const ids = ['syke:286', 'syke:304', 'syke:327', 'syke:3978', 'smhi:70031', 'smhi:70042', 'smhi:70120', 'wisc:wingra'];
  const weather = liveWeather({ runDate: '2026-12-22', offline: true });

  /** First day the replayed sum reaches `threshold` on a day below 0 °C: the season run's freeze rule. */
  function firstFreeze(w: DayWeather[], p: FreezeUpParams, threshold: number): string | null {
    for (let i = 0; i < w.length; i++) {
      const f = coolingFacts(w.slice(0, i + 1).map((d) => ({ date: d.date, tMean: modelMean(d) })), p, w[i].date, w[0].date, w[i].date);
      const t = modelMean(w[i]);
      if (t !== null && t < 0 && f.onObserved >= threshold) return w[i].date;
    }
    return null;
  }

  test('the replayed cooling sum agrees with the season run for each of the 8 lakes and the next smaller class', async () => {
    for (const id of ids) {
      const ref = obs.observations.find((o) => o.lake.id === id)!.lake;
      const { weather: w } = await appStory(ref, '2026-12-22', weather);
      const lake = { center: ref.center, areaKm2: ref.areaKm2, depthClass: ref.depthClass };
      const p = FREEZE_UP[ref.depthClass];
      expect(growIce(w, lake, '2026-12-22').freezeUp.early, id).toBeNull();
      const peak = coolingFacts(w.map((d) => ({ date: d.date, tMean: modelMean(d) })), p, '2026-12-22', '2026-11-01', w[w.length - 1].date).peakToUntil.sum;
      expect(peak, id).toBeLessThan(p.coolingDegreeDays.early);
      const smaller = SMALLER[ref.depthClass]!;
      const q = FREEZE_UP[smaller];
      expect(growIce(w, { ...lake, depthClass: smaller }, '2026-12-22').freezeUp.early, id).toBe(firstFreeze(w, q, q.coolingDegreeDays.early));
    }
  }, 60_000);
});

describe('another model on the same lakes', () => {
  const fz = (early: string | null, likely: string | null = null, late: string | null = null) => ({ early, likely, late });
  const lake = (id: string, name: string, freezeUp: LakeResult['freezeUp'], verdict: LakeResult['verdictOnRunDate']): LakeResult => ({
    lakeId: id, name, region: 'Finland', point: { lat: 61, lon: 25 }, depthClass: 'large', areaKm2: 20, freezeUp, verdictOnRunDate: verdict,
  });
  const row = (id: string, date: string, f: LakeResult['freezeUp']): RowResult => ({
    id: `${id}:on`, lakeId: id, lakeName: id, region: 'Finland', kind: 'ice-on', date, sourceName: 'SYKE', sourceUrl: 'https://example.org', status: 'scored', score: scoreIceOn(date, f!),
  });
  const a = fz('2026-11-26', '2026-12-12');
  const b = fz('2026-11-25');
  const other = {
    runDate: '2026-12-22',
    lakes: [lake('a', 'Alpha', a, 'not-yet'), lake('b', 'Beta', b, 'not-yet'), lake('c', 'Gamma', fz(null), 'open-water')],
    rows: [row('a', '2026-12-13', a), row('b', '2026-11-23', b), row('c', '2026-12-16', fz(null))],
  };
  const text = renderOtherModel(other, ['a', 'b', 'c'], 'model Y', { rowsWithIce: 10, shownOpen: 2 });

  test('counts freezes, hits and open-water answers from the other result', () => {
    expect(text).toContain('On model Y, run on the same saved weather, the early track freezes 2 of these 3 lakes; the reported day is inside the window at 1; and Nilas still answers open water on 22 Dec 2026 at 1 (Gamma).');
    expect(text).toContain('shows open water on the day of the report on 2 of 10 scored observations that report ice.');
    expect(text).toContain('| Alpha | 13 Dec 2026 | 26 Nov 2026 | 12 Dec 2026 | none | hit, no late date yet | not yet |');
    expect(text).toContain('| Beta | 23 Nov 2026 | 25 Nov 2026 | none | none | miss: 2 days before the early date | not yet |');
    expect(text).toContain('| Gamma | 16 Dec 2026 | none | none | none | miss: never froze | open water |');
    wording(text);
  });
});
