import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { MODEL } from '../../src/core/ice';
import type { DayWeather } from '../../src/core/types';
import { USER_AGENT } from '../../scripts/backtest/sources/http';
import { LOOKUP_DIR, lookupAll, recordingFetch } from '../../scripts/live-check/record';
import { renderReport, result } from '../../scripts/live-check/report';
import type { RowResult } from '../../scripts/live-check/check';
import type { ResultFile } from '../../scripts/live-check/run';
import { scoreOpen } from '../../scripts/live-check/score';
import {
  earlierFreezeUp,
  openResult,
  parseEcccDaily,
  readingsText,
  renderYellowknife,
  thicknessResult,
  withStationSnow,
  type YellowknifeFacts,
} from '../../scripts/live-check/yellowknife';
import { GSSA_TABLES } from '../../scripts/live-check/gssa';

const DATA = new URL('../../scripts/live-check/data/', import.meta.url);
const ecccCsv = readFileSync(new URL('raw/eccc-2026-12-22/yellowknife-2204101-2026-daily.csv', DATA), 'utf-8');
const station = parseEcccDaily(ecccCsv);

describe('ECCC daily file', () => {
  test('reads mean temperature, snowfall and snow on the ground by day; blank cells are null', () => {
    expect(station.get('2026-11-29')).toEqual({ meanC: -18, snowfallCm: 1, snowOnGroundCm: 8 });
    expect(station.get('2026-12-06')).toEqual({ meanC: -15.6, snowfallCm: 1.2, snowOnGroundCm: 9 });
    expect(station.get('2026-11-13')?.snowOnGroundCm).toBeNull();
    expect(station.get('2026-10-15')?.snowOnGroundCm).toBeNull();
    expect(station.size).toBe(112);
  });

  test('a file without the needed column is refused', () => {
    expect(() => parseEcccDaily('"Date/Time","Max Temp (°C)"\n"2026-11-29","-15.1"\n')).toThrow(/Mean Temp/);
  });
});

describe('diagnostic inputs', () => {
  const day = (date: string, snowfallCm: number, snowDepthCm: number | null): DayWeather => ({
    date,
    tMean: -10,
    tMin: -12,
    tMax: -8,
    snowfallCm,
    snowDepthCm,
    source: 'archive',
  });

  test('station snow replaces Open-Meteo snow only where the station gives a value', () => {
    const out = withStationSnow([day('2026-11-29', 0.07, 8), day('2026-11-13', 0, 3), day('2027-01-01', 2, 20)], station);
    expect(out[0]).toMatchObject({ snowfallCm: 1, snowDepthCm: 8, tMean: -10 });
    // 13 Nov: the station's snow on the ground is blank, its snowfall is 0.
    expect(out[1]).toMatchObject({ snowfallCm: 0, snowDepthCm: 3 });
    expect(out[2]).toMatchObject({ snowfallCm: 2, snowDepthCm: 20 });
  });

  test('earlier freeze-up on a model that freezes on cooling degree days: thresholds one class down', () => {
    const { params: p, how } = earlierFreezeUp(MODEL);
    expect(how).toBe('thresholds');
    const fu = MODEL.freezeUp as unknown as Record<string, unknown>;
    expect(p.freezeUp.small).toBe(fu.pond);
    expect(p.freezeUp.large).toBe(fu.small);
    expect(p.freezeUp.pond).toBe(fu.pond);
    expect(MODEL.freezeUp.small).not.toBe(MODEL.freezeUp.pond);
    expect(p.tracks).toBe(MODEL.tracks);
  });

  test('earlier freeze-up on a model that freezes on a water temperature: every run gets the shallow depth', () => {
    const water = { ...MODEL, freezeUp: { pond: { snowRetention: 0.9 }, small: { snowRetention: 0.75 }, large: { snowRetention: 0.6 } } } as unknown as typeof MODEL;
    const { params: p, how } = earlierFreezeUp(water);
    expect(how).toBe('depth');
    for (const c of ['pond', 'small', 'large'] as const)
      expect(p.depth[c]).toEqual({ shallow: MODEL.depth[c].shallow, typical: MODEL.depth[c].shallow, deep: MODEL.depth[c].shallow });
    expect(p.freezeUp).toBe(water.freezeUp);
    expect(MODEL.depth.small.deep).toBeGreaterThan(MODEL.depth.small.shallow);
  });
});

describe('the lake lookup, replayed', () => {
  test('the saved replies give the bays the live check scores, and the global fetch is put back', async () => {
    const before = globalThis.fetch;
    const points = JSON.parse(readFileSync(new URL('bay-points-2026-12-22.json', DATA), 'utf-8')) as { key: string; lat: number; lon: number }[];
    // The replies were saved with coarser outlines than the app asks for now, which says nothing about the lakes.
    const saved = recordingFetch(LOOKUP_DIR, { offline: true });
    const asSaved: typeof fetch = (u, init) => saved(String(u).replace(/polygon_threshold=[\d.]+/, `polygon_threshold=${String(u).includes('/lookup') ? '0.0005' : '0.0003'}`), init);
    const out = await lookupAll(points, asSaved);
    expect(out.map((o) => [o.key, o.lake?.id, o.lake?.areaKm2, o.lake?.depthClass])).toEqual([
      ['yk:back-bay', 'osm:relation/13105340', 1.468, 'small'],
      ['yk:yellowknife-bay', 'osm:relation/13105320', 103.291, 'large'],
    ]);
    expect(out.every((o) => o.requests >= 2 && !o.error)).toBe(true);
    expect(globalThis.fetch).toBe(before);
  });

  const dir = mkdtempSync(join(tmpdir(), 'nilas-lookup-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('a live request carries the nilas-backtest User-Agent and is saved; offline, a missing reply throws', async () => {
    const seen: (Record<string, string> | undefined)[] = [];
    const live = recordingFetch(dir, {
      fetch: async (_u, init) => {
        seen.push(init?.headers as Record<string, string>);
        return new Response('{"ok":1}', { status: 200 });
      },
    });
    expect(await (await live('https://example.org/a')).json()).toEqual({ ok: 1 });
    expect(seen).toEqual([{ 'User-Agent': USER_AGENT }]);
    expect(readdirSync(dir)).toHaveLength(1);
    const off = recordingFetch(dir, { offline: true });
    expect(await (await off('https://example.org/a')).json()).toEqual({ ok: 1 });
    await expect(off('https://example.org/b')).rejects.toThrow(/offline: no saved reply/);
  });
});

describe('the Yellowknife section', () => {
  const b = (low: number, mid: number, high: number) => ({ low, mid, high });
  const facts: YellowknifeFacts = {
    city: [
      { lakeId: 'yk:frame', name: 'Frame Lake', measuredCm: 17.15, band: b(21.6, 29.6, 33.5), result: 'miss, dangerous: 4.5 cm below the low edge' },
      { lakeId: 'yk:fault', name: 'Fault Lake', measuredCm: 15.24, band: b(15.3, 24.2, 34.4), result: 'miss, dangerous: 0.1 cm below the low edge' },
      { lakeId: 'yk:rat', name: 'Rat Lake', measuredCm: 15.24, band: b(15.3, 24.2, 34.4), result: 'miss, dangerous: 0.1 cm below the low edge' },
      { lakeId: 'yk:grace', name: 'Grace Lake', measuredCm: 26.67, band: b(18.2, 27.8, 36.4), result: 'hit' },
    ],
    rows: [
      { lakeId: 'yk:frame', name: 'Frame Lake', date: '2026-11-29', measuredCm: 17.15, sites: 'Frame Lake (by Cityhall): 7 in at 250 m', scored: true, band: b(17, 23, 25.6), result: 'hit', dangerous: false, openMeteoSnowCm: 8, stationSnowCm: 8, modelSnowCm: 1.3, lowWithStationSnow: 17.7, lowWithEarlierFreezeUp: 11.8 },
      { lakeId: 'yk:jackfish', name: 'Jackfish Lake', date: '2026-12-06', measuredCm: 15.24, sites: 'Stock Lake (Jackfish): 6 in at 150 m', scored: true, band: b(21.9, 30.4, 34.6), result: 'miss, dangerous: 6.7 cm below the low edge', dangerous: true, openMeteoSnowCm: 10, stationSnowCm: 9, modelSnowCm: 2.4, lowWithStationSnow: 22, lowWithEarlierFreezeUp: 15.4 },
      { lakeId: 'yk:jackfish', name: 'Jackfish Lake', date: '2026-11-29', measuredCm: 12.7, sites: 'Stock Lake (Jackfish): 5 in at 30 m', scored: false, band: b(17.5, 24.2, 27.2), result: 'miss, dangerous: 4.8 cm below the low edge', dangerous: true, openMeteoSnowCm: 8, stationSnowCm: 8, modelSnowCm: 1.2, lowWithStationSnow: 18, lowWithEarlierFreezeUp: 12.3 },
    ],
    opens: [{ lakeId: 'yk:long', name: 'Long Lake', date: '2026-11-08', band: b(0, 0, 8.1), ...((r) => ({ result: r.text, dangerous: r.dangerous }))(openResult('2026-11-08', b(0, 0, 8.1))) }],
    lakes: [
      { lakeId: 'yk:frame', name: 'Frame Lake', depthClass: 'small', areaKm2: 0.879, freezeUp: { early: '2026-11-07', likely: '2026-11-19', late: '2026-11-20' }, firstTest: readingsText(GSSA_TABLES[0], 'yk:frame'), band8Nov: b(0, 0, 5.9) },
      { lakeId: 'yk:yellowknife-bay', name: 'Yellowknife Bay', depthClass: 'large', areaKm2: 103.291, freezeUp: { early: '2026-11-20', likely: '2026-11-25', late: '2026-11-30' }, firstTest: readingsText(GSSA_TABLES[0], 'yk:yellowknife-bay'), band8Nov: b(0, 0, 0) },
    ],
    lookups: [{ key: 'yk:back-bay', point: { lat: 62.47, lon: -114.35 }, lake: { id: 'osm:relation/13105340', name: 'Back Bay', areaKm2: 1.468, depthClass: 'small' }, requests: 3 }],
    station: { name: 'YELLOWKNIFE', id: '2204101', url: 'https://climate.weather.gc.ca/x' },
    citySnapshots: ['2026-06-07', '2026-10-12'],
    snapshotQuery: 'https://web.archive.org/cdx/x',
    earlierHow: 'thresholds',
  };
  const text = renderYellowknife(facts).join('\n');

  test('names the cause with numbers', () => {
    expect(text.startsWith('## Yellowknife')).toBe(true);
    expect(text).toContain('Of the 3 lakes below the low edge on 7 Dec, 1 is inside the band on every day they were measured: Frame Lake.');
    expect(text).toContain('On the days measured, 1 scored row of 2 is below the low edge.');
    expect(text).toContain('Open-Meteo\'s snow depth is within 1 cm of the ECCC station\'s');
    expect(text).toContain('Frame Lake on 29 Nov 2026 (low edge 17.7 cm, measured 17.2 cm)');
    expect(text).toContain('What is left: Jackfish Lake on 6 Dec 2026, 6.7 cm below the low edge');
    expect(text).toContain('"Poor white ice"');
    expect(text).toContain('Listed and not scored, but below the low edge: Jackfish Lake on 29 Nov 2026');
    expect(text).toContain('Nilas\'s high estimate showed 8.1 cm of ice');
    expect(text).toContain('beside 2 sites of Long Lake');
    expect(text).toContain('With station snow the low edge is 22 cm (still 6.8 cm below); with the earlier freeze-up it is 15.4 cm (still 0.2 cm below).');
    expect(text).toContain('raises the low edge on 0 scored rows and lowers it on 2 scored rows');
    expect(text).toContain('half an inch (1.27 cm)');
    expect(text).toContain('returns Back Bay, osm:relation/13105340, 1.468 km², size class small');
  });

  test('takes another heading and a model note', () => {
    const t = renderYellowknife({ ...facts, heading: 'Yellowknife on another model', modelNote: 'Run on a trial merge.' });
    expect(t.slice(0, 3)).toEqual(['## Yellowknife on another model', '', 'Run on a trial merge.']);
  });

  test('follows the wording rules', () => {
    const prose = text.replace(/\]\([^)]*\)/g, ']');
    expect(prose.toLowerCase()).not.toMatch(/safe|solid|good to go|trust|guarantee/);
    expect(prose).not.toMatch(/[—–→←…~]/);
    expect(prose.toLowerCase()).not.toMatch(/\b(just|simply|really|truly|magic|stunning|powerful|seamless|maybe|mystery)\b/);
  });

  test('result words for rows the check does not score', () => {
    expect(thicknessResult('2026-11-29', 12.7, b(17.5, 24.2, 27.2))).toEqual({ text: 'miss, dangerous: 4.8 cm below the low edge', dangerous: true });
    expect(thicknessResult('2026-11-29', 18, b(17.5, 24.2, 27.2))).toEqual({ text: 'hit', dangerous: false });
    expect(openResult('2026-11-08', b(0, 0, 0))).toEqual({ text: 'hit', dangerous: false });
  });
});

describe('report', () => {
  test('one estimate "shows", several "show"', () => {
    const r = (high: number, mid: number) =>
      ({ status: 'scored', score: scoreOpen('2026-11-08', { low: 0, mid, high }) }) as RowResult;
    expect(result(r(8.1, 0))).toBe('miss, dangerous: 1 estimate shows ice on an open lake');
    expect(result(r(8.1, 2))).toBe('miss, dangerous: 2 estimates show ice on an open lake');
  });

  test('a whole section goes after Every miss and before the notes', () => {
    const res = {
      stamp: { commit: 'abcdef0123', branch: 'b', dirty: false, coreHash: 'x0123456789ab' },
      run: { mode: 'offline', observationsFile: 'o.json', weatherCache: 'c', weatherRequests: { network: 0, fromCache: 0 } },
      runDate: '2026-12-22',
      window: { from: '2026-11-01', to: '2026-12-22' },
      observationsRetrieved: '2026-12-22',
      walkCm: 10,
      summary: {
        iceOn: { scored: 0, hit: 0, miss: 0, dangerous: 0, cautious: 0 },
        open: { scored: 0, hit: 0, miss: 0, dangerous: 0, cautious: 0 },
        thickness: { scored: 0, hit: 0, miss: 0, dangerous: 0, cautious: 0, inBand: 0, belowLow: 0, aboveHigh: 0 },
        verdict: { scored: 0, match: 0, 'same-advice': 0, cautious: 0, dangerous: 0 },
      },
      counts: { rows: 0, scored: 0, reported: 0, unscored: 0, error: 0, lakesRun: 0, lakesFailed: 0 },
      lakes: [],
      rows: [],
    } as unknown as ResultFile;
    const t = renderReport(res, { resultPath: 'x.json', notes: 'Source notes.', sections: ['## Yellowknife\n\nText.\n'] });
    const at = (s: string) => t.indexOf(s);
    expect(at('## Every miss')).toBeLessThan(at('## Yellowknife'));
    expect(at('## Yellowknife')).toBeLessThan(at('## Notes on the sources'));
  });
});
