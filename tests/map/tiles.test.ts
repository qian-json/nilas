import { describe, expect, test } from 'vitest';
import { TileCache, tileKey, type Loader } from '../../src/app/map/tiles';

interface Req { url: string; done: (img: string | null) => void; aborted: boolean; settled: boolean }

function setup(over: { maxItems?: number; maxInFlight?: number } = {}) {
  const reqs: Req[] = [];
  let now = 0;
  let ready = 0;
  const load: Loader<string> = (url, done) => {
    const r: Req = { url, done: (img) => { r.settled = true; done(img); }, aborted: false, settled: false };
    reqs.push(r);
    return () => { r.aborted = true; };
  };
  const cache = new TileCache<string>({
    url: (z, x, y) => tileKey(z, x, y), load, onReady: () => { ready++; },
    now: () => now, retryMs: 1000, ...over,
  });
  const open = () => reqs.filter((r) => !r.aborted && !r.settled);
  const finish = (url: string, ok = true) => reqs.find((r) => r.url === url && !r.aborted && !r.settled)!.done(ok ? `img:${url}` : null);
  return { cache, reqs, open, finish, tick: (ms: number) => { now += ms; }, ready: () => ready };
}

const t = (z: number, x: number, y: number) => ({ z, x, y });

describe('TileCache', () => {
  test('loads what is wanted, once', () => {
    const s = setup();
    s.cache.want([t(1, 0, 0), t(1, 1, 0), t(1, 0, 0)]);
    expect(s.reqs.map((r) => r.url)).toEqual(['1/0/0', '1/1/0']);
    s.cache.want([t(1, 0, 0), t(1, 1, 0)]);
    expect(s.reqs).toHaveLength(2);
    s.finish('1/0/0');
    expect(s.cache.get(1, 0, 0)).toBe('img:1/0/0');
    expect(s.ready()).toBe(1);
    s.cache.want([t(1, 0, 0)]);
    expect(s.reqs).toHaveLength(2);
  });

  test('caps requests in flight and keeps priority order', () => {
    const s = setup({ maxInFlight: 2 });
    s.cache.want([t(2, 0, 0), t(2, 1, 0), t(2, 2, 0), t(2, 3, 0)]);
    expect(s.open().map((r) => r.url)).toEqual(['2/0/0', '2/1/0']);
    expect(s.cache.pending).toBe(4);
    s.finish('2/0/0');
    expect(s.open().map((r) => r.url)).toEqual(['2/1/0', '2/2/0']);
  });

  test('cancels tiles that left the screen', () => {
    const s = setup();
    s.cache.want([t(3, 0, 0), t(3, 1, 0)]);
    s.cache.want([t(3, 1, 0), t(3, 2, 0)]);
    expect(s.reqs.find((r) => r.url === '3/0/0')!.aborted).toBe(true);
    expect(s.open().map((r) => r.url)).toEqual(['3/1/0', '3/2/0']);
    // A late answer for a cancelled tile is ignored.
    s.reqs[0].done('late');
    expect(s.cache.peek(3, 0, 0)).toBeUndefined();
  });

  test('evicts the least recently used', () => {
    const s = setup({ maxItems: 2 });
    for (const x of [0, 1]) { s.cache.want([t(4, x, 0)]); s.finish(`4/${x}/0`); }
    s.cache.get(4, 0, 0); // touch 0 so 1 is oldest
    s.cache.want([t(4, 2, 0)]); s.finish('4/2/0');
    expect(s.cache.size).toBe(2);
    expect(s.cache.peek(4, 1, 0)).toBeUndefined();
    expect(s.cache.peek(4, 0, 0)).toBeDefined();
  });

  test('waits before retrying a failed tile', () => {
    const s = setup();
    s.cache.want([t(5, 0, 0)]);
    s.finish('5/0/0', false);
    s.cache.want([t(5, 0, 0)]);
    expect(s.reqs).toHaveLength(1);
    s.tick(1500);
    s.cache.want([t(5, 0, 0)]);
    expect(s.reqs).toHaveLength(2);
  });

  test('handles a loader that answers at once', () => {
    let ready = 0;
    const cache = new TileCache<string>({
      url: tileKey, load: (url, done) => { done(url); return () => {}; }, onReady: () => { ready++; },
    });
    cache.want([t(1, 0, 0), t(1, 1, 0)]);
    expect(cache.size).toBe(2);
    expect(cache.pending).toBe(0);
    expect(ready).toBe(2);
  });

  test('dispose aborts everything', () => {
    const s = setup();
    s.cache.want([t(6, 0, 0), t(6, 1, 0)]);
    s.cache.dispose();
    expect(s.open()).toHaveLength(0);
    expect(s.cache.pending).toBe(0);
  });
});
