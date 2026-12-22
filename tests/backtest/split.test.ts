import { describe, expect, test } from 'vitest';
import {
  chooseSeed,
  hashUnit,
  HELD_OUT_SHARE,
  isBalanced,
  lakesOf,
  recordsOn,
  sideOf,
  sourceOfLake,
  SPLIT_SEED,
  strataCounts,
  stratumOf,
} from '../../scripts/backtest/split';
import type { LakeRef, RecordSet } from '../../scripts/backtest/types';
import type { DepthClass } from '../../src/core/types';

// Made-up lake ids throughout.
const lake = (id: string, depthClass: DepthClass = 'small'): LakeRef => ({
  id,
  name: null,
  center: { lat: 60, lon: 25 },
  depthClass,
  areaKm2: depthClass === 'large' ? 50 : 2,
});
const many = (prefix: string, n: number, cls: DepthClass = 'small') => Array.from({ length: n }, (_, i) => lake(`${prefix}:${i}`, cls));

describe('lake split', () => {
  test('the seed is fixed and the rule depends on the id and seed only', () => {
    expect(SPLIT_SEED).toBe(279);
    expect(sideOf('syke:458')).toBe(sideOf('syke:458', SPLIT_SEED));
    expect(hashUnit('a:1', 1)).toBe(hashUnit('a:1', 1));
    expect(hashUnit('a:1', 1)).not.toBe(hashUnit('a:1', 2));
    expect(hashUnit('a:1', 1)).not.toBe(hashUnit('a:2', 1));
    for (const l of many('x', 50)) {
      const u = hashUnit(l.id, SPLIT_SEED);
      expect(u).toBeGreaterThanOrEqual(0);
      expect(u).toBeLessThan(1);
      expect(sideOf(l.id)).toBe(u < HELD_OUT_SHARE ? 'held-out' : 'tuning');
    }
  });

  test('about a third of many lakes are held out', () => {
    const ids = many('z', 3000);
    const held = ids.filter((l) => sideOf(l.id) === 'held-out').length;
    expect(held / ids.length).toBeGreaterThan(0.3);
    expect(held / ids.length).toBeLessThan(0.37);
  });

  test('adding lakes never moves a lake that was already placed', () => {
    const before = many('a', 20);
    const after = [...before, ...many('b', 20)];
    const sideBefore = new Map(before.map((l) => [l.id, sideOf(l.id)]));
    for (const l of after.slice(0, 20)) expect(sideOf(l.id)).toBe(sideBefore.get(l.id));
  });

  test('strata are source and size class; balance needs each stratum near a third', () => {
    expect(sourceOfLake('syke:458')).toBe('syke');
    expect(sourceOfLake('noprefix')).toBe('noprefix');
    expect(stratumOf(lake('mndnr:1', 'large'))).toBe('mndnr/large');
    const lakes = [...many('p', 6), ...many('q', 3, 'large'), ...many('r', 4)];
    const seed = chooseSeed(lakes)!;
    expect(seed).not.toBeNull();
    expect(isBalanced(lakes, seed)).toBe(true);
    for (const c of strataCounts(lakes, seed)) {
      expect(c.groups).toBe(c.lakes);
      expect(c.heldOut).toBeGreaterThanOrEqual(Math.floor(c.groups / 3));
      expect(c.heldOut).toBeLessThanOrEqual(Math.ceil(c.groups / 3));
    }
    // A seed below the chosen one fails the rule, so the choice is the smallest.
    for (let s = 1; s < seed; s++) expect(isBalanced(lakes, s)).toBe(false);
  });

  test('records follow their lake; each lake is counted once', () => {
    const a = lake('s:a');
    const b = lake('s:b');
    const records: RecordSet = {
      thickness: [
        { lake: a, date: '2020-01-01', iceCm: 10, source: 't' },
        { lake: a, date: '2020-02-01', iceCm: 20, source: 't' },
        { lake: b, date: '2020-01-01', iceCm: 5, source: 't' },
      ],
      iceOn: [{ lake: b, iceOn: '2019-12-01', source: 'o' }],
      skipped: [{ source: 't', line: 3, reason: 'bad date' }],
    };
    expect(lakesOf(records).map((l) => l.id)).toEqual(['s:a', 's:b']);
    // Find a seed that puts a and b on different sides, so both sides are exercised.
    let seed = 1;
    while (sideOf('s:a', seed) === sideOf('s:b', seed)) seed++;
    const held = recordsOn(records, 'held-out', seed);
    const tune = recordsOn(records, 'tuning', seed);
    expect(held.thickness.length + tune.thickness.length).toBe(3);
    expect(held.iceOn.length + tune.iceOn.length).toBe(1);
    for (const r of held.thickness) expect(sideOf(r.lake.id, seed)).toBe('held-out');
    for (const r of tune.iceOn) expect(sideOf(r.lake.id, seed)).toBe('tuning');
    expect(held.skipped).toEqual(records.skipped);
  });
});
