// SMHI loader. The fixtures are cut from real SMHI files for two stations (Bygdeträsket
// 70446 and Allgunnen, Lagan basin 70031) and a real Wikidata reply; rows were removed, none changed.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Downloader } from '../../../scripts/backtest/sources/http';
import {
  distanceKm,
  fetchSmhi,
  lakeKey,
  lakeKeys,
  lakePart,
  lakeSeasons,
  matchLake,
  maxStationGapKm,
  nameMatches,
  parseSmhiCsv,
  parseStationList,
  parseWikidataLakes,
  seasonLabel,
  seasonStart,
  SMHI_PARAM,
  SMHI_WINDOW,
  smhiRecords,
  stationCsvUrl,
  stationListUrl,
  wikidataLakesUrl,
  type SmhiRaw,
} from '../../../scripts/backtest/sources/smhi';

const fx = (name: string) => readFileSync(new URL(`../fixtures/smhi/${name}`, import.meta.url), 'utf8');

const files: Record<string, string> = {
  [stationListUrl(SMHI_PARAM.thickness)]: fx('parameter-7.json'),
  [stationListUrl(SMHI_PARAM.freezeUp)]: fx('parameter-5.json'),
  [stationCsvUrl(SMHI_PARAM.thickness, 70446)]: fx('istjocklek-70446.csv'),
  [stationCsvUrl(SMHI_PARAM.thickness, 70031)]: fx('istjocklek-70031.csv'),
  [stationCsvUrl(SMHI_PARAM.freezeUp, 70446)]: fx('islaggning-70446.csv'),
  [stationCsvUrl(SMHI_PARAM.freezeUp, 70031)]: fx('islaggning-70031.csv'),
  [wikidataLakesUrl()]: fx('wikidata-lakes.csv'),
};

/** Serves the fixtures by URL and fails on anything else, so the test also checks what gets asked. */
function fakeDownloader(): Downloader & { asked: string[] } {
  const asked: string[] = [];
  const get = (url: string) => {
    asked.push(url);
    const body = files[url];
    if (body === undefined) throw new Error(`not in fixtures: ${url}`);
    return body;
  };
  return {
    asked,
    async text(url) {
      return get(url);
    },
    async json<T>(url: string) {
      return JSON.parse(get(url)) as T;
    },
    fetched: 0,
    fromDisk: 0,
  };
}

describe('SMHI station lists', () => {
  test('reads stations, with dates as days and the 0°N 0°E border stations kept for the caller to drop', () => {
    const list = parseStationList(JSON.parse(fx('parameter-7.json')));
    expect(list.map((s) => s.id).sort()).toEqual([70031, 70446, 70779]);
    const b = list.find((s) => s.id === 70446)!;
    expect(b).toMatchObject({ name: 'BYGDETRÄSKET', catchment: 'RICKLEÅN', lat: 64.3511, lon: 20.4968, from: '1958-05-08', network: 'ADDITIONAL' });
    expect(b.to.slice(0, 7)).toBe('2012-05');
    expect(list.find((s) => s.id === 70779)).toMatchObject({ lat: 0, lon: 0 });
    expect(parseStationList(null)).toEqual([]);
    expect(parseStationList({ station: [{ id: 1 }] })).toEqual([]);
  });
});

describe('SMHI station CSV', () => {
  test('thickness file: station block, table, Swedish notes to the right ignored', () => {
    const c = parseSmhiCsv(fx('istjocklek-70446.csv'));
    expect(c.stationId).toBe(70446);
    expect(c.stationName).toBe('BYGDETRÄSKET');
    expect(c.param).toBe('thickness');
    expect(c.bad).toEqual([]);
    expect(c.rows[0]).toEqual({ line: 8, date: '1958-05-08', value: 51, season: null, quality: 'O' });
    expect(c.rows).toHaveLength(66);
  });

  test('freeze-up file: season label and date', () => {
    const c = parseSmhiCsv(fx('islaggning-70031.csv'));
    expect(c.param).toBe('freezeUp');
    expect(c.rows[0]).toMatchObject({ season: '1909-1910', date: '1909-11-29', value: null });
    expect(c.rows.at(-1)).toMatchObject({ season: '2011-2012', date: '2012-01-24' });
  });

  test('bad rows are reported with their line, a blank line ends the table', () => {
    const text = [
      'Stationsnamn;StationsId;Stationsnät;Stationens latitud;Stationens longitud',
      'X;1;Y;60;15',
      '',
      'Datum (svensk sommartid);Istjocklek;Kvalitet;;',
      '2001-01-10;12,5;G;',
      '2001-01-17;;O;',
      'nonsense;3;O;',
      ';;;;;Kvalitetskoderna:',
      '',
      '2001-02-01;40;O;',
    ].join('\r\n');
    const c = parseSmhiCsv(text);
    expect(c.rows).toEqual([{ line: 5, date: '2001-01-10', value: 12.5, season: null, quality: 'G' }]);
    expect(c.bad.map((b) => b.line)).toEqual([6, 7]);
    expect(parseSmhiCsv('no table here').param).toBeNull();
  });
});

describe('seasons', () => {
  test('September starts a season', () => {
    expect(seasonStart('1979-09-01')).toBe(1979);
    expect(seasonStart('1979-08-31')).toBe(1978);
    expect(seasonStart('1980-04-28')).toBe(1979);
    expect(seasonLabel(1999)).toBe('1999-00');
    expect(SMHI_WINDOW).toEqual({ firstSeason: 1979, lastSeason: 2025 });
  });
});

describe('lake names and areas', () => {
  test('the river basin is dropped from the station name, a lake part is kept', () => {
    expect(lakeKey({ name: 'ALLGUNNEN LAGAN', catchment: 'LAGAN' })).toBe('allgunnen');
    expect(lakeKey({ name: 'VÄNERN Vänersborgsviken', catchment: 'GÖTA ÄLV' })).toBe('vänern vänersborgsviken');
    expect(lakeKey({ name: 'Siljan', catchment: '--' })).toBe('siljan');
    expect(nameMatches('vänern vänersborgsviken', 'Vänern')).toBe(true);
    expect(nameMatches('vänern', 'Vänersborgsviken')).toBe(false);
    expect(nameMatches('ströms vattudal', 'Ströms Vattudal')).toBe(true);
    expect(nameMatches('norra bullaresjön', 'Norra')).toBe(true); // a lake named only "Norra" would match; the distance test guards
    expect(nameMatches('x', '')).toBe(false);
  });

  test('inverted and bracketed station names give the names a register uses', () => {
    expect(lakeKeys({ name: 'GAUTSTRÄSK, ÖVRE', catchment: 'UMEÄLVEN' })).toEqual(['gautsträsk, övre', 'övre gautsträsk']);
    expect(lakeKeys({ name: 'LEDFAT (LEDVATTNET)', catchment: 'SKELLEFTEÄLVEN' })).toEqual(['ledfat', 'ledvattnet']);
    expect(lakeKeys({ name: 'RUNN', catchment: 'DALÄLVEN' })).toEqual(['runn']);
    // SMHI writes this one without the closing bracket.
    expect(lakeKeys({ name: 'ATJIKEN (SILVERBERGSSJÖN', catchment: 'ÅNGERMANÄLVEN' })).toEqual(['atjiken', 'silverbergssjön']);
  });

  test('a station on a named part of a lake is marked; "vid <place>" and "(NR n) <place>" are not parts', () => {
    expect(lakePart('VÄNERN Vänersborgsviken', 'vänern vänersborgsviken', 'Vänern')).toBe('vänersborgsviken');
    expect(lakePart('BOLMEN SÖDRA DELEN', 'bolmen södra delen', 'Bolmen')).toBe('södra delen');
    expect(lakePart('BJÖRKEN VID GRANGÄRDE', 'björken vid grangärde', 'Björken')).toBeNull();
    expect(lakePart('KYRKSJÖN (NR 1) ARBRÅ', 'kyrksjön arbrå', 'Kyrksjön')).toBeNull();
    expect(lakePart('ALLGUNNEN LAGAN', 'allgunnen', 'Allgunnen')).toBeNull();
  });

  test('Wikidata reply: units to km², bad rows dropped', () => {
    const lakes = parseWikidataLakes(fx('wikidata-lakes.csv'));
    expect(lakes).toHaveLength(5);
    expect(lakes[0]).toEqual({ qid: 'Q1018507', name: 'Bygdeträsket', lat: 64.41527778, lon: 20.45, areaKm2: 29.2303611949 });
    const ha = parseWikidataLakes(
      'lake,name,coord,area,unit\n' +
        'http://www.wikidata.org/entity/Q1,A,Point(15 60),250,http://www.wikidata.org/entity/Q35852\n' +
        'http://www.wikidata.org/entity/Q2,B,Point(15 60),2,http://www.wikidata.org/entity/Q11573\n' +
        'http://www.wikidata.org/entity/Q3,C,nowhere,2,http://www.wikidata.org/entity/Q712226\n',
    );
    expect(ha).toEqual([{ qid: 'Q1', name: 'A', lat: 60, lon: 15, areaKm2: 2.5 }]);
  });

  test('two lakes named Allgunnen: each station gets the one beside it', () => {
    const lakes = parseWikidataLakes(fx('wikidata-lakes.csv'));
    expect(matchLake(lakes, { name: 'ALLGUNNEN LAGAN', catchment: 'LAGAN', lat: 57.2421, lon: 14.5854 })?.qid).toBe('Q16496308');
    expect(matchLake(lakes, { name: 'ALLGUNNEN ALSTERÅN', catchment: 'ALSTERÅN', lat: 56.9798, lon: 16.0386 })?.qid).toBe('Q10405616');
  });

  test('a long lake is found from a station far along its shore; a same-named pond far away is not', () => {
    const lakes = parseWikidataLakes(fx('wikidata-lakes.csv'));
    const v = matchLake(lakes, { name: 'VÄNERN Vänersborgsviken', catchment: 'GÖTA ÄLV', lat: 58.4807, lon: 12.4789 });
    expect(v?.qid).toBe('Q173596');
    expect(v?.gapKm).toBeCloseTo(76.4, 0);
    expect(v?.part).toBe('vänersborgsviken');
    expect(matchLake(lakes, { name: 'ALLGUNNEN LAGAN', catchment: 'LAGAN', lat: 57.2421, lon: 14.5854 })?.part).toBeNull();
    expect(maxStationGapKm(0.005)).toBeCloseTo(5.18, 2);
    expect(matchLake(lakes, { name: 'Vänern', catchment: '--', lat: 61, lon: 15 })).toBeNull();
    expect(matchLake(lakes, { name: 'Bygdeträsket', catchment: '--', lat: 0, lon: 0 })).toBeNull();
    expect(distanceKm({ lat: 60, lon: 15 }, { lat: 61, lon: 15 })).toBeCloseTo(111.2, 1);
  });
});

describe('SMHI end to end on two stations', () => {
  async function load(): Promise<{ raw: SmhiRaw; asked: string[] }> {
    const dl = fakeDownloader();
    const raw = await fetchSmhi(dl, { minFreezeUpSeasons: 2 });
    return { raw, asked: dl.asked };
  }

  test('asks for each list, each station file inside the window, and Wikidata once; never for the station at 0°N 0°E', async () => {
    const { raw, asked } = await load();
    expect(asked).toHaveLength(7);
    expect(asked.some((u) => u.includes('/70779/'))).toBe(false);
    expect(raw.lakes.get(70446)?.qid).toBe('Q1018507');
    expect(raw.lakes.get(70031)?.qid).toBe('Q16496308');
  });

  test('thickness: seasons from 1979 on, zeros left out, readings under 5 days apart thinned', async () => {
    const { raw } = await load();
    const r = smhiRecords(raw);
    expect(r.thickness).toHaveLength(46);
    expect(r.thickness.every((t) => t.date >= '1979-09-01' && t.iceCm > 0 && t.source === 'SMHI')).toBe(true);
    const b = r.thickness.filter((t) => t.lake.id === 'smhi:Q1018507');
    expect(b).toHaveLength(34);
    expect(b[0]).toMatchObject({ date: '1979-12-13', iceCm: 15 });
    expect(b.some((t) => t.date === '1980-03-26')).toBe(false); // 4 days after 22 March
    expect(b.some((t) => t.date === '1980-04-12')).toBe(true); // 5 days after 7 April
    expect(r.skipped.filter((s) => s.reason.startsWith('within 5 days'))).toHaveLength(1);
    expect(r.skipped.filter((s) => s.reason.startsWith('reading of 0 cm'))).toHaveLength(12); // 4 at 70446, 8 at 70031
    expect(smhiRecords(raw, { keepZero: true }).thickness).toHaveLength(58);
  });

  test('the lake carries the station position, the Wikidata area and its size class', async () => {
    const { raw } = await load();
    const lake = smhiRecords(raw).thickness.find((t) => t.lake.id === 'smhi:Q16496308')!.lake;
    expect(lake).toMatchObject({ name: 'Allgunnen', center: { lat: 57.2421, lon: 14.5854 }, depthClass: 'large', region: 'Sweden' });
    expect(lake.areaKm2).toBeCloseTo(13.64, 2);
    expect(lake.note).toContain('Wikidata Q16496308');
  });

  test('freeze-up: one date per season, the earlier of two, same lake id as the thickness station', async () => {
    const { raw } = await load();
    const r = smhiRecords(raw);
    expect(r.iceOn.map((o) => [o.lake.id, o.iceOn]).sort((a, b) => b[0].localeCompare(a[0]) || a[1].localeCompare(b[1]))).toEqual([
      ['smhi:Q16496308', '1979-12-13'],
      ['smhi:Q16496308', '1980-12-05'],
      ['smhi:Q16496308', '2012-01-24'],
      ['smhi:Q1018507', '1979-12-02'],
      ['smhi:Q1018507', '1980-11-11'],
      ['smhi:Q1018507', '2011-12-09'],
    ]);
    expect(r.iceOn.every((o) => o.source === 'SMHI freeze-up')).toBe(true);
    expect(r.skipped.filter((s) => s.reason.startsWith('second freeze-up date'))).toHaveLength(1);
    expect(lakeSeasons(r)).toBe(6);
  });

  test('a custom window and station filters', async () => {
    const { raw } = await load();
    const r = smhiRecords(raw, { window: { firstSeason: 1980, lastSeason: 1980 }, keepFreezeUpStation: (id) => id === 70031 });
    expect(r.thickness.every((t) => seasonStart(t.date) === 1980)).toBe(true);
    expect(r.thickness).toHaveLength(18);
    expect(r.iceOn.map((o) => o.iceOn)).toEqual(['1980-12-05']);
  });

  test('stations on the same lake share one lake id; a station on part of a lake is left out by default', async () => {
    const { raw } = await load();
    const bay = { qid: 'Q1018507', name: 'Bygdeträsket', areaKm2: 29.23, gapKm: 1, part: 'norra viken' };
    raw.lakes.set(70031, bay);
    const r = smhiRecords(raw);
    expect(r.thickness.every((t) => t.lake.id === 'smhi:Q1018507')).toBe(true);
    expect(r.thickness).toHaveLength(34);
    expect(r.skipped.some((s) => s.reason.includes('70031') && s.reason.includes('on part of Bygdeträsket'))).toBe(true);
    const all = smhiRecords(raw, { keepPartStations: true });
    expect(all.thickness).toHaveLength(46);
    expect(new Set(all.thickness.map((t) => t.lake.id))).toEqual(new Set(['smhi:Q1018507']));
    const at = all.thickness.find((t) => t.lake.center.lat === 57.2421)!.lake;
    expect(at.note).toContain('on part of the lake ("norra viken")');
  });

  test('a freeze-up station that was not looked up says so', async () => {
    const { raw } = await load();
    raw.lakes.delete(70031);
    const r = smhiRecords(raw);
    expect(r.skipped.some((s) => s.reason.includes('70031') && s.reason.includes('lake not looked up'))).toBe(true);
  });

  test('a station whose lake is not found is skipped with the reason', async () => {
    const { raw } = await load();
    raw.lakes.set(70031, null);
    const r = smhiRecords(raw);
    expect(r.thickness.every((t) => t.lake.id === 'smhi:Q1018507')).toBe(true);
    expect(r.skipped.some((s) => s.reason.includes('70031') && s.reason.includes('no Wikidata lake'))).toBe(true);
  });
});

describe('registration', () => {
  test('SMHI is listed with its own window and licence, outside the baseline download', async () => {
    const { EXTRA_SOURCES, FIRST_SEASON } = await import('../../../scripts/backtest/sources');
    expect(EXTRA_SOURCES.smhi.window.firstSeason).toBeLessThan(FIRST_SEASON);
    expect(EXTRA_SOURCES.smhi.licence).toContain('CC BY 4.0');
    expect(EXTRA_SOURCES.smhi.records).toBe(smhiRecords);
    expect(EXTRA_SOURCES.smhi.fetch).toBe(fetchSmhi);
  });
});
