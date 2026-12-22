import { describe, expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { growIce } from '../../src/core/ice';
import { THICKNESS_FEATURES } from '../../src/core/ice/learned/features';
import type { DayWeather } from '../../src/core/types';
import { parseCsv } from '../../scripts/backtest/csv';
import type { LakeRef, ThicknessRecord } from '../../scripts/backtest/types';
import { answers, dayRows, joinRows, readBands } from '../../scripts/learn/answers';
import { appRule, bandRule, dayAt } from '../../scripts/learn/apprule';
import { buildRows, runKey, thicknessCsv, type SeasonRun } from '../../scripts/learn/rows';
import { seen } from './fixtures/safety-stub';

const LAKE: LakeRef = { id: 'test:1', name: 'One', center: { lat: 61.2, lon: 25.1 }, depthClass: 'small', areaKm2: 3.5, region: 'Finland' };

function weather(): DayWeather[] {
  const out: DayWeather[] = [];
  for (let i = 0; i < 150; i++) {
    const date = new Date(Date.UTC(2020, 8, 1 + i)).toISOString().slice(0, 10);
    const t = i < 60 ? 4 : -8;
    out.push({ date, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: 0, snowDepthCm: null, source: 'archive' });
  }
  return out;
}

const w = weather();
const story = growIce(w, LAKE, w[w.length - 1]!.date);
const KEY = runKey(LAKE, '2020-09-01');
const runs = new Map<string, SeasonRun>([[KEY, { lake: LAKE, weather: w, story }]]);
const firstIce = story.days.find((d) => d.ice.high > 0)!.date;
const records: ThicknessRecord[] = [
  { lake: LAKE, date: '2020-10-05', iceCm: 0, source: 'SYKE' },
  { lake: LAKE, date: '2020-12-20', iceCm: 21, source: 'SYKE' },
  { lake: LAKE, date: '2021-01-10', iceCm: 30, source: 'SYKE' },
];
const csv = thicknessCsv(buildRows(records, [], runs).thickness);

describe('verdict export', () => {
  test('rows join to their run and day', () => {
    const refs = joinRows(csv, records, runs);
    expect(refs).toEqual(records.map((r) => ({ runKey: KEY, date: r.date })));
  });

  test('a row that differs from the sample or from this tree\'s physics stops the export', () => {
    expect(() => joinRows(csv, [records[0]!, { ...records[1]!, iceCm: 22 }, records[2]!], runs)).toThrow(/thickness.csv has/);
    const t = parseCsv(csv);
    const i = t.header.indexOf('physMid');
    const lines = csv.trimEnd().split('\n');
    const cells = lines[2]!.split(',');
    cells[i] = String(Number(cells[i]) + 1);
    lines[2] = cells.join(',');
    expect(() => joinRows(lines.join('\n') + '\n', records, runs)).toThrow(/physics band/);
  });

  test('day rows cover every day with physics ice up to the last reading, in the thickness columns', () => {
    const refs = joinRows(csv, records, runs);
    const t = parseCsv(dayRows(refs, runs, new Map([[KEY, 'SYKE']])));
    expect(t.header.slice(0, 2)).toEqual(['runKey', 'lakeId']);
    expect(t.header.slice(-THICKNESS_FEATURES.length)).toEqual([...THICKNESS_FEATURES]);
    const want = story.days.filter((d) => d.ice.high > 0 && d.date <= '2021-01-10').map((d) => d.date);
    expect(t.rows.map((r) => r.row.date)).toEqual(want);
    expect(t.rows[0]!.row.date).toBe(firstIce);
    expect(t.rows[0]!.row.measuredCm).toBe('');
    expect(t.rows[0]!.row.source).toBe('SYKE');
    expect(t.rows[0]!.row.season).toBe('2020-21');
  });

  test('answers use the corrected days and never create ice', () => {
    const refs = joinRows(csv, records, runs);
    const physics = answers(refs, runs, bandRule.verdictOn);
    expect(physics).toEqual(refs.map((r) => bandRule.verdictOn(story, r.date, w)));
    const bands = readBands(
      'runKey,date,low,mid,high\n' +
        `"${KEY}",2020-10-05,20,25,30\n` + // no physics ice that day: ignored
        `"${KEY}",2020-12-20,12,20,30\n` +
        `"${KEY}",2021-01-10,0,1,2\n`,
    );
    const corrected = answers(refs, runs, bandRule.verdictOn, bands);
    expect(corrected[0]).toBe(physics[0]);
    expect(corrected[1]).toBe('maybe-drill');
    expect(corrected[2]).toBe('not-yet');
  });

  test('dayAt is the row dated that day or the last one before it', () => {
    expect(dayAt(story, '2020-12-20')!.date).toBe('2020-12-20');
    expect(dayAt(story, '2030-01-01')!.date).toBe(story.days[story.days.length - 1]!.date);
    expect(dayAt(story, '2000-01-01')).toBeNull();
  });
});

describe('the app rule', () => {
  test('without src/core/safety the band rule answers', async () => {
    const rule = await appRule('/nonexistent/safety/index.ts');
    expect(rule).toBe(bandRule);
  });

  test('with a safety module its verdictOnDay answers, on the corrected story and the weather', async () => {
    const stub = fileURLToPath(new URL('./fixtures/safety-stub.ts', import.meta.url));
    const rule = await appRule(stub);
    expect(rule.name).toMatch(/verdictOnDay/);
    const refs = joinRows(csv, records, runs);
    const bands = readBands(`runKey,date,low,mid,high\n"${KEY}",2020-12-20,5,40,50\n"${KEY}",2021-01-10,31,40,50\n`);
    seen.length = 0;
    expect(answers(refs, runs, rule.verdictOn, bands)).toEqual(['not-yet', 'not-yet', 'maybe-drill']);
    expect(seen[1]).toEqual({ date: '2020-12-20', low: 5, weatherDays: w.length });
    expect(seen[2]).toEqual({ date: '2021-01-10', low: 31, weatherDays: w.length });
  });
});
