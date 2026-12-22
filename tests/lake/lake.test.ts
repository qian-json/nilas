import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { retryPolicy } from '../../src/core/lake/retry';
import { clearLakeCache, lakeAt, roughLake, savedLakes, searchPlaces } from '../../src/core/lake';
import { buildQuery, pickLake, type OverpassResponse } from '../../src/core/lake/overpass';
import { hedge, nominatimGate } from '../../src/core/lake/http';

// These tests cover the Overpass path, so the faster Nominatim lookup is switched off.
vi.mock('../../src/core/lake/nominatim', () => ({
  reverseWater: async () => { throw new Error('Nominatim off in these tests'); },
  reverseAnswer: async () => { throw new Error('Nominatim off in these tests'); },
  nearbyWater: async () => { throw new Error('Photon off in these tests'); },
  nearbyAnswer: async () => { throw new Error('Photon off in these tests'); },
  flowingFrom: () => null,
  waterClass: () => 'other',
  lakeFromReverse: () => null,
  waterFromReverse: () => null,
  waterCandidates: () => [],
  waterFromLookup: () => null,
  waterById: async () => { throw new Error('Nominatim off in these tests'); },
  parseOsmRef: () => null,
}));

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as T;

const MENDOTA = { lat: 43.107, lon: -89.42 };
const POND_2 = { lat: 43.03889, lon: -89.42456 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

/** A fetch that never answers until aborted. */
function hangingFetch(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  });
}

// These tests are about the live lookup, and use points inside the saved demo
// lakes: turn off the saved outlines (tests/lake/saved.test.ts covers them).
savedLakes.use = false;

beforeEach(() => {
  // These tests read HTTP 503 as a service being down; retries have their own tests in retry.test.ts.
  retryPolicy.retries = 0;
  clearLakeCache();
  // The 1.1 s Nominatim spacing has its own tests in bay.test.ts.
  nominatimGate.reset();
  nominatimGate.gapMs = 0;
});
afterEach(() => {
  retryPolicy.retries = 2;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('pickLake', () => {
  test('Lake Mendota: multipolygon with islands', () => {
    const lake = pickLake(fixture<OverpassResponse>('overpass-mendota.json'), MENDOTA)!;
    expect(lake.id).toBe('osm:relation/3361036');
    expect(lake.name).toBe('Lake Mendota');
    // Published surface area is about 39.6 km².
    expect(lake.areaKm2).toBeGreaterThan(36);
    expect(lake.areaKm2).toBeLessThan(42);
    expect(lake.depthClass).toBe('large');
    expect(lake.ring.length).toBeGreaterThan(100);
    expect(lake.center.lat).toBeGreaterThan(43.08);
    expect(lake.center.lat).toBeLessThan(43.15);
    expect(lake.center.lon).toBeGreaterThan(-89.48);
    expect(lake.center.lon).toBeLessThan(-89.37);
  });

  test('a small pond beats its neighbour', () => {
    const lake = pickLake(fixture<OverpassResponse>('overpass-pond.json'), POND_2)!;
    expect(lake.id).toBe('osm:way/157900482');
    expect(lake.name).toBe('Pond 2');
    expect(lake.areaKm2).toBeGreaterThan(0);
    expect(lake.areaKm2).toBeLessThan(0.1);
    expect(lake.depthClass).toBe('pond');
  });

  test('a point on land gives null', () => {
    expect(pickLake(fixture<OverpassResponse>('overpass-pond.json'), { lat: 43.05, lon: -89.41 })).toBeNull();
    expect(pickLake({ elements: [] }, MENDOTA)).toBeNull();
  });

  test('an island inside the lake is not the lake', () => {
    const res = fixture<OverpassResponse>('overpass-mendota.json');
    const rel = res.elements!.find((e) => e.members)!;
    const inner = rel.members!.find((m) => m.role === 'inner' && (m.geometry?.length ?? 0) > 4)!;
    const pts = inner.geometry!.filter((g) => g !== null);
    const mid = {
      lat: pts.reduce((s, p) => s + p.lat, 0) / pts.length,
      lon: pts.reduce((s, p) => s + p.lon, 0) / pts.length,
    };
    expect(pickLake(res, mid)).toBeNull();
  });

  test('an outline too big to download falls back to its bounds', () => {
    const lake = pickLake({
      elements: [{
        type: 'relation', id: 1, tags: { natural: 'water', name: 'Big Lake' },
        bounds: { minlat: 46, minlon: -92, maxlat: 49, maxlon: -84 },
      }],
    }, { lat: 47.5, lon: -88 })!;
    expect(lake.name).toBe('Big Lake');
    expect(lake.ring).toEqual([]);
    expect(lake.depthClass).toBe('large');
  });

  test('the query asks for water areas that hold the point, and still water nearby', () => {
    const q = buildQuery(MENDOTA);
    expect(q).toContain('is_in(43.107000,-89.420000)');
    expect(q).toContain('rel(pivot.a)[natural=water]');
    expect(q).toContain('rel(pivot.a)[waterway=riverbank]');
    // Nearby water must be still and not intermittent.
    expect(q).toMatch(/around:250,[^;]*\[water!~"\^\(river\|/);
    expect(q).toMatch(/around:250,[^;]*\[intermittent!=yes\]/);
  });
});

describe('lakeAt', () => {
  test('posts the query and returns the lake', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(fixture('overpass-pond.json')));
    vi.stubGlobal('fetch', fetchMock);
    const lake = await lakeAt(POND_2);
    expect(lake?.name).toBe('Pond 2');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('overpass-api.de');
    expect(init?.method).toBe('POST');
    expect(String(init?.body)).toContain('data=');
    // Cached on the second call.
    await lakeAt(POND_2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('falls back to the mirror when the main server errors', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('overpass-api.de') ? jsonResponse('busy', 504) : jsonResponse(fixture('overpass-mendota.json')));
    vi.stubGlobal('fetch', fetchMock);
    const lake = await lakeAt(MENDOTA);
    expect(lake?.name).toBe('Lake Mendota');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('treats an HTML error page as a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('overpass-api.de') ? jsonResponse('<html>runtime error</html>') : jsonResponse(fixture('overpass-pond.json'))));
    expect((await lakeAt(POND_2))?.name).toBe('Pond 2');
  });

  test('treats an Overpass timeout remark as a failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('overpass-api.de')
        ? jsonResponse({ elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 9 seconds.' })
        : jsonResponse(fixture('overpass-pond.json'))));
    expect((await lakeAt(POND_2))?.name).toBe('Pond 2');
  });

  test('hedges to the mirror when the main server is slow', async () => {
    const fetchMock = vi.fn((url: string, init?: RequestInit) =>
      url.includes('overpass-api.de') ? hangingFetch(url, init) : Promise.resolve(jsonResponse(fixture('overpass-pond.json'))));
    vi.stubGlobal('fetch', fetchMock);
    const lake = await lakeAt(POND_2, undefined, { hedgeMs: 10, timeoutMs: 5000 });
    expect(lake?.name).toBe('Pond 2');
    // The slow request was aborted.
    const slowInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(slowInit.signal?.aborted).toBe(true);
  });

  test('rejects when every server fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse('nope', 502)));
    await expect(lakeAt(MENDOTA)).rejects.toThrow(/HTTP 502/);
  });

  test('times out', async () => {
    vi.stubGlobal('fetch', vi.fn(hangingFetch));
    await expect(lakeAt(MENDOTA, undefined, { timeoutMs: 20, hedgeMs: 5 })).rejects.toThrow(/Timed out/);
  });

  test('abort rejects with AbortError and cancels the request', async () => {
    const fetchMock = vi.fn(hangingFetch);
    vi.stubGlobal('fetch', fetchMock);
    const ctl = new AbortController();
    const p = lakeAt(MENDOTA, ctl.signal);
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    // Any request that did start must be cancelled.
    for (const call of fetchMock.mock.calls) expect((call[1] as RequestInit).signal?.aborted).toBe(true);
  });

  test('an already aborted signal never fetches', async () => {
    const fetchMock = vi.fn(hangingFetch);
    vi.stubGlobal('fetch', fetchMock);
    const ctl = new AbortController();
    ctl.abort();
    await expect(lakeAt(MENDOTA, ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('hedge', () => {
  test('first success wins even if an earlier task is still running', async () => {
    const order: string[] = [];
    const v = await hedge([
      (s) => new Promise<string>((res) => { const t = setTimeout(() => res('slow'), 200); s.addEventListener('abort', () => { clearTimeout(t); order.push('slow aborted'); }); }),
      async () => 'fast',
    ], 5);
    expect(v).toBe('fast');
    expect(order).toEqual(['slow aborted']);
  });
});

describe('searchPlaces', () => {
  test('Photon: water first, streets dropped', async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse(fixture('photon-mendota.json')));
    vi.stubGlobal('fetch', fetchMock);
    const places = await searchPlaces('Lake Mendota');
    expect(String(fetchMock.mock.calls[0][0])).toContain('photon.komoot.io');
    expect(places[0].label).toBe('Lake Mendota, Town of Westport, Wisconsin');
    expect(places[0].kind).toBe('lake');
    expect(places[0].center.lat).toBeCloseTo(43.1146, 3);
    expect(places[0].center.lon).toBeCloseTo(-89.416, 3);
    expect(places.some((p) => p.label.includes('Drive'))).toBe(false);
    expect(places.length).toBeLessThanOrEqual(8);
    const waterIdx = places.map((p, i) => (['lake', 'pond', 'water', 'reservoir'].includes(p.kind) ? i : -1)).filter((i) => i >= 0);
    expect(waterIdx).toEqual(waterIdx.map((_, i) => i));
  });

  test('falls back to Nominatim with a limit when Photon fails', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('photon') ? jsonResponse('down', 503) : jsonResponse(fixture('nominatim-mendota.json')));
    vi.stubGlobal('fetch', fetchMock);
    const places = await searchPlaces('Lake Mendota');
    const nomUrl = new URL(String(fetchMock.mock.calls[1][0]));
    expect(nomUrl.host).toBe('nominatim.openstreetmap.org');
    expect(nomUrl.searchParams.get('limit')).toBe('8');
    expect(nomUrl.searchParams.get('format')).toBe('jsonv2');
    expect(places[0].label).toBe('Lake Mendota, Madison, Wisconsin');
    expect(places[0].kind).toBe('lake');
    expect(places[0].center.lat).toBeCloseTo(43.1146, 3);
  });

  test('falls back to Nominatim when Photon finds nothing', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('photon') ? jsonResponse({ features: [] }) : jsonResponse(fixture('nominatim-mendota.json')));
    vi.stubGlobal('fetch', fetchMock);
    expect((await searchPlaces('Lake Mendota')).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('water results carry a rough area, and roughLake uses it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(fixture('photon-mendota.json'))));
    const [first] = await searchPlaces('Lake Mendota');
    // Bounding box is about 79 km², half of that is close to the real 39.6.
    expect(first.approxAreaKm2).toBeGreaterThan(25);
    expect(first.approxAreaKm2).toBeLessThan(60);
    const lake = roughLake(first);
    expect(lake.name).toBe('Lake Mendota');
    expect(lake.ring).toEqual([]);
    expect(lake.depthClass).toBe('large');
    expect(roughLake({ label: 'Somewhere', center: { lat: 45, lon: -90 }, kind: 'town' }).depthClass).toBe('small');
  });

  test('Nominatim results carry a rough area too', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url.includes('photon') ? jsonResponse('down', 503) : jsonResponse(fixture('nominatim-mendota.json'))));
    const [first] = await searchPlaces('Lake Mendota');
    expect(first.approxAreaKm2).toBeGreaterThan(25);
    expect(first.approxAreaKm2).toBeLessThan(60);
  });

  test('blank or one-letter queries do nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await searchPlaces('  ')).toEqual([]);
    expect(await searchPlaces('a')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('abort stops the search without trying the fallback', async () => {
    const fetchMock = vi.fn(hangingFetch);
    vi.stubGlobal('fetch', fetchMock);
    const ctl = new AbortController();
    const p = searchPlaces('Lake Mendota', ctl.signal);
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('both services down rejects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse('down', 503)));
    await expect(searchPlaces('Lake Mendota')).rejects.toThrow(/HTTP 503/);
  });
});
