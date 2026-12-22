import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import { ICE_ON_FEATURES, THICKNESS_FEATURES, seasonFeatures } from '../../src/core/ice/learned/features';
import type { DayWeather } from '../../src/core/types';
import { parseCsv } from '../../scripts/backtest/csv';
import type { IceOnRecord, LakeRef, ThicknessRecord } from '../../scripts/backtest/types';
import { META_COLUMNS, buildRows, iceOnCsv, runKey, seasonLabel, thicknessCsv, type SeasonRun } from '../../scripts/learn/rows';

const LAKE: LakeRef = {
  id: 'test:1',
  name: 'Lake "One", North',
  center: { lat: 61.2, lon: 25.1 },
  depthClass: 'small',
  areaKm2: 3.5,
  region: 'Finland',
};

function weather(): DayWeather[] {
  const out: DayWeather[] = [];
  for (let i = 0; i < 120; i++) {
    const date = new Date(Date.UTC(2020, 8, 1 + i)).toISOString().slice(0, 10);
    const t = i < 60 ? 4 : -8;
    out.push({ date, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: i % 9 === 0 ? 1 : 0, snowDepthCm: null, source: 'archive' });
  }
  return out;
}

describe('training rows', () => {
  const w = weather();
  const story = growIce(w, LAKE, w[w.length - 1].date);
  const runs = new Map<string, SeasonRun>([[runKey(LAKE, '2020-09-01'), { lake: LAKE, weather: w, story }]]);
  const other: LakeRef = { ...LAKE, id: 'test:2', name: null };

  const thickness: ThicknessRecord[] = [
    { lake: LAKE, date: '2020-12-20', iceCm: 21, source: 'SYKE' },
    { lake: other, date: '2020-12-20', iceCm: 15, source: 'SYKE' },
  ];
  const iceOn: IceOnRecord[] = [{ lake: LAKE, iceOn: '2020-11-03', source: 'SYKE freeze-up' }];
  const rows = buildRows(thickness, iceOn, runs);

  test('season labels and run keys match the harness', () => {
    expect(seasonLabel('2020-09-01')).toBe('2020-21');
    expect(seasonLabel('1999-09-01')).toBe('1999-00');
    expect(runKey(LAKE, '2020-09-01')).toBe('test:1@61.200,25.100/small#2020-09-01');
  });

  test('a record with a run gets that day\'s features; one without gets none', () => {
    const all = seasonFeatures(w, LAKE, story);
    const i = story.days.findIndex((d) => d.date === '2020-12-20');
    expect(rows.thickness[0].features).toEqual(all[i]);
    expect(rows.thickness[0].meta).toMatchObject({ lakeId: 'test:1', season: '2020-21', region: 'Finland' });
    expect(rows.thickness[1].features).toBeNull();
  });

  test('ice-on rows carry the observed day of season and the physics dates', () => {
    const r = rows.iceOn[0];
    expect(r.observedDay).toBe(63); // 1 September to 3 November
    expect(r.physLikely).toBe(story.freezeUp.likely);
    expect(r.features?.likelyDay).toBeGreaterThan(0);
  });

  test('CSV has one line per row, a full header, and quotes names', () => {
    const t = parseCsv(thicknessCsv(rows.thickness));
    expect(t.header).toEqual([...META_COLUMNS, 'date', 'measuredCm', ...THICKNESS_FEATURES]);
    expect(t.rows).toHaveLength(2);
    expect(t.rows[0].row.lakeName).toBe('Lake "One", North');
    expect(Number(t.rows[0].row.physMid)).toBe(rows.thickness[0].features!.physMid);
    expect(t.rows[1].row.physMid).toBe('');

    const o = parseCsv(iceOnCsv(rows.iceOn));
    expect(o.header).toEqual([...META_COLUMNS, 'observed', 'observedDay', 'physEarly', 'physLikely', 'physLate', ...ICE_ON_FEATURES]);
    expect(o.rows[0].row.observed).toBe('2020-11-03');
  });
});
