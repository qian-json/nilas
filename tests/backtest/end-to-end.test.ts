import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { csvAdapter } from '../../scripts/backtest/csv';
import { runBacktest } from '../../scripts/backtest/harness';
import { toMarkdown } from '../../scripts/backtest/report';
import type { BacktestResult } from '../../scripts/backtest/types';
import { openMeteoWeather } from '../../scripts/backtest/weather';
import type { FetchLike } from '../../src/core/weather';

// Real weather: Open-Meteo archive for Lake Mendota (43.1, -89.4), 2017-09-01..2018-02-28,
// captured 2026-12-21. Real ice-on: 2017-12-27, from the NSIDC G01377 record for Mendota.
// The thickness row is MADE UP, only to exercise the thickness path.
const ARCHIVE = new URL('./fixtures/mendota-2017-18-archive.json', import.meta.url);
const RECORDS = [
  'lake_id,lake_name,lat,lon,depth_class,area_km2,date,ice_cm,ice_on',
  'DMR1,Lake Mendota,43.1,-89.4,large,39.4,,,2017-12-27',
  'DMR1,Lake Mendota,43.1,-89.4,large,39.4,2018-01-20,25,', // made up
].join('\n');

let dir: string;
let result: BacktestResult;
let md: string;
const urls: string[] = [];

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'backtest-e2e-'));
  const body = await readFile(ARCHIVE, 'utf8');
  const fetch: FetchLike = async (url) => {
    urls.push(url);
    return new Response(body, { status: 200 });
  };
  const records = await csvAdapter({ text: RECORDS, name: 'mendota test rows' }).load();
  const weather = openMeteoWeather({ dir, fetch, gapMs: 0, now: () => Date.parse('2026-12-21T12:00:00Z') });
  result = await runBacktest(records, { weather, today: '2026-12-21' });
  md = toMarkdown(result, { generatedAt: '2026-12-21', sources: ['mendota test rows'] });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('one archive request covers the season', () => {
  expect(urls).toHaveLength(1);
  const u = new URL(urls[0]);
  expect(u.hostname).toBe('archive-api.open-meteo.com');
  expect(u.searchParams.get('start_date')).toBe('2017-09-01');
  expect(u.searchParams.get('end_date')).toBe('2018-02-25');
});

test('the real model runs on real weather and gets scored', () => {
  expect(result.failures).toEqual([]);
  expect(result.runs).toBe(1);
  const t = result.thickness[0];
  expect(t.band).not.toBeNull();
  expect(t.position).not.toBe('no-data');
  expect(['open-water', 'not-yet', 'maybe-drill']).toContain(t.verdict);
  const o = result.iceOn[0];
  expect(o.noData).toBe(false);
  expect(o.likely).not.toBeNull();
  // a cold December: the model should freeze Mendota within a month of the real date
  expect(Math.abs(o.errorDays!)).toBeLessThan(31);
});

test('the report has every section and never calls ice safe', () => {
  for (const h of ['## Thickness', '## Ice-on', 'false-safe rate', 'Largest ice-on misses', 'Lake Mendota (DMR1)', '2017-12-27']) {
    expect(md).toContain(h);
  }
  expect(md.replace(/false-safe/g, '')).not.toMatch(/\bsafe\b/i);
});
