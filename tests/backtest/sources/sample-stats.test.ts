import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { downloader, type TextFetch } from '../../../scripts/backtest/sources/http';
import { eligibleDnrLakes, inWindow, pickDnrLakes, pickSykeSites, spread } from '../../../scripts/backtest/sources/sample';
import type { SykeRaw } from '../../../scripts/backtest/sources/syke';
import { iceOnStats, openWaterStats, quantile, thicknessStats } from '../../../scripts/backtest/stats';
import type { IceOnResult, LakeRef, ThicknessResult } from '../../../scripts/backtest/types';

describe('sample rules', () => {
  test('spread keeps both ends and spaces the rest', () => {
    const xs = [5, 1, 9, 3, 7, 2, 8];
    expect(spread(xs, 3, (x) => x)).toEqual([1, 5, 9]);
    expect(spread(xs, 10, (x) => x)).toEqual([1, 2, 3, 5, 7, 8, 9]);
    expect(spread(xs, 1, (x) => x)).toEqual([1]);
  });

  test('the window counts seasons by their start year', () => {
    const keep = inWindow({ firstSeason: 2014, lastSeason: 2025 });
    expect(keep('2014-09-01')).toBe(true);
    expect(keep('2014-08-31')).toBe(false);
    expect(keep('2026-05-01')).toBe(true);
    expect(keep('2026-09-01')).toBe(false);
  });

  test('SYKE: rivers, short records and lakes without an area are left out', () => {
    const v = (id: number, date: string, cm: number) => ({ Paikka_Id: id, Aika: `${date}T00:00:00`, Arvo: cm, Lippu_Id: 41 });
    const thickness = [];
    for (let y = 2014; y <= 2025; y++) {
      thickness.push(v(1, `${y + 1}-02-01`, 30), v(2, `${y + 1}-02-01`, 30), v(3, `${y + 1}-02-01`, 30));
      if (y < 2018) thickness.push(v(4, `${y + 1}-02-01`, 30));
    }
    const site = (id: number, nimi: string, nro: string, lat: string) => ({
      Paikka_Id: id, Nimi: nimi, KoordLat: lat, KoordLong: '250000', Jarvi_Id: id, JarviNro: nro, JarviNimi: nimi,
    });
    const raw: SykeRaw = {
      thickness,
      freezeUp: [],
      sites: [site(1, 'Kevojärvi, Utsjoki', 'a', '610000'), site(2, 'Tornionjoki, Pello', '', '660000'), site(3, 'Ei pinta-alaa', 'c', '620000'), site(4, 'Lyhyt', 'd', '630000')],
      lakes: [
        { Nro: 'a', Nimi: 'Järvi', Vesiala: 500, SyvyysKeski: 3, KoordErLat: null, KoordErLong: null },
        { Nro: 'd', Nimi: 'Lyhyt', Vesiala: 500, SyvyysKeski: 3, KoordErLat: null, KoordErLong: null },
      ],
    };
    const pick = pickSykeSites(raw, { firstSeason: 2014, lastSeason: 2025 });
    expect(pick.siteIds).toEqual([1]);
    expect(pick.eligible).toBe(1);
  });

  test('MN DNR: long records only, split by size, spread by latitude', () => {
    const rows = [];
    for (let y = 2014; y <= 2025; y++) {
      for (const [id, lat] of [['a', 44], ['b', 45], ['c', 46], ['d', 47], ['e', 48]] as const) {
        rows.push({ id, name: id, lat, lon: -94, ice_in_date: `${y}-12-01` });
      }
      if (y < 2017) rows.push({ id: 'short', name: 'short', lat: 46, lon: -94, ice_in_date: `${y}-12-01` });
    }
    const eligible = eligibleDnrLakes(rows, { firstSeason: 2014, lastSeason: 2025 });
    expect(eligible.map((x) => x.id).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    const acres = (km2: number) => km2 / 0.004046856;
    const info = new Map([
      ['a', { id: 'a', areaAcres: acres(1), meanDepthFeet: null }],
      ['b', { id: 'b', areaAcres: acres(50), meanDepthFeet: null }],
      ['c', { id: 'c', areaAcres: acres(2), meanDepthFeet: null }],
      ['d', { id: 'd', areaAcres: null, meanDepthFeet: null }],
      ['e', { id: 'e', areaAcres: acres(3), meanDepthFeet: null }],
    ]);
    expect(pickDnrLakes(eligible, info, { small: 2, large: 2 })).toEqual(['a', 'e', 'b']);
  });
});

describe('stats', () => {
  test('quantile interpolates', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([0, 10], 0.9)).toBe(9);
  });

  const lake: LakeRef = { id: 'l', name: 'L', center: { lat: 45, lon: -90 }, depthClass: 'small', areaKm2: 1 };
  const on = (errorDays: number | null, inWindow = false, noData = false): IceOnResult => ({
    record: { lake, iceOn: '2020-12-01', source: 's' },
    early: null, likely: null, late: null, errorDays, inWindow, noData,
  });

  test('ice-on: signed and absolute errors, early and late shares, no-freeze seasons counted', () => {
    const s = iceOnStats([on(-10, true), on(-2, true), on(0, true), on(4), on(20), on(null), on(null, false, true)]);
    expect(s).toMatchObject({ n: 7, ran: 6, predicted: 5, noFreeze: 1 });
    expect(s.biasDays).toBeCloseTo(2.4, 5);
    expect(s.meanAbsDays).toBeCloseTo(7.2, 5);
    expect(s.medianAbsDays).toBe(4);
    expect(s.p90AbsDays).toBeCloseTo(16, 5);
    expect(s.earlyShare).toBeCloseTo(0.4, 5);
    expect(s.lateShare).toBeCloseTo(0.4, 5);
    expect(s.sameDayShare).toBeCloseTo(0.2, 5);
    expect(s.inWindowShare).toBeCloseTo(0.5, 5);
    expect(s.within7Share).toBeCloseTo(0.6, 5);
  });

  const th = (iceCm: number, low: number, mid: number, high: number): ThicknessResult => ({
    record: { lake, date: '2021-01-10', iceCm, source: 's' },
    band: { low, mid, high },
    errorCm: Math.round((mid - iceCm) * 10) / 10,
    position: iceCm < low ? 'below' : iceCm > high ? 'above' : 'inside',
    verdict: high <= 0 ? 'open-water' : low < 10 ? 'not-yet' : 'maybe-drill',
  });

  test('thickness: 0 cm readings count like any other; below-the-band and thin-but-maybe counted', () => {
    const rs = [th(8, 12, 15, 20), th(20, 10, 18, 25), th(30, 10, 18, 25), th(5, 2, 4, 6), th(0, 1, 3, 5), th(0, 0, 0, 2)];
    const s = thicknessStats(rs, 10);
    expect(s.n).toBe(6);
    expect(s.below).toBe(2);
    expect(s.belowShare).toBeCloseTo(2 / 6, 5);
    expect(s.insideShare).toBeCloseTo(3 / 6, 5);
    expect(s.aboveShare).toBeCloseTo(1 / 6, 5);
    expect(s.thin).toBe(4);
    expect(s.thinButMaybe).toBe(1);
    expect(s.biasCm).toBeCloseTo((7 - 2 - 12 - 1 + 3 + 0) / 6, 5);
    expect(s.meanWidthCm).toBeCloseTo((8 + 15 + 15 + 4 + 4 + 2) / 6, 5);
    const ow = openWaterStats(rs);
    expect(ow).toEqual({ n: 2, lowAboveZero: 1, maybe: 0 });
  });
});

describe('downloader', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'backtest-sources-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test('asks once, sends a User-Agent, then answers from disk; offline misses throw', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const fetch: TextFetch = async (url, headers) => {
      seen.push({ url, headers });
      return { status: 200, body: new TextEncoder().encode(url.endsWith('bad') ? 'x' : '{"a":1}') };
    };
    const dl = downloader({ dir, gapMs: 0, fetch });
    expect(await dl.json('https://x.test/a')).toEqual({ a: 1 });
    expect(await dl.json('https://x.test/a')).toEqual({ a: 1 });
    expect(seen).toHaveLength(1);
    expect(seen[0].headers['User-Agent']).toMatch(/nilas-backtest/);
    expect(dl.fetched).toBe(1);
    expect(dl.fromDisk).toBe(1);
    expect((await readdir(dir)).length).toBe(2);
    const off = downloader({ dir, offline: true, fetch });
    expect(await off.json('https://x.test/a')).toEqual({ a: 1 });
    await expect(off.text('https://x.test/b')).rejects.toThrow(/offline/);
  });

  test('a status other than 200 throws and is not saved', async () => {
    const dl = downloader({ dir, gapMs: 0, fetch: async () => ({ status: 503, body: new Uint8Array() }) });
    await expect(dl.text('https://x.test/c')).rejects.toThrow(/HTTP 503/);
    expect(await readdir(dir).catch(() => [])).toEqual([]);
  });

  test('Latin-1 text is decoded', async () => {
    const dl = downloader({ dir, gapMs: 0, fetch: async () => ({ status: 200, body: new Uint8Array([0xc9, 0x70]) }) });
    expect(await dl.text('https://x.test/l', { encoding: 'latin1' })).toBe('Ép');
  });
});
