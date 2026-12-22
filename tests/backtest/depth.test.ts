// Mean depth: from each source to the model, and the area-class ranges. Values are made up
// unless a test names a source.
import { describe, expect, test } from 'vitest';
import { classDepths, dropNear, duplicatesOf, nameWord, POND_PROXY_MAX_KM2, quantile, sameLake, type DepthRow } from '../../scripts/backtest/depth';
import { modelLake, runBacktest } from '../../scripts/backtest/harness';
import { depthGroup, scoreResult } from '../../scripts/backtest/score';
import { ecccRecords } from '../../scripts/backtest/sources/eccc';
import { liagIceOn, liagLakes, liagRecords } from '../../scripts/backtest/sources/liag';
import { dnrLakeRef, FOOT_M } from '../../scripts/backtest/sources/mndnr';
import { sykeLakeRefs, type SykeRaw } from '../../scripts/backtest/sources/syke';
import { MADISON_LAKES, NTL_LAKES_URL } from '../../scripts/backtest/sources/wisc';
import type { GrowFn, LakeRef, RecordSet, WeatherSource } from '../../scripts/backtest/types';
import type { DayWeather } from '../../src/core/types';

describe('quantiles and class ranges', () => {
  test('quantile interpolates between sorted values', () => {
    expect(quantile([4, 1, 3, 2, 5], 0.5)).toBe(3);
    expect(quantile([1, 2, 3, 4, 5], 0.1)).toBeCloseTo(1.4, 10);
    expect(quantile([7], 0.9)).toBe(7);
    expect(() => quantile([], 0.5)).toThrow();
  });

  test('each class reads its own lakes; ponds read every lake under the proxy area', () => {
    const rows: DepthRow[] = [];
    for (let i = 1; i <= 11; i++) rows.push({ source: 'a', key: `s${i}`, areaKm2: 2, meanDepthM: i });
    for (let i = 1; i <= 11; i++) rows.push({ source: 'a', key: `l${i}`, areaKm2: 50, meanDepthM: 10 * i });
    rows.push({ source: 'a', key: 'p1', areaKm2: 0.05, meanDepthM: 1 });
    rows.push({ source: 'a', key: 'p2', areaKm2: POND_PROXY_MAX_KM2 - 0.01, meanDepthM: 3 });
    const c = classDepths(rows);
    expect(c.large).toEqual({ shallow: 20, typical: 60, deep: 100, n: 11 });
    // Small: 1..11 m plus the 0.99 km² lake at 3 m.
    expect(c.small.n).toBe(12);
    expect(c.pond.n).toBe(2);
    expect(c.pond.typical).toBe(2);
  });

  test('rows with no area or depth, and repeats of one lake, are dropped', () => {
    const rows: DepthRow[] = [
      { source: 'a', key: '1', areaKm2: 50, meanDepthM: 5 },
      { source: 'a', key: '1', areaKm2: 50, meanDepthM: 500 },
      { source: 'b', key: '1', areaKm2: 50, meanDepthM: 7 },
      { source: 'a', key: '2', areaKm2: 50, meanDepthM: 0 },
      { source: 'a', key: '3', areaKm2: Number.NaN, meanDepthM: 9 },
      { source: 'p', key: 'x', areaKm2: 0.05, meanDepthM: 1 },
      { source: 's', key: 'y', areaKm2: 2, meanDepthM: 2 },
    ];
    const c = classDepths(rows);
    expect(c.large.n).toBe(2);
    expect(c.large.deep).toBeCloseTo(6.8, 10);
  });
});

describe('sources fill meanDepthM', () => {
  test('SYKE: SyvyysKeski from the lake register; none when the register has none', () => {
    const raw: Pick<SykeRaw, 'sites' | 'lakes'> = {
      sites: [
        { Paikka_Id: 1, Nimi: 'A', KoordLat: '624839', KoordLong: '245003', Jarvi_Id: 1, JarviNro: '14.1', JarviNimi: 'A' },
        { Paikka_Id: 2, Nimi: 'B', KoordLat: '610000', KoordLong: '250000', Jarvi_Id: 2, JarviNro: '14.2', JarviNimi: 'B' },
      ],
      lakes: [
        { Nro: '14.1', Nimi: 'A', Vesiala: 2950, SyvyysKeski: 3.81, KoordErLat: null, KoordErLong: null },
        { Nro: '14.2', Nimi: 'B', Vesiala: 100, SyvyysKeski: null, KoordErLat: null, KoordErLong: null },
      ],
    };
    const refs = sykeLakeRefs(raw, [1, 2]);
    expect(refs.get(1)?.meanDepthM).toBe(3.81);
    expect(refs.get(1)?.depthSource).toContain('SyvyysKeski');
    expect(refs.get(2)?.meanDepthM).toBeUndefined();
    expect(refs.get(2)?.depthSource).toBeUndefined();
  });

  test('LIAG: mean_depth from the lake table; -999 and 0 mean none', () => {
    const dates = [
      'lakecode,lakename,lakeorriver,season,iceon_year,iceon_month,iceon_day,latitude,longitude,country,froze',
      'A1,LAKE A,L,2017-18,2017,12,27,43.1,-89.4,UNITED STATES,Y',
      'B1,LAKE B,L,2017-18,2017,12,20,45,-90,UNITED STATES,Y',
      'C1,LAKE C,L,2017-18,2017,12,20,46,-90,UNITED STATES,Y',
    ].join('\n');
    const lakes = ['lakecode,lakename,state,surface_area,mean_depth', 'A1,LAKE A,WI,39.4,12.8', 'B1,LAKE B,WI,5,-999', 'C1,LAKE C,WI,5,0'].join('\n');
    const recs = liagRecords(liagIceOn(dates), liagLakes(lakes));
    expect(recs.map((r) => r.lake.meanDepthM)).toEqual([12.8, undefined, undefined]);
    expect(recs[0].lake.depthSource).toContain('mean_depth');
  });

  test('MN DNR: LakeFinder meanDepthFeet in metres, to 0.1 m', () => {
    const ref = dnrLakeRef({ id: '1', name: 'X', lat: 45, lon: -93 }, { id: '1', areaAcres: 1000, meanDepthFeet: 23 });
    expect(ref.meanDepthM).toBe(Math.round(23 * FOOT_M * 10) / 10);
    expect(ref.meanDepthM).toBe(7);
    expect(ref.depthSource).toContain('LakeFinder');
    expect(dnrLakeRef({ id: '2', name: 'Y', lat: 45, lon: -93 }, { id: '2', areaAcres: 1000, meanDepthFeet: null }).meanDepthM).toBeUndefined();
  });

  test('Madison lakes: the NTL-LTER mean depths, with the page cited', () => {
    const depth = Object.fromEntries(MADISON_LAKES.map((l) => [l.key, l.ref.meanDepthM]));
    expect(depth).toEqual({ mendota: 12.8, monona: 8.2, wingra: 2.7 });
    for (const l of MADISON_LAKES) expect(l.ref.depthSource).toContain(NTL_LAKES_URL);
    expect(MADISON_LAKES.find((l) => l.key === 'monona')?.ref.areaKm2).toBe(13.6);
  });

  test('ECCC: Crystal Lake has its NTL-LTER depth; sites with no source have none', () => {
    const csv = [
      'Site Name,Survey Type,Latitude,Longitude,Sample Date,Snow Depth,White Ice,Black Ice,Total Ice,Hydrostatic Water Level ,Data Flag',
      'Crystal Lake ,Multi Point,46.0020,-89.6130,8-Mar-16,0.35,0.37,0.17,0.54,0.095,',
      'Lake 239,Multi Point,49.66,-93.72,8-Mar-16,0.35,0.37,0.17,0.54,0.095,',
    ].join('\n');
    const r = ecccRecords(csv, { keepDate: () => true });
    const byName = Object.fromEntries(r.thickness.map((t) => [t.lake.name, t.lake]));
    expect(byName['Crystal Lake']?.meanDepthM).toBe(10.4);
    expect(byName['Crystal Lake']?.depthSource).toContain('core-study-lakes');
    expect(byName['Lake 239']?.meanDepthM).toBeUndefined();
  });
});

describe('the harness passes depth to the model', () => {
  const DEEP: LakeRef = { id: 'd', name: 'Deep', center: { lat: 46, lon: -94 }, depthClass: 'large', areaKm2: 80, meanDepthM: 12.5, depthSource: 'made up', region: 'Minnesota' };
  const NONE: LakeRef = { id: 'n', name: 'None', center: { lat: 46.5, lon: -94 }, depthClass: 'small', areaKm2: 3 };

  test('modelLake hides the depth and its source by default and keeps the rest of the lake', () => {
    const { meanDepthM: _d, depthSource: _s, ...rest } = DEEP;
    expect(modelLake(DEEP)).toEqual(rest);
    expect(modelLake(DEEP, 'area-only')).toEqual(rest);
    expect('meanDepthM' in modelLake(DEEP)).toBe(false);
    expect('depthSource' in modelLake(DEEP)).toBe(false);
    expect(modelLake(NONE)).toEqual(NONE);
  });

  test('modelLake gives the whole lake, depth included, in survey mode', () => {
    expect(modelLake(DEEP, 'survey')).toEqual(DEEP);
    expect('meanDepthM' in modelLake(NONE, 'survey')).toBe(false);
  });

  const weather: WeatherSource = {
    async get(_at, from, to) {
      const out: DayWeather[] = [];
      for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) {
        out.push({ date: new Date(t).toISOString().slice(0, 10), tMean: -5, tMin: -8, tMax: -2, snowfallCm: 0, snowDepthCm: 0, source: 'archive' });
      }
      return out;
    },
  };
  const records: RecordSet = {
    thickness: [
      { lake: DEEP, date: '2019-12-20', iceCm: 10, source: 't' },
      { lake: NONE, date: '2019-12-20', iceCm: 10, source: 't' },
    ],
    iceOn: [],
    skipped: [],
  };

  async function seen(depth?: 'survey' | 'area-only') {
    const got: (number | undefined)[] = [];
    const grow: GrowFn = (_w, lake) => {
      got.push(lake.meanDepthM);
      return { freezeUp: { early: null, likely: null, late: null }, days: [], today: null, verdict: 'not-yet' };
    };
    await runBacktest(records, { weather, today: '2020-06-01', grow, depth });
    return got.sort();
  }

  test('area-only by default, as in the app; survey on request', async () => {
    expect(await seen()).toEqual([undefined, undefined]);
    expect(await seen('area-only')).toEqual([undefined, undefined]);
    expect(await seen('survey')).toEqual([12.5, undefined]);
  });

  test('scores are grouped by whether the lake has a surveyed depth', async () => {
    expect(depthGroup(DEEP)).toBe('surveyed depth');
    expect(depthGroup(NONE)).toBe('area class only');
    const result = await runBacktest(records, { weather, today: '2020-06-01' });
    const s = scoreResult(result);
    expect(Object.keys(s.thicknessByDepth).sort()).toEqual(['area class only', 'surveyed depth']);
    expect(s.thicknessByDepth['surveyed depth'].n).toBe(1);
  });
});

describe('held-out lakes and repeats are left out of the depth table', () => {
  // Made-up rows; the names and places echo real lakes only to exercise the name rule.
  const row = (source: string, key: string, lat: number, lon: number, name: string, areaKm2 = 50, meanDepthM = 8): DepthRow => ({
    source,
    key,
    areaKm2,
    meanDepthM,
    center: { lat, lon },
    name,
  });

  test('nameWord keeps the first naming word, upper case, without accents', () => {
    expect(nameWord('Näsijärvi (N60 95.40)x1')).toBe('NASIJARVI');
    expect(nameWord('LAKE NASIJARVI (3568)')).toBe('NASIJARVI');
    expect(nameWord('KONNEVESI W')).toBe('KONNEVESI');
    expect(nameWord('Owl')).toBeNull();
    expect(nameWord(null)).toBeNull();
  });

  test('sameLake: centres within 0.05 degrees, or one name within 0.5 degrees', () => {
    const r = row('liag', 'X1', 62.0, 25.0, 'KONNEVESI W');
    expect(sameLake(r, { center: { lat: 62.04, lon: 25.04 } })).toBe(true);
    expect(sameLake(r, { center: { lat: 62.06, lon: 25.0 } })).toBe(false);
    expect(sameLake(r, { center: { lat: 62.3, lon: 25.2 }, name: 'Konnevesi' })).toBe(true);
    expect(sameLake(r, { center: { lat: 62.6, lon: 25.0 }, name: 'Konnevesi' })).toBe(false);
    expect(sameLake({ ...r, center: undefined }, { center: { lat: 62, lon: 25 } })).toBe(false);
  });

  test('dropNear drops every source near a held-out lake and keeps rows without a centre', () => {
    const near = row('liag', 'JJM4', 46.0, -89.61, 'CRYSTAL LAKE');
    const far = row('liag', 'Z', 47.0, -89.61, 'OTHER');
    const noCentre: DepthRow = { source: 'mndnr', key: '1', areaKm2: 2, meanDepthM: 3 };
    const { kept, dropped } = dropNear([near, far, noCentre], [{ center: { lat: 46.002, lon: -89.613 }, name: 'Crystal Lake' }]);
    expect(dropped).toEqual([near]);
    expect(kept).toEqual([far, noCentre]);
  });

  test('duplicatesOf finds the LIAG copy of a SYKE lake of similar area, and nothing else', () => {
    const syke = row('syke', '14.1', 62.5, 26.0, 'Kallavesi', 470);
    const copy = row('liag', 'JK02', 62.52, 26.02, 'LAKE KALLAVESI (4079)', 473);
    const smallNeighbour = row('liag', 'Q', 62.52, 26.02, 'POND NEXT DOOR', 2);
    const elsewhere = row('liag', 'R', 64.0, 26.0, 'KALLAVESI', 470);
    expect(duplicatesOf([syke, copy, smallNeighbour, elsewhere], 'liag')).toEqual([copy]);
  });
});
