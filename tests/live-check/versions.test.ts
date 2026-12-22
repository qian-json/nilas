import { describe, expect, test } from 'vitest';
import type { LakeResult, ModelOnDay, RowResult } from '../../scripts/live-check/check';
import { renderReport } from '../../scripts/live-check/report';
import type { ResultFile } from '../../scripts/live-check/run';
import { scoreIceOn, scoreThickness, scoreVerdict, summarize } from '../../scripts/live-check/score';
import { notComparable, renderVersions, rowChanges, versionRows } from '../../scripts/live-check/versions';
import type { Verdict } from '../../src/core/types';

const bA = { low: 11, mid: 16, high: 30 };
const bB = { low: 8, mid: 14, high: 26 };
const freeze = { early: '2026-12-01', likely: '2026-12-05', late: '2026-12-09' };

const lake = (id: string, v: Verdict): LakeResult => ({
  lakeId: id,
  name: id,
  region: 'Finland',
  point: { lat: 62, lon: 27 },
  depthClass: 'large',
  areaKm2: 50,
  freezeUp: freeze,
  verdictOnRunDate: v,
  weather: { from: '2026-09-01', to: '2026-12-29', days: 120, forecastDays: 7 },
});

/** One result with a thickness row on lake t (17 cm measured) and an ice-on row on lake f. */
function result(commit: string, thick: ModelOnDay, runDate: Verdict, network = 0): ResultFile {
  const rows: RowResult[] = [
    {
      id: 't',
      lakeId: 't',
      lakeName: 'Thick Lake',
      region: 'Finland',
      kind: 'thickness',
      date: '2026-11-30',
      measuredCm: 17,
      sourceName: 'SYKE',
      sourceUrl: 'https://example.org/t',
      status: 'scored',
      onDay: thick,
      score: scoreThickness('2026-11-30', 17, thick.band),
      verdictScore: scoreVerdict('2026-11-30', thick.verdict, 17, 10),
    },
    {
      id: 'f',
      lakeId: 'f',
      lakeName: 'Freeze Lake',
      region: 'Finland',
      kind: 'ice-on',
      event: 'whole-view-frozen',
      date: '2026-12-04',
      sourceName: 'SYKE',
      sourceUrl: 'https://example.org/f',
      status: 'scored',
      onDay: { band: { low: 0, mid: 1, high: 3 }, verdict: 'not-yet', forecastWeather: false },
      score: scoreIceOn('2026-12-04', freeze),
    },
  ];
  return {
    stamp: { commit: `${commit}${'0'.repeat(40 - commit.length)}`, branch: 'b', dirty: false, coreHash: `${commit}abcdef0123456789` },
    run: { mode: 'offline', observationsFile: 'obs.json', weatherCache: 'cache/2026-12-22', weatherRequests: { network, fromCache: 4 } },
    runDate: '2026-12-22',
    window: { from: '2026-11-01', to: '2026-12-22' },
    observationsRetrieved: '2026-12-22',
    walkCm: 10,
    summary: summarize(
      rows.map((r) => r.score!),
      rows.flatMap((r) => (r.verdictScore ? [r.verdictScore] : [])),
    ),
    counts: { rows: 2, scored: 2, reported: 0, unscored: 0, error: 0, lakesRun: 2, lakesFailed: 0 },
    lakes: [lake('t', runDate), lake('f', 'not-yet')],
    rows,
  };
}

const rough = result('aaaaaaa', { band: bA, verdict: 'maybe-drill', forecastWeather: false }, 'maybe-drill');
const reviewed = result('bbbbbbb', { band: bA, verdict: 'not-yet', forecastWeather: false, heldBack: 'new-ice' }, 'not-yet');
const narrower = result('ccccccc', { band: bB, verdict: 'not-yet', forecastWeather: false, heldBack: 'new-ice' }, 'not-yet');
const entries = [
  { label: 'Rough model', result: rough },
  { label: 'Review step added', result: reviewed },
  { label: 'New growth numbers', result: narrower },
];

describe('comparing model versions', () => {
  test('results on other observations, weather or run dates are not compared', () => {
    expect(notComparable(rough, reviewed)).toBeNull();
    expect(notComparable(rough, { ...reviewed, runDate: '2026-12-23' })).toMatch(/run dates/);
    expect(notComparable(rough, { ...reviewed, run: { ...reviewed.run, weatherCache: 'cache/x' } })).toMatch(/saved weather/);
    expect(notComparable(rough, result('d', reviewed.rows[0].onDay!, 'not-yet', 3))).toMatch(/3 weather replies/);
    expect(notComparable(rough, { ...reviewed, rows: reviewed.rows.slice(1) })).toMatch(/rows differ/);
    expect(() => rowChanges(rough, { ...reviewed, runDate: '2026-12-23' })).toThrow(/cannot compare/);
  });

  test('each changed band and answer is listed, unchanged rows are not', () => {
    const a = rowChanges(rough, reviewed);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ id: 't', bandChanged: false, answerChanged: true, measuredCm: 17 });
    const b = rowChanges(reviewed, narrower);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ id: 't', bandChanged: true, answerChanged: false });
    expect(rowChanges(rough, rough)).toEqual([]);
    const slush = result('eeeeeee', { band: bA, verdict: 'not-yet', forecastWeather: false, heldBack: 'slush' }, 'not-yet');
    const c = rowChanges(reviewed, slush);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ bandChanged: false, answerChanged: false, reasonChanged: true });
    expect(versionRows([entries[1], { label: 'Slush', result: slush }])[1]).toMatchObject({ bandsChanged: 0, answersChanged: 0 });
    expect(renderVersions([entries[1], { label: 'Slush', result: slush }]).join('\n')).toContain(
      'answer stays not yet, held back now because the model shows slush on the ice (before: the ice formed 7 days ago or less).',
    );
    // An older file with no reason recorded is not a reason change.
    expect(rowChanges(result('fffffff', { band: bA, verdict: 'not-yet', forecastWeather: false }, 'not-yet'), slush)).toEqual([]);
  });

  test('one row per version with counts, run-date answers and changes from the row above', () => {
    const rows = versionRows(entries);
    expect(rows.map((r) => r.commit.slice(0, 7))).toEqual(['aaaaaaa', 'bbbbbbb', 'ccccccc']);
    expect(rows[0]).toMatchObject({ bandsChanged: null, answersChanged: null, lakesRun: 2 });
    expect(rows[0].runDateAnswers).toEqual({ 'open-water': 0, 'not-yet': 1, 'maybe-drill': 1 });
    expect(rows[1].runDateAnswers).toEqual({ 'open-water': 0, 'not-yet': 2, 'maybe-drill': 0 });
    expect(rows[1]).toMatchObject({ bandsChanged: 0, answersChanged: 1 });
    expect(rows[2]).toMatchObject({ bandsChanged: 1, answersChanged: 0 });
    expect(rows[0].summary.verdict).toMatchObject({ scored: 1, match: 1, cautious: 0 });
    expect(rows[1].summary.verdict).toMatchObject({ scored: 1, match: 0, cautious: 1 });
    expect(rows[2].summary.thickness).toMatchObject({ inBand: 1, belowLow: 0, aboveHigh: 0 });
  });

  test('the section has a table row per version and names every change with its reason', () => {
    const text = renderVersions(entries).join('\n');
    const tableRows = text.split('\n').filter((l) => /^\| (Rough|Review|New)/.test(l));
    expect(tableRows).toHaveLength(3);
    expect(tableRows[0]).toContain('`aaaaaaa`');
    expect(tableRows[0]).toContain('`aaaaaaaabcde`');
    expect(tableRows[0]).toContain('| 1 of 1 (0, 0) |');
    expect(tableRows[0]).toContain('| 0, 1, 1 of 2 |');
    expect(tableRows[0]).toContain('first row');
    expect(tableRows[1]).toContain('| 0, 1, 0, 0 of 1 |');
    expect(tableRows[1]).toMatch(/\| 0 \| 1 \|$/);
    expect(text).toContain(
      'Thick Lake, 30 Nov 2026 (17 cm measured): answer from drill and measure to not yet (held back: the ice formed 7 days ago or less).',
    );
    expect(text).toContain('band from 11 to 30 cm (middle 16 cm) to 8 to 26 cm (middle 14 cm)');
    expect(renderVersions([])).toEqual([]);
    const noReason = result('ddddddd', { band: bA, verdict: 'not-yet', forecastWeather: false }, 'not-yet');
    expect(renderVersions([entries[0], { label: 'Old file', result: noReason }]).join('\n')).toContain(
      'answer from drill and measure to not yet (the result file of this version does not record why).',
    );
  });

  test('the report carries the section, marks held-back answers and gives their reason', () => {
    const text = renderReport(narrower, { resultPath: 'x.json', versions: renderVersions(entries) });
    expect(text.indexOf('## Model versions on the same weather')).toBeGreaterThan(text.indexOf('## Counts'));
    expect(text.indexOf('## Model versions on the same weather')).toBeLessThan(text.indexOf('## Rules'));
    expect(text).toContain('| not yet (held back) |');
    expect(text).toContain('Held back from drill and measure because the ice formed 7 days ago or less.');
    expect(renderReport(rough, { resultPath: 'x.json' })).not.toContain('held back');
  });

  test('the wording rules hold in the section', () => {
    const text = [renderVersions(entries).join('\n'), renderReport(narrower, { resultPath: 'x.json', versions: renderVersions(entries) })].join('\n');
    expect(text.toLowerCase()).not.toMatch(/safe|solid|good to go|trust|guarantee|→|—/);
  });
});
