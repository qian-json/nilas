// Salt and tidal water (seas, gulfs, tidal bays, fjords, estuaries, salt
// lakes) is not a lake: lakeAt throws OtherWaterError with kind 'sea', and
// checks for it before rivers, so an estuary mapped as a river gets the sea
// answer.
//
// The answers below are made up in the shape Nominatim, Photon and
// Open-Meteo answer. Their tags are copied from the real answers the sweep
// of 22 December 2026 saved (scripts/backtest/cache/sweep/):
//   Chesapeake Bay   natural=bay, extratags tidal=yes
//   Bay of Fundy     natural=bay, extratags ocean=yes
//   Gulf of Bothnia  natural=bay, extratags with no salt, tidal or ele tag
//   Yellowknife Bay  natural=bay, extratags area=yes only
//   Saginaw Bay      natural=bay, extratags ele=177
//   Curonian Lagoon  natural=bay, extratags water=lagoon
//   Puget Sound      natural=strait, no salt tags
//   Great Salt Lake  water=lake, extratags salt=yes
//   Lake Ladoga      water=lake, extratags salt=no and tidal=yes
//   Hudson Bay, Gulf of Finland  Nominatim "Unable to geocode" at zoom 18 and 13
//   Río de la Plata  zoom 18 waterway=fairway; zoom 13 waterway=river (a line)
//                    with destination=Atlantic Ocean
// Ground heights from Open-Meteo's elevation service on 22 December 2026:
// 0 m at every sea point, -28 m on the Caspian, 155 m at Yellowknife Bay.
// The 15 sea points themselves replay in sweep-replay.test.ts.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { retryPolicy } from '../../src/core/lake/retry';
import { LakeError, OtherWaterError, SEA_LEVEL_MAX_M, clearLakeCache, lakeAt, saltTags, type SeaWater } from '../../src/core/lake';
import { elevationUrl, groundHeightM } from '../../src/core/lake/elevation';
import { nominatimGate } from '../../src/core/lake/http';
import { flowingFrom, waterClass, waterFromReverse, type NominatimReverse } from '../../src/core/lake/nominatim';
import { flowsToSea } from '../../src/core/lake/water';
import { judgeLake } from '../../scripts/sweep/classify';

const P = { lat: 46.25, lon: -93.65 };
const APP_GAP_MS = nominatimGate.gapMs;

/** A 0.1 degree square around P, as GeoJSON. */
const SQUARE = {
  type: 'Polygon',
  coordinates: [[[-93.7, 46.2], [-93.6, 46.2], [-93.6, 46.3], [-93.7, 46.3], [-93.7, 46.2]]],
};
/** A river line through P, running north and south. */
const LINE = { type: 'LineString', coordinates: [[-93.65, 46.0], [-93.65, 46.5]] };

const water = (o: Partial<NominatimReverse>): NominatimReverse => ({
  osm_type: 'relation', osm_id: 11884052, name: 'Test Water', geojson: SQUARE, ...o,
});
const bay = (name: string, extratags: Record<string, string> | null) =>
  water({ category: 'natural', type: 'bay', name, extratags });

const CHESAPEAKE = bay('Chesapeake Bay', { tidal: 'yes', wikidata: 'Q216868' });
const FUNDY = bay('Bay of Fundy', { ocean: 'yes', wikidata: 'Q181857' });
const BOTHNIA = bay('Pohjanlahti - Bottniska viken', { 'gns:dsg': 'GULF', wikidata: 'Q122574' });
const YK_BAY = bay('Yellowknife Bay', { area: 'yes', wikidata: 'Q22647712' });
const SAGINAW = bay('Saginaw Bay', { ele: '177', area: 'yes' });
const CURONIAN = bay('Kuršių marios - Куршский залив', { water: 'lagoon', wikidata: 'Q5596' });
const PUGET = water({ category: 'natural', type: 'strait', name: 'Puget Sound', extratags: { wikidata: 'Q604141' } });
const GREAT_SALT = water({ category: 'water', type: 'lake', name: 'Great Salt Lake', extratags: { salt: 'yes', ele: '1279' } });
const LADOGA = water({ category: 'water', type: 'lake', name: 'Ладожское озеро', extratags: { salt: 'no', tidal: 'yes', ele: '4.84' } });
const TIDAL_LAKE = water({ category: 'water', type: 'lake', name: 'Tidal Lake', extratags: { tidal: 'yes' } });
const UNABLE = { error: 'Unable to geocode' };
const FAIRWAY = water({ category: 'waterway', type: 'fairway', name: 'Canal Intermedio', geojson: LINE, extratags: { 'seamark:type': 'fairway' } });
const PLATA = water({
  category: 'waterway', type: 'river', name: 'Río de la Plata', geojson: LINE,
  extratags: { destination: 'Atlantic Ocean', 'destination:es': 'Océano Atlántico' },
});
const RIVER_TO_LAKE = water({ category: 'waterway', type: 'river', name: 'Test River', geojson: LINE, extratags: { destination: 'Lake Winnipeg' } });

type Answer = unknown | number;
interface Routes { reverse?: Answer; reverse13?: Answer; photon?: Answer; lookup?: Answer; overpass?: Answer; elevation?: Answer }

function respond(a: Answer): Response {
  return typeof a === 'number' ? new Response('error', { status: a }) : new Response(JSON.stringify(a), { status: 200 });
}

function stubFetch(r: Routes) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('nominatim.openstreetmap.org/reverse')) {
      return respond(url.includes('zoom=13') ? (r.reverse13 ?? UNABLE) : (r.reverse ?? 503));
    }
    if (url.includes('nominatim.openstreetmap.org/lookup')) return respond(r.lookup ?? []);
    if (url.includes('photon.komoot.io/reverse')) return respond(r.photon ?? { features: [] });
    if (url.includes('api.open-meteo.com/v1/elevation')) return respond(r.elevation ?? { elevation: [200] });
    return respond(r.overpass ?? 503);
  }));
  return {
    calls,
    elevation: () => calls.filter((u) => u.includes('open-meteo')),
    photon: () => calls.filter((u) => u.includes('photon')),
    overpass: () => calls.filter((u) => !u.includes('nominatim') && !u.includes('photon') && !u.includes('open-meteo')),
  };
}

const AT_SEA_LEVEL = { elevation: [0] };

async function refusal(p: Promise<unknown>): Promise<OtherWaterError> {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(OtherWaterError);
  return e as OtherWaterError;
}

async function seaAnswer(p: Promise<unknown>): Promise<SeaWater> {
  const e = await refusal(p);
  expect(e.kind).toBe('sea');
  return e.water as SeaWater;
}

beforeEach(() => {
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

describe('what the tags say about salt water', () => {
  test('salt=yes, tidal=yes and ocean=yes say salt water', () => {
    expect(saltTags({ salt: 'yes' })).toBe('salt');
    expect(saltTags({ tidal: 'yes' })).toBe('tidal');
    expect(saltTags({ ocean: 'yes' })).toBe('ocean');
    expect(saltTags({ sea: 'yes' })).toBe('ocean');
  });

  test('salt=no wins over tidal=yes (Lake Ladoga carries both)', () => {
    expect(saltTags(LADOGA.extratags)).toBe('fresh');
  });

  test('still-water values, tidal=no and a height above sea level say fresh', () => {
    expect(saltTags({ water: 'lagoon' })).toBe('fresh');
    expect(saltTags({ water: 'lake' })).toBe('fresh');
    expect(saltTags({ tidal: 'no' })).toBe('fresh');
    expect(saltTags({ ele: '177' })).toBe('fresh');
    expect(saltTags({ ele: '0.7' })).toBe('fresh');
  });

  test('a height at sea level is "low", and no tag at all says nothing', () => {
    expect(saltTags({ ele: '0' })).toBe('low');
    expect(saltTags({ ele: '-28' })).toBe('low');
    expect(saltTags({ area: 'yes', wikidata: 'Q1' })).toBeNull();
    expect(saltTags(null)).toBeNull();
    expect(saltTags({ ele: 'unknown' })).toBeNull();
  });

  test('a river whose destination is the sea', () => {
    for (const d of ['Atlantic Ocean', 'Océano Atlántico', 'Gulf of Mexico', 'Golfe du Saint-Laurent', 'Black Sea', 'Чёрное море', 'Hudson Bay']) {
      expect(flowsToSea(d), d).toBe(true);
    }
    for (const d of ['Lake Winnipeg', 'Mississippi River', 'Seal River', 'Marne', undefined]) {
      expect(flowsToSea(d), String(d)).toBe(false);
    }
    expect(flowingFrom(PLATA, P)?.toSea).toBe(true);
    expect(flowingFrom(RIVER_TO_LAKE, P)?.toSea).toBeUndefined();
  });

  test('a strait is a part of a larger water body, as a bay is', () => {
    expect(waterClass(PUGET)).toBe('bay');
    expect(waterFromReverse(PUGET, P)).toMatchObject({ bay: true, type: 'strait', salt: null });
  });

  test('sea level is at most half a metre', () => {
    expect(SEA_LEVEL_MAX_M).toBe(0.5);
  });
});

describe('the elevation request', () => {
  test('asks Open-Meteo for one point', () => {
    const u = new URL(elevationUrl({ lat: 62.5, lon: 19.5 }));
    expect(u.origin + u.pathname).toBe('https://api.open-meteo.com/v1/elevation');
    expect(u.searchParams.get('latitude')).toBe('62.50000');
    expect(u.searchParams.get('longitude')).toBe('19.50000');
  });

  test('reads the first number, and an answer with no number is a bad response from open-meteo', async () => {
    stubFetch({ elevation: { elevation: [-28] } });
    expect(await groundHeightM(P)).toBe(-28);
    stubFetch({ elevation: { reason: 'nope' } });
    const e = await groundHeightM(P).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(LakeError);
    expect((e as LakeError).service).toBe('open-meteo');
    expect((e as LakeError).kind).toBe('bad-response');
  });
});

describe('salt water from the tags', () => {
  test('a tidal bay (Chesapeake Bay) is the sea, with no Photon or elevation request', async () => {
    const f = stubFetch({ reverse: CHESAPEAKE });
    const w = await seaAnswer(lakeAt(P));
    expect(w).toMatchObject({ name: 'Chesapeake Bay', type: 'bay', evidence: 'tidal', id: 'osm:relation/11884052' });
    expect(f.photon()).toHaveLength(0);
    expect(f.elevation()).toHaveLength(0);
    expect(f.overpass()).toHaveLength(0);
  });

  test('a bay tagged ocean=yes (Bay of Fundy) is the sea', async () => {
    stubFetch({ reverse: FUNDY });
    expect((await seaAnswer(lakeAt(P))).evidence).toBe('ocean');
  });

  test('a lake tagged salt=yes (Great Salt Lake) is not a lake', async () => {
    const f = stubFetch({ reverse: GREAT_SALT });
    const w = await seaAnswer(lakeAt(P));
    expect(w).toMatchObject({ name: 'Great Salt Lake', type: 'lake', evidence: 'salt' });
    expect(f.elevation()).toHaveLength(0);
  });

  test('a lake tagged salt=no and tidal=yes (Lake Ladoga) is a lake', async () => {
    const f = stubFetch({ reverse: LADOGA, elevation: AT_SEA_LEVEL });
    expect((await lakeAt(P))?.name).toBe('Ладожское озеро');
    expect(f.elevation()).toHaveLength(0);
  });

  test('a lake tagged tidal=yes counts as the sea only at sea level', async () => {
    stubFetch({ reverse: TIDAL_LAKE, elevation: { elevation: [4] } });
    expect((await lakeAt(P))?.name).toBe('Tidal Lake');
    clearLakeCache();
    stubFetch({ reverse: TIDAL_LAKE, elevation: AT_SEA_LEVEL });
    expect(await seaAnswer(lakeAt(P))).toMatchObject({ evidence: 'tidal', elevationM: 0 });
  });

  test('a lake tagged tidal=yes stays a lake if the height cannot be had', async () => {
    stubFetch({ reverse: TIDAL_LAKE, elevation: 503 });
    expect((await lakeAt(P))?.name).toBe('Tidal Lake');
  });

  test('a bay tagged ele=0 is the sea with no elevation request', async () => {
    const f = stubFetch({ reverse: bay('Gulf of Maine', { ele: '0', wikidata: 'Q876470' }) });
    expect((await seaAnswer(lakeAt(P))).evidence).toBe('sea-level');
    expect(f.elevation()).toHaveLength(0);
  });
});

describe('bays and straits with no salt tags: the ground height decides', () => {
  test('a bay at sea level (Gulf of Bothnia) is the sea', async () => {
    const f = stubFetch({ reverse: BOTHNIA, elevation: AT_SEA_LEVEL });
    const w = await seaAnswer(lakeAt(P));
    expect(w).toMatchObject({ name: 'Pohjanlahti - Bottniska viken', evidence: 'sea-level', elevationM: 0 });
    expect(f.elevation()).toHaveLength(1);
    expect(f.overpass()).toHaveLength(0);
  });

  test('a strait at sea level (Puget Sound) is the sea', async () => {
    stubFetch({ reverse: PUGET, elevation: AT_SEA_LEVEL });
    expect(await seaAnswer(lakeAt(P))).toMatchObject({ name: 'Puget Sound', type: 'strait', evidence: 'sea-level' });
  });

  test('a bay above sea level (Yellowknife Bay, 155 m) is still the lake', async () => {
    const f = stubFetch({ reverse: YK_BAY, elevation: { elevation: [155] } });
    expect((await lakeAt(P))?.name).toBe('Yellowknife Bay');
    expect(f.elevation()).toHaveLength(1);
    expect(f.overpass()).toHaveLength(0);
  });

  test('a bay tagged with its height (Saginaw Bay, ele=177) needs no elevation request', async () => {
    const f = stubFetch({ reverse: SAGINAW, elevation: AT_SEA_LEVEL });
    expect((await lakeAt(P))?.name).toBe('Saginaw Bay');
    expect(f.elevation()).toHaveLength(0);
  });

  test('a lagoon (Curonian Lagoon, water=lagoon) is a lake although it lies at sea level', async () => {
    const f = stubFetch({ reverse: CURONIAN, elevation: AT_SEA_LEVEL });
    expect((await lakeAt(P))?.name).toBe('Kuršių marios - Куршский залив');
    expect(f.elevation()).toHaveLength(0);
  });

  test('a bay with no salt tags and no height is a failure that names open-meteo, not a lake', async () => {
    stubFetch({ reverse: BOTHNIA, elevation: 503 });
    const e = await lakeAt(P).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(LakeError);
    expect((e as LakeError).service).toBe('open-meteo');
  });

  test('a lake outline from Photon still wins over a bay at sea level', async () => {
    const lake = water({ osm_id: 99, category: 'water', type: 'lake', name: 'Inner Lake', extratags: null });
    stubFetch({
      reverse: BOTHNIA,
      photon: { features: [{ properties: { osm_type: 'R', osm_id: 99, osm_key: 'water', osm_value: 'lake', extent: [-93.7, 46.3, -93.6, 46.2] } }] },
      lookup: [lake],
      elevation: AT_SEA_LEVEL,
    });
    expect((await lakeAt(P))?.name).toBe('Inner Lake');
  });

  test('a bay picked from search by its id is checked the same way', async () => {
    const f = stubFetch({ lookup: [CHESAPEAKE], reverse: CHESAPEAKE });
    const w = await seaAnswer(lakeAt(P, undefined, { osmId: 'osm:relation/11884052' }));
    expect(w.name).toBe('Chesapeake Bay');
    expect(f.overpass()).toHaveLength(0);
  });

  test('a salt lake picked from search by its id is not a lake', async () => {
    stubFetch({ lookup: [GREAT_SALT] });
    expect((await seaAnswer(lakeAt(P, undefined, { osmId: 'osm:relation/11884052' }))).evidence).toBe('salt');
  });
});

describe('no mapped water at all', () => {
  test('open sea (Hudson Bay: "Unable to geocode" at both zooms, Photon empty, 0 m) is the sea, before Overpass', async () => {
    const f = stubFetch({ reverse: UNABLE, reverse13: UNABLE, elevation: AT_SEA_LEVEL });
    const w = await seaAnswer(lakeAt(P));
    expect(w).toMatchObject({ id: null, name: null, type: 'sea', evidence: 'sea-level', elevationM: 0 });
    expect(f.overpass()).toHaveLength(0);
  });

  test('below sea level (the Caspian, -28 m) counts', async () => {
    stubFetch({ reverse: UNABLE, reverse13: UNABLE, elevation: { elevation: [-28] } });
    expect((await seaAnswer(lakeAt(P))).elevationM).toBe(-28);
  });

  test('above sea level, nothing changes: Overpass is asked', async () => {
    const f = stubFetch({ reverse: UNABLE, reverse13: UNABLE, elevation: { elevation: 770 }, overpass: { elements: [] } });
    // An answer with no number is a failed height request; Overpass then decides.
    expect(await lakeAt(P)).toBeNull();
    expect(f.overpass().length).toBeGreaterThan(0);
    clearLakeCache();
    const g = stubFetch({ reverse: UNABLE, reverse13: UNABLE, elevation: { elevation: [770] }, overpass: { elements: [] } });
    expect(await lakeAt(P)).toBeNull();
    expect(g.overpass().length).toBeGreaterThan(0);
  });

  test('with Photon failing, no sea answer is given from the height alone: Overpass decides', async () => {
    // A lake at sea level (IJsselmeer, Mälaren: 0 m) that Nominatim does not
    // name at the point is found by Photon; with Photon down it may be hidden.
    const f = stubFetch({ reverse: UNABLE, reverse13: UNABLE, photon: 503, elevation: AT_SEA_LEVEL, overpass: { elements: [] } });
    expect(await lakeAt(P)).toBeNull();
    expect(f.elevation()).toHaveLength(0);
    expect(f.overpass().length).toBeGreaterThan(0);
  });

  test('with Nominatim down, no sea answer is given from the height alone', async () => {
    const f = stubFetch({ reverse: 503, elevation: AT_SEA_LEVEL });
    const e = await lakeAt(P).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(LakeError);
    expect(f.elevation()).toHaveLength(0);
  });
});

describe('estuaries come before rivers', () => {
  test('a river line that ends in the ocean, at sea level (Río de la Plata), is the sea', async () => {
    const f = stubFetch({ reverse: FAIRWAY, reverse13: PLATA, elevation: AT_SEA_LEVEL });
    const w = await seaAnswer(lakeAt(P));
    expect(w).toMatchObject({ name: 'Río de la Plata', type: 'river', evidence: 'estuary', elevationM: 0 });
    expect(f.overpass()).toHaveLength(0);
  });

  test('the same river above sea level is a river', async () => {
    stubFetch({ reverse: FAIRWAY, reverse13: PLATA, elevation: { elevation: [12] } });
    const e = await refusal(lakeAt(P));
    expect(e.kind).toBe('river');
  });

  test('a river at sea level that does not end in the sea is a river, with no elevation request', async () => {
    const f = stubFetch({ reverse: FAIRWAY, reverse13: RIVER_TO_LAKE, elevation: AT_SEA_LEVEL });
    expect((await refusal(lakeAt(P))).kind).toBe('river');
    expect(f.elevation()).toHaveLength(0);
  });

  test('a failed height request does not cost the river its answer', async () => {
    stubFetch({ reverse: FAIRWAY, reverse13: PLATA, elevation: 503 });
    const e = await refusal(lakeAt(P));
    expect(e.kind).toBe('river');
    expect(e.water.sure).toBe(false);
  });
});

describe('the sea answer', () => {
  test('is kept in the cache: a second tap sends no request', async () => {
    const f = stubFetch({ reverse: BOTHNIA, elevation: AT_SEA_LEVEL });
    await seaAnswer(lakeAt(P));
    const n = f.calls.length;
    expect((await seaAnswer(lakeAt(P))).name).toBe('Pohjanlahti - Bottniska viken');
    expect(f.calls).toHaveLength(n);
  });

  test('is an OtherWaterError, not a LakeError, and its message says salt or tidal water', async () => {
    stubFetch({ reverse: CHESAPEAKE });
    const e = await refusal(lakeAt(P));
    expect(e).not.toBeInstanceOf(LakeError);
    expect(e.name).toBe('OtherWaterError');
    expect(e.message).toContain('Salt or tidal water');
    expect(e.water.sure).toBeUndefined();
  });

  test('the sweep counts a sea answer on a sea point as a pass, and elsewhere as a wrong answer', () => {
    expect(judgeLake('sea', undefined, null, false, 'sea')).toBe('pass');
    expect(judgeLake('lake', undefined, null, false, 'sea')).toBe('lake-as-sea');
    expect(judgeLake('river', undefined, null, false, 'sea')).toBe('river-as-sea');
    expect(judgeLake('land', undefined, null, false, 'sea')).toBe('land-as-sea');
    expect(judgeLake('sea', undefined, null, false, 'river')).toBe('sea-as-river');
  });
});
