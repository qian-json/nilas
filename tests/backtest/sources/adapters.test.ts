// Source adapters. The text snippets copy each source's real layout; the values are made up.
import { describe, expect, test } from 'vitest';
import { ecccDate, ecccHoles, ecccRecords } from '../../../scripts/backtest/sources/eccc';
import { liagIceOn, liagLakes, liagRecords, liagRegion } from '../../../scripts/backtest/sources/liag';
import { ACRE_KM2, dnrLakeRef, parseIceInYear, parseLakeFinder } from '../../../scripts/backtest/sources/mndnr';
import {
  ddmmss,
  freezeUpUrl,
  seasonOf,
  sitesUrl,
  sykeRecords,
  thicknessUrl,
  type SykeRaw,
} from '../../../scripts/backtest/sources/syke';
import { freezeOverDates, htmlRows } from '../../../scripts/backtest/sources/wisc';

describe('SYKE', () => {
  test('reads DDMMSS coordinates', () => {
    expect(ddmmss('624839')).toBeCloseTo(62.81083, 4);
    expect(ddmmss('245003')).toBeCloseTo(24.83417, 4);
    expect(ddmmss('62483')).toBeNull();
    expect(ddmmss('626139')).toBeNull(); // 61 minutes
    expect(ddmmss(null)).toBeNull();
  });

  test('season labels start in September', () => {
    expect(seasonOf('2017-12-27')).toBe('2017-18');
    expect(seasonOf('2018-03-01')).toBe('2017-18');
    expect(seasonOf('2018-09-01')).toBe('2018-19');
    expect(seasonOf('2099-08-31')).toBe('2098-99');
  });

  test('query URLs carry the filters, encoded', () => {
    const t = decodeURIComponent(thicknessUrl('2014-08-01', '2026-08-01'));
    expect(t).toContain("Lippu_Id eq 41 and Aika ge datetime'2014-08-01T00:00:00'");
    const f = decodeURIComponent(freezeUpUrl('2014-08-01', '2026-08-01'));
    expect(f).toContain('JaatJaanlahto?$filter=Lippu_id eq 29 and Arvo ge');
    expect(decodeURIComponent(sitesUrl([1, 2]))).toContain('Paikka_Id eq 1 or Paikka_Id eq 2');
    expect(thicknessUrl('2014-08-01', '2026-08-01')).not.toContain("'");
  });

  const raw: SykeRaw = {
    thickness: [
      { Paikka_Id: 444, Aika: '2017-11-20T00:00:00', Arvo: 0, Lippu_Id: 41 },
      { Paikka_Id: 444, Aika: '2017-12-10T00:00:00', Arvo: 12, Lippu_Id: 41 },
      { Paikka_Id: 444, Aika: '2017-12-12T00:00:00', Arvo: 13, Lippu_Id: 41 }, // 2 days later: thinned
      { Paikka_Id: 444, Aika: '2017-12-20T00:00:00', Arvo: 18, Lippu_Id: 41 },
      { Paikka_Id: 444, Aika: '2017-12-30T00:00:00', Arvo: 5, Lippu_Id: 113 }, // black ice, not total
      { Paikka_Id: 999, Aika: '2017-12-20T00:00:00', Arvo: 30, Lippu_Id: 41 }, // site not chosen
    ],
    freezeUp: [
      { Paikka_Id: 700, Arvo: '2017-11-29T00:00:00', Lippu_id: 29 },
      { Paikka_Id: 700, Arvo: '2017-11-25T00:00:00', Lippu_id: 29 }, // earlier in the same season wins
      { Paikka_Id: 700, Arvo: '2018-11-30T00:00:00', Lippu_id: 29 },
      { Paikka_Id: 700, Arvo: '2017-12-05T00:00:00', Lippu_id: 30 }, // other flag
      { Paikka_Id: 701, Arvo: '2017-11-10T00:00:00', Lippu_id: 29 }, // another lake
    ],
    sites: [
      { Paikka_Id: 444, Nimi: 'Pääjärvi, Karstula', KoordLat: '624839', KoordLong: '245003', Jarvi_Id: 1, JarviNro: '14.631.1.001', JarviNimi: 'Pääjärvi' },
      { Paikka_Id: 700, Nimi: 'Pääjärvi, havainto', KoordLat: '625000', KoordLong: '245500', Jarvi_Id: 1, JarviNro: '14.631.1.001 ', JarviNimi: 'Pääjärvi' },
      { Paikka_Id: 701, Nimi: 'Muu', KoordLat: '600000', KoordLong: '250000', Jarvi_Id: 2, JarviNro: '1.1', JarviNimi: 'Muu' },
    ],
    lakes: [{ Nro: '14.631.1.001', Nimi: 'Pääjärvi', Vesiala: 2950.12, SyvyysKeski: 3.81, KoordErLat: '62.86', KoordErLong: '24.79' }],
  };

  test('thickness: chosen site, total ice only, zero kept on request, thinned to 5 days', () => {
    const r = sykeRecords(raw, { siteIds: [444], keepZero: true, minGapDays: 5 });
    expect(r.thickness.map((t) => [t.date, t.iceCm])).toEqual([
      ['2017-11-20', 0],
      ['2017-12-10', 12],
      ['2017-12-20', 18],
    ]);
    const lake = r.thickness[0].lake;
    expect(lake.id).toBe('syke:444');
    expect(lake.areaKm2).toBeCloseTo(29.5, 1);
    expect(lake.depthClass).toBe('large');
    expect(lake.center.lat).toBeCloseTo(62.811, 3);
    expect(lake.region).toBe('Finland');
    expect(sykeRecords(raw, { siteIds: [444] }).thickness.map((t) => t.iceCm)).toEqual([12, 18]);
  });

  test('freeze-up: joined by lake number, the earliest of each season, scored at the thickness site', () => {
    const r = sykeRecords(raw, { siteIds: [444] });
    expect(r.iceOn.map((o) => [o.lake.id, o.iceOn]).sort()).toEqual([
      ['syke:444', '2017-11-25'],
      ['syke:444', '2018-11-30'],
    ]);
  });
});

describe('ECCC Lake Ice Database', () => {
  const text = [
    '"Environment and Climate Change Canada Lake Ice",,,,,,,,,,',
    'Data Flag,a: conversion,,,,,,,,,',
    'Site Name,Survey Type,Latitude,Longitude,Sample Date,Snow Depth,White Ice,Black Ice,Total Ice,Hydrostatic Water Level ,Data Flag',
    ',,decimal degrees,decimal degrees,dd/mm/yyyy,meter,meter,meter,meter,meter,',
    ',,,,,,,,," + above  ice  surface, -  below ice surface"',
    'Crystal Lake ,Multi Point,46.0020,-89.6130,8-Mar-16,0.35,0.37,0.17,0.54,0.095,',
    'Crystal Lake ,Multi Point,46.0022,-89.6134,8-Mar-16,0.30,0.30,0.10,0.40,,',
    'Crystal Lake ,Multi Point,46.0018,-89.6130,8-Mar-16,0.30,0.30,0.20,0.50,,',
    'Crystal Lake ,Multi Point,46.0018,-89.6130,9-Mar-16,0.30,,,,,',
    'Lake Hazen,Multi Point,81.79,-71.19,10-May-16,0.1,0,1.9,1.9,,',
    'Lower Dumbell Lake,Single Point,82.49,-62.58,"Februay 1, 2020",0.11,0,1.43,1.43,0.02,b',
  ].join('\n');

  test('dates in both layouts', () => {
    expect(ecccDate('5-Mar-10')).toBe('2010-03-05');
    expect(ecccDate('17-Feb-23')).toBe('2023-02-17');
    expect(ecccDate('Februay 1, 2020')).toBe('2020-02-01');
    expect(ecccDate('2020-02-01')).toBeNull();
  });

  test('holes: header block and unit lines skipped, metres to cm', () => {
    const { holes, skipped } = ecccHoles(text);
    expect(holes).toHaveLength(5);
    expect(holes[0]).toEqual({ site: 'Crystal Lake', date: '2016-03-08', lat: 46.002, lon: -89.613, totalCm: 54 });
    expect(skipped).toBe(1); // the hole with no total
  });

  test('one record per lake and day: the median hole; far-north sites left out', () => {
    const r = ecccRecords(text, { keepDate: () => true, maxLat: 70 });
    expect(r.thickness).toHaveLength(1);
    expect(r.thickness[0].iceCm).toBe(50);
    expect(r.thickness[0].lake.depthClass).toBe('small');
    expect(r.thickness[0].lake.region).toBe('Wisconsin');
    expect(r.thinnest.get(r.thickness[0])).toBe(40);
    expect(r.skipped.filter((s) => s.reason.includes('north of 70'))).toHaveLength(2);
    expect(ecccRecords(text, { keepDate: (d) => d < '2016-01-01' }).thickness).toHaveLength(0);
  });
});

describe('MN DNR', () => {
  test('ice_in_by_year results, bad rows dropped', () => {
    const body = {
      status: 'SUCCESS',
      results: [
        { id: '27013300', name: 'Minnetonka', lat: 44.93245, lon: -93.59897, ice_in_date: '2025-12-07', ice_in_median_since_1950: '2099-12-08' },
        { id: 'x', name: 'No date', lat: 45, lon: -93 },
        { id: 'y', name: 'Bad lat', lat: 'n/a', lon: -93, ice_in_date: '2025-12-07' },
      ],
    };
    expect(parseIceInYear(body)).toEqual([{ id: '27013300', name: 'Minnetonka', lat: 44.93245, lon: -93.59897, ice_in_date: '2025-12-07' }]);
    expect(parseIceInYear({ status: 'ERROR', message: 'Search returned no results' })).toEqual([]);
  });

  test('LakeFinder area in acres sets the size class', () => {
    const info = parseLakeFinder('27013300', { result: { areaAcres: 14004, meanDepthFeet: '23' } });
    expect(info).toEqual({ id: '27013300', areaAcres: 14004, meanDepthFeet: 23 });
    const ref = dnrLakeRef({ id: '27013300', name: 'Minnetonka', lat: 44.9, lon: -93.6 }, info);
    expect(ref.areaKm2).toBeCloseTo(14004 * ACRE_KM2, 2);
    expect(ref.depthClass).toBe('large');
    const guessed = dnrLakeRef({ id: '1', name: 'X', lat: 45, lon: -93 }, undefined);
    expect(guessed.areaKm2).toBe(2);
    expect(guessed.note).toContain('guessed');
  });
});

describe('Wisconsin SCO', () => {
  const html = `<table><tr><th>Winter</th><th>Freeze-Over Date</th><th>Thaw Date</th><th>Days</th></tr>
    <tr><td>2026-27</td><td>December 16</td><td></td><td></td></tr>
    <tr><td>2024-25</td><td>January 7</td><td>March 15</td><td>69</td></tr>
    <tr><td>2024-25</td><td>December 25</td><td>December 27</td><td></td></tr>
    <tr><td>2023-24</td><td>December 13, December 19, January 5</td><td>x</td><td>63</td></tr>
    <tr><td>2019-90</td><td>January 12</td><td>March 20</td><td>82</td></tr>
    <tr><td>2019-20</td><td>December 16</td><td>December 30</td><td></td></tr>
    <tr><td>2015-16</td><td>January 11</td><td>March 13</td><td>62</td></tr>
    <tr><td>1853-54</td><td>&#8211;</td><td>April 5</td><td></td></tr></table>`;

  test('cells are read as text', () => {
    expect(htmlRows(html)[0]).toEqual(['Winter', 'Freeze-Over Date', 'Thaw Date', 'Days']);
  });

  test('the earliest freeze of each winter, January in the second year, typo label repaired', () => {
    const f = Object.fromEntries(freezeOverDates(html).map((x) => [x.winter, x.date]));
    expect(f).toEqual({
      '2026-27': '2026-12-16',
      '2024-25': '2024-12-25',
      '2023-24': '2023-12-13',
      '2019-20': '2019-12-16',
      '2015-16': '2016-01-11',
    });
  });
});

describe('NSIDC LIAG', () => {
  const dates = [
    'lakecode,lakename,lakeorriver,season,iceon_year,iceon_month,iceon_day,iceoff_year,iceoff_month,iceoff_day,duration,latitude,longitude,country,froze,comments',
    'DMR1,LAKE MENDOTA,L,2017-18,2017,12,27,2018,3,31,94,43.1,-89.4,UNITED STATES,Y,',
    'R1,SOME RIVER,R,2017-18,2017,12,1,2018,3,1,90,45,-90,UNITED STATES,Y,',
    'X1,OPEN LAKE,L,2017-18,-999,-999,-999,-999,-999,-999,-999,45,-90,UNITED STATES,N,',
    'G1,GOUTA,L,2017-18,2017,11,20,2018,5,1,160,65.6,15.5,SWEDEN,Y,',
  ].join('\n');
  const lakes = ['lakecode,lakename,state,surface_area,mean_depth', 'DMR1,LAKE MENDOTA,WI,39.4,12.8', 'G1,GOUTA,-,-999,-999'].join('\n');

  test('lake rows that froze, with dates', () => {
    expect(liagIceOn(dates).map((r) => [r.lakecode, r.date])).toEqual([
      ['DMR1', '2017-12-27'],
      ['G1', '2017-11-20'],
    ]);
  });

  test('regions and areas', () => {
    expect(liagRegion('UNITED STATES', 'WI')).toBe('Wisconsin');
    expect(liagRegion('SWEDEN', '-')).toBe('Sweden');
    const recs = liagRecords(liagIceOn(dates), liagLakes(lakes));
    expect(recs[0].lake).toMatchObject({ id: 'liag:DMR1', name: 'Lake Mendota', region: 'Wisconsin', areaKm2: 39.4, depthClass: 'large' });
    expect(recs[1].lake.note).toContain('area missing');
  });
});
