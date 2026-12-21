// The lake under a point from Nominatim's reverse lookup: one fast request
// that returns the outline too. Overpass is the backup.
//
// Nominatim allows at most 1 request per second, so every Nominatim request
// here waits on `nominatimGate`, and one point costs at most 2 Nominatim
// requests: the reverse lookup, then one batched outline lookup.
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

/**
 * The water body in a reverse-lookup or lookup answer, if the answer is
 * still water or a bay and the point is inside its outline and not on an
 * island. Otherwise null.
 */
export function waterFromReverse(res: NominatimReverse, p: LatLon): WaterHit | null {
  if (res.error || !res.type) return null;
  const bay = isBay(res);
  if (!bay && !STILL_WATER.has(res.type)) return null;
  if (res.category !== 'water' && res.category !== 'natural') return null;
  for (const poly of polygons(res.geojson)) {
    const [outer, ...holes] = poly.map(toRing);
    if (!outer || !pointInRing(p, outer)) continue;
    if (holes.some((h) => pointInRing(p, h))) return null;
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
  return null;
}

/** As waterFromReverse, without saying whether the water is a bay. */
export function lakeFromReverse(res: NominatimReverse, p: LatLon): Lake | null {
  return waterFromReverse(res, p)?.lake ?? null;
}

function osmId(type: string | undefined, id: number | undefined): string {
  return `osm:${type ?? 'way'}/${id ?? 0}`;
}

export async function reverseWater(p: LatLon, signal?: AbortSignal, timeoutMs = 6000): Promise<WaterHit | null> {
  const res = await gatedFetchJson<NominatimReverse>(nominatimGate, reverseUrl(p), {}, timeoutMs, signal);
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

/** One Nominatim request for the outlines of all `cs`. */
export function lookupUrl(cs: WaterCandidate | WaterCandidate[]): string {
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
