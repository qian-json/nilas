// Rivers, canals and streams are not lakes, and a point on one gets its own
// answer (OtherWaterError, kind 'river') instead of "no lake" or a lake.
//
// Fixtures:
//   nominatim-reverse-stlaw.json  Nominatim reverse at 46.80, -71.20 (layer=natural,
//                                 extratags=1), captured with curl on 22 Dec 2026:
//                                 waterway=river "Fleuve Saint-Laurent", a line 283 m away
//   nominatim-reverse-land.json   Nominatim reverse that names the Yahara River (a line)
//   photon-reverse-millelacs.json, nominatim-lookup-millelacs.json  Mille Lacs Lake
//   photon-reverse-monona.json, nominatim-lookup-monona.json        Lake Monona
// Answers built in this file (SQUARE, riverArea and so on) are made up, in
// the shape Nominatim and Overpass answer.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { retryPolicy } from '../../src/core/lake/retry';
import reverseStLaw from './fixtures/nominatim-reverse-stlaw.json';
import reverseYahara from './fixtures/nominatim-reverse-land.json';
import photonMille from './fixtures/photon-reverse-millelacs.json';
import lookupMille from './fixtures/nominatim-lookup-millelacs.json';
import photonMonona from './fixtures/photon-reverse-monona.json';
import lookupMonona from './fixtures/nominatim-lookup-monona.json';
import { LakeError, OtherWaterError, clearLakeCache, lakeAt } from '../../src/core/lake';
import { nominatimGate } from '../../src/core/lake/http';
import {
  flowingFrom, lookupUrl, reverseUrl, waterCandidates, waterClass, waterFromLookup, waterFromReverse,
  type NominatimReverse,
} from '../../src/core/lake/nominatim';
import { pickLake, pickWater, type OsmElement } from '../../src/core/lake/overpass';
import { RIVER_NEAR_M, SMALL_NEAR_M, classifyTags, distanceToLineM } from '../../src/core/lake/water';
import { judgeLake } from '../../scripts/sweep/classify';

const STLAW = { lat: 46.8, lon: -71.2 };
const MILLE = { lat: 46.24, lon: -93.65 };
const MONONA = { lat: 43.067779, lon: -89.3642252 };
/** Wisconsin State Capitol, on land about 2 km from the Yahara River line. */
const CAPITOL = { lat: 43.0747, lon: -89.3841 };
const APP_GAP_MS = nominatimGate.gapMs;

/** A 0.1 degree square (about 11 by 8 km) around the Mille Lacs point, as GeoJSON. */
const SQUARE = {
  type: 'Polygon',
  coordinates: [[[-93.7, 46.2], [-93.6, 46.2], [-93.6, 46.3], [-93.7, 46.3], [-93.7, 46.2]]],
};

const answer = (o: Partial<NominatimReverse>): NominatimReverse => ({
  osm_type: 'way', osm_id: 7, name: 'Test Water', geojson: SQUARE, ...o,
});
/** natural=water with water=river: Nominatim gives natural, water and the river in extratags. */
const riverArea = answer({ category: 'natural', type: 'water', name: 'Test River', extratags: { water: 'river' } });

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
      return respond(url.includes('zoom=13') ? (r.reverse13 ?? { error: 'Unable to geocode' }) : (r.reverse ?? 503));
    }
    if (url.includes('nominatim.openstreetmap.org/lookup')) return respond(r.lookup ?? 503);
    if (url.includes('photon.komoot.io/reverse')) return respond(r.photon ?? 503);
    // Open-Meteo's ground height: above sea level unless a test says otherwise.
    if (url.includes('api.open-meteo.com/v1/elevation')) return respond(r.elevation ?? { elevation: [200] });
    return respond(r.overpass ?? { elements: [] });
  }));
  return {
    calls,
    overpass: () => calls.filter((u) => !u.includes('nominatim') && !u.includes('photon') && !u.includes('open-meteo')),
    reverses: () => calls.filter((u) => u.includes('nominatim.openstreetmap.org/reverse')),
    photon: () => calls.filter((u) => u.includes('photon')),
  };
}

async function refusal(p: Promise<unknown>): Promise<OtherWaterError> {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(OtherWaterError);
  return e as OtherWaterError;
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

describe('what kind of water an answer is', () => {
  test('Nominatim answers', () => {
    expect(waterClass(answer({ category: 'water', type: 'lake' }))).toBe('still');
    expect(waterClass(answer({ category: 'water', type: 'reservoir' }))).toBe('still');
    expect(waterClass(answer({ category: 'natural', type: 'water' }))).toBe('still');
    expect(waterClass(answer({ category: 'natural', type: 'bay' }))).toBe('bay');
    for (const w of ['river', 'canal', 'stream', 'ditch', 'lock', 'fish_pass']) {
      expect(waterClass(answer({ category: 'natural', type: 'water', extratags: { water: w } })), w).toBe('flowing');
      expect(waterClass(answer({ category: 'water', type: w })), w).toBe('flowing');
    }
    expect(waterClass(answer({ category: 'waterway', type: 'river' }))).toBe('flowing');
    expect(waterClass(answer({ category: 'waterway', type: 'riverbank' }))).toBe('flowing');
    expect(waterClass(answer({ category: 'waterway', type: 'dam' }))).toBe('other');
    expect(waterClass(answer({ category: 'water', type: 'wastewater' }))).toBe('other');
    expect(waterClass(answer({ category: 'natural', type: 'water', extratags: { water: 'wastewater' } }))).toBe('other');
    expect(waterClass(answer({ category: 'water', type: 'lake', extratags: { intermittent: 'yes' } }))).toBe('other');
    expect(waterClass(answer({ category: 'natural', type: 'peninsula' }))).toBe('other');
    expect(waterClass({ error: 'Unable to geocode' })).toBe('other');
  });

  test('Overpass tags', () => {
    expect(classifyTags({ natural: 'water' })).toBe('still');
    expect(classifyTags({ natural: 'water', water: 'lake' })).toBe('still');
    expect(classifyTags({ natural: 'water', water: 'river' })).toBe('flowing');
    expect(classifyTags({ natural: 'water', water: 'canal' })).toBe('flowing');
    expect(classifyTags({ waterway: 'riverbank' })).toBe('flowing');
    expect(classifyTags({ natural: 'water', water: 'wastewater' })).toBe('other');
    expect(classifyTags({ natural: 'water', water: 'lake', intermittent: 'yes' })).toBe('other');
    expect(classifyTags({ natural: 'water', water: 'river', intermittent: 'yes' })).toBe('flowing');
    expect(classifyTags({ highway: 'primary' })).toBe('other');
    expect(classifyTags(undefined)).toBe('other');
  });
});

describe('requests', () => {
  test('the reverse lookup and the outline lookup ask for extratags', () => {
    expect(new URL(reverseUrl(STLAW)).searchParams.get('extratags')).toBe('1');
    expect(new URL(lookupUrl({ osmType: 'R', osmId: 1 })).searchParams.get('extratags')).toBe('1');
  });
});

describe('rivers are not lakes', () => {
  test('natural=water with water=river is not still water', () => {
    expect(waterFromReverse(riverArea, MILLE)).toBeNull();
    expect(waterFromLookup(riverArea, MILLE)).toBeNull();
  });

  test('an intermittent lake and wastewater are not lakes', () => {
    expect(waterFromReverse(answer({ category: 'water', type: 'lake', extratags: { intermittent: 'yes' } }), MILLE)).toBeNull();
    expect(waterFromReverse(answer({ category: 'water', type: 'wastewater' }), MILLE)).toBeNull();
  });

  test('the same outline as water=lake is a lake', () => {
    expect(waterFromReverse(answer({ category: 'water', type: 'lake' }), MILLE)?.lake.name).toBe('Test Water');
  });

  test('Photon lists water=river after lakes and bays, marked flowing', () => {
    const feature = (id: number, key: string, value: string) => ({
      properties: { osm_type: 'W', osm_id: id, osm_key: key, osm_value: value, extent: [-93.7, 46.3, -93.6, 46.2] },
    });
    const cs = waterCandidates({
      features: [feature(1, 'water', 'river'), feature(2, 'natural', 'bay'), feature(3, 'water', 'lake'), feature(4, 'water', 'wastewater')],
    }, MILLE);
    expect(cs.map((c) => c.osmId)).toEqual([3, 2, 1]);
    expect(cs[2].flowing).toBe(true);
    expect(cs[0].flowing).toBeUndefined();
  });
});

describe('flowing water at a point', () => {
  test('the St. Lawrence at Quebec City: a river line 283 m away', () => {
    const f = flowingFrom(reverseStLaw, STLAW)!;
    expect(f).toMatchObject({ name: 'Fleuve Saint-Laurent', type: 'river', evidence: 'line', id: 'osm:relation/6122656' });
    expect(f.distanceM).toBeGreaterThan(250);
    expect(f.distanceM).toBeLessThan(320);
  });

  test('a point far from the river line is not on it', () => {
    // Inland from Quebec City, about 10 km from the river.
    expect(flowingFrom(reverseStLaw, { lat: 46.86, lon: -71.33 })).toBeNull();
    // The Capitol in Madison is about 2 km from the Yahara River line.
    expect(flowingFrom(reverseYahara, CAPITOL)).toBeNull();
  });

  test('an outline of flowing water that holds the point', () => {
    expect(flowingFrom(riverArea, MILLE)).toMatchObject({ evidence: 'area', distanceM: 0, type: 'river', name: 'Test River' });
    expect(flowingFrom(riverArea, { lat: 46.5, lon: -93.65 })).toBeNull();
  });

  test('a stream counts only within 30 m', () => {
    const stream = (dLat: number) => answer({
      category: 'waterway', type: 'stream',
      geojson: { type: 'LineString', coordinates: [[-93.7, 46.24 + dLat], [-93.6, 46.24 + dLat]] },
    });
    // 0.0002 degrees of latitude is 22 m; 0.0004 is 44 m.
    expect(flowingFrom(stream(0.0002), MILLE)?.evidence).toBe('line');
    expect(flowingFrom(stream(0.0004), MILLE)).toBeNull();
    expect(SMALL_NEAR_M).toBe(30);
    expect(RIVER_NEAR_M).toBe(500);
  });

  test('distance to a line', () => {
    const p = { lat: 46, lon: -93 };
    // 0.01 degrees of latitude is about 1106 m.
    expect(distanceToLineM(p, [{ lat: 46.01, lon: -94 }, { lat: 46.01, lon: -92 }])).toBeCloseTo(1106, -1);
    // Past the end of a segment, the distance is to its end.
    expect(distanceToLineM(p, [{ lat: 46, lon: -92.99 }, { lat: 46, lon: -92.9 }])).toBeCloseTo(773, -1);
    expect(distanceToLineM(p, [])).toBe(Infinity);
  });
});

describe('lakeAt on flowing water', () => {
  test('the St. Lawrence with Overpass down: river, not sure, not cached', async () => {
    const f = stubFetch({ reverse: reverseStLaw, photon: { features: [] }, overpass: 502 });
    const e = await refusal(lakeAt(STLAW));
    expect(e.kind).toBe('river');
    expect(e.water).toMatchObject({ name: 'Fleuve Saint-Laurent', evidence: 'line', sure: false });
    expect(f.overpass().length).toBeGreaterThan(0);
    const n = f.calls.length;
    await refusal(lakeAt(STLAW));
    expect(f.calls.length).toBeGreaterThan(n);
  });

  test('the St. Lawrence with Overpass finding no lake: river, sure, cached', async () => {
    const f = stubFetch({ reverse: reverseStLaw, photon: { features: [] }, overpass: { elements: [] } });
    const e = await refusal(lakeAt(STLAW));
    expect(e.water.sure).toBe(true);
    const n = f.calls.length;
    const again = await refusal(lakeAt(STLAW));
    expect(again.water.name).toBe('Fleuve Saint-Laurent');
    expect(f.calls).toHaveLength(n);
  });

  test('a river line does not count when Photon failed and Overpass is down', async () => {
    stubFetch({ reverse: reverseStLaw, photon: 503, overpass: 502 });
    const e = await lakeAt(STLAW).then(() => null, (err: unknown) => err);
    expect(e).toBeInstanceOf(LakeError);
  });

  test('a river line counts when Photon failed but Overpass found no lake', async () => {
    stubFetch({ reverse: reverseStLaw, photon: 503, overpass: { elements: [] } });
    expect((await refusal(lakeAt(STLAW))).water.sure).toBe(true);
  });

  test('an outline of flowing water from the reverse lookup: river, no Overpass', async () => {
    const f = stubFetch({ reverse: riverArea, photon: { features: [] } });
    const e = await refusal(lakeAt(MILLE));
    expect(e.water).toMatchObject({ name: 'Test River', evidence: 'area', sure: true });
    expect(f.photon()).toHaveLength(1);
    expect(f.overpass()).toHaveLength(0);
  });

  test('a lake outline from Photon beats a river outline from the reverse lookup', async () => {
    stubFetch({ reverse: riverArea, photon: photonMille, lookup: lookupMille });
    expect((await lakeAt(MILLE))?.name).toBe('Mille Lacs Lake');
  });

  test('an outline of flowing water from Photon\'s candidates', async () => {
    const lookupRiver = [{ ...riverArea, osm_type: 'relation', osm_id: 1965404 }];
    const f = stubFetch({ reverse: { error: 'Unable to geocode' }, photon: photonMille, lookup: lookupRiver });
    const e = await refusal(lakeAt(MILLE));
    expect(e.water).toMatchObject({ evidence: 'area', id: 'osm:relation/1965404', sure: true });
    expect(f.overpass()).toHaveLength(0);
  });

  test('a river through a lake: the lake found by Photon wins over the river line', async () => {
    // The Yahara River flows through Lake Monona; its line is 192 m from this point.
    expect(flowingFrom(reverseYahara, MONONA)?.evidence).toBe('line');
    stubFetch({ reverse: reverseYahara, photon: photonMonona, lookup: lookupMonona });
    expect((await lakeAt(MONONA))?.name).toBe('Lake Monona');
  });

  test('a point on land near a river is no lake', async () => {
    stubFetch({ reverse: reverseYahara, photon: { features: [] }, overpass: { elements: [] } });
    expect(await lakeAt(CAPITOL)).toBeNull();
  });

  test('an intermittent lake is no lake', async () => {
    stubFetch({
      reverse: answer({ category: 'water', type: 'lake', extratags: { intermittent: 'yes' } }),
      photon: { features: [] },
      overpass: { elements: [] },
    });
    expect(await lakeAt(MILLE)).toBeNull();
  });
});

describe('the second reverse lookup at zoom 13', () => {
  test('asked when zoom 18 and Photon find no water; its river line answers', async () => {
    const f = stubFetch({ reverse: { error: 'Unable to geocode' }, reverse13: reverseStLaw, photon: { features: [] }, overpass: 502 });
    const e = await refusal(lakeAt(STLAW));
    expect(e.water).toMatchObject({ name: 'Fleuve Saint-Laurent', sure: false });
    expect(f.reverses()).toHaveLength(2);
    expect(new URL(f.reverses()[0]).searchParams.has('zoom')).toBe(false);
    expect(new URL(f.reverses()[1]).searchParams.get('zoom')).toBe('13');
  });

  test('a lake in its answer is the lake', async () => {
    stubFetch({ reverse: { error: 'Unable to geocode' }, reverse13: answer({ category: 'water', type: 'lake' }), photon: { features: [] } });
    expect((await lakeAt(MILLE))?.name).toBe('Test Water');
  });

  test('not asked when zoom 18 found a river line, a lake, or failed', async () => {
    let f = stubFetch({ reverse: reverseStLaw, photon: { features: [] }, overpass: 502 });
    await refusal(lakeAt(STLAW));
    expect(f.reverses()).toHaveLength(1);
    vi.unstubAllGlobals();
    clearLakeCache();
    f = stubFetch({ reverse: answer({ category: 'water', type: 'lake' }) });
    await lakeAt(MILLE);
    expect(f.reverses()).toHaveLength(1);
    vi.unstubAllGlobals();
    clearLakeCache();
    f = stubFetch({ reverse: 503, photon: { features: [] }, overpass: { elements: [] } });
    expect(await lakeAt(MILLE)).toBeNull();
    expect(f.reverses()).toHaveLength(1);
  });

  test('the URL asks for zoom 13 only when given', () => {
    expect(new URL(reverseUrl(STLAW, 13)).searchParams.get('zoom')).toBe('13');
    expect(new URL(reverseUrl(STLAW)).searchParams.has('zoom')).toBe(false);
  });
});

describe('Overpass', () => {
  /** A closed way: a square of side 2d degrees around (lat, lon). */
  const square = (id: number, tags: Record<string, string>, lat: number, lon: number, d: number): OsmElement => ({
    type: 'way', id, tags,
    geometry: [
      { lat: lat - d, lon: lon - d }, { lat: lat - d, lon: lon + d }, { lat: lat + d, lon: lon + d },
      { lat: lat + d, lon: lon - d }, { lat: lat - d, lon: lon - d },
    ],
  });

  test('an outline of flowing water that holds the point is flowing water', () => {
    const res = { elements: [square(1, { natural: 'water', water: 'river', name: 'Test River' }, 46.24, -93.65, 0.01)] };
    expect(pickWater(res, MILLE)?.flowing).toMatchObject({ id: 'osm:way/1', name: 'Test River', type: 'river', evidence: 'area' });
    expect(pickLake(res, MILLE)).toBeNull();
  });

  test('waterway=riverbank is flowing water', () => {
    const res = { elements: [square(2, { waterway: 'riverbank' }, 46.24, -93.65, 0.01)] };
    expect(pickWater(res, MILLE)?.flowing?.type).toBe('riverbank');
  });

  test('a lake inside a river outline: the smaller outline wins', () => {
    const res = {
      elements: [
        square(1, { natural: 'water', water: 'river' }, 46.24, -93.65, 0.05),
        square(2, { natural: 'water', water: 'lake', name: 'Inner Lake' }, 46.24, -93.65, 0.01),
      ],
    };
    expect(pickWater(res, MILLE)?.lake?.name).toBe('Inner Lake');
  });

  test('intermittent water and wastewater are skipped', () => {
    const res = {
      elements: [
        square(1, { natural: 'water', water: 'lake', intermittent: 'yes' }, 46.24, -93.65, 0.01),
        square(2, { natural: 'water', water: 'wastewater' }, 46.24, -93.65, 0.02),
      ],
    };
    expect(pickWater(res, MILLE)).toBeNull();
  });

  test('a river too big to download is not used from its bounds', () => {
    const res = {
      elements: [{
        type: 'relation' as const, id: 9, tags: { natural: 'water', water: 'river', name: 'Big River' },
        bounds: { minlat: 46, minlon: -94, maxlat: 47, maxlon: -93 },
      }],
    };
    expect(pickWater(res, MILLE)).toBeNull();
  });
});

describe('the sweep judge', () => {
  test('a river answer passes on a river point and fails on a lake point', () => {
    expect(judgeLake('river', undefined, null, false, 'river')).toBe('pass');
    expect(judgeLake('lake', /Mille/, null, false, 'river')).toBe('lake-as-river');
    expect(judgeLake('land', undefined, null, false, 'river')).toBe('land-as-river');
    expect(judgeLake('sea', undefined, null, false, 'river')).toBe('sea-as-river');
    expect(judgeLake('river', undefined, null, false)).toBe('no-reason');
  });
});
