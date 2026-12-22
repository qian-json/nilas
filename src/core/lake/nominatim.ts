// The lake under a point from Nominatim's reverse lookup: one fast request
// that returns the outline too. Overpass is the backup.
//
// Nominatim allows at most 1 request per second, so every Nominatim request
// here waits on `nominatimGate`, and one point costs at most 2 Nominatim
// requests: the reverse lookup, then one batched outline lookup. A lake
// picked by name (waterById) costs 1 more, the lookup of that object.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { fetchJson, gatedFetchJson, nominatimGate } from './http';
import { pointInRing, ringAreaKm2, ringCentroid, thinRing } from './geo';

export const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';

const STILL_WATER = new Set(['water', 'lake', 'pond', 'reservoir', 'lagoon', 'basin', 'oxbow']);
/**
 * OpenStreetMap maps some parts of big lakes as `natural=bay`, for example
 * Yellowknife Bay on Great Slave Lake. A bay is open water joined to its
 * lake, so a bay that holds the point is used when no lake outline does.
 */
const BAY = 'bay';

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
}

/** A water body that holds the point. `bay` is true for a `natural=bay` outline. */
export interface WaterHit { lake: Lake; bay: boolean }

export function reverseUrl(p: LatLon): string {
  const q = new URLSearchParams({
    format: 'jsonv2',
    layer: 'natural',
    polygon_geojson: '1',
    polygon_threshold: '0.0003',
    lat: p.lat.toFixed(5),
    lon: p.lon.toFixed(5),
  });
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
  return res.category === 'natural' && res.type === BAY;
}

function hitFrom(res: NominatimReverse, bay: boolean, outer: LatLon[], holes: LatLon[][]): WaterHit {
  const areaKm2 = Math.max(0, ringAreaKm2(outer) - holes.reduce((s, h) => s + ringAreaKm2(h), 0));
  return {
    bay,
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

/** True if the answer is still water or a bay. */
function isWater(res: NominatimReverse): boolean {
  if (res.error || !res.type) return false;
  if (res.category !== 'water' && res.category !== 'natural') return false;
  return isBay(res) || STILL_WATER.has(res.type);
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

export async function reverseWater(p: LatLon, signal?: AbortSignal, timeoutMs = 6000): Promise<WaterHit | null> {
  // A timeout is not retried: the Photon step comes next, and the sweep's
  // reverse timeouts (Great Slave Lake, Lake Huron) repeated on every try.
  const res = await gatedFetchJson<NominatimReverse>(nominatimGate, reverseUrl(p), {}, timeoutMs, signal, {
    retryTimeouts: false,
  });
  return waterFromReverse(res, p);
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

export interface WaterCandidate { osmType: 'N' | 'W' | 'R'; osmId: number; boxKm2: number; bay: boolean }

export function photonReverseUrl(p: LatLon): string {
  const q = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), limit: '20', radius: '40' });
  q.append('osm_tag', 'water');
  q.append('osm_tag', 'natural:water');
  q.append('osm_tag', 'natural:bay');
  return `${PHOTON_REVERSE_URL}?${q}`;
}

/** Water bodies whose bounding box holds `p`: lakes smallest first, then bays smallest first. */
export function waterCandidates(res: PhotonReverse, p: LatLon): WaterCandidate[] {
  const out: WaterCandidate[] = [];
  for (const f of res.features ?? []) {
    const pr = f.properties;
    const e = pr?.extent;
    if (!pr || !e || e.length !== 4 || !pr.osm_id) continue;
    if (pr.osm_type !== 'W' && pr.osm_type !== 'R') continue;
    const bay = pr.osm_key === 'natural' && pr.osm_value === BAY;
    if (!bay && pr.osm_value && !STILL_WATER.has(pr.osm_value)) continue;
    const [west, north, east, south] = e;
    if (p.lon < west || p.lon > east || p.lat < south || p.lat > north) continue;
    const kmLat = (north - south) * 111.32;
    const kmLon = (east - west) * 111.32 * Math.cos((p.lat * Math.PI) / 180);
    out.push({ osmType: pr.osm_type, osmId: pr.osm_id, boxKm2: kmLat * kmLon, bay });
  }
  return out.sort((a, b) => Number(a.bay) - Number(b.bay) || a.boxKm2 - b.boxKm2);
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
    polygon_threshold: '0.0005',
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
 * The water body around `p` from Photon's candidates, or null if none holds
 * it. A lake wins over a bay. `skip` is a lake id already known, such as a
 * bay from the reverse lookup, so its outline is not fetched again.
 */
export async function nearbyWater(
  p: LatLon,
  signal?: AbortSignal,
  timeoutMs = 6000,
  skip?: string,
): Promise<WaterHit | null> {
  const res = await fetchJson<PhotonReverse>(photonReverseUrl(p), {}, timeoutMs, signal);
  const cs = waterCandidates(res, p)
    .filter((c) => skip !== osmId(c.osmType === 'W' ? 'way' : 'relation', c.osmId))
    .slice(0, MAX_LOOKUP);
  if (cs.length === 0) return null;
  const hits = await gatedFetchJson<NominatimReverse[]>(nominatimGate, lookupUrl(cs), {}, timeoutMs, signal);
  if (!Array.isArray(hits)) return null;
  for (const c of cs) {
    const hit = hits.find((h) => h.osm_id === c.osmId && OSM_LETTER[h.osm_type ?? ''] === c.osmType);
    const water = hit ? waterFromReverse(hit, p) : null;
    if (water) return water;
  }
  return null;
}
