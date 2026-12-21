import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { cacheFile, diskCachedFetch, openMeteoWeather } from '../../scripts/backtest/weather';
import type { FetchLike } from '../../src/core/weather';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'backtest-cache-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function counting(reply: (url: string) => Response): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const fn = (async (url: string) => {
    urls.push(url);
    return reply(url);
  }) as FetchLike & { urls: string[] };
  fn.urls = urls;
  return fn;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('diskCachedFetch', () => {
  test('a second request is answered from disk', async () => {
    const inner = counting(() => json({ ok: 1 }));
    const f = diskCachedFetch({ dir, fetch: inner, gapMs: 0 });
    expect(await (await f('https://x.test/a')).json()).toEqual({ ok: 1 });
    expect(await (await f('https://x.test/a')).json()).toEqual({ ok: 1 });
    expect(inner.urls).toEqual(['https://x.test/a']);
    expect(f.hits).toBe(1);
    expect(f.misses).toBe(1);
    expect(await readdir(dir)).toEqual([cacheFile(dir, 'https://x.test/a').slice(dir.length + 1)]);

    // a new instance on the same folder still hits
    const f2 = diskCachedFetch({ dir, fetch: inner, gapMs: 0, offline: true });
    expect(await (await f2('https://x.test/a')).json()).toEqual({ ok: 1 });
  });

  test('errors are passed through and not saved', async () => {
    const inner = counting(() => json({ error: true, reason: 'busy' }, 429));
    const f = diskCachedFetch({ dir, fetch: inner, gapMs: 0 });
    expect((await f('https://x.test/b')).status).toBe(429);
    expect((await f('https://x.test/b')).status).toBe(429);
    expect(inner.urls).toHaveLength(2);
    expect(await readdir(dir).catch(() => [])).toEqual([]);
  });

  test('offline mode refuses a cache miss', async () => {
    const inner = counting(() => json({}));
    const f = diskCachedFetch({ dir, fetch: inner, offline: true });
    await expect(f('https://x.test/c')).rejects.toThrow(/offline/);
    expect(inner.urls).toHaveLength(0);
  });
});

// Made-up Open-Meteo reply: three days.
const BODY = {
  daily: {
    time: ['2019-12-01', '2019-12-02', '2019-12-03'],
    temperature_2m_mean: [-5, -6, -7],
    temperature_2m_min: [-8, -9, -10],
    temperature_2m_max: [-2, -3, -4],
    snowfall_sum: [0, 1.4, 0],
    snow_depth_mean: [0, 0.02, 0.02],
  },
};

describe('openMeteoWeather', () => {
  test('uses the archive API and retries after a 429', async () => {
    let n = 0;
    const inner = counting(() => (n++ === 0 ? json({ error: true, reason: 'busy' }, 429) : json(BODY)));
    const w = openMeteoWeather({ dir, fetch: inner, gapMs: 0, retryWaitMs: 0, now: () => Date.parse('2026-12-21T12:00:00Z') });
    const days = await w.get({ lat: 45, lon: -93 }, '2019-12-01', '2019-12-03');
    expect(days.map((d) => [d.date, d.tMean, d.snowDepthCm, d.source])).toEqual([
      ['2019-12-01', -5, 0, 'archive'],
      ['2019-12-02', -6, 2, 'archive'],
      ['2019-12-03', -7, 2, 'archive'],
    ]);
    expect(inner.urls).toHaveLength(2);
    expect(new URL(inner.urls[0]).hostname).toBe('archive-api.open-meteo.com');
    expect(w.stats()).toEqual({ hits: 0, misses: 2 });
  });

  test('gives up after the allowed retries', async () => {
    const inner = counting(() => json({ error: true }, 429));
    const w = openMeteoWeather({ dir, fetch: inner, gapMs: 0, retries: 1, retryWaitMs: 0, now: () => Date.parse('2026-12-21T12:00:00Z') });
    await expect(w.get({ lat: 45, lon: -93 }, '2019-12-01', '2019-12-03')).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(inner.urls).toHaveLength(2);
  });
});
