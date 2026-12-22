// A lake picked from search results: lakeAt fetches that exact object's
// outline by its OpenStreetMap id, instead of working out the lake from the
// search centre. Lake Monona is the case that failed: the centre is on the
// lake, but when Nominatim's reverse lookup answers with the Yahara River and
// Photon's 20 nearest water bodies leave the lake out, the point alone finds
// nothing, and Overpass was down.
//
// Fixtures captured with curl on 21 Dec 2026, at least 1.1 s apart:
//   photon-search-monona.json     Photon search "Lake Monona" (limit 15, lang en)
//   nominatim-search-monona.json  Nominatim search "Lake Monona" (jsonv2, addressdetails, limit 8)
//   nominatim-lookup-monona.json  Nominatim lookup of R1997948 (polygon_threshold 0.0005)
//   photon-reverse-monona.json    Photon reverse at 43.06780, -89.36420 (water, natural:water, natural:bay)
// nominatim-reverse-land.json (Yahara River) is the reverse answer that misses.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { retryPolicy } from '../../src/core/lake/retry';
import photonSearch from './fixtures/photon-search-monona.json';
import nominatimSearch from './fixtures/nominatim-search-monona.json';
import lookupMonona from './fixtures/nominatim-lookup-monona.json';
import photonReverse from './fixtures/photon-reverse-monona.json';
import reverseRiver from './fixtures/nominatim-reverse-land.json';
import reverseMendota from './fixtures/nominatim-reverse-mendota.json';
import { OtherWaterError, clearLakeCache, lakeAt, savedLakes, searchPlaces } from '../../src/core/lake';
import { nominatimGate } from '../../src/core/lake/http';
import { lookupUrl, parseOsmRef, waterFromLookup, waterFromReverse } from '../../src/core/lake/nominatim';

/** Photon's centre for Lake Monona, as the search result gives it. */
const MONONA = { lat: 43.067779, lon: -89.3642252 };
const MONONA_ID = 'osm:relation/1997948';
const APP_GAP_MS = nominatimGate.gapMs;

/** Photon reverse with Lake Monona left out, as when it is not among the 20 nearest. */
const photonMiss = {
  ...photonReverse,
  features: photonReverse.features.filter((f) => f.properties.osm_id !== 1997948),
};

type Answer = unknown | number;
interface Routes { reverse?: Answer; photon?: Answer; lookup?: Answer; overpass?: Answer; search?: Answer; elevation?: Answer }

function respond(a: Answer): Response {
  return typeof a === 'number' ? new Response('error', { status: a }) : new Response(JSON.stringify(a), { status: 200 });
}

function stubFetch(r: Routes) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('nominatim.openstreetmap.org/reverse')) return respond(r.reverse ?? 503);
    if (url.includes('nominatim.openstreetmap.org/lookup')) return respond(r.lookup ?? 503);
    if (url.includes('nominatim.openstreetmap.org/search')) return respond(r.search ?? 503);
    if (url.includes('photon.komoot.io/reverse')) return respond(r.photon ?? 503);
    if (url.includes('photon.komoot.io/api')) return respond(r.search ?? 503);
    // Open-Meteo's ground height: above sea level unless a test says otherwise.
    if (url.includes('api.open-meteo.com/v1/elevation')) return respond(r.elevation ?? { elevation: [200] });
    return respond(r.overpass ?? { elements: [] });
  });
  vi.stubGlobal('fetch', fn);
  return {
    calls,
    lookups: () => calls.filter((u) => u.includes('nominatim.openstreetmap.org/lookup')),
    reverses: () => calls.filter((u) => u.includes('nominatim.openstreetmap.org/reverse')),
    photon: () => calls.filter((u) => u.includes('photon.komoot.io')),
    overpass: () => calls.filter((u) => !u.includes('nominatim') && !u.includes('photon') && !u.includes('open-meteo')),
  };
}

// These tests are about the live lookup, and use points inside the saved demo
// lakes: turn off the saved outlines (tests/lake/saved.test.ts covers them).
savedLakes.use = false;

beforeEach(() => {
  // These tests read HTTP 503 as a service being down; retries have their own tests in retry.test.ts.
  retryPolicy.retries = 0;
  clearLakeCache();
  nominatimGate.reset();
  nominatimGate.gapMs = 0;
});
afterEach(() => {
  retryPolicy.retries = 2;
  vi.unstubAllGlobals();
  nominatimGate.gapMs = APP_GAP_MS;
});

describe('search results carry the OpenStreetMap id of water', () => {
  test('Photon: Lake Monona has its relation id; a township and a street have none', async () => {
    stubFetch({ search: photonSearch });
    const places = await searchPlaces('Lake Monona');
    expect(places[0]).toMatchObject({ label: 'Lake Monona, Madison, Wisconsin', kind: 'lake', osmId: MONONA_ID });
    expect(places[0].center.lat).toBeCloseTo(MONONA.lat, 5);
    expect(places[0].center.lon).toBeCloseTo(MONONA.lon, 5);
    const township = places.find((p) => p.label.startsWith('Lake Township'));
    expect(township).toBeDefined();
    expect(township?.osmId).toBeUndefined();
    // Every water result in the fixture is a way or relation, so every one has an id.
    for (const p of places.filter((x) => x.kind === 'lake')) expect(p.osmId).toMatch(/^osm:(way|relation)\/\d+$/);
  });

  test('Nominatim search gives the same id', async () => {
    // Photon down, so the search falls back to Nominatim.
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) =>
      String(input).includes('photon') ? respond(503) : respond(nominatimSearch)));
    const [first] = await searchPlaces('Lake Monona');
    expect(first).toMatchObject({ kind: 'lake', osmId: MONONA_ID });
  });

  test('a lake mapped only as a point has no id', async () => {
    stubFetch({
      search: {
        features: [{
          geometry: { coordinates: [-90, 45] },
          properties: { name: 'Dot Lake', osm_type: 'N', osm_id: 7, osm_key: 'natural', osm_value: 'water' },
        }],
      },
    });
    const [first] = await searchPlaces('Dot Lake');
    expect(first.kind).toBe('water');
    expect(first.osmId).toBeUndefined();
  });
});

describe('parseOsmRef', () => {
  test('reads a Lake id, a bare type/id, and the Nominatim form', () => {
    expect(parseOsmRef(MONONA_ID)).toEqual({ osmType: 'R', osmId: 1997948 });
    expect(parseOsmRef('relation/1997948')).toEqual({ osmType: 'R', osmId: 1997948 });
    expect(parseOsmRef('osm:way/57947531')).toEqual({ osmType: 'W', osmId: 57947531 });
    expect(parseOsmRef('R1997948')).toEqual({ osmType: 'R', osmId: 1997948 });
    expect(lookupUrl(parseOsmRef(MONONA_ID)!)).toContain('osm_ids=R1997948');
  });

  test('rejects nodes, empty and malformed ids', () => {
    for (const s of [undefined, null, '', 'osm:node/5', 'N5', 'osm:relation/', 'osm:relation/abc', 'place:43,-89', 'osm:way/0']) {
      expect(parseOsmRef(s)).toBeNull();
    }
  });
});

describe('waterFromLookup', () => {
  const monona = lookupMonona[0];

  test('the search centre is inside the outline and gives Lake Monona', () => {
    const hit = waterFromLookup(monona, MONONA);
    expect(hit?.bay).toBe(false);
    expect(hit?.lake.id).toBe(MONONA_ID);
    expect(hit?.lake.name).toBe('Lake Monona');
    // Published surface area: 3,274 acres, about 13.2 km².
    expect(hit?.lake.areaKm2).toBeGreaterThan(12);
    expect(hit?.lake.areaKm2).toBeLessThan(15);
    expect(hit?.lake.depthClass).toBe('large');
    expect(hit?.lake.ring.length).toBeGreaterThan(20);
  });

  test('a point on an island still gives the lake that was picked', () => {
    const rings = monona.geojson.coordinates as number[][][];
    const island = rings.slice(1).sort((a, b) => b.length - a.length)[0];
    const mid = {
      lat: island.reduce((s, q) => s + q[1], 0) / island.length,
      lon: island.reduce((s, q) => s + q[0], 0) / island.length,
    };
    // By point alone the island is not the lake.
    expect(waterFromReverse(monona, mid)).toBeNull();
    expect(waterFromLookup(monona, mid)?.lake.id).toBe(MONONA_ID);
  });

  test('a point just off the shore counts; a point in another town does not', () => {
    // About 300 m south of the outline's southern edge.
    expect(waterFromLookup(monona, { lat: 43.0424, lon: -89.36 })?.lake.id).toBe(MONONA_ID);
    // A point on Lake Mendota, outside Monona's bounding box.
    expect(waterFromLookup(monona, { lat: 43.105, lon: -89.42 })).toBeNull();
  });

  test('a river is not still water', () => {
    expect(waterFromLookup(reverseRiver, MONONA)).toBeNull();
  });
});

describe('lakeAt with a picked lake', () => {
  test('the failing case: reverse gives a river, Photon leaves the lake out, Overpass is down', async () => {
    // The Yahara River flows through Lake Monona; its line is 192 m from the
    // search centre. With the lake missed and Overpass down, the point alone
    // reads as the river, marked not sure (the UI then says to search by name).
    const f = stubFetch({ reverse: reverseRiver, photon: photonMiss, lookup: [], overpass: 504 });
    const e = await lakeAt(MONONA).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(OtherWaterError);
    expect((e as OtherWaterError).water).toMatchObject({ name: 'Yahara River', evidence: 'line', sure: false });
    expect(f.reverses()).toHaveLength(1);
    expect(f.overpass().length).toBeGreaterThan(0);
  });

  test('with the search result id, one Nominatim lookup finds Lake Monona', async () => {
    const f = stubFetch({ reverse: reverseRiver, photon: photonMiss, lookup: lookupMonona, overpass: 504 });
    const lake = await lakeAt(MONONA, undefined, { osmId: MONONA_ID });
    expect(lake?.id).toBe(MONONA_ID);
    expect(lake?.name).toBe('Lake Monona');
    expect(f.lookups()).toHaveLength(1);
    expect(new URL(f.lookups()[0]).searchParams.get('osm_ids')).toBe('R1997948');
    expect(f.reverses()).toHaveLength(0);
    expect(f.photon()).toHaveLength(0);
    expect(f.overpass()).toHaveLength(0);
  });

  test('the answer is cached for the same id and point', async () => {
    const f = stubFetch({ lookup: lookupMonona });
    await lakeAt(MONONA, undefined, { osmId: MONONA_ID });
    await lakeAt(MONONA, undefined, { osmId: MONONA_ID });
    expect(f.calls).toHaveLength(1);
  });

  test('a cached answer for the bare point does not hide the picked lake', async () => {
    const f = stubFetch({ reverse: reverseRiver, photon: photonMiss, lookup: [], overpass: { elements: [] } });
    await expect(lakeAt(MONONA)).rejects.toBeInstanceOf(OtherWaterError);
    f.calls.length = 0;
    vi.unstubAllGlobals();
    stubFetch({ lookup: lookupMonona });
    expect((await lakeAt(MONONA, undefined, { osmId: MONONA_ID }))?.name).toBe('Lake Monona');
  });

  test('if the id is not still water, the point decides', async () => {
    const f = stubFetch({ lookup: [reverseRiver], reverse: reverseMendota });
    const lake = await lakeAt({ lat: 43.105, lon: -89.42 }, undefined, { osmId: 'osm:relation/3869811' });
    expect(lake?.name).toBe('Lake Mendota');
    expect(f.lookups()).toHaveLength(1);
    expect(f.reverses()).toHaveLength(1);
  });

  test('if the lookup fails, the point decides', async () => {
    const f = stubFetch({ lookup: 503, reverse: reverseMendota });
    const lake = await lakeAt({ lat: 43.105, lon: -89.42 }, undefined, { osmId: 'osm:relation/3361036' });
    expect(lake?.name).toBe('Lake Mendota');
    expect(f.reverses()).toHaveLength(1);
  });

  test('a malformed id is ignored', async () => {
    const f = stubFetch({ reverse: reverseMendota });
    expect((await lakeAt({ lat: 43.105, lon: -89.42 }, undefined, { osmId: 'nonsense' }))?.name).toBe('Lake Mendota');
    expect(f.lookups()).toHaveLength(0);
  });

  test('the old two-argument call still works', async () => {
    stubFetch({ reverse: reverseMendota });
    expect((await lakeAt({ lat: 43.105, lon: -89.42 }))?.name).toBe('Lake Mendota');
  });

  test('the picked lookup waits its turn at the Nominatim gate', async () => {
    nominatimGate.gapMs = 60;
    const times: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes('nominatim')) times.push(Date.now());
      if (url.includes('/lookup')) return respond(503);
      return respond(reverseMendota);
    }));
    await lakeAt({ lat: 43.105, lon: -89.42 }, undefined, { osmId: MONONA_ID });
    expect(times).toHaveLength(2);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(55);
  });
});

describe('a miss is not cached after a failure', () => {
  test('services down then back: the retry asks again and finds the lake', async () => {
    const down = stubFetch({ reverse: 503, photon: 503, overpass: { elements: [] } });
    expect(await lakeAt(MONONA)).toBeNull();
    expect(down.reverses()).toHaveLength(1);
    vi.unstubAllGlobals();
    const up = stubFetch({ reverse: lookupMonona[0] });
    expect((await lakeAt(MONONA))?.name).toBe('Lake Monona');
    expect(up.reverses()).toHaveLength(1);
  });

  test('a miss where every service answered is cached', async () => {
    // The State Capitol, on land about 2 km from the Yahara River line.
    const capitol = { lat: 43.0747, lon: -89.3841 };
    const f = stubFetch({ reverse: reverseRiver, photon: photonMiss, lookup: [], overpass: { elements: [] } });
    expect(await lakeAt(capitol)).toBeNull();
    const n = f.calls.length;
    expect(await lakeAt(capitol)).toBeNull();
    expect(f.calls).toHaveLength(n);
  });
});
