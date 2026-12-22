// The expanded sample: season cap per added lake, SYKE lasting-ice dates, basin groups in the
// split, the weather plan, and the request budget. Made-up lakes and replies throughout.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { addDays, planRuns, runBacktest, runEnd, weatherPlan } from '../../scripts/backtest/harness';
import { scoreResult } from '../../scripts/backtest/score';
import { capSeasons, SEASON_SEED } from '../../scripts/backtest/sources/sample';
import { permanentFreezeUrl, seasonOf, sykeRecords, type SykeRaw } from '../../scripts/backtest/sources/syke';
import {
  assertSplitGroups,
  CELL_DEG,
  isBalanced,
  sideOf,
  splitKey,
  SPLIT_GROUPS,
  SPLIT_SEED,
  strataCounts,
  weatherCellConflicts,
  weatherCellGroups,
} from '../../scripts/backtest/split';
import type { GrowFn, IceOnRecord, LakeRef, RecordSet, ThicknessRecord } from '../../scripts/backtest/types';
import {
  cacheFile,
  diskCachedFetch,
  estimatedCalls,
  identifiedFetch,
  patientFetch,
  uncachedRequests,
} from '../../scripts/backtest/weather';
import { archiveUrl } from '../../src/core/weather/openmeteo';
import type { FetchLike } from '../../src/core/weather';
import type { DayWeather } from '../../src/core/types';

const lake = (id: string): LakeRef => ({ id, name: id, center: { lat: 61, lon: 25 }, depthClass: 'large', areaKm2: 20 });
const th = (l: LakeRef, date: string, iceCm = 20): ThicknessRecord => ({ lake: l, date, iceCm, source: 'T' });
const on = (l: LakeRef, iceOn: string, kind?: 'lasting'): IceOnRecord => ({ lake: l, iceOn, source: 'T', ...(kind ? { kind } : {}) });

/** One thickness reading and one ice-on date in each of 12 seasons, 2014-15 to 2025-26. */
function twelveSeasons(l: LakeRef): RecordSet {
  const r: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (let y = 2014; y <= 2025; y++) {
    r.thickness.push(th(l, `${y + 1}-02-01`));
    r.iceOn.push(on(l, `${y}-12-01`));
  }
  return r;
}

const join2 = (a: RecordSet, b: RecordSet): RecordSet => ({
  thickness: [...a.thickness, ...b.thickness],
  iceOn: [...a.iceOn, ...b.iceOn],
  skipped: [],
});
const seasonsOf = (r: RecordSet, id: string) =>
  new Set([...r.thickness.filter((t) => t.lake.id === id).map((t) => seasonOf(t.date)), ...r.iceOn.filter((o) => o.lake.id === id).map((o) => seasonOf(o.iceOn))]);

describe('capSeasons', () => {
  const a = lake('x:a');
  const b = lake('x:b');
  const old = lake('x:old');
  const all = join2(join2(twelveSeasons(a), twelveSeasons(b)), twelveSeasons(old));

  test('lakes in keepAll keep every season; other lakes keep exactly perLake seasons', () => {
    const r = capSeasons(all, 4, new Set(['x:old']));
    expect(seasonsOf(r, 'x:old').size).toBe(12);
    expect(seasonsOf(r, 'x:a').size).toBe(4);
    expect(seasonsOf(r, 'x:b').size).toBe(4);
    // a kept season keeps both its reading and its ice-on date
    for (const id of ['x:a', 'x:b']) {
      expect(r.thickness.filter((t) => t.lake.id === id)).toHaveLength(4);
      expect(r.iceOn.filter((o) => o.lake.id === id)).toHaveLength(4);
    }
  });

  test('the choice depends on ids, dates and the seed only, and differs between lakes', () => {
    const r1 = capSeasons(all, 4, new Set());
    const r2 = capSeasons({ ...all, thickness: [...all.thickness].reverse(), iceOn: [...all.iceOn].reverse() }, 4, new Set());
    expect([...seasonsOf(r1, 'x:a')].sort()).toEqual([...seasonsOf(r2, 'x:a')].sort());
    expect([...seasonsOf(r1, 'x:a')].sort()).not.toEqual([...seasonsOf(r1, 'x:b')].sort());
    const other = capSeasons(all, 4, new Set(), SEASON_SEED + 1);
    expect([...seasonsOf(other, 'x:a')].sort()).not.toEqual([...seasonsOf(r1, 'x:a')].sort());
  });

  test('a lake with fewer seasons than the cap keeps them all; scores are never looked at', () => {
    const short: RecordSet = { thickness: [th(a, '2020-02-01'), th(a, '2021-02-01', 0)], iceOn: [], skipped: [] };
    expect(capSeasons(short, 8, new Set()).thickness).toHaveLength(2);
  });
});

describe('SYKE lasting-ice dates (flag 30)', () => {
  const raw: SykeRaw = {
    thickness: [{ Paikka_Id: 444, Aika: '2017-12-10T00:00:00', Arvo: 12, Lippu_Id: 41 }],
    freezeUp: [{ Paikka_Id: 700, Arvo: '2017-11-25T00:00:00', Lippu_id: 29 }],
    permanentFreeze: [
      { Paikka_Id: 700, Arvo: '2017-12-20T00:00:00', Lippu_id: 30 },
      { Paikka_Id: 700, Arvo: '2017-12-05T00:00:00', Lippu_id: 30 }, // earlier in the same season wins
      { Paikka_Id: 700, Arvo: '2018-12-01T00:00:00', Lippu_id: 29 }, // wrong flag in this list: ignored
      { Paikka_Id: 701, Arvo: '2017-12-01T00:00:00', Lippu_id: 30 }, // another lake
    ],
    sites: [
      { Paikka_Id: 444, Nimi: 'A', KoordLat: '624839', KoordLong: '245003', Jarvi_Id: 1, JarviNro: '14.1', JarviNimi: 'A' },
      { Paikka_Id: 700, Nimi: 'A obs', KoordLat: '625000', KoordLong: '245500', Jarvi_Id: 1, JarviNro: '14.1', JarviNimi: 'A' },
      { Paikka_Id: 701, Nimi: 'B', KoordLat: '600000', KoordLong: '250000', Jarvi_Id: 2, JarviNro: '1.1', JarviNimi: 'B' },
    ],
    lakes: [{ Nro: '14.1', Nimi: 'A', Vesiala: 2000, SyvyysKeski: 4, KoordErLat: '62.8', KoordErLong: '24.8' }],
  };

  test('kept apart from the freeze-up dates, first date of the season, matched by lake number', () => {
    const r = sykeRecords(raw, { siteIds: [444] });
    expect(r.iceOn.map((o) => [o.iceOn, o.source, o.kind ?? null])).toEqual([
      ['2017-11-25', 'SYKE freeze-up', null],
      ['2017-12-05', 'SYKE lasting ice', 'lasting'],
    ]);
  });

  test('downloads without flag 30 rows still build', () => {
    const { permanentFreeze: _drop, ...old } = raw;
    expect(sykeRecords(old, { siteIds: [444] }).iceOn).toHaveLength(1);
  });

  test('the URL asks for flag 30 only', () => {
    expect(decodeURIComponent(permanentFreezeUrl('2014-08-01', '2026-08-01'))).toContain('JaatJaanlahto?$filter=Lippu_id eq 30 and Arvo ge');
  });

  test('lasting dates are scored on their own and left out of the ice-on summary', async () => {
    const l = lake('x:l');
    const records: RecordSet = { thickness: [], iceOn: [on(l, '2017-11-25'), on(l, '2017-12-05', 'lasting')], skipped: [] };
    const grow = ((w: DayWeather[], _lake: unknown, to: string) => ({
      freezeUp: { early: '2017-11-20', likely: '2017-11-27', late: '2017-12-01' },
      days: w.filter((d) => d.date <= to).map((d) => ({ date: d.date, ice: { low: 0, mid: 0, high: 0 } })),
    })) as unknown as GrowFn;
    const weather = {
      async get(_at: unknown, from: string, to: string) {
        const out = [];
        for (let d = from; d <= to; d = addDays(d, 1)) out.push({ date: d, tMean: -5, tMin: -8, tMax: -2, snowfallCm: 0, snowDepthCm: 0, source: 'archive' as const });
        return out;
      },
    };
    const result = await runBacktest(records, { weather, grow, today: '2026-12-21' });
    expect(result.summary.iceOn.n).toBe(1);
    expect(result.summary.iceOn.biasDays).toBe(2);
    const s = scoreResult(result);
    expect(s.iceOn.n).toBe(1);
    expect(s.iceOnLasting.n).toBe(1);
    expect(s.iceOnLasting.biasDays).toBe(-8);
  });
});

describe('split groups', () => {
  test('basins of one water body share a side under any seed', () => {
    const groups = new Map<string, string[]>();
    for (const [id, g] of Object.entries(SPLIT_GROUPS)) groups.set(g, [...(groups.get(g) ?? []), id]);
    for (const ids of groups.values()) {
      expect(ids.length).toBeGreaterThan(1);
      for (const seed of [1, 7, 190, 279, 1145]) {
        const sides = new Set(ids.map((id) => sideOf(id, seed)));
        expect(sides.size).toBe(1);
      }
    }
  });

  test('a lake outside every group hashes its own id', () => {
    expect(splitKey('syke:458')).toBe('syke:458');
    expect(splitKey('syke:402')).toBe('group:saimaa');
    expect(splitKey('wisc:wingra')).toBe('group:cell:wisc:mendota');
  });

  // Made-up lakes: a, b and c chain within one weather cell each; d is far away.
  const at = (id: string, lat: number, lon: number) => ({ id, center: { lat, lon } });
  const chain = [at('t:a', 45, -93), at('t:b', 45.2, -93.1), at('t:c', 45.4, -93.2), at('t:d', 47, -95)];

  test('lakes within one weather cell join, transitively', () => {
    expect(CELL_DEG).toBe(0.25);
    expect(weatherCellGroups(chain)).toEqual([['t:a', 't:b', 't:c']]);
    expect(weatherCellGroups([at('t:a', 45, -93), at('t:e', 45, -93.26)])).toEqual([]);
  });

  test('lakes of one weather cell that the table does not group are reported, and scoring refuses them', () => {
    expect(weatherCellConflicts(chain)).toEqual([
      ['t:a', 't:b'],
      ['t:b', 't:c'],
    ]);
    expect(() => assertSplitGroups(chain)).toThrow(/t:a and t:b/);
    expect(() => assertSplitGroups([at('t:a', 45, -93), at('t:d', 47, -95)])).not.toThrow();
  });

  test('the Madison lakes, which share a weather cell, are grouped and pass the check', () => {
    const madison = [at('wisc:mendota', 43.105, -89.42), at('wisc:monona', 43.065, -89.36), at('wisc:wingra', 43.053, -89.418)];
    expect(weatherCellConflicts(madison)).toEqual([]);
    expect(new Set(madison.map((l) => sideOf(l.id))).size).toBe(1);
  });

  test('every weather-cell group in the table names one of its own lakes', () => {
    const groups = new Map<string, string[]>();
    for (const [id, g] of Object.entries(SPLIT_GROUPS)) groups.set(g, [...(groups.get(g) ?? []), id]);
    for (const [g, ids] of groups) {
      if (!g.startsWith('cell:')) continue;
      expect(ids.length).toBeGreaterThan(1);
      expect(g).toBe(`cell:${[...ids].sort()[0]}`);
    }
  });

  test('balance counts a group once, in the stratum of its largest lake', () => {
    const l = (id: string, areaKm2: number): LakeRef => ({
      id,
      name: null,
      center: { lat: 60, lon: 25 },
      depthClass: areaKm2 >= 10 ? 'large' : 'small',
      areaKm2,
    });
    const lakes = [l('mndnr:18031000', 30), l('mndnr:18007000', 2), l('mndnr:01014600', 1)];
    const counts = strataCounts(lakes, SPLIT_SEED);
    expect(counts).toHaveLength(1);
    expect(counts[0].stratum).toBe('mndnr/large');
    expect(counts[0].groups).toBe(1);
    expect(counts[0].lakes).toBe(3);
    expect(typeof isBalanced(lakes, SPLIT_SEED)).toBe('boolean');
  });
});

describe('weather plan', () => {
  const l = lake('x:p');

  test('runEnd: last reading, or ice-on plus the tail, cut at the season end and the day before today', () => {
    const [run] = planRuns({ thickness: [th(l, '2018-03-01')], iceOn: [on(l, '2017-12-01')] });
    expect(runEnd(run, '2026-12-20')).toBe('2018-03-01');
    const [late] = planRuns({ thickness: [], iceOn: [on(l, '2018-07-20')] });
    expect(runEnd(late, '2026-12-20')).toBe(addDays(late.season, 364));
    const [now] = planRuns({ thickness: [th(l, '2026-12-20')], iceOn: [] });
    expect(runEnd(now, '2026-12-10')).toBe('2026-12-10');
  });

  test('one entry per lake-season, the same range the harness asks for', async () => {
    const records: RecordSet = { thickness: [th(l, '2018-03-01'), th(l, '2018-02-01')], iceOn: [on(l, '2018-11-20')], skipped: [] };
    const plan = weatherPlan(records, '2026-12-21');
    expect(plan.map((p) => [p.from, p.to])).toEqual([
      ['2017-09-01', '2018-03-01'],
      ['2018-09-01', '2019-01-19'],
    ]);
    const asked: [string, string][] = [];
    const weather = {
      async get(_at: unknown, from: string, to: string) {
        asked.push([from, to]);
        return [];
      },
    };
    await runBacktest(records, { weather, today: '2026-12-21' });
    expect(asked).toEqual(plan.map((p) => [p.from, p.to]));
  });
});

describe('request budget and politeness', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'backtest-expand-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
  });

  const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers });

  test('diskCachedFetch sends no request past maxFetches', async () => {
    const urls: string[] = [];
    const inner: FetchLike = async (u) => {
      urls.push(u);
      return reply({ ok: 1 });
    };
    const f = diskCachedFetch({ dir, fetch: inner, gapMs: 0, maxFetches: 2 });
    await f('https://x.test/1');
    await f('https://x.test/2');
    await f('https://x.test/1'); // from disk: free
    await expect(f('https://x.test/3')).rejects.toThrow(/budget of 2/);
    expect(urls).toEqual(['https://x.test/1', 'https://x.test/2']);
  });

  test('identifiedFetch names the backtest and nothing else', async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      seen.push(init);
      return reply({});
    });
    await identifiedFetch('https://x.test/a');
    const ua = (seen[0].headers as Record<string, string>)['User-Agent'];
    expect(ua).toMatch(/^nilas-backtest\//);
    expect(ua).not.toMatch(/@/);
  });

  test('patientFetch waits the Retry-After of a 429 and asks again', async () => {
    const waits: number[] = [];
    let n = 0;
    const inner: FetchLike = async () => (++n < 3 ? reply({ error: true }, 429, n === 1 ? { 'Retry-After': '30' } : {}) : reply({ ok: 1 }));
    const f = patientFetch(inner, { sleep: async (ms) => void waits.push(ms), defaultWaitMs: 5000 });
    expect((await f('https://x.test/a')).status).toBe(200);
    expect(waits).toEqual([30_000, 5000]);
  });

  test('patientFetch passes the 429 on once the total wait would pass its limit', async () => {
    const inner: FetchLike = async () => reply({ error: true }, 429, { 'Retry-After': '60' });
    const waits: number[] = [];
    const f = patientFetch(inner, { sleep: async (ms) => void waits.push(ms), maxTotalWaitMs: 150_000 });
    expect((await f('https://x.test/a')).status).toBe(429);
    expect(waits).toEqual([60_000, 60_000]);
  });

  test('uncachedRequests lists only the archive requests not on disk, and sends nothing', async () => {
    const at = { lat: 61.1234, lon: 25.5 };
    const cached = archiveUrl(at, '2017-09-01', '2018-03-01');
    await writeFile(cacheFile(dir, cached), JSON.stringify({ url: cached, body: { daily: { time: [] } } }));
    vi.stubGlobal('fetch', () => {
      throw new Error('no network in this test');
    });
    const missing = await uncachedRequests(
      [
        { at, from: '2017-09-01', to: '2018-03-01' },
        { at, from: '2018-09-01', to: '2019-03-01' },
      ],
      dir,
      () => Date.parse('2026-12-22T12:00:00Z'),
    );
    expect(missing).toEqual([archiveUrl(at, '2018-09-01', '2019-03-01')]);
  });

  test('estimatedCalls passes through the two costs note 04 measured', () => {
    const at = { lat: 60, lon: 25 };
    expect(estimatedCalls(archiveUrl(at, '2026-10-01', '2026-12-20'))).toBeCloseTo(2.9, 5);
    expect(estimatedCalls(archiveUrl(at, '2025-10-01', addDays('2025-10-01', 446)))).toBeCloseTo(19.2, 5);
    expect(estimatedCalls(archiveUrl(at, '2026-12-01', '2026-12-02'))).toBe(1);
  });
});
