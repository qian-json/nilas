// The lake under a point from Nominatim's reverse lookup: one fast request
// that returns the outline too. Overpass is the backup.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { fetchJson } from './http';
import { pointInRing, ringAreaKm2, ringCentroid, thinRing } from './geo';

export const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';

const STILL_WATER = new Set(['water', 'lake', 'pond', 'reservoir', 'lagoon', 'basin', 'oxbow']);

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

/**
 * A lake from a reverse-lookup answer, if the answer is still water and the
 * point is inside its outline and not on an island. Otherwise null.
 */
export function lakeFromReverse(res: NominatimReverse, p: LatLon): Lake | null {
  if (res.error || !res.type || !STILL_WATER.has(res.type)) return null;
  if (res.category !== 'water' && res.category !== 'natural') return null;
  for (const poly of polygons(res.geojson)) {
    const [outer, ...holes] = poly.map(toRing);
    if (!outer || !pointInRing(p, outer)) continue;
    if (holes.some((h) => pointInRing(p, h))) return null;
    const areaKm2 = Math.max(0, ringAreaKm2(outer) - holes.reduce((s, h) => s + ringAreaKm2(h), 0));
    return {
      id: `osm:${res.osm_type ?? 'way'}/${res.osm_id ?? 0}`,
      name: res.name || null,
      center: ringCentroid(outer),
      ring: thinRing(outer, 2000),
      areaKm2,
      depthClass: depthClassFor(areaKm2),
    };
  }
  return null;
}

export async function reverseLake(p: LatLon, signal?: AbortSignal, timeoutMs = 6000): Promise<Lake | null> {
  const res = await fetchJson<NominatimReverse>(reverseUrl(p), {}, timeoutMs, signal);
  return lakeFromReverse(res, p);
}

// Nominatim's reverse lookup returns the nearest feature, which for a point
// far out on a big lake is often a river on the shore. Photon's reverse
// lookup lists water bodies near the point with their bounding boxes; the
// smallest box that holds the point is the likely lake, and Nominatim then
// supplies its outline.

export const PHOTON_REVERSE_URL = 'https://photon.komoot.io/reverse';
export const NOMINATIM_LOOKUP_URL = 'https://nominatim.openstreetmap.org/lookup';

interface PhotonReverse {
  features?: { properties?: { osm_type?: string; osm_id?: number; osm_value?: string; extent?: number[] } }[];
}

export interface WaterCandidate { osmType: 'N' | 'W' | 'R'; osmId: number; boxKm2: number }

export function photonReverseUrl(p: LatLon): string {
  const q = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), limit: '20', radius: '40' });
  q.append('osm_tag', 'water');
  q.append('osm_tag', 'natural:water');
  return `${PHOTON_REVERSE_URL}?${q}`;
}

/** Water bodies whose bounding box holds `p`, smallest first. */
export function waterCandidates(res: PhotonReverse, p: LatLon): WaterCandidate[] {
  const out: WaterCandidate[] = [];
  for (const f of res.features ?? []) {
    const pr = f.properties;
    const e = pr?.extent;
    if (!pr || !e || e.length !== 4 || !pr.osm_id) continue;
    if (pr.osm_type !== 'W' && pr.osm_type !== 'R') continue;
    if (pr.osm_value && !STILL_WATER.has(pr.osm_value)) continue;
    const [west, north, east, south] = e;
    if (p.lon < west || p.lon > east || p.lat < south || p.lat > north) continue;
    const kmLat = (north - south) * 111.32;
    const kmLon = (east - west) * 111.32 * Math.cos((p.lat * Math.PI) / 180);
    out.push({ osmType: pr.osm_type, osmId: pr.osm_id, boxKm2: kmLat * kmLon });
  }
  return out.sort((a, b) => a.boxKm2 - b.boxKm2);
}

export function lookupUrl(c: WaterCandidate): string {
  const q = new URLSearchParams({
    format: 'jsonv2',
    osm_ids: `${c.osmType}${c.osmId}`,
    polygon_geojson: '1',
    polygon_threshold: '0.0005',
  });
  return `${NOMINATIM_LOOKUP_URL}?${q}`;
}

/** The lake around `p` from Photon's candidates, or null if none holds it. */
export async function nearbyLake(p: LatLon, signal?: AbortSignal, timeoutMs = 6000): Promise<Lake | null> {
  const res = await fetchJson<PhotonReverse>(photonReverseUrl(p), {}, timeoutMs, signal);
  for (const c of waterCandidates(res, p).slice(0, 3)) {
    const hits = await fetchJson<NominatimReverse[]>(lookupUrl(c), {}, timeoutMs, signal);
    const lake = Array.isArray(hits) && hits[0] ? lakeFromReverse(hits[0], p) : null;
    if (lake) return lake;
  }
  return null;
}
