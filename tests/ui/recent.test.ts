// "Lakes you opened", and a lake's range in words.
import { describe, expect, test } from 'vitest';
import { rowRange } from '../../src/app/ui/lakeRow';
import { addRecent, loadRecent, RECENT_KEY, RECENT_MAX, rememberLake, type RecentLake, type Store } from '../../src/app/ui/recent';
import { readRepo } from './css';

const lake = (name: string, lat = 45): RecentLake => ({ name, at: { lat, lon: -90 }, date: '2026-12-22', verdict: 'not-yet', low: 2, high: 12 });

function store(init?: string): Store & { value: string | null } {
  return { value: init ?? null, getItem() { return this.value; }, setItem(_k, v) { this.value = v; } };
}

describe('recent lakes', () => {
  test('newest first, at most five, one entry a lake', () => {
    let list: RecentLake[] = [];
    for (const n of ['A', 'B', 'C', 'D', 'E', 'F', 'C']) list = addRecent(list, lake(n));
    expect(list.map((l) => l.name)).toEqual(['C', 'F', 'E', 'D', 'B']);
    expect(list).toHaveLength(RECENT_MAX);
  });

  test('two lakes with one name in different places stay apart', () => {
    expect(addRecent([lake('Long Lake', 45)], lake('Long Lake', 47))).toHaveLength(2);
  });

  test('a lake opened again keeps the place it had', () => {
    const first = addRecent([], { ...lake('Bass Lake'), place: 'Cass, Minnesota' });
    expect(addRecent(first, lake('Bass Lake'))).toEqual([{ ...lake('Bass Lake'), place: 'Cass, Minnesota' }]);
    expect(loadRecent(store(JSON.stringify([{ ...lake('A'), place: 3 }])))).toEqual([]);
  });

  test('stored and read back; damaged or missing storage gives an empty list and never throws', () => {
    const s = store();
    rememberLake(lake('A'), s);
    expect(loadRecent(s)).toEqual([lake('A')]);
    for (const bad of ['', '{', '{}', '[1,null,{"name":"x"}]', '[{"name":"x","at":{"lat":"1","lon":2}}]']) expect(loadRecent(store(bad))).toEqual([]);
    const blocked: Store = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    expect(loadRecent(blocked)).toEqual([]);
    expect(() => rememberLake(lake('A'), blocked)).not.toThrow();
    expect(loadRecent(null)).toEqual([]);
    expect(RECENT_KEY).toBe('nilas.recent');
  });

  test('the stored place is the one in the share link, not where the person stands', () => {
    // route.at is the lake centre unless the point was picked on the water; see lakeView.ts load().
    const src = readRepo('src/app/ui/lakeView.ts');
    expect(src).toContain('at: route.at');
    expect(src).toContain('at: exact ? at : result.lake.center');
    expect(src).toContain("if (route.kind === 'lake')");
  });
});

describe('rows', () => {
  test('the range in words', () => {
    expect(rowRange({ verdict: 'not-yet', low: 0, high: 17 })).toBe('0 to 7 inches');
    expect(rowRange({ verdict: 'open-water', low: null, high: null })).toBe('No ice');
    expect(rowRange({ verdict: 'not-yet', low: null, high: null })).toBe('');
  });
});
