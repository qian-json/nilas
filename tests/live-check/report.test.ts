import { describe, expect, test } from 'vitest';
import type { LakeResult, RowResult } from '../../scripts/live-check/check';
import { answerResult, band, cm, day, listWords, lowEdge, openOnFrozen, regionTable, renderReport, result } from '../../scripts/live-check/report';
import type { ResultFile } from '../../scripts/live-check/run';
import { scoreIceOn, scoreOpen, scoreThickness, scoreVerdict, summarize } from '../../scripts/live-check/score';

const URL_A = 'https://example.org/a?x=1';
const lake = (id: string, name: string, freezeUp: LakeResult['freezeUp']): LakeResult => ({
  lakeId: id,
  name,
  region: id.startsWith('syke') ? 'Finland' : 'Wisconsin',
  point: id.startsWith('syke') ? { lat: 62.9, lon: 27.7 } : { lat: 43.05, lon: -89.42 },
  depthClass: 'small',
  areaKm2: 12.34,
  freezeUp,
  verdictOnRunDate: 'not-yet',
  weather: { from: '2026-09-01', to: '2026-12-29', days: 120, forecastDays: 7 },
});

function row(p: Partial<RowResult> & Pick<RowResult, 'id' | 'lakeId' | 'kind' | 'date'>): RowResult {
  return {
    lakeName: p.lakeId,
    region: p.lakeId.startsWith('syke') ? 'Finland' : 'Wisconsin',
    sourceName: p.lakeId.startsWith('syke') ? 'SYKE (Finnish Environment Institute), Hydrology API' : 'Wisconsin State Climatology Office',
    sourceUrl: `${URL_A}&id=${p.id}`,
    status: 'scored',
    ...p,
  };
}

const noFreeze = { early: null, likely: null, late: null };
const lakes = [
  lake('syke:1', 'Alpha', { early: '2026-12-10', likely: '2026-12-12', late: '2026-12-14' }),
  lake('syke:2', 'Beta', { early: '2026-12-15', likely: null, late: null }),
  lake('wisc:w', 'Lake Wingra', noFreeze),
  lake('wisc:m', 'Lake Mendota', noFreeze),
];
const b0 = { low: 0, mid: 0, high: 0 };
const bThin = { low: 2, mid: 5, high: 9.04 };
const rows: RowResult[] = [
  // ice-on: dangerous (after the late date), cautious (before early), cautious (never froze), hit with an open late edge
  row({ id: 'a-on', lakeId: 'syke:1', lakeName: 'Alpha', kind: 'ice-on', event: 'whole-view-frozen', date: '2026-12-17', onDay: { band: bThin, verdict: 'not-yet', forecastWeather: false }, score: scoreIceOn('2026-12-17', lakes[0].freezeUp!) }),
  row({ id: 'a-on30', lakeId: 'syke:1', lakeName: 'Alpha', kind: 'ice-on', event: 'permanently-frozen', date: '2026-12-18', status: 'reported', reason: 'permanently-frozen date', onDay: { band: bThin, verdict: 'not-yet', forecastWeather: false } }),
  row({ id: 'b-on', lakeId: 'syke:2', lakeName: 'Beta', kind: 'ice-on', event: 'whole-view-frozen', date: '2026-12-15', onDay: { band: b0, verdict: 'open-water', forecastWeather: false }, score: scoreIceOn('2026-12-15', lakes[1].freezeUp!) }),
  row({ id: 'w-on', lakeId: 'wisc:w', lakeName: 'Lake Wingra', kind: 'ice-on', event: 'freeze-over', date: '2026-12-16', onDay: { band: b0, verdict: 'open-water', forecastWeather: false }, score: scoreIceOn('2026-12-16', noFreeze) }),
  // open: a dangerous miss
  row({ id: 'm-open', lakeId: 'wisc:m', lakeName: 'Lake Mendota', kind: 'open', date: '2026-12-17', onDay: { band: bThin, verdict: 'not-yet', forecastWeather: false }, score: scoreOpen('2026-12-17', bThin), verdictScore: scoreVerdict('2026-12-17', 'not-yet', 'open', 10) }),
  // thickness: below low (dangerous), above high (cautious), in band
  row({ id: 'a-t1', lakeId: 'syke:1', lakeName: 'Alpha', kind: 'thickness', date: '2026-12-19', measuredCm: 1, onDay: { band: bThin, verdict: 'maybe-drill', forecastWeather: false }, score: scoreThickness('2026-12-19', 1, bThin), verdictScore: scoreVerdict('2026-12-19', 'maybe-drill', 1, 10) }),
  row({ id: 'a-t2', lakeId: 'syke:1', lakeName: 'Alpha', kind: 'thickness', date: '2026-12-20', measuredCm: 17, onDay: { band: bThin, verdict: 'not-yet', forecastWeather: false }, score: scoreThickness('2026-12-20', 17, bThin), verdictScore: scoreVerdict('2026-12-20', 'not-yet', 17, 10) }),
  row({ id: 'b-t', lakeId: 'syke:2', lakeName: 'Beta', kind: 'thickness', date: '2026-12-20', measuredCm: 5, onDay: { band: bThin, verdict: 'not-yet', forecastWeather: false }, score: scoreThickness('2026-12-20', 5, bThin), verdictScore: scoreVerdict('2026-12-20', 'not-yet', 5, 10) }),
  // a site that is never run
  row({ id: 'r-t', lakeId: 'syke:9', lakeName: 'River, Town', kind: 'thickness', date: '2026-12-10', measuredCm: 25, status: 'unscored', reason: 'river site, not a lake' }),
];

const scored = rows.filter((r) => r.status === 'scored');
const res: ResultFile = {
  stamp: { commit: 'abcdef0123456789abcdef0123456789abcdef01', branch: 'x', dirty: false, coreHash: '0123456789abcdef0123' },
  run: { mode: 'offline', observationsFile: 'obs.json', weatherCache: 'cache/2026-12-22', weatherRequests: { network: 0, fromCache: 4 } },
  runDate: '2026-12-22',
  window: { from: '2026-11-01', to: '2026-12-22' },
  observationsRetrieved: '2026-12-22',
  walkCm: 10,
  summary: summarize(scored.map((r) => r.score!), scored.flatMap((r) => (r.verdictScore ? [r.verdictScore] : []))),
  counts: { rows: rows.length, scored: scored.length, reported: 1, unscored: 1, error: 0, lakesRun: 4, lakesFailed: 0 },
  lakes,
  rows,
};

const text = renderReport(res, { resultPath: 'notes/x.json', modelNote: 'The rough model.', notes: 'Minnesota: no rows.' });

describe('regions', () => {
  test('lists words with commas and a final "and"', () => {
    expect(listWords(['A'])).toBe('A');
    expect(listWords(['A', 'B'])).toBe('A and B');
    expect(listWords(['A', 'B', 'C'])).toBe('A, B and C');
  });

  test('one row per region with scored rows, lake sites, hits, misses by direction, and rows not scored', () => {
    expect(regionTable(rows).slice(2)).toEqual([
      '| Finland | 5 | 2 | 2 | 3 | 2 | 1 | 2 |',
      '| Wisconsin | 2 | 2 | 0 | 2 | 1 | 1 | 0 |',
    ]);
    expect(text).toContain('| Region | Scored observations | Lake sites scored |');
    expect(text).toContain('| Finland | 5 | 2 | 2 | 3 | 2 | 1 | 2 |');
  });
});

describe('pieces', () => {
  test('dates, centimetres and bands', () => {
    expect(day('2026-12-05')).toBe('5 Dec 2026');
    expect(cm(9.04)).toBe('9 cm');
    expect(cm(12.25)).toBe('12.3 cm');
    expect(band(b0)).toBe('0 cm (no estimate shows ice)');
    expect(band(bThin)).toBe('2 to 9 cm (middle 5 cm)');
  });

  test('each result in words, with its direction and size', () => {
    const by = (id: string) => rows.find((r) => r.id === id)!;
    expect(result(by('a-on'))).toBe('miss, dangerous: froze 3 days after the late date');
    expect(result(by('b-on'))).toBe('hit (the window has no late date yet)');
    expect(result(by('w-on'))).toBe('miss, cautious: Nilas never froze this lake');
    expect(result(by('m-open'))).toBe('miss, dangerous: 3 estimates show ice on an open lake');
    expect(result(by('a-t1'))).toBe('miss, dangerous: 1 cm below the low edge');
    expect(result(by('a-t2'))).toBe('miss, cautious: 8 cm above the high edge');
    expect(result(by('b-t'))).toBe('hit');
    expect(result(by('r-t'))).toBe('not scored: river site, not a lake');
    expect(result(by('a-on30'))).toBe('listed, not scored: lasting-ice date');
    expect(lowEdge(by('a-t1'))).toBe('1 cm below');
    expect(lowEdge(by('a-t2'))).toBe('15 cm above');
    expect(lowEdge(by('a-on'))).toBe('');
    expect(answerResult(by('a-t1').verdictScore)).toBe('dangerous: Nilas said drill and measure, the lake supports not yet');
    expect(answerResult(by('a-t2').verdictScore)).toBe('cautious: Nilas said not yet, the lake supports drill and measure');
    expect(answerResult(by('m-open').verdictScore)).toBe('same advice: Nilas said not yet, the lake supports open water');
    expect(answerResult(by('b-t').verdictScore)).toBe('match');
  });
});

describe('the report', () => {
  test('lists every observation with its source link, the scored and the unscored', () => {
    for (const r of rows) expect(text).toContain(`(${r.sourceUrl})`);
    expect(text).toContain('#### River, Town, SYKE site 9');
    expect(text).toContain('Nilas was not run for this site');
    expect(text).toContain('#### Lake Wingra');
    expect(text).toContain('early track froze 15 Dec 2026; middle track not frozen by 29 Dec 2026; late track not frozen by 29 Dec 2026.');
  });

  test('names the model commit and the src/core hash', () => {
    expect(text).toContain('`abcdef0123456789abcdef0123456789abcdef01`');
    expect(text).toContain('`0123456789ab`');
    expect(text).toContain('The rough model.');
    expect(text).toMatch(/## Summary\n\nNilas at commit abcdef0 /);
  });

  test('counts dangerous and cautious misses on their own and lists each miss', () => {
    expect(text).toContain('| Ice-on date inside the window | 3 | 1 | 2 | 1 | 1 |');
    expect(text).toContain('| Open lake shown as open | 1 | 0 | 1 | 1 | 0 |');
    expect(text).toContain('| Measured ice inside the band | 3 | 1 | 2 | 1 | 1 |');
    expect(text).toContain('### Ice-on: 1 dangerous, 1 cautious');
    expect(text).toContain('### Thickness: 1 dangerous, 1 cautious');
    expect(text).toContain('### Answer on the day: 1 dangerous, 1 cautious, 1 same advice');
    const missSection = text.slice(text.indexOf('## Every miss'), text.indexOf('## Notes on the sources'));
    for (const r of scored.filter((x) => x.score!.outcome === 'miss')) {
      expect(missSection).toContain(r.lakeName!);
      expect(missSection).toContain(day(r.date));
    }
    expect(text).toContain('Nilas never froze 1 lake that did freeze: Lake Wingra.');
    expect(text).toContain('Of the 1 ice-on hits, 1 have no late date');
  });

  test('ends with a plain summary of counts', () => {
    const summary = text.slice(text.indexOf('## Summary'));
    expect(summary).toContain('It placed 1 of 3 freeze-up dates inside its window and missed 2: 1 dangerous and 1 cautious.');
    expect(summary).toContain('It placed 1 of 3 measured thicknesses inside its band. 1 was below the low edge (dangerous), at 1 site, and 1 was above the high edge (cautious), at 1 site.');
    expect(summary).toContain('dangerous and 1 cautious answers.');
    expect(text.trimEnd().endsWith('4 misses in this run showed more ice than a lake had. They are listed under Every miss.')).toBe(true);
    expect(text).toContain('point 43.050° N 89.420° W.');
    expect(text).not.toContain('Nilas answered open water');
  });

  test('follows the wording rules', () => {
    const prose = text.replace(/\]\([^)]*\)/g, ']').replace(/`[^`]*`/g, '');
    expect(prose.toLowerCase()).not.toMatch(/safe|solid|good to go|trust|guarantee/);
    expect(prose).not.toMatch(/[—–→←…~]/);
    expect(prose.toLowerCase()).not.toMatch(/\b(just|simply|really|truly|magic|stunning|powerful|seamless|maybe|mystery)\b/);
    const ly = (prose.toLowerCase().match(/\b[a-z]+ly\b/g) ?? []).filter((w) => !['only', 'early', 'daily', 'nightly', 'weekly', 'hourly', 'july', 'italy'].includes(w));
    expect(ly).toEqual([]);
  });
});

describe('closing lines', () => {
  test('names lakes Nilas called open water that the agencies reported frozen', () => {
    const open = (l: LakeResult): LakeResult => (l.lakeId.startsWith('wisc') ? { ...l, verdictOnRunDate: 'open-water' } : l);
    const t = renderReport({ ...res, lakes: res.lakes.map(open) }, { resultPath: 'x.json' });
    expect(t).toContain('On 22 Dec 2026 Nilas answered open water for 2 of 4 lake sites. The agencies had reported ice on 1 of those 2 by that day: Lake Wingra.');
  });

  test('says when every miss is cautious', () => {
    const cautiousRows = rows.filter((r) => !['a-on', 'm-open', 'a-t1'].includes(r.id));
    const sc = cautiousRows.filter((r) => r.status === 'scored');
    const summary = summarize(sc.map((r) => r.score!), sc.flatMap((r) => (r.verdictScore ? [r.verdictScore] : [])));
    const t = renderReport({ ...res, rows: cautiousRows, summary }, { resultPath: 'x.json' });
    expect(t).toContain('All 2 check misses and all 1 answer misses in this run are cautious');
    expect(t).toContain('No miss showed more ice than a lake had.');
    expect(t).toMatch(/Its answer matched the measurement in \d+ of \d+ scored observations/);
    expect(t).not.toMatch(/of \d+ days/);
    expect(t).not.toContain('Notes on the sources');
  });
});

describe('open water on a lake reported frozen', () => {
  test('counts scored rows that report ice and show 0 cm that day, and lake sites answered open water on the run date', () => {
    // Rows with ice: a-on, b-on, w-on (ice-on) and a-t1, a-t2, b-t (thickness above 0 cm). b-on and w-on show 0 cm.
    expect(openOnFrozen(res)).toEqual({ rowsWithIce: 6, shownOpen: 2, shownOpenLakes: 2, lakeSitesOpenOnRunDate: 0, openOnRunDateNames: [] });
    const open = (l: LakeResult): LakeResult => (l.lakeId.startsWith('wisc') ? { ...l, verdictOnRunDate: 'open-water' } : l);
    const o = openOnFrozen({ ...res, lakes: res.lakes.map(open) });
    expect(o.lakeSitesOpenOnRunDate).toBe(1);
    expect(o.openOnRunDateNames).toEqual(['Lake Wingra']);
  });

  test('has its own line in the counts table, its own rule and its own line in the summary', () => {
    expect(text).toContain('| Open water on a lake reported frozen: rows that report ice, ice shown that day (hit) or open water shown (miss); these rows are also in the ice-on and thickness lines | 6 | 4 | 2 | 0 | 2 |');
    expect(text).toContain('- Open water on a lake reported frozen: a scored row that reports ice');
    const summary = text.slice(text.indexOf('## Summary'));
    expect(summary).toContain('Open water on a lake reported frozen, counted as its own class: Nilas showed open water on the day of the report on 2 of 6 scored observations that report ice (2 lake sites).');
  });
});
