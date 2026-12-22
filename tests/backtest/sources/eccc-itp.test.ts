// ECCC Ice Thickness Program loader. The KML fixtures are ECCC's two files, unchanged.
// lakes-excerpt.csv holds real rows of the converted CSV (Gimli 1984-85, Balsam Lake,
// Yellowknife 2015, Thunder Bay 1990), none changed. Rows for the edge cases are written
// inline below and say so.
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { Downloader } from '../../../scripts/backtest/sources/http';
import {
  ECCC_ITP_CSV,
  ECCC_ITP_KML,
  ECCC_ITP_LAKES,
  ECCC_ITP_WINDOW,
  ecccItpLakeRef,
  ecccItpRecords,
  fetchEcccItp,
  parseItpCsv,
  parseKml,
  seasonStart,
  stationPoint,
  type EcccItpRaw,
  type ItpKml,
} from '../../../scripts/backtest/sources/eccc-itp';
import { EXTRA_SOURCES } from '../../../scripts/backtest/sources';

const fxUrl = (name: string) => new URL(`../fixtures/eccc-itp/${name}`, import.meta.url);
const fx = (name: string) => readFileSync(fxUrl(name), 'utf8');

const kml: Record<ItpKml, string> = { '1947-2002': fx('Originalicethickness.kml'), '2002': fx('Icethickness.kml') };
const excerpt = fx('lakes-excerpt.csv');
const raw = (csv: string): EcccItpRaw => ({ csv, kml });
const places = { '1947-2002': parseKml(kml['1947-2002']), '2002': parseKml(kml['2002']) };

describe('KML', () => {
  test('reads every placemark of both ECCC files', () => {
    expect(places['1947-2002']).toHaveLength(164);
    expect(places['2002']).toHaveLength(11);
    expect(places['1947-2002'].find((p) => p.name === 'Gimli')).toEqual({ name: 'Gimli', lat: 50.633331, lon: -96.983322 });
  });

  test('the 1947-2002 file stops at "Stony Lake": Thunder Bay and Yellowknife are not in it', () => {
    const names = places['1947-2002'].map((p) => p.name);
    expect(names.at(-1)).toBe('Stony Lake');
    expect(names).not.toContain('Thunder Bay');
    expect(places['2002'].map((p) => p.name)).toContain('Yellowknife');
  });

  test('every lake station in the table finds its point', () => {
    for (const [id, lake] of Object.entries(ECCC_ITP_LAKES)) {
      const at = stationPoint(lake, places);
      expect(at, id).not.toBeNull();
      expect(at!.lat, id).toBeGreaterThan(44);
      expect(at!.lat, id).toBeLessThan(65);
      expect(at!.lon, id).toBeLessThan(-66);
    }
  });

  test('a station whose placemark is missing gets no point', () => {
    expect(stationPoint({ point: { kml: '1947-2002', name: 'Thunder Bay' } }, places)).toBeNull();
  });
});

describe('CSV', () => {
  test('parses cells, keeps empty cells as null', () => {
    const { rows, bad } = parseItpCsv(
      'station,date,ice_cm,snow_cm,method,file\n' +
        'T07,1977-02-22,48,18,,1947-2002\n' + // real
        'WLH,1987-04-17,,0,0,1947-2002\n' + // real
        'YGM,22/12/1984,42,1,1,1947-2002\n', // written for this test
    );
    expect(rows).toEqual([
      { line: 2, station: 'T07', date: '1977-02-22', iceCm: 48, snowCm: 18, method: null, file: '1947-2002' },
      { line: 3, station: 'WLH', date: '1987-04-17', iceCm: null, snowCm: 0, method: 0, file: '1947-2002' },
    ]);
    expect(bad).toEqual([{ line: 4, reason: 'row without a station or a date' }]);
  });

  test('seasons start in September', () => {
    expect(seasonStart('1984-12-14')).toBe(1984);
    expect(seasonStart('1985-03-22')).toBe(1984);
    expect(seasonStart('1985-09-01')).toBe(1985);
  });
});

describe('records', () => {
  test('a winter of Gimli growth, with snow depth beside each reading', () => {
    const r = ecccItpRecords(raw(excerpt), { keepStation: (id) => id === 'YGM' });
    expect(r.thickness).toHaveLength(15);
    expect(r.readings).toHaveLength(15);
    expect(r.thickness.map((t) => t.iceCm).slice(0, 4)).toEqual([42, 52, 60, 85]);
    expect(r.readings[9]).toMatchObject({ station: 'YGM', snowCm: 18, method: 1 });
    expect(r.readings[9].record).toBe(r.thickness[9]);
    const lake = r.thickness[0].lake;
    expect(lake).toMatchObject({ id: 'eccc-itp:YGM', name: 'Lake Winnipeg', depthClass: 'large', region: 'Manitoba' });
    expect(lake.center).toEqual({ lat: 50.633331, lon: -96.983322 });
    expect(lake.note).toContain('ECCC KML 1947-2002 placemark "Gimli"');
    expect(r.skipped).toEqual([]);
  });

  test('the default window starts with the winter of 1979-80: the Balsam Lake readings of 1977 to 1979 drop', () => {
    const r = ecccItpRecords(raw(excerpt), { keepStation: (id) => id === 'T07' });
    expect(r.thickness).toEqual([]);
    const wide = ecccItpRecords(raw(excerpt), { keepStation: (id) => id === 'T07', window: { firstSeason: 1970, lastSeason: 2025 } });
    expect(wide.thickness).toHaveLength(3);
    expect(wide.thickness[0].lake.depthClass).toBe('large');
  });

  test('Thunder Bay takes its point from Wikidata and is in the great-lakes group, left out by default', () => {
    expect(ecccItpRecords(raw(excerpt), { keepStation: (id) => id === 'YQT' }).thickness).toEqual([]);
    const r = ecccItpRecords(raw(excerpt), { keepStation: (id) => id === 'YQT', groups: ['great-lakes'] });
    expect(r.thickness).toHaveLength(8);
    expect(r.thickness[0].lake.center).toEqual({ lat: 48.3822, lon: -89.2461 });
    expect(r.thickness[0].lake.note).toContain('Wikidata Q34116');
    expect(ecccItpRecords(raw(excerpt), { groups: ['inland'] }).thickness.some((t) => t.lake.id === 'eccc-itp:YQT')).toBe(false);
  });

  test('Yellowknife 2015 comes from the 2002 file and its KML', () => {
    const r = ecccItpRecords(raw(excerpt), { keepStation: (id) => id === 'YZF' });
    expect(r.thickness.map((t) => t.iceCm)).toEqual([68, 69, 81, 84]);
    expect(r.thickness[0].lake.center).toEqual({ lat: 62.466663, lon: -114.449997 });
  });

  test('two stations on one lake share a lake id; the station stays in the note', () => {
    const at = { lat: 62, lon: -110, from: 'test' };
    const yzf = ecccItpLakeRef('YZF', ECCC_ITP_LAKES.YZF, at);
    const yfl = ecccItpLakeRef('YFL', ECCC_ITP_LAKES.YFL, at);
    expect(yzf.id).toBe('eccc-itp:great-slave-lake');
    expect(yfl.id).toBe(yzf.id);
    expect(yzf.note).toContain('station YZF');
    expect(ecccItpLakeRef('YQA', ECCC_ITP_LAKES.YQA, at).id).toBe(ecccItpLakeRef('YZE', ECCC_ITP_LAKES.YZE, at).id);
    expect(ecccItpLakeRef('YGM', ECCC_ITP_LAKES.YGM, at).id).toBe('eccc-itp:YGM');
  });

  test('drops zero, eye-judged, empty, too close and unknown-station rows, and says why', () => {
    // Rows written for this test.
    const csv = [
      'station,date,ice_cm,snow_cm,method,file',
      'YIV,1990-01-05,0,0,1,x',
      'YIV,1990-01-12,30,5,0,x',
      'YIV,1990-01-19,,5,1,x',
      'YIV,1990-01-26,35,5,1,x',
      'YIV,1990-01-28,36,5,1,x',
      'YIV,1990-02-02,400,5,1,x',
      'YRB,1990-01-05,120,5,1,x',
    ].join('\n');
    const r = ecccItpRecords(raw(csv));
    expect(r.thickness.map((t) => [t.date, t.iceCm])).toEqual([['1990-01-26', 35]]);
    expect(r.skipped.map((s) => s.reason)).toEqual([
      'reading of 0 cm',
      'thickness judged by eye (method 0), not drilled',
      'no ice thickness in the row',
      'within 5 days of the previous kept reading',
      'thickness over 300 cm',
      'station YRB: not in the lake station table',
    ]);
    const all = ecccItpRecords(raw(csv), { keepZero: true, keepVisual: true, minGapDays: 0 });
    expect(all.thickness.map((t) => t.iceCm)).toEqual([0, 30, 35, 36]);
  });
});

describe('the tracked CSV', () => {
  const text = readFileSync(ECCC_ITP_CSV, 'utf8');
  const { rows, bad } = parseItpCsv(text);
  const ids = new Set(rows.map((r) => r.station));

  test('is under 2 MB and every row parses', () => {
    expect(statSync(ECCC_ITP_CSV).size).toBeLessThan(2_000_000);
    expect(bad).toEqual([]);
    expect(rows.length).toBe(11590);
  });

  test('holds exactly the lake stations of the table: no sea-ice, harbour, canal or river station', () => {
    expect([...ids].sort()).toEqual(Object.keys(ECCC_ITP_LAKES).sort());
    for (const sea of ['YRB', 'WEU', 'LT1', 'YLT', 'YFB', 'YCB', 'YYQ', 'YEV', 'YVQ', 'Q09', 'S06', 'SN1', 'AM1', 'A1', 'T19', 'YBG', 'YYR']) {
      expect(ids.has(sea), sea).toBe(false);
    }
  });

  test('with the default window: 4,893 readings at 35 stations (5,680 at 39 with the Great Lakes shore), snow filled for most', () => {
    const r = ecccItpRecords(raw(text));
    const stations = new Set(r.readings.map((x) => x.station));
    expect(stations.size).toBe(35);
    expect(r.thickness.length).toBe(4893);
    const all = ecccItpRecords(raw(text), { groups: ['inland', 'great-lakes', 'ontario-survey'] });
    expect(new Set(all.readings.map((x) => x.station)).size).toBe(39);
    expect(all.thickness.length).toBe(5680);
    const withSnow = r.readings.filter((x) => x.snowCm !== null).length;
    expect(withSnow / r.readings.length).toBeGreaterThan(0.9);
    for (const t of r.thickness) {
      const s = seasonStart(t.date);
      expect(s).toBeGreaterThanOrEqual(ECCC_ITP_WINDOW.firstSeason);
    }
  });
});

describe('fetch and registration', () => {
  test('fetchEcccItp reads the CSV from disk and asks for the two KML files', async () => {
    const asked: string[] = [];
    const byUrl: Record<string, string> = { [ECCC_ITP_KML['1947-2002']]: kml['1947-2002'], [ECCC_ITP_KML['2002']]: kml['2002'] };
    const dl: Downloader = {
      async text(url) {
        asked.push(url);
        const b = byUrl[url];
        if (b === undefined) throw new Error(`not in fixtures: ${url}`);
        return b;
      },
      async json() {
        throw new Error('no JSON here');
      },
      fetched: 0,
      fromDisk: 0,
    };
    const got = await fetchEcccItp(dl, { csvPath: fileURLToPath(fxUrl('lakes-excerpt.csv')) });
    expect(asked).toEqual([ECCC_ITP_KML['1947-2002'], ECCC_ITP_KML['2002']]);
    expect(got.csv).toBe(excerpt);
    expect(ECCC_ITP_KML['2002']).toContain('Icethickness.kml');
  });

  test('is registered as an extra source', () => {
    expect(EXTRA_SOURCES.ecccItp.records).toBe(ecccItpRecords);
    expect(EXTRA_SOURCES.ecccItp.fetch).toBe(fetchEcccItp);
    expect(EXTRA_SOURCES.ecccItp.window).toEqual({ firstSeason: 1979, lastSeason: 2025 });
  });
});
