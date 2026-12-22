// The saved demo lakes (src/data): a point inside one gets its saved outline
// at once, with no request, so a demo lake opens on a hung or offline network.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LakeError, clearLakeCache, lakeAt, pointInRing, savedLakes } from '../../src/core/lake';
import { SAVED_LAKES, SNAPSHOT_SLUGS, savedCopyAt, savedLakeAt, savedSlugsNear, snapshotSlug } from '../../src/data';
import type { SnapshotFile } from '../../src/data';
import { DEMO_LAKES } from '../../src/app/ui/demo';

const file = (slug: string): SnapshotFile =>
  JSON.parse(readFileSync(new URL(`../../src/data/${slug}.json`, import.meta.url), 'utf8'));

/** Inside the saved Mendota outline, about 1.6 km from the demo point. */
const MENDOTA_OTHER = { lat: 43.12, lon: -89.43 };
/** Inside Mendota's bounding box but outside its outline (on land, south-east corner). */
const MENDOTA_BOX_LAND = { lat: 43.08, lon: -89.37 };
const MONONA_ID = 'osm:relation/3869811';

/** A fetch that never answers until aborted, and counts its calls. */
function hangingFetch() {
  const fn = vi.fn(
    (_url: string | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** A fetch that fails at once, as with no network, and counts its calls. */
function offlineFetch() {
  const fn = vi.fn(async () => {
    throw new TypeError('Failed to fetch');
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  clearLakeCache();
  savedLakes.use = true;
});
afterEach(() => {
  vi.unstubAllGlobals();
  savedLakes.use = true;
});

describe('SAVED_LAKES matches the saved files', () => {
  test('one row per saved file, with its id and the bounding box of its outline', () => {
    expect(Object.keys(SAVED_LAKES).sort()).toEqual([...SNAPSHOT_SLUGS].sort());
    for (const slug of SNAPSHOT_SLUGS) {
      const f = file(slug);
      const lats = f.lake.ring.map((q) => q[0]);
      const lons = f.lake.ring.map((q) => q[1]);
      expect(SAVED_LAKES[slug].id, slug).toBe(f.lake.id);
      expect(SAVED_LAKES[slug].bounds, slug).toEqual([
        Math.min(...lats),
        Math.min(...lons),
        Math.max(...lats),
        Math.max(...lons),
      ]);
    }
  });

  test('every demo point is inside its own saved outline, and the demo lake id is the saved id', () => {
    for (const d of DEMO_LAKES) {
      const slug = snapshotSlug(d.name);
      const f = file(slug);
      expect(f.lake.id, d.name).toBe(d.lakeId);
      expect(pointInRing(d.at, f.lake.ring.map(([lat, lon]) => ({ lat, lon }))), d.name).toBe(true);
      expect(savedSlugsNear(d.at)).toEqual([slug]);
    }
  });

  test('no saved lake is in Texas', () => {
    // Texas lies between 25.8 and 36.5 degrees north and 93.5 and 106.7 degrees west.
    for (const slug of SNAPSHOT_SLUGS) {
      const [s, w, n, e] = SAVED_LAKES[slug].bounds;
      const inTexas = n >= 25.8 && s <= 36.5 && e >= -106.7 && w <= -93.5;
      expect(inTexas, slug).toBe(false);
    }
  });
});

describe('savedCopyAt and savedLakeAt', () => {
  test('a point inside a saved outline finds that copy; a point in the box but on land does not', async () => {
    expect((await savedCopyAt(MENDOTA_OTHER))?.lake.id).toBe('osm:relation/3361036');
    expect(await savedCopyAt(MENDOTA_BOX_LAND)).toBeNull();
    expect(await savedCopyAt({ lat: 44.42, lon: -79.4 })).toBeNull();
    expect(await savedCopyAt({ lat: Number.NaN, lon: 0 })).toBeNull();
  });

  test('an id finds the saved lake with that id wherever the point is; any other id finds nothing', async () => {
    expect((await savedCopyAt({ lat: 0, lon: 0 }, 'osm:way/57947531'))?.name).toBe('Lake Bemidji');
    // A lake picked by name is that lake, even from a point inside a demo lake.
    expect(await savedCopyAt(DEMO_LAKES[0].at, MONONA_ID)).toBeNull();
  });

  test('savedLakeAt gives a fresh copy each time', async () => {
    const a = (await savedLakeAt(MENDOTA_OTHER))!;
    a.ring.length = 0;
    a.center.lat = 0;
    const b = (await savedLakeAt(MENDOTA_OTHER))!;
    expect(b.ring.length).toBeGreaterThan(100);
    expect(b.center.lat).toBeCloseTo(43.105, 2);
  });
});

describe('lakeAt with a network that never answers', () => {
  test('each demo point resolves to its saved lake in under 100 ms, with no request', async () => {
    const fetch = hangingFetch();
    for (const d of DEMO_LAKES) {
      const t0 = performance.now();
      const lake = await lakeAt(d.at);
      const ms = performance.now() - t0;
      expect(lake?.id, d.name).toBe(d.lakeId);
      expect(lake?.name, d.name).toBe(d.name);
      expect(lake!.ring.length, d.name).toBeGreaterThan(10);
      expect(ms, `${d.name} took ${ms.toFixed(1)} ms`).toBeLessThan(100);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  test('another point on a demo lake, and a search pick of a demo lake by id, also need no request', async () => {
    const fetch = hangingFetch();
    expect((await lakeAt(MENDOTA_OTHER))?.id).toBe('osm:relation/3361036');
    expect((await lakeAt({ lat: 47.5, lon: -94.85 }, undefined, { osmId: 'osm:way/57947531' }))?.name).toBe(
      'Lake Bemidji',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  test('an abort before the answer still aborts', async () => {
    hangingFetch();
    const ctl = new AbortController();
    ctl.abort();
    await expect(lakeAt(DEMO_LAKES[0].at, ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('points that are not on a saved lake ask the services', () => {
  test('in the box but on land', async () => {
    const fetch = offlineFetch();
    await expect(lakeAt(MENDOTA_BOX_LAND)).rejects.toBeInstanceOf(LakeError);
    expect(fetch).toHaveBeenCalled();
  });

  test('a lake picked by another id, from a point inside a demo lake', async () => {
    const fetch = offlineFetch();
    await expect(lakeAt(DEMO_LAKES[0].at, undefined, { osmId: MONONA_ID })).rejects.toBeInstanceOf(LakeError);
    expect(fetch).toHaveBeenCalled();
  });

  test('saved: false, and savedLakes.use = false, look the demo lake up live', async () => {
    const fetch = offlineFetch();
    await expect(lakeAt(DEMO_LAKES[0].at, undefined, { saved: false })).rejects.toMatchObject({ kind: 'offline' });
    const n = fetch.mock.calls.length;
    expect(n).toBeGreaterThan(0);
    clearLakeCache();
    savedLakes.use = false;
    await expect(lakeAt(DEMO_LAKES[0].at)).rejects.toMatchObject({ kind: 'offline' });
    expect(fetch.mock.calls.length).toBeGreaterThan(n);
  });
});

describe('scripts/snapshot.ts', () => {
  const text = readFileSync(new URL('../../scripts/snapshot.ts', import.meta.url), 'utf8');

  test("identifies itself as nilas-backtest, with no contact details (brief rule 7)", () => {
    expect(text).toMatch(/const USER_AGENT = 'nilas-backtest';/);
    expect(text).toMatch(/headers\.set\('User-Agent', USER_AGENT\)/);
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
  });

  test('looks the demo lakes up live, not from the saved outline it is replacing', () => {
    expect(text).toMatch(/lakeAt\(d\.at, undefined, \{ saved: false \}\)/);
  });
});
