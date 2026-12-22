// GLERL G00803 loader. ice.loc is NSIDC's file, unchanged. data2-excerpt.dat holds real
// lines of data2.dat (cm): Lake Wawa 1968, Lake Gogebic 1968-69 and 1969-70, Portage Lake
// around 23 Dec 1970, station 110 (not in ice.loc), Shagawa Lake (stations 133 and 165),
// Lake Gogebic 1971, Munuscong Lake 1978. data1-excerpt.dat holds the data1.dat (inches)
// lines with the same station and date. No line was changed. Lines for edge cases are
// written inline below and say so.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Downloader } from '../../../scripts/backtest/sources/http';
import {
  eventDate,
  fetchGlerl,
  GLERL_SITES,
  GLERL_URLS,
  GLERL_WINDOW,
  glerlRecords,
  parseGlerlData,
  parseGlerlStations,
  seasonStart,
  type GlerlRaw,
} from '../../../scripts/backtest/sources/glerl';
import { EXTRA_SOURCES } from '../../../scripts/backtest/sources';

const fx = (name: string) => readFileSync(new URL(`../fixtures/glerl/${name}`, import.meta.url), 'utf8');
const loc = fx('ice.loc');
const metric = fx('data2-excerpt.dat');
const english = fx('data1-excerpt.dat');
const raw = (data: string): GlerlRaw => ({ data, stations: loc });

describe('ice.loc', () => {
  const { stations, bad } = parseGlerlStations(loc);

  test('reads all 121 stations and converts degrees and minutes', () => {
    expect(bad).toEqual([]);
    expect(stations).toHaveLength(121);
    expect(stations.find((s) => s.station === 101)).toEqual({ station: 101, name: 'LAKE WAWA', lat: 48.0167, lon: -84.75, flag: true });
    // a name that fills all 30 columns
    expect(stations.find((s) => s.station === 127)?.name).toBe('PORTAGE LAKE-KEWEENAW WATERWAY');
    expect(stations.find((s) => s.station === 128)).toMatchObject({ lat: 46.6, lon: -89.5833, flag: false });
  });

  test('the column-72 flag sits on 30 stations, all in Ontario', () => {
    const flagged = stations.filter((s) => s.flag);
    expect(flagged).toHaveLength(30);
    for (const s of flagged) expect(GLERL_SITES[s.station].region, String(s.station)).toBe('Ontario');
  });

  test('every station has a site entry, and every site is a station', () => {
    expect(Object.keys(GLERL_SITES).map(Number).sort()).toEqual(stations.map((s) => s.station).sort());
    for (const [id, site] of Object.entries(GLERL_SITES)) {
      if (site.areaKm2 !== null) expect(site.areaKm2, id).toBeGreaterThan(0);
      if (site.group === 'river') expect(site.areaKm2, id).toBeNull();
    }
  });
});

describe('data files', () => {
  const m = parseGlerlData(metric, 'cm');
  const e = parseGlerlData(english, 'in');

  test('parses every line of both excerpts', () => {
    expect(m.bad).toEqual([]);
    expect(e.bad).toEqual([]);
    expect(m.rows).toHaveLength(57);
    expect(e.rows).toHaveLength(54);
  });

  test('reads the fields of a real line (Lake Gogebic, 15 Feb 1969)', () => {
    // 1280690215  64 28 36             64 25 23   7
    expect(m.rows.find((r) => r.station === 128 && r.date === '1969-02-15')).toEqual({
      line: 14,
      station: 128,
      date: '1969-02-15',
      estimated: false,
      total: 64,
      lakeIce: 28,
      snowIce: 36,
      layers: [],
      waterLevel: 64,
      snowDepth: 25,
      snowCondition: '23',
      iceCondition: '7',
      event: null,
      visual: null,
    });
  });

  test('reads extra layers and events', () => {
    // 1280681228  13  8  52 3          15 76 23   7    22812
    const r = m.rows.find((x) => x.station === 128 && x.date === '1968-12-28')!;
    expect(r.layers).toEqual([{ code: 2, thickness: 3 }]);
    expect(r.event).toEqual({ code: 2, day: 28, month: 12 });
    // 1280681206   5  5  0              5 15 25        12911
    const s = m.rows.find((x) => x.station === 128 && x.date === '1968-12-06')!;
    expect(s.event).toEqual({ code: 1, day: 29, month: 11 });
    expect(s.visual).toBeNull();
    // 1280690419                                       31904 2   (shore moat on 19 April, solid ice)
    const t = m.rows.find((x) => x.station === 128 && x.date === '1969-04-19')!;
    expect(t).toMatchObject({ total: null, event: { code: 3, day: 19, month: 4 }, visual: 2 });
  });

  test('data2 is metric: lake ice and snow ice are the inches of data1 times 2.54, rounded', () => {
    const byKey = new Map(e.rows.map((r) => [`${r.station} ${r.date}`, r]));
    let compared = 0;
    for (const r of m.rows) {
      const inch = byKey.get(`${r.station} ${r.date}`);
      if (!inch || r.station === 127) continue; // 127 on 23 Dec 1970 is the line ice.txt calls invalid
      for (const k of ['lakeIce', 'snowIce', 'snowDepth'] as const) {
        if (inch[k] === null) continue;
        expect(r[k], `${r.station} ${r.date} ${k}`).toBe(Math.round(inch[k]! * 2.54));
        compared++;
      }
      // total is the sum of the rounded parts, so it can be off by one from its own conversion
      if (inch.total !== null) expect(Math.abs(r.total! - inch.total * 2.54)).toBeLessThanOrEqual(1.3);
    }
    expect(compared).toBeGreaterThan(100);
  });

  test('1978-79 is only in the metric file', () => {
    expect(m.rows.filter((r) => r.date >= '1978-09-01')).toHaveLength(3);
    expect(e.rows.filter((r) => r.date >= '1978-09-01')).toHaveLength(0);
  });

  test('lines without a station and a real date are reported', () => {
    // written for this test
    const { rows, bad } = parseGlerlData('128069021x  64 28 36\n1280690230  64 28 36\n\n', 'cm');
    expect(rows).toEqual([]);
    expect(bad).toEqual([
      { line: 1, reason: 'line without a station and a date' },
      { line: 2, reason: 'date that does not exist' },
    ]);
  });
});

describe('event dates', () => {
  test('the year is the one nearest the observation', () => {
    expect(eventDate({ date: '1968-12-28', event: { code: 2, day: 28, month: 12 } })).toEqual({ date: '1968-12-28', daysBeforeRow: 0 });
    expect(eventDate({ date: '1969-01-05', event: { code: 2, day: 28, month: 12 } })).toEqual({ date: '1968-12-28', daysBeforeRow: 8 });
    // an event written after its row (the file has 45 such lines)
    expect(eventDate({ date: '1968-02-03', event: { code: 4, day: 8, month: 2 } })).toEqual({ date: '1968-02-08', daysBeforeRow: -5 });
  });

  test('a missing or impossible day gives null', () => {
    expect(eventDate({ date: '1968-12-28', event: { code: 2, day: null, month: 12 } })).toBeNull();
    expect(eventDate({ date: '1968-12-28', event: { code: 2, day: 31, month: 11 } })).toBeNull();
    expect(eventDate({ date: '1968-12-28', event: null })).toBeNull();
  });

  test('seasons start in September', () => {
    expect(seasonStart('1968-12-28')).toBe(1968);
    expect(seasonStart('1969-04-24')).toBe(1968);
    expect(seasonStart('1969-11-26')).toBe(1969);
  });
});

describe('records', () => {
  test('default: inland lakes only, every reading split into black and white ice', () => {
    const out = glerlRecords(raw(metric));
    const lakes = new Set(out.thickness.map((t) => t.lake.id));
    expect([...lakes].sort()).toEqual(['glerl:101', 'glerl:128', 'glerl:shagawa']);
    expect(out.readings).toHaveLength(out.thickness.length);
    for (const r of out.readings) {
      if (r.blackCm !== null && r.whiteCm !== null) expect(r.blackCm + r.whiteCm).toBe(r.record.iceCm);
    }
    const peak = out.readings.find((r) => r.station === 128 && r.record.date === '1969-03-15')!;
    expect(peak).toMatchObject({ blackCm: 18, whiteCm: 51, snowCm: 23, waterLevelCm: 69 });
    expect(peak.record).toMatchObject({ iceCm: 69, source: 'GLERL G00803' });
  });

  test('lake refs carry the point, area and why', () => {
    const out = glerlRecords(raw(metric));
    const gogebic = out.thickness.find((t) => t.lake.id === 'glerl:128')!.lake;
    expect(gogebic).toMatchObject({ name: 'Lake Gogebic', center: { lat: 46.6, lon: -89.5833 }, areaKm2: 52.75, depthClass: 'large', region: 'Michigan' });
    expect(gogebic.note).toContain('OpenStreetMap relation 137993');
    expect(out.thickness.find((t) => t.lake.id === 'glerl:101')!.lake.depthClass).toBe('small');
  });

  test('two stations on Shagawa Lake share one lake id', () => {
    const out = glerlRecords(raw(metric));
    const shagawa = out.readings.filter((r) => r.record.lake.id === 'glerl:shagawa');
    expect(new Set(shagawa.map((r) => r.station))).toEqual(new Set([133, 165]));
  });

  test('freeze-over: earliest "freeze over at measurement site" per lake and season', () => {
    const out = glerlRecords(raw(metric));
    expect(out.iceOn.filter((r) => r.lake.id === 'glerl:128').map((r) => r.iceOn)).toEqual(['1968-12-28', '1969-11-18']);
    expect(out.freezeOvers.filter((f) => f.station === 128).map((f) => f.date)).toEqual(['1968-12-28', '1969-11-18']);
  });

  test('a station missing from ice.loc and the line ice.txt calls unreliable are skipped with reasons', () => {
    const out = glerlRecords(raw(metric), { groups: ['inland', 'connected', 'river'] });
    const reasons = out.skipped.map((s) => s.reason);
    expect(reasons).toContain('station 110: not in ice.loc, no position');
    expect(reasons).toContain('row ice.txt calls unreliable');
    expect(reasons).toContain('station 302: no lake area (river site; no lake area)');
    expect(out.thickness.some((t) => t.lake.id === 'glerl:127' && t.date === '1970-12-23')).toBe(false);
    // Portage Lake is "connected": only when asked for
    expect(out.thickness.filter((t) => t.lake.id === 'glerl:127').map((t) => t.date)).toEqual(['1970-12-16', '1970-12-30']);
    expect(out.iceOn.find((r) => r.lake.id === 'glerl:127')?.iceOn).toBe('1970-12-10');
    expect(glerlRecords(raw(metric)).thickness.some((t) => t.lake.id === 'glerl:127')).toBe(false);
  });

  test('estimated and zero readings are dropped unless asked for', () => {
    // written for this test: Lake Gogebic, one estimated line and one of 0 cm
    const lines = '1280690104E 20 20  0\n1280690111   0  0  0\n';
    const out = glerlRecords(raw(lines));
    expect(out.thickness).toEqual([]);
    expect(out.skipped.map((s) => s.reason)).toEqual(['thickness flagged as estimated (E)', 'reading of 0 cm']);
    const all = glerlRecords(raw(lines), { keepEstimated: true, keepZero: true });
    expect(all.thickness.map((t) => t.iceCm)).toEqual([20, 0]);
  });

  test('window and station filters', () => {
    const out = glerlRecords(raw(metric), { window: { firstSeason: 1969, lastSeason: 1969 } });
    expect(out.thickness.every((t) => seasonStart(t.date) === 1969)).toBe(true);
    expect(out.thickness.length).toBeGreaterThan(0);
    const only = glerlRecords(raw(metric), { keepStation: (s) => s === 101 });
    expect(new Set(only.thickness.map((t) => t.lake.id))).toEqual(new Set(['glerl:101']));
  });
});

describe('fetch and registration', () => {
  test('fetchGlerl asks for data2.dat and ice.loc', async () => {
    const asked: string[] = [];
    const dl = {
      text: async (url: string) => {
        asked.push(url);
        return url.endsWith('ice.loc') ? loc : metric;
      },
    } as unknown as Downloader;
    const got = await fetchGlerl(dl);
    expect(asked).toEqual([GLERL_URLS.metric, GLERL_URLS.stations]);
    expect(GLERL_URLS.metric).toBe('https://noaadata.apps.nsidc.org/NOAA/G00803/data2.dat');
    expect(got).toEqual({ data: metric, stations: loc });
  });

  test('registered as an extra source', () => {
    expect(EXTRA_SOURCES.glerl.records).toBe(glerlRecords);
    expect(EXTRA_SOURCES.glerl.window).toEqual(GLERL_WINDOW);
    expect(EXTRA_SOURCES.glerl.licence).toContain('10.7265/N5KW5CXG');
  });
});
