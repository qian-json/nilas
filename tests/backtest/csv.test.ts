import { describe, expect, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { csvAdapter, normalizeDate, parseCsv, rowsToRecords } from '../../scripts/backtest/csv';

const MADE_UP = fileURLToPath(new URL('./fixtures/made-up-records.csv', import.meta.url));

describe('parseCsv', () => {
  test('quotes, doubled quotes, CRLF, BOM, comments and blank lines', () => {
    const text = '\uFEFFa,b,c\r\n# note\r\n1,"x, y","say ""hi"""\r\n\r\n2,,last\r\n';
    const t = parseCsv(text);
    expect(t.header).toEqual(['a', 'b', 'c']);
    expect(t.rows).toEqual([
      { line: 3, row: { a: '1', b: 'x, y', c: 'say "hi"' } },
      { line: 5, row: { a: '2', b: '', c: 'last' } },
    ]);
  });

  test('a quoted newline stays in the cell and line numbers keep counting', () => {
    const t = parseCsv('a,b\n"one\ntwo",3\n4,5');
    expect(t.rows[0]).toEqual({ line: 2, row: { a: 'one\ntwo', b: '3' } });
    expect(t.rows[1]).toEqual({ line: 4, row: { a: '4', b: '5' } });
  });

  test('short rows get empty cells', () => {
    expect(parseCsv('a,b,c\n1').rows[0].row).toEqual({ a: '1', b: '', c: '' });
  });

  test('empty text', () => {
    expect(parseCsv('')).toEqual({ header: [], rows: [] });
  });
});

describe('normalizeDate', () => {
  test.each([
    ['2020-01-05', '2020-01-05'],
    ['2020/1/5', '2020-01-05'],
    ['2020-01-05 12:00', '2020-01-05'],
    ['2020-02-30', null],
    ['05/01/2020', null],
    [undefined, null],
  ])('%s', (input, want) => expect(normalizeDate(input)).toBe(want));
});

describe('plain preset on the made-up fixture', () => {
  test('thickness and ice-on rows, defaults and skips', async () => {
    const r = await csvAdapter({ path: MADE_UP, name: 'made-up' }).load();
    expect(r.thickness.map((t) => [t.lake.id, t.date, t.iceCm])).toEqual([
      ['pond-a', '2020-01-10', 12],
      ['pond-a', '2020-01-20', 20],
      ['lake-b', '2020-02-01', 35],
    ]);
    expect(r.iceOn.map((o) => [o.lake.id, o.iceOn])).toEqual([
      ['pond-a', '2019-11-20'],
      ['lake-b', '2020-12-15'],
    ]);
    const pond = r.thickness[0].lake;
    expect(pond).toEqual({ id: 'pond-a', name: 'Test Pond, North', center: { lat: 45, lon: -93 }, depthClass: 'pond', areaKm2: 0.04 });
    // no area given: a rough one from the depth class; upper-case class accepted
    expect(r.iceOn[1].lake.areaKm2).toBe(50);
    expect(r.iceOn[1].lake.depthClass).toBe('large');
    expect(r.thickness[0].source).toBe('made-up');
    expect(r.skipped).toEqual([
      { source: 'made-up', line: 8, reason: 'no depth class' },
      { source: 'made-up', line: 9, reason: 'thickness without a valid date' },
    ]);
  });
});

describe('presets', () => {
  // Made-up rows in the NSIDC G01377 layout.
  const LIAG = [
    'lakecode,lakename,lakeorriver,season,iceon_year,iceon_month,iceon_day,iceoff_year,iceoff_month,iceoff_day,duration,latitude,longitude,country,froze,comments',
    'XL1,MADE UP LAKE,L,2010-11,2010,12,5,2011,4,1,117,45.5,-90.5,NOWHERE,Y,',
    'XL1,MADE UP LAKE,L,2011-12,-999,-999,-999,2012,4,1,-999,45.5,-90.5,NOWHERE,Y,',
    'XR1,MADE UP RIVER,R,2010-11,2010,12,1,2011,3,1,90,45.0,-90.0,NOWHERE,Y,',
    'XL2,OPEN LAKE,L,2010-11,-999,-999,-999,-999,-999,-999,-999,40.0,-80.0,NOWHERE,N,',
  ].join('\n');

  test('liag: split date columns, rivers and open seasons skipped', () => {
    const r = rowsToRecords(parseCsv(LIAG), { preset: 'liag', name: 'liag', lakes: { XL1: { depthClass: 'small' } }, defaults: { depthClass: 'large' } });
    expect(r.thickness).toEqual([]);
    expect(r.iceOn).toHaveLength(1);
    expect(r.iceOn[0]).toMatchObject({ iceOn: '2010-12-05', lake: { id: 'XL1', name: 'MADE UP LAKE', depthClass: 'small', center: { lat: 45.5, lon: -90.5 } } });
    expect(r.skipped.map((s) => s.reason)).toEqual(['no thickness or ice-on value', 'river, not a lake', 'did not freeze that season']);
  });

  // Made-up rows in the ECCC thickness layout, which has no coordinates.
  const ECCC = 'station_id,station_name,date,ice_cm,snow_cm\nZZ1,MADE UP STN,1980-01-10,40.0,5.0\nZZ2,OTHER STN,1980-01-10,30.0,5.0\n';

  test('eccc: coordinates come from the lakes table', () => {
    const r = rowsToRecords(parseCsv(ECCC), { preset: 'eccc', lakes: { ZZ1: { lat: 50, lon: -97, depthClass: 'large', areaKm2: 1000, name: 'ignored' } } });
    expect(r.thickness).toEqual([
      { lake: { id: 'ZZ1', name: 'MADE UP STN', center: { lat: 50, lon: -97 }, depthClass: 'large', areaKm2: 1000 }, date: '1980-01-10', iceCm: 40, source: 'csv' },
    ]);
    expect(r.skipped).toEqual([{ source: 'csv', line: 3, reason: 'no usable coordinates' }]);
  });

  test('custom columns override the preset, functions allowed', () => {
    const text = 'site,when,h\nA,2001-01-02,0.25\n';
    const r = rowsToRecords(parseCsv(text), {
      columns: { lakeId: 'site', date: 'when', iceCm: (row) => String(Number(row.h) * 100) },
      defaults: { lat: 10, lon: 20, depthClass: 'pond' },
    });
    expect(r.thickness.map((t) => [t.lake.id, t.date, t.iceCm])).toEqual([['A', '2001-01-02', 25]]);
  });
});

test('csvAdapter needs text or a path', () => {
  expect(() => csvAdapter({})).toThrow();
});
