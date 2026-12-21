import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { UsageError, adaptersFor, parseConfig, planFromArgs } from '../../scripts/backtest/cli';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'backtest-cli-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('planFromArgs', () => {
  test('--csv with lake flags and a fixed id', async () => {
    // made-up thickness file without id or coordinate columns
    await writeFile(join(dir, 'm.csv'), 'date,ice_cm\n2020-01-05,12\n2020-01-12,15\n');
    const plan = await planFromArgs(
      ['--', '--csv', 'm.csv', '--lake-id', 'L1', '--name', 'Made Up', '--lat', '45', '--lon', '-93', '--depth', 'small', '--out', 'r.md', '--offline'],
      dir,
    );
    expect(plan.offline).toBe(true);
    expect(plan.out).toBe(join(dir, 'r.md'));
    const [adapter] = adaptersFor(plan.config);
    const r = await adapter.load();
    expect(r.skipped).toEqual([]);
    expect(r.thickness.map((t) => [t.lake.id, t.lake.name, t.lake.depthClass, t.date, t.iceCm])).toEqual([
      ['L1', 'Made Up', 'small', '2020-01-05', 12],
      ['L1', 'Made Up', 'small', '2020-01-12', 15],
    ]);
  });

  test('a config file, paths relative to it', async () => {
    await writeFile(join(dir, 'm.csv'), 'station_id,station_name,date,ice_cm\nZZ,Made Up,1990-01-01,30\n');
    await writeFile(
      join(dir, 'c.json'),
      JSON.stringify({ sources: [{ path: 'm.csv', preset: 'eccc' }], lakes: { ZZ: { lat: 50, lon: -97, depthClass: 'large' } }, out: 'out.md' }),
    );
    const plan = await planFromArgs(['c.json', '--today', '2026-12-21'], dir);
    expect(plan.out).toBe(join(dir, 'out.md'));
    expect(plan.today).toBe('2026-12-21');
    const r = await adaptersFor(plan.config)[0].load();
    expect(r.thickness).toHaveLength(1);
    expect(r.thickness[0].lake.center).toEqual({ lat: 50, lon: -97 });
  });

  test.each([
    [[], 'nothing to run'],
    [['--csv', 'a.csv', '--preset', 'nope'], 'unknown preset'],
    [['--csv', 'a.csv', '--depth', 'deep'], 'unknown depth class'],
    [['--csv', 'a.csv', '--lat', 'north'], '--lat must be a number'],
    [['--csv', 'a.csv', '--today', 'tomorrow'], '--today'],
  ])('rejects %j', async (args, msg) => {
    await expect(planFromArgs(args, dir)).rejects.toThrow(msg);
    await expect(planFromArgs(args, dir)).rejects.toBeInstanceOf(UsageError);
  });
});

test('parseConfig checks its shape', () => {
  expect(() => parseConfig({}, dir)).toThrow(/sources/);
  expect(() => parseConfig({ sources: [{}] }, dir)).toThrow(/path/);
  expect(() => parseConfig({ sources: [{ path: 'a', preset: 'x' }] }, dir)).toThrow(/preset/);
});
