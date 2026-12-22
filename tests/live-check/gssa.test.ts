import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { LakeRef } from '../../scripts/backtest/types';
import {
  CITY_UNSCORED,
  CITY_URL,
  GSSA_SOURCE,
  GSSA_TABLES,
  SHORE_M,
  gssaRows,
  uniqueReadings,
  withGssaRows,
  type GssaTable,
} from '../../scripts/live-check/gssa';
import { handObservations, type HandFile, type HandRow } from '../../scripts/live-check/observations';

const DATA = new URL('../../scripts/live-check/data/', import.meta.url);
const hand = JSON.parse(readFileSync(new URL('observed-2026-27.json', DATA), 'utf-8')) as HandFile;
const cityRows = hand.observations.filter((r) => r.sourceUrl === CITY_URL);
const lakes = new Map<string, LakeRef>(cityRows.map((r) => [r.lake!.id, r.lake!]));
const rows = gssaRows(GSSA_TABLES, lakes, '2026-12-22');
const find = (id: string, kind: string, date: string) => rows.find((r) => r.lake!.id === id && r.kind === kind && r.date === date);

describe('the association tables as typed in', () => {
  test('every reading has a date in the season and a reading in half inches', () => {
    for (const t of GSSA_TABLES)
      for (const r of t.readings) {
        expect(r.date >= '2026-11-01' && r.date <= t.published).toBe(true);
        expect(Number.isInteger(r.inches * 2)).toBe(true);
      }
  });

  test('the 6 Dec table gives the same readings as the city page, lake by lake', () => {
    const last = GSSA_TABLES[2];
    expect(cityRows).toHaveLength(11);
    for (const c of cityRows) {
      const ins = last.readings.filter((r) => r.lakeId === c.lake!.id).map((r) => r.inches);
      const mean = ins.reduce((a, b) => a + b, 0) / ins.length;
      expect(Math.abs(mean * 2.54 - c.iceCm!)).toBeLessThan(0.01);
    }
  });

  test('a site and day repeated in a later table must give the same reading', () => {
    const t = (inches: number): GssaTable => ({
      ...GSSA_TABLES[2],
      readings: [{ site: 'Rat Lake', lakeId: 'yk:rat', inches, distance: 'middle', date: '2026-11-22' }],
    });
    expect(uniqueReadings([t(6), t(6)])).toHaveLength(1);
    expect(() => uniqueReadings([t(6), t(7)])).toThrow(/Rat Lake on 2026-11-22/);
  });
});

describe('rows for the live check', () => {
  test('each lake is scored on the day it was measured, as the mean of its sites', () => {
    expect(find('yk:back-bay', 'thickness', '2026-11-29')?.iceCm).toBe(17.78);
    expect(find('yk:niven', 'thickness', '2026-11-22')?.iceCm).toBe(15.24);
    expect(find('yk:yellowknife-bay', 'thickness', '2026-11-22')?.iceCm).toBe(15.24);
    expect(find('yk:yellowknife-bay', 'thickness', '2026-11-29')?.iceCm).toBe(20.74);
    // 5.5 in at 100 m (30 Nov table) and 8 in at 300 m (both tables).
    expect(find('yk:kam', 'thickness', '2026-11-29')?.iceCm).toBe(17.15);
    expect(find('yk:kam', 'thickness', '2026-12-06')?.iceCm).toBe(19.05);
    expect(find('yk:grace', 'thickness', '2026-12-06')?.iceCm).toBe(26.67);
    expect(rows.some((r) => r.date === '2026-12-07')).toBe(false);
  });

  test(`a site under ${SHORE_M} m from shore is listed, not scored, and says why`, () => {
    const near = find('yk:jackfish', 'thickness', '2026-11-29')!;
    expect(near.iceCm).toBe(12.7);
    expect(near.unscored).toMatch(/under 100 m from shore/);
    expect(find('yk:jackfish', 'thickness', '2026-12-06')?.unscored).toBeUndefined();
    expect(find('yk:niven', 'thickness', '2026-11-08')?.unscored).toMatch(/under 100 m/);
  });

  test('"open water" beside a site makes an open row for that lake and day', () => {
    const open = rows.filter((r) => r.kind === 'open').map((r) => `${r.lake!.id} ${r.date}`);
    expect(open.sort()).toEqual([
      'yk:back-bay 2026-11-08',
      'yk:grace 2026-11-07',
      'yk:grace 2026-11-08',
      'yk:kam 2026-11-08',
      'yk:long 2026-11-08',
      'yk:yellowknife-bay 2026-11-08',
    ]);
  });

  test('every row names its table, the archived article and the half-inch step', () => {
    for (const r of rows) {
      expect(r.sourceName.startsWith(GSSA_SOURCE)).toBe(true);
      expect(r.sourceUrl).toMatch(/^https:\/\/cabinradio\.ca\//);
      expect(r.note).toMatch(/web\.archive\.org\/web\/\d{14}\//);
      if (r.kind === 'thickness') expect(r.note).toContain('half an inch (1.27 cm)');
    }
    expect(rows.some((r) => /Kasteel/.test(r.note ?? ''))).toBe(false);
  });

  test('a lake the check does not know stops the build', () => {
    expect(() => gssaRows(GSSA_TABLES, new Map(), '2026-12-22')).toThrow(/no lake yk:/);
  });
});

describe('the hand file', () => {
  test('holds exactly the rows gssaRows makes, and the city rows marked unscored', () => {
    const inFile = hand.observations.filter((r) => r.sourceName.startsWith(GSSA_SOURCE));
    expect(inFile).toEqual(rows);
    for (const c of cityRows) expect(c.unscored).toBe(CITY_UNSCORED);
  });

  test('putting the rows in twice changes nothing, and other sources are kept in order', () => {
    const once = withGssaRows(hand, rows);
    expect(withGssaRows(once, rows)).toEqual(once);
    const others = (f: { observations: HandRow[] }) => f.observations.filter((r) => r.sourceUrl !== CITY_URL && !r.sourceName.startsWith(GSSA_SOURCE));
    expect(others(once)).toEqual(others(hand));
  });

  test('the rows pass the hand-row checks', () => {
    const obs = handObservations(hand, { retrieved: '2026-12-22', windowFrom: '2026-11-01' });
    const ids = obs.map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(obs.filter((o) => o.sourceName.startsWith(GSSA_SOURCE) && !o.unscored)).toHaveLength(20);
  });
});
