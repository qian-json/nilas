import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { downloader } from '../../scripts/backtest/sources/http';
import {
  FMI_STATIONS_URL,
  SMHI_TEMP_STATIONS_URL,
  distanceKm,
  fToC,
  fmiDailyUrl,
  nearest,
  parseCf6,
  parseFmiDaily,
  parseFmiStations,
  parseSmhiDaily,
  parseSmhiTempStations,
  smhiDailyUrl,
} from '../../scripts/live-check/stations';

// The replies saved on 22 Dec 2026 by never-froze-report.ts, read with no network.
const dl = downloader({ dir: fileURLToPath(new URL('../../scripts/live-check/data/raw/stations-2026-12-22/', import.meta.url)), offline: true });
const cf6 = (v: number) => `https://forecast.weather.gov/product.php?site=MKX&product=CF6&issuedby=MSN&format=txt&version=${v}&glossary=0`;

describe('FMI', () => {
  test('the station list gives fmisid, name and position; Utti is the nearest to Lappalanjärvi (SYKE 3978)', async () => {
    const list = parseFmiStations(await dl.text(FMI_STATIONS_URL));
    expect(list.length).toBe(181);
    const utti = list.find((s) => s.id === '101191')!;
    expect(utti).toMatchObject({ agency: 'FMI', name: 'Utti lentoasema' });
    expect(utti.lat).toBeCloseTo(60.898, 3);
    const n = nearest(list, { lat: 60.92972, lon: 26.74722 }, 2);
    expect(n.map((x) => x.station.id)).toEqual(['101191', '101194']);
    expect(n[0].km).toBeCloseTo(11.4, 1);
  });

  test('daily means by date; a station with no tday gives no rows', async () => {
    const utti = parseFmiDaily(await dl.text(fmiDailyUrl('101191', '2026-09-01', '2026-12-22')));
    expect(utti.length).toBe(112);
    expect(utti.find((d) => d.date === '2026-12-20')?.meanC).toBe(1.3);
    expect(utti.find((d) => d.date === '2026-12-21')?.meanC).toBe(2);
    expect(utti[0].date).toBe('2026-09-01');
    expect(parseFmiDaily(await dl.text(fmiDailyUrl('101068', '2026-09-01', '2026-12-22')))).toEqual([]);
  });

  test('a NaN value is left out', () => {
    const xml =
      '<BsWfs:BsWfsElement><BsWfs:Time>2026-12-01T00:00:00Z</BsWfs:Time><BsWfs:ParameterName>tday</BsWfs:ParameterName><BsWfs:ParameterValue>NaN</BsWfs:ParameterValue></BsWfs:BsWfsElement>' +
      '<BsWfs:BsWfsElement><BsWfs:Time>2026-12-02T00:00:00Z</BsWfs:Time><BsWfs:ParameterName>tday</BsWfs:ParameterName><BsWfs:ParameterValue>-4.5</BsWfs:ParameterValue></BsWfs:BsWfsElement>';
    expect(parseFmiDaily(xml)).toEqual([{ date: '2026-12-02', meanC: -4.5 }]);
  });
});

describe('SMHI', () => {
  test('active stations with height; Örebro airport is the nearest to Hjälmaren Hemfjärden (70120)', async () => {
    const list = parseSmhiTempStations(await dl.json(SMHI_TEMP_STATIONS_URL));
    expect(list.every((s) => s.agency === 'SMHI')).toBe(true);
    const n = nearest(list, { lat: 59.2803, lon: 15.3356 }, 1)[0];
    expect(n.station).toMatchObject({ id: '95130', name: 'Örebro Flygplats', elevationM: 53 });
    expect(n.km).toBeCloseTo(17.5, 1);
    expect(() => parseSmhiTempStations({})).toThrow(/station/);
  });

  test('daily means from the representative-day column', async () => {
    const hag = parseSmhiDaily(await dl.text(smhiDailyUrl('74180'), { accept: 'text/csv' }));
    expect(hag.find((d) => d.date === '2026-12-21')?.meanC).toBe(2.9);
    expect(hag.find((d) => d.date === '2026-12-19')?.meanC).toBe(4.2);
    expect(hag.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))).toBe(true);
    expect(parseSmhiDaily('Datum;x\n2026-12-01 00:00:01;2026-12-02 00:00:00;2026-12-01;;G\n')).toEqual([]);
  });
});

describe('NWS CF6', () => {
  test('November and December 2026 for Madison: AVG in °F to °C, month and position from the header', async () => {
    const dec = parseCf6(await dl.text(cf6(1)));
    const nov = parseCf6(await dl.text(cf6(2)));
    expect(dec.station).toBe('MADISON WI');
    expect(dec.lat).toBeCloseTo(43 + 7 / 60, 4);
    expect(dec.lon).toBeCloseTo(-(89 + 20 / 60), 4);
    expect(dec.days.length).toBe(21);
    expect(nov.days.length).toBe(30);
    // 16 Dec: MAX 32, MIN 11, AVG 22 °F. 24 Nov: AVG 26 °F.
    expect(dec.days.find((d) => d.date === '2026-12-16')?.meanC).toBe(-5.6);
    expect(nov.days.find((d) => d.date === '2026-11-24')?.meanC).toBe(-3.3);
    expect(nov.days[0].date).toBe('2026-11-01');
  });

  test('°F to °C and a text with no header is refused', () => {
    expect(fToC(32)).toBe(0);
    expect(fToC(23)).toBe(-5);
    expect(() => parseCf6('no table here')).toThrow(/header/);
  });
});

test('great-circle distance', () => {
  expect(distanceKm({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })).toBeCloseTo(111.19, 1);
  expect(distanceKm({ lat: 60, lon: 25 }, { lat: 60, lon: 25 })).toBe(0);
});
