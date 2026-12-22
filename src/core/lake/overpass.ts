// Finds the water body under a point using Overpass, then picks the
// smallest polygon that really contains the point.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { assembleRings, boxAreaKm2, pointInRing, ringAreaKm2, ringCentroid, samePoint, thinRing } from './geo';
import { LakeError, fetchJson, hedge } from './http';
import { classifyTags, type FlowingWater } from './water';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

/** Flowing or man-made water that should not count as a lake. */
const NOT_A_LAKE = 'river|riverbank|canal|stream|brook|ditch|drain|wastewater|lock|moat|fountain|fish_pass|rapids';
/** Outlines longer than this (m) come back as tags and bounds only. */
const MAX_OUTLINE_M = 400_000;
const AROUND_M = 250;
const MAX_RING_POINTS = 2000;

export interface OverpassOptions {
  endpoints?: string[];
  timeoutMs?: number;
  hedgeMs?: number;
}

/**
 * One query: named water areas that hold the point via is_in (any size,
 * rivers included, so a point on a river can be answered as such), plus
 * unnamed still water nearby.
 */
export function buildQuery(p: LatLon, serverTimeoutS = 8): string {
  const at = `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
  const still = `[natural=water][water!~"^(${NOT_A_LAKE})$"][intermittent!=yes]`;
  return [
    `[out:json][timeout:${serverTimeoutS}];`,
    `is_in(${at})->.a;`,
    `(way(pivot.a)[natural=water];rel(pivot.a)[natural=water];`,
    `way(pivot.a)[waterway=riverbank];rel(pivot.a)[waterway=riverbank];`,
    `way(around:${AROUND_M},${at})${still};rel(around:${AROUND_M},${at})${still};)->.w;`,
    `.w out tags bb;`,
    `way.w(if:length()<${MAX_OUTLINE_M});out geom qt;`,
    `rel.w(if:length()<${MAX_OUTLINE_M});out geom qt;`,
  ].join('');
}

interface OsmPoint { lat: number; lon: number }
interface OsmMember { type: string; ref: number; role: string; geometry?: (OsmPoint | null)[] }
export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  geometry?: (OsmPoint | null)[];
  members?: OsmMember[];
}
export interface OverpassResponse { elements?: OsmElement[]; remark?: string }

interface Candidate {
  el: OsmElement;
  outers: LatLon[][];
  inners: LatLon[][];
  areaKm2: number;
}

function clean(g: (OsmPoint | null)[] | undefined): LatLon[] {
  if (!g) return [];
  return g.filter((x): x is OsmPoint => x !== null).map(({ lat, lon }) => ({ lat, lon }));
}

/** Same element can arrive twice (tags+bounds, then geometry); merge them. */
function mergeElements(els: OsmElement[]): OsmElement[] {
  const byKey = new Map<string, OsmElement>();
  for (const el of els) {
    if (el.type !== 'way' && el.type !== 'relation') continue;
    const key = `${el.type}/${el.id}`;
    byKey.set(key, { ...byKey.get(key), ...el });
  }
  return [...byKey.values()];
}

function toCandidate(el: OsmElement): Candidate {
  let outers: LatLon[][] = [];
  let inners: LatLon[][] = [];
  if (el.type === 'way') {
    const ring = clean(el.geometry);
    if (ring.length >= 4 && samePoint(ring[0], ring[ring.length - 1])) outers = [ring];
  } else if (el.members) {
    const ways = el.members.filter((m) => m.type === 'way');
    outers = assembleRings(ways.filter((m) => m.role !== 'inner').map((m) => clean(m.geometry)));
    inners = assembleRings(ways.filter((m) => m.role === 'inner').map((m) => clean(m.geometry)));
  }
  let areaKm2 = outers.reduce((s, r) => s + ringAreaKm2(r), 0) - inners.reduce((s, r) => s + ringAreaKm2(r), 0);
  if (outers.length === 0 && el.bounds) {
    // Too big to download: guess from the bounds. Big is all that matters here.
    const b = el.bounds;
    areaKm2 = boxAreaKm2(b.minlat, b.minlon, b.maxlat, b.maxlon) * 0.5;
  }
  return { el, outers, inners, areaKm2: Math.max(0, areaKm2) };
}

function contains(c: Candidate, p: LatLon): LatLon[] | null {
  const outer = c.outers.find((r) => pointInRing(p, r));
  if (!outer) return null;
  if (c.inners.some((r) => pointInRing(p, r))) return null;
  return outer;
}

function toLake(c: Candidate, ring: LatLon[]): Lake {
  const { el } = c;
  let center: LatLon;
  if (ring.length > 0) {
    center = ringCentroid(ring);
  } else {
    const b = el.bounds!;
    center = { lat: (b.minlat + b.maxlat) / 2, lon: (b.minlon + b.maxlon) / 2 };
  }
  const areaKm2 = Math.round(c.areaKm2 * 1e4) / 1e4;
  return {
    id: `osm:${el.type}/${el.id}`,
    name: el.tags?.name ?? el.tags?.['name:en'] ?? null,
    center,
    ring: thinRing(ring, MAX_RING_POINTS),
    areaKm2,
    depthClass: depthClassFor(areaKm2),
  };
}

/** What an Overpass answer says is under a point: a lake, flowing water, or nothing. */
export type OverpassWater = { lake: Lake; flowing?: undefined } | { lake?: undefined; flowing: FlowingWater };

/**
 * Picks the water under `p` from an Overpass answer. Of the outlines that
 * hold the point, the smallest wins: still water gives a lake, flowing
 * water (water=river, canal and so on, or waterway=riverbank) gives
 * `flowing`. Wastewater, moats, fountains and intermittent water are
 * skipped. Null if nothing holds the point.
 */
export function pickWater(res: OverpassResponse, p: LatLon): OverpassWater | null {
  const cands = mergeElements(res.elements ?? [])
    .map((el) => ({ el, cls: classifyTags(el.tags) }))
    .filter((x) => x.cls === 'still' || x.cls === 'flowing')
    .map((x) => ({ c: toCandidate(x.el), flowing: x.cls === 'flowing' }));
  const hits = cands
    .map((x) => ({ ...x, ring: contains(x.c, p) }))
    .filter((h): h is { c: Candidate; flowing: boolean; ring: LatLon[] } => h.ring !== null)
    .sort((a, b) => a.c.areaKm2 - b.c.areaKm2);
  if (hits.length > 0) {
    const { c, flowing, ring } = hits[0];
    if (!flowing) return { lake: toLake(c, ring) };
    const el = c.el;
    return {
      flowing: {
        id: `osm:${el.type}/${el.id}`,
        name: el.tags?.name ?? el.tags?.['name:en'] ?? null,
        type: el.tags?.water ?? el.tags?.waterway ?? 'river',
        evidence: 'area',
        distanceM: 0,
      },
    };
  }
  // Outline too big to fetch, but Overpass says the point is inside it.
  // Only still water: a river's bounding box says little about where its water is.
  const big = cands
    .filter((x) => !x.flowing && x.c.outers.length === 0 && x.c.el.bounds && inBounds(p, x.c.el.bounds))
    .map((x) => x.c);
  big.sort((a, b) => a.areaKm2 - b.areaKm2);
  return big.length > 0 ? { lake: toLake(big[0], []) } : null;
}

/** Picks the lake under `p` from an Overpass answer, or null (flowing water gives null). */
export function pickLake(res: OverpassResponse, p: LatLon): Lake | null {
  return pickWater(res, p)?.lake ?? null;
}

function inBounds(p: LatLon, b: NonNullable<OsmElement['bounds']>): boolean {
  return p.lat >= b.minlat && p.lat <= b.maxlat && p.lon >= b.minlon && p.lon <= b.maxlon;
}

/** Asks Overpass, trying mirrors if the main server is slow or down. */
export async function queryOverpass(p: LatLon, signal?: AbortSignal, opts: OverpassOptions = {}): Promise<OverpassResponse> {
  const endpoints = opts.endpoints ?? OVERPASS_ENDPOINTS;
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const body = new URLSearchParams({ data: buildQuery(p) }).toString();
  const tasks = endpoints.map((url) => async (s: AbortSignal) => {
    const res = await fetchJson<OverpassResponse>(
      url,
      { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      timeoutMs,
      s,
      // No retries: the hedge tries the mirror instead, and the lake lookup has a deadline.
      { retry: false },
    );
    if (!Array.isArray(res.elements)) {
      throw new LakeError(`Unexpected answer from ${new URL(url).host}`, undefined, { kind: 'bad-response', service: 'overpass' });
    }
    // Overpass reports server-side timeouts in a remark with a 200 status.
    if (res.remark && /error|timed out/i.test(res.remark)) {
      const kind = /timed out/i.test(res.remark) ? 'timeout' : 'http';
      throw new LakeError(`Overpass: ${res.remark}`, undefined, { kind, service: 'overpass' });
    }
    return res;
  });
  return hedge(tasks, opts.hedgeMs ?? 1500, signal);
}
