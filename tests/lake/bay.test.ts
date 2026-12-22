// Bays of big lakes (Yellowknife Bay on Great Slave Lake), and the
// 1 request per second limit on Nominatim.
//
// Fixtures captured with curl on 21 Dec 2026, at least 1.1 s apart:
//   nominatim-reverse-ykbay.json  Nominatim reverse at 62.43, -114.33 (layer=natural)
//   photon-reverse-ykbay.json     Photon reverse at 62.43, -114.33 (water, natural:water, natural:bay)
//   nominatim-lookup-ykbay.json   Nominatim lookup of R13105320 (Yellowknife Bay) and R1475883 (Kam Lake)
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { retryPolicy } from '../../src/core/lake/retry';
import reverseBay from './fixtures/nominatim-reverse-ykbay.json';
import photonBay from './fixtures/photon-reverse-ykbay.json';
import lookupBay from './fixtures/nominatim-lookup-ykbay.json';
import reverseLand from './fixtures/nominatim-reverse-land.json';
import photonMille from './fixtures/photon-reverse-millelacs.json';
import lookupMille from './fixtures/nominatim-lookup-millelacs.json';
import { clearLakeCache, lakeAt } from '../../src/core/lake';
import { Gate, nominatimGate } from '../../src/core/lake/http';
import {
  lakeFromReverse,
  lookupUrl,
  photonReverseUrl,
  waterCandidates,
  waterFromReverse,
} from '../../src/core/lake/nominatim';

const YK_BAY = { lat: 62.43, lon: -114.33 };
const YK_BAY_2 = { lat: 62.4, lon: -114.34 };
const MILLE = { lat: 46.24, lon: -93.65 };
/** The app's spacing, read before any test changes it. */
const APP_GAP_MS = nominatimGate.gapMs;

/** A made-up bay, a 0.1 degree square around the Mille Lacs point. */
const SQUARE_BAY = {
  osm_type: 'relation', osm_id: 1, name: 'Test Bay', category: 'natural', type: 'bay',
  geojson: { type: 'Polygon', coordinates: [[[-93.7, 46.2], [-93.6, 46.2], [-93.6, 46.3], [-93.7, 46.3], [-93.7, 46.2]]] },
};

type Answer = unknown | number;
interface Routes { reverse?: Answer; photon?: Answer; lookup?: Answer; overpass?: Answer; elevation?: Answer }

function respond(a: Answer): Response {
  return typeof a === 'number' ? new Response('error', { status: a }) : new Response(JSON.stringify(a), { status: 200 });
}

/** A fetch that answers by URL and records when each request left. */
function stubFetch(r: Routes) {
  const calls: { url: string; at: number }[] = [];
  const fn = vi.fn(async (input: string | URL) => {
    const url = String(input);
    calls.push({ url, at: Date.now() });
    if (url.includes('nominatim.openstreetmap.org/reverse')) return respond(r.reverse ?? 503);
    if (url.includes('nominatim.openstreetmap.org/lookup')) return respond(r.lookup ?? 503);
    if (url.includes('photon.komoot.io/reverse')) return respond(r.photon ?? 503);
    // Open-Meteo's ground height: above sea level unless a test says otherwise.
    if (url.includes('api.open-meteo.com/v1/elevation')) return respond(r.elevation ?? { elevation: [200] });
    return respond(r.overpass ?? { elements: [] });
  });
  vi.stubGlobal('fetch', fn);
  const nominatim = () => calls.filter((c) => c.url.includes('nominatim.openstreetmap.org'));
  const photon = () => calls.filter((c) => c.url.includes('photon.komoot.io'));
  const overpass = () => calls.filter((c) => !c.url.includes('nominatim') && !c.url.includes('photon') && !c.url.includes('open-meteo'));
  return { calls, nominatim, photon, overpass };
}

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

describe('a bay of a big lake', () => {
  test('Nominatim answers natural=bay at Yellowknife Bay', () => {
    expect(reverseBay).toMatchObject({ category: 'natural', type: 'bay', name: 'Yellowknife Bay' });
  });

  test('the bay outline holds both points and is used as the water body', () => {
    for (const p of [YK_BAY, YK_BAY_2]) {
      const hit = waterFromReverse(reverseBay, p);
      expect(hit?.bay).toBe(true);
      expect(hit?.lake.id).toBe('osm:relation/13105320');
      expect(hit?.lake.name).toBe('Yellowknife Bay');
      // The mapped bay is about 103 km².
      expect(hit?.lake.areaKm2).toBeGreaterThan(90);
      expect(hit?.lake.areaKm2).toBeLessThan(120);
      expect(hit?.lake.depthClass).toBe('large');
      expect(hit?.lake.ring.length).toBeGreaterThan(100);
    }
    expect(lakeFromReverse(reverseBay, YK_BAY)?.name).toBe('Yellowknife Bay');
  });

  test('a point on land outside the bay gives null', () => {
    // Frame Lake, in the town, is outside the bay outline.
    expect(waterFromReverse(reverseBay, { lat: 62.4574, lon: -114.3895 })).toBeNull();
  });

  test('a lake is not marked as a bay', () => {
    expect(waterFromReverse(lookupMille[0], MILLE)?.bay).toBe(false);
  });

  test('Photon is asked for bays as well as lakes', () => {
    const u = new URL(photonReverseUrl(YK_BAY));
    expect(u.searchParams.getAll('osm_tag')).toEqual(['water', 'natural:water', 'natural:bay']);
  });

  test('Photon lists Yellowknife Bay as the only candidate whose box holds the point', () => {
    expect(waterCandidates(photonBay, YK_BAY)).toEqual([
      expect.objectContaining({ osmType: 'R', osmId: 13105320, bay: true }),
    ]);
  });

  test('lakes come before bays, and flowing water comes last, whatever the box size', () => {
    const feature = (id: number, key: string, value: string, extent: number[]) =>
      ({ properties: { osm_type: 'R', osm_id: id, osm_key: key, osm_value: value, extent } });
    const cs = waterCandidates({
      features: [
        feature(1, 'natural', 'bay', [-1, 1, 1, -1]),
        feature(2, 'water', 'lake', [-5, 5, 5, -5]),
        feature(3, 'water', 'river', [-1, 1, 1, -1]),
      ],
    }, { lat: 0, lon: 0 });
    expect(cs.map((c) => c.osmId)).toEqual([2, 1, 3]);
    expect(cs[2].flowing).toBe(true);
  });

  test('the outline lookup asks for every candidate in one request', () => {
    const u = new URL(lookupUrl([
      { osmType: 'R', osmId: 13105320, boxKm2: 1, bay: true },
      { osmType: 'W', osmId: 5, boxKm2: 1, bay: false },
    ]));
    expect(u.searchParams.get('osm_ids')).toBe('R13105320,W5');
    expect(lookupBay.map((h) => h.osm_id)).toEqual([13105320, 1475883]);
  });
});

describe('lakeAt with bays', () => {
  test('tapping Yellowknife Bay gives the bay, with 1 Nominatim and 1 Photon request', async () => {
    const f = stubFetch({ reverse: reverseBay, photon: photonBay, lookup: lookupBay });
    const lake = await lakeAt(YK_BAY);
    expect(lake?.name).toBe('Yellowknife Bay');
    expect(lake?.depthClass).toBe('large');
    // The bay is the only Photon candidate and its outline is already known.
    expect(f.nominatim()).toHaveLength(1);
    expect(f.photon()).toHaveLength(1);
    expect(f.overpass()).toHaveLength(0);
  });

  test('the bay is kept when Photon is down, and Overpass is not asked', async () => {
    const f = stubFetch({ reverse: reverseBay, photon: 503 });
    expect((await lakeAt(YK_BAY))?.name).toBe('Yellowknife Bay');
    expect(f.overpass()).toHaveLength(0);
  });

  test('a lake outline that holds the point wins over a bay', async () => {
    const f = stubFetch({ reverse: SQUARE_BAY, photon: photonMille, lookup: lookupMille });
    const lake = await lakeAt(MILLE);
    expect(lake?.name).toBe('Mille Lacs Lake');
    expect(f.nominatim()).toHaveLength(2);
  });

  test('a bay found only through Photon is used', async () => {
    const f = stubFetch({ reverse: reverseLand, photon: photonBay, lookup: lookupBay });
    expect((await lakeAt(YK_BAY))?.name).toBe('Yellowknife Bay');
    const lookups = f.nominatim().filter((c) => c.url.includes('/lookup'));
    expect(lookups).toHaveLength(1);
    expect(new URL(lookups[0].url).searchParams.get('osm_ids')).toBe('R13105320');
  });

  test('a big lake via Photon costs one batched outline lookup', async () => {
    const f = stubFetch({ reverse: reverseLand, photon: photonMille, lookup: lookupMille });
    expect((await lakeAt(MILLE))?.name).toBe('Mille Lacs Lake');
    const lookups = f.nominatim().filter((c) => c.url.includes('/lookup'));
    expect(lookups).toHaveLength(1);
    const ids = new URL(lookups[0].url).searchParams.get('osm_ids')!.split(',');
    expect(ids[0]).toBe('R1965404');
    expect(ids.length).toBeLessThanOrEqual(3);
    expect(f.nominatim()).toHaveLength(2);
  });
});

describe('Nominatim request spacing', () => {
  test('the app spaces Nominatim requests at least 1 s apart', () => {
    expect(APP_GAP_MS).toBeGreaterThanOrEqual(1000);
  });

  test('requests from one lookup leave at least the gap apart', async () => {
    nominatimGate.gapMs = 80;
    const f = stubFetch({ reverse: reverseLand, photon: photonMille, lookup: lookupMille });
    await lakeAt(MILLE);
    const [a, b] = f.nominatim();
    expect(b.at - a.at).toBeGreaterThanOrEqual(75);
  });

  test('two lookups at once still leave the gap between every Nominatim request', async () => {
    nominatimGate.gapMs = 60;
    const f = stubFetch({ reverse: reverseLand, photon: photonMille, lookup: lookupMille });
    await Promise.all([lakeAt(MILLE), lakeAt({ lat: 46.25, lon: -93.66 })]);
    const times = f.nominatim().map((c) => c.at).sort((x, y) => x - y);
    expect(times).toHaveLength(4);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(55);
  });

  test('a waiter that aborts rejects at once and does not hold up the next', async () => {
    const gate = new Gate(100);
    await gate.wait();
    const ctl = new AbortController();
    const t0 = Date.now();
    const aborted = gate.wait(ctl.signal);
    const next = gate.wait();
    ctl.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(50);
    await next;
    // The next waiter takes the slot 100 ms after the first, not 200 ms.
    expect(Date.now() - t0).toBeLessThan(180);
  });

  test('an already aborted signal never waits', async () => {
    const ctl = new AbortController();
    ctl.abort();
    await expect(new Gate(1000).wait(ctl.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});
