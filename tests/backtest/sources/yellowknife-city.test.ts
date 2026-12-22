// City of Yellowknife readings of 2024-25 and 2025-26, read from the tracked data file.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CITY_SITE_LAKE, parseCityCsv, YELLOWKNIFE_CITY_CSV } from '../../../scripts/backtest/sources/yellowknife-city';

const rows = parseCityCsv(readFileSync(YELLOWKNIFE_CITY_CSV, 'utf8'));

describe('Yellowknife city readings', () => {
  test('51 dated readings in two seasons, each from an archived snapshot', () => {
    expect(rows).toHaveLength(51);
    expect(new Set(rows.map((r) => r.date.slice(0, 4)))).toEqual(new Set(['2024', '2025']));
    for (const r of rows) expect(r.snapshot).toMatch(/^https:\/\/web\.archive\.org\/web\/\d{14}\/https:\/\/www\.yellowknife\.ca\//);
  });

  test('Frame Lake: 6.5 in at 250 m on 10 Nov 2024; 10 in (25 cm) at 100 m on 22 Nov 2025', () => {
    const frame = rows.filter((r) => r.lake === 'Frame Lake').map((r) => [r.site, r.date, r.iceIn, r.iceCm, r.cityCm, r.shoreM]);
    expect(frame).toEqual([
      ['Frame Lake (by City Hall)', '2024-11-10', 6.5, 16.5, null, 250],
      ['Frame Lake (by Co-op)', '2024-11-10', 6, 15.2, null, 75],
      ['Frame Lake (by City Hall)', '2025-11-22', 10, 25.4, 25, 100],
      ['Frame Lake (by Co-op)', '2025-11-22', 10, 25.4, 25, 100],
    ]);
  });

  test('"middle" and "centre of lake" have no distance; every site but the unnamed pond has a lake', () => {
    const fault = rows.filter((r) => r.site === 'Fault Lake');
    expect(fault.every((r) => r.middle && r.shoreM === null)).toBe(true);
    expect(rows.filter((r) => r.lake === null).map((r) => r.site)).toEqual(['Pond behind Kasteel Drive', 'Pond behind Kasteel Drive', 'Pond behind Kasteel Drive']);
    expect(Object.keys(CITY_SITE_LAKE)).toHaveLength(20);
  });

  test('a row without a thickness is an error', () => {
    expect(() => parseCityCsv('site,date,ice_in,ice_cm_city,distance_from_shore,note,snapshot\nX,2024-11-10,,,50,,u\n')).toThrow(/no thickness/);
  });
});
