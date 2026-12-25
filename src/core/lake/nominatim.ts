// The lake under a point from Nominatim's reverse lookup: one fast request
// that returns the outline too. Overpass is the backup.
//
// Nominatim allows at most 1 request per second, so every Nominatim request
// here waits on `nominatimGate`, and one point costs at most 3 Nominatim
// requests: the reverse lookup, one batched outline lookup, and a second
// reverse lookup at zoom 13 when no water was found (see RIVER_ZOOM). A
// lake picked by name (waterById) costs 1 more, the lookup of that object.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { fetchJson, gatedFetchJson, nominatimGate } from './http';
import { pointInRing, ringAreaKm2, ringCentroid, thinRing } from './geo';
import {
  FLOWING_WATER, STILL_WATER, distanceToLineM, flowsToSea, nearLimitM, saltTags, type FlowingWater, type SaltTags,
  type WaterClass,
} from './water';

export const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';

/**
 * OpenStreetMap maps some parts of big lakes as `natural=bay`, for example
 * Yellowknife Bay on Great Slave Lake. A bay is open water joined to its
 * lake, so a bay that holds the point is used when no lake outline does.
 * Seas have bays too (Chesapeake Bay, the Gulf of Bothnia), so lakeAt
 * checks a bay for salt water before it uses it (see saltTags).
 */
const BAY = 'bay';
/**
 * natural=bay and natural=strait: parts of a larger water body. A strait
 * is treated as a bay: Puget Sound and the Straits of Mackinac are both
 * mapped as natural=strait, one on the sea and one between two lakes.
 */
const PART_OF_WATER = new Set([BAY, 'strait']);

type Position = [number, number];
interface Geometry { type: string; coordinates: unknown }
export interface NominatimReverse {
  error?: string;
  osm_type?: string;
  osm_id?: number;
  name?: string;
  category?: string;
  type?: string;
  geojson?: Geometry;
  /** Tags Nominatim does not use for category and type (asked for with extratags=1). */
  extratags?: Record<string, string> | null;
}

/**
 * A water body that holds the point. `bay` is true for a `natural=bay` or
 * `natural=strait` outline. `salt` is what its tags say about salt water
 * (saltTags); `type` is the OpenStreetMap value (lake, bay, strait).
 */
export interface WaterHit { lake: Lake; bay: boolean; salt?: SaltTags; type?: string }

/**
 * Nominatim's zoom for the second reverse lookup. At the default zoom (18)
 * the answer is the nearest small feature, often a side channel, a canal or
 * a stream beside a big river; at zoom 13 it is the river itself.
 * On 22 December 2026 the zoom 13 lookup named the Yukon, the Amur and the
 * Danube at points on their centre lines where zoom 18 named Dawson Creek,
 * Плюснинка and Ördög-árok.
 */
export const RIVER_ZOOM = 13;

/** Nominatim reverse lookup URL; `zoom` is left out (Nominatim's 18) unless given. */
export function reverseUrl(p: LatLon, zoom?: number): string {
  const q = new URLSearchParams({
    format: 'jsonv2',
    layer: 'natural',
    polygon_geojson: '1',
    polygon_threshold: '0.0002',
    extratags: '1',
    lat: p.lat.toFixed(5),
    lon: p.lon.toFixed(5),
  });
  if (zoom !== undefined) q.set('zoom', String(zoom));
  return `${NOMINATIM_REVERSE_URL}?${q}`;
}

const toRing = (r: Position[]): LatLon[] => r.map(([lon, lat]) => ({ lat, lon }));

function polygons(g: Geometry | undefined): Position[][][] {
  if (!g) return [];
  if (g.type === 'Polygon') return [g.coordinates as Position[][]];
  if (g.type === 'MultiPolygon') return g.coordinates as Position[][][];
  return [];
}

function isBay(res: NominatimReverse): boolean {
  return res.category === 'natural' && !!res.type && PART_OF_WATER.has(res.type);
}

function hitFrom(res: NominatimReverse, bay: boolean, outer: LatLon[], holes: LatLon[][]): WaterHit {
  const areaKm2 = Math.max(0, ringAreaKm2(outer) - holes.reduce((s, h) => s + ringAreaKm2(h), 0));
  return {
    bay,
    salt: saltTags(res.extratags),
    type: res.extratags?.water ?? res.type ?? 'water',
    lake: {
      id: osmId(res.osm_type, res.osm_id),
      name: res.name || null,
      center: ringCentroid(outer),
      ring: thinRing(outer, 2000),
      areaKm2,
      depthClass: depthClassFor(areaKm2),
    },
  };
}

/**
 * What kind of water a Nominatim answer is. Nominatim gives a lake as
 * category water, type lake; water bodies with no water=* tag come as
 * natural, water. The water=* and intermittent tags in `extratags` can
 * overrule that: natural=water with water=river is flowing water, and
 * intermittent=yes is not a lake.
 */
export function waterClass(res: NominatimReverse): WaterClass {
  if (res.error || !res.type) return 'other';
  const extra = res.extratags ?? {};
  if (res.category === 'waterway') return FLOWING_WATER.has(res.type) ? 'flowing' : 'other';
  if (res.category !== 'water' && res.category !== 'natural') return 'other';
  if (extra.water && FLOWING_WATER.has(extra.water)) return 'flowing';
  if (res.category === 'water' && FLOWING_WATER.has(res.type)) return 'flowing';
  if (isBay(res)) return 'bay';
  if (extra.intermittent === 'yes') return 'other';
  if (extra.water && !STILL_WATER.has(extra.water)) return 'other';
  return STILL_WATER.has(res.type) ? 'still' : 'other';
}

/** True if the answer is still water or a bay. */
function isWater(res: NominatimReverse): boolean {
  const c = waterClass(res);
  return c === 'still' || c === 'bay';
}

function lines(g: Geometry | undefined): Position[][] {
  if (!g) return [];
  if (g.type === 'LineString') return [g.coordinates as Position[]];
  if (g.type === 'MultiLineString') return g.coordinates as Position[][];
  return [];
}

/**
 * The flowing water in an answer, if the answer is flowing water and the
 * point is inside its outline, or within nearLimitM of its line (500 m for
 * a river or canal, 30 m for a stream). Otherwise null.
 */
export function flowingFrom(res: NominatimReverse, p: LatLon): FlowingWater | null {
  if (waterClass(res) !== 'flowing' || !res.type) return null;
  const base: Pick<FlowingWater, 'id' | 'name' | 'type' | 'toSea'> = {
    id: osmId(res.osm_type, res.osm_id),
    name: res.name || null,
    type: res.extratags?.water ?? res.type,
  };
  if (flowsToSea(res.extratags?.destination)) base.toSea = true;
  for (const poly of polygons(res.geojson)) {
    const [outer, ...holes] = poly.map(toRing);
    if (!outer || !pointInRing(p, outer)) continue;
    if (holes.some((h) => pointInRing(p, h))) return null;
    return { ...base, evidence: 'area', distanceM: 0 };
  }
  const ls = lines(res.geojson);
  if (ls.length === 0) return null;
  const d = Math.min(...ls.map((l) => distanceToLineM(p, toRing(l))));
  return d <= nearLimitM(res.type) ? { ...base, evidence: 'line', distanceM: Math.round(d) } : null;
}

/**
 * The water body in a reverse-lookup or lookup answer, if the answer is
 * still water or a bay and the point is inside its outline and not on an
 * island. Otherwise null.
 */
export function waterFromReverse(res: NominatimReverse, p: LatLon): WaterHit | null {
  if (!isWater(res)) return null;
  for (const poly of polygons(res.geojson)) {
    const [outer, ...holes] = poly.map(toRing);
    if (!outer || !pointInRing(p, outer)) continue;
    if (holes.some((h) => pointInRing(p, h))) return null;
    return hitFrom(res, isBay(res), outer, holes);
  }
  return null;
}

/** How far (degrees) outside an outline's bounding box a picked point may lie. */
const BOX_SLACK_DEG = 0.01;

/**
 * The water body in a lookup of an object the person picked by name, such
 * as a search result. A point inside the outline gives that part, as in
 * waterFromReverse. A search result's point can sit on an island or just
 * off a ragged shore, so a point outside the outline but within its
 * bounding box (plus about 1 km) gives the largest part of the outline.
 * A point farther away, or an answer that is not still water or a bay,
 * gives null.
 */
export function waterFromLookup(res: NominatimReverse, p: LatLon): WaterHit | null {
  if (!isWater(res)) return null;
  const inside = waterFromReverse(res, p);
  if (inside) return inside;
  let best: { outer: LatLon[]; holes: LatLon[][]; km2: number } | null = null;
  for (const poly of polygons(res.geojson)) {
    const [outer, ...holes] = poly.map(toRing);
    if (!outer || outer.length < 3) continue;
    const km2 = ringAreaKm2(outer);
    if (!best || km2 > best.km2) best = { outer, holes, km2 };
  }
  if (!best || !nearBox(p, best.outer)) return null;
  return hitFrom(res, isBay(res), best.outer, best.holes);
}

function nearBox(p: LatLon, ring: LatLon[]): boolean {
  let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
  for (const q of ring) {
    s = Math.min(s, q.lat); n = Math.max(n, q.lat);
    w = Math.min(w, q.lon); e = Math.max(e, q.lon);
  }
  const d = BOX_SLACK_DEG;
  return p.lat >= s - d && p.lat <= n + d && p.lon >= w - d && p.lon <= e + d;
}

/** As waterFromReverse, without saying whether the water is a bay. */
export function lakeFromReverse(res: NominatimReverse, p: LatLon): Lake | null {
  return waterFromReverse(res, p)?.lake ?? null;
}

function osmId(type: string | undefined, id: number | undefined): string {
  return `osm:${type ?? 'way'}/${id ?? 0}`;
}

/**
 * What one answer says about a point: still water or a bay that holds it
 * (`hit`), and flowing water at or near it (`flowing`). Either or both may
 * be null.
 */
export interface WaterAnswer { hit: WaterHit | null; flowing: FlowingWater | null }

/**
 * Nominatim's reverse lookup at `p`, read for still water and for flowing
 * water. `zoom` as in reverseUrl.
 */
export async function reverseAnswer(p: LatLon, signal?: AbortSignal, timeoutMs = 6000, zoom?: number): Promise<WaterAnswer> {
  // A timeout is not retried: the Photon step comes next, and the sweep's
  // reverse timeouts (Great Slave Lake, Lake Huron) repeated on every try.
  const res = await gatedFetchJson<NominatimReverse>(nominatimGate, reverseUrl(p, zoom), {}, timeoutMs, signal, {
    retryTimeouts: false,
  });
  return { hit: waterFromReverse(res, p), flowing: flowingFrom(res, p) };
}

/** The still water or bay that holds `p`, from Nominatim's reverse lookup. */
export async function reverseWater(p: LatLon, signal?: AbortSignal, timeoutMs = 6000): Promise<WaterHit | null> {
  return (await reverseAnswer(p, signal, timeoutMs)).hit;
}

// Nominatim's reverse lookup returns the nearest feature, which for a point
// far out on a big lake is often a river on the shore. Photon's reverse
// lookup lists water bodies near the point with their bounding boxes; the
// smallest box that holds the point is the likely lake, and Nominatim then
// supplies its outline.

export const PHOTON_REVERSE_URL = 'https://photon.komoot.io/reverse';
export const NOMINATIM_LOOKUP_URL = 'https://nominatim.openstreetmap.org/lookup';
/** Candidates whose outlines are fetched, in one Nominatim request. */
const MAX_LOOKUP = 3;

interface PhotonReverse {
  features?: { properties?: { osm_type?: string; osm_id?: number; osm_key?: string; osm_value?: string; extent?: number[] } }[];
}

export interface WaterCandidate {
  osmType: 'N' | 'W' | 'R';
  osmId: number;
  boxKm2: number;
  bay: boolean;
  /** Set (true) for flowing water, such as Photon's water=river. */
  flowing?: boolean;
}

export function photonReverseUrl(p: LatLon): string {
  const q = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), limit: '20', radius: '40' });
  q.append('osm_tag', 'water');
  q.append('osm_tag', 'natural:water');
  q.append('osm_tag', 'natural:bay');
  return `${PHOTON_REVERSE_URL}?${q}`;
}

/**
 * Water bodies whose bounding box holds `p`: lakes smallest first, then
 * bays smallest first, then flowing water smallest first.
 */
export function waterCandidates(res: PhotonReverse, p: LatLon): WaterCandidate[] {
  const out: WaterCandidate[] = [];
  for (const f of res.features ?? []) {
    const pr = f.properties;
    const e = pr?.extent;
    if (!pr || !e || e.length !== 4 || !pr.osm_id) continue;
    if (pr.osm_type !== 'W' && pr.osm_type !== 'R') continue;
    const bay = pr.osm_key === 'natural' && pr.osm_value === BAY;
    const flowing = !bay && !!pr.osm_value && FLOWING_WATER.has(pr.osm_value);
    if (!bay && !flowing && pr.osm_value && !STILL_WATER.has(pr.osm_value)) continue;
    const [west, north, east, south] = e;
    if (p.lon < west || p.lon > east || p.lat < south || p.lat > north) continue;
    const kmLat = (north - south) * 111.32;
    const kmLon = (east - west) * 111.32 * Math.cos((p.lat * Math.PI) / 180);
    const c: WaterCandidate = { osmType: pr.osm_type, osmId: pr.osm_id, boxKm2: kmLat * kmLon, bay };
    out.push(flowing ? { ...c, flowing } : c);
  }
  const order = (c: WaterCandidate) => (c.flowing ? 2 : c.bay ? 1 : 0);
  return out.sort((a, b) => order(a) - order(b) || a.boxKm2 - b.boxKm2);
}

/** An OpenStreetMap object, as Nominatim's lookup names it: N, W or R and a number. */
export type OsmRef = Pick<WaterCandidate, 'osmType' | 'osmId'>;

/** One Nominatim request for the outlines of all `cs`. */
export function lookupUrl<T extends OsmRef>(cs: T | T[]): string {
  const list = Array.isArray(cs) ? cs : [cs];
  const q = new URLSearchParams({
    format: 'jsonv2',
    osm_ids: list.map((c) => `${c.osmType}${c.osmId}`).join(','),
    polygon_geojson: '1',
    polygon_threshold: '0.0002',
    extratags: '1',
  });
  return `${NOMINATIM_LOOKUP_URL}?${q}`;
}

const OSM_LETTER: Record<string, WaterCandidate['osmType']> = { node: 'N', way: 'W', relation: 'R' };

/**
 * Reads an OpenStreetMap id written as a Lake id ("osm:relation/1997948"),
 * as "relation/1997948", or as Nominatim writes it ("R1997948").
 * Only ways and relations count, since only they have outlines.
 */
export function parseOsmRef(s: string | null | undefined): OsmRef | null {
  if (!s) return null;
  const long = /^(?:osm:)?(way|relation)\/(\d+)$/.exec(s.trim());
  const short = long ? null : /^([WR])(\d+)$/.exec(s.trim());
  const m = long ?? short;
  if (!m) return null;
  const osmId = Number(m[2]);
  if (!Number.isSafeInteger(osmId) || osmId <= 0) return null;
  return { osmType: long ? OSM_LETTER[m[1]] : (m[1] as OsmRef['osmType']), osmId };
}

/**
 * The water body with the OpenStreetMap id `ref`, by one Nominatim lookup.
 * For a lake the person picked by name: see waterFromLookup for how `p`
 * is used. Null if the object is not still water or a bay, has no
 * outline, or lies far from `p`.
 */
export async function waterById(
  ref: OsmRef,
  p: LatLon,
  signal?: AbortSignal,
  timeoutMs = 6000,
): Promise<WaterHit | null> {
  // A timeout is not retried: the lookup by point comes next.
  const hits = await gatedFetchJson<NominatimReverse[]>(nominatimGate, lookupUrl(ref), {}, timeoutMs, signal, {
    retryTimeouts: false,
  });
  if (!Array.isArray(hits)) return null;
  const hit = hits.find((h) => h.osm_id === ref.osmId && OSM_LETTER[h.osm_type ?? ''] === ref.osmType);
  return hit ? waterFromLookup(hit, p) : null;
}

/**
 * The water around `p` from Photon's candidates and one Nominatim lookup of
 * their outlines: the first still water or bay that holds the point (a lake
 * wins over a bay), and the first flowing water whose outline holds it.
 * `skip` is a lake id already known, such as a bay from the reverse lookup,
 * so its outline is not fetched again.
 */
export async function nearbyAnswer(
  p: LatLon,
  signal?: AbortSignal,
  timeoutMs = 6000,
  skip?: string,
): Promise<WaterAnswer> {
  // A Photon timeout is not retried: Overpass comes next, and a second wait
  // would use up the lake lookup's deadline before Overpass is asked.
  const res = await fetchJson<PhotonReverse>(photonReverseUrl(p), {}, timeoutMs, signal, { retryTimeouts: false });
  const cs = waterCandidates(res, p)
    .filter((c) => skip !== osmId(c.osmType === 'W' ? 'way' : 'relation', c.osmId))
    .slice(0, MAX_LOOKUP);
  if (cs.length === 0) return { hit: null, flowing: null };
  const hits = await gatedFetchJson<NominatimReverse[]>(nominatimGate, lookupUrl(cs), {}, timeoutMs, signal);
  if (!Array.isArray(hits)) return { hit: null, flowing: null };
  let flowing: FlowingWater | null = null;
  for (const c of cs) {
    const hit = hits.find((h) => h.osm_id === c.osmId && OSM_LETTER[h.osm_type ?? ''] === c.osmType);
    if (!hit) continue;
    const water = waterFromReverse(hit, p);
    if (water) return { hit: water, flowing: null };
    // A lookup answer is an outline, so only an outline that holds the point counts.
    const f = flowingFrom(hit, p);
    if (!flowing && f?.evidence === 'area') flowing = f;
  }
  return { hit: null, flowing };
}

/** The still water or bay around `p` from Photon's candidates, or null. See nearbyAnswer. */
export async function nearbyWater(
  p: LatLon,
  signal?: AbortSignal,
  timeoutMs = 6000,
  skip?: string,
): Promise<WaterHit | null> {
  return (await nearbyAnswer(p, signal, timeoutMs, skip)).hit;
}
