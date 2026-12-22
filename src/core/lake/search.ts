// Place search: Photon first, Nominatim if Photon fails or finds nothing.
// Water features are listed first, then towns, then everything else.
import type { LatLon } from '../types';
import { boxAreaKm2 } from './geo';
import { LakeError, abortError, fetchJson, gatedFetchJson, mainError, nominatimGate } from './http';
import { deadline } from './retry';

export interface Place {
  label: string;
  center: LatLon;
  kind: string;
  /** Rough area from the bounding box, water features only. */
  approxAreaKm2?: number;
  /**
   * OpenStreetMap id of a lake, pond, reservoir or bay mapped as an outline,
   * in the same form as Lake.id ("osm:relation/1997948"). Pass it to lakeAt
   * as `{ osmId }` with this place's `center`.
   */
  osmId?: string;
}

export const PHOTON_URL = 'https://photon.komoot.io/api/';
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const LIMIT = 8;
const TIMEOUT_MS = 6000;

const WATER_KINDS = new Set(['lake', 'pond', 'reservoir', 'basin', 'lagoon', 'oxbow', 'water']);
const PLACE_KEYS = new Set(['place', 'boundary']);
/** Things nobody searching for a lake wants. */
const SKIP_KEYS = new Set(['highway', 'building', 'shop', 'amenity', 'railway', 'office', 'craft']);
const FLOWING = new Set(['river', 'canal', 'stream', 'ditch', 'drain', 'riverbank']);

interface Tagged { key: string; value: string }

/** 'lake', 'pond', 'reservoir', 'water', or the raw OSM value for non-water. */
function kindOf({ key, value }: Tagged): string {
  if (key === 'water') return FLOWING.has(value) ? value : WATER_KINDS.has(value) ? (value === 'basin' ? 'pond' : value) : 'water';
  if (key === 'natural' && value === 'water') return 'water';
  if (key === 'landuse' && value === 'reservoir') return 'reservoir';
  return value || key || 'place';
}

function rank(t: Tagged, kind: string): number {
  if (WATER_KINDS.has(kind) || kind === 'reservoir') return 0;
  if (PLACE_KEYS.has(t.key)) return 1;
  if (t.key === 'natural' || t.key === 'leisure' || FLOWING.has(kind)) return 2;
  if (SKIP_KEYS.has(t.key)) return 9;
  return 3;
}

function joinLabel(parts: (string | undefined | null)[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const s = p?.trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out.join(', ');
}

interface Ranked extends Place { rank: number }

const OSM_WORD: Record<string, string> = { W: 'way', R: 'relation', way: 'way', relation: 'relation' };

/** The Lake-style id for water with an outline (a way or relation), else undefined. */
function waterOsmId(kind: string, type: string | undefined, id: unknown): string | undefined {
  if (!WATER_KINDS.has(kind) && kind !== 'reservoir' && kind !== 'bay') return undefined;
  const word = OSM_WORD[type ?? ''];
  const n = Number(id);
  return word && Number.isSafeInteger(n) && n > 0 ? `osm:${word}/${n}` : undefined;
}

function withOsmId(p: Ranked, osmId: string | undefined): Ranked {
  return osmId ? { ...p, osmId } : p;
}

/** A lake fills roughly half its bounding box. */
function withArea(p: Ranked, box: readonly [number, number, number, number] | null): Ranked {
  if (p.rank !== 0 || !box || !box.every(Number.isFinite)) return p;
  const a = boxAreaKm2(box[0], box[1], box[2], box[3]) * 0.5;
  return a > 0 ? { ...p, approxAreaKm2: Math.round(a * 1e4) / 1e4 } : p;
}

function finish(list: Ranked[]): Place[] {
  const seen = new Set<string>();
  return list
    .filter((p) => p.rank < 9 && Number.isFinite(p.center.lat) && Number.isFinite(p.center.lon))
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.rank - b.p.rank || a.i - b.i)
    .map(({ p }) => p)
    .filter((p) => (seen.has(p.label) ? false : (seen.add(p.label), true)))
    .slice(0, LIMIT)
    .map(({ rank: _rank, ...place }) => place);
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, unknown>;
}

export function parsePhoton(res: { features?: PhotonFeature[] }): Place[] {
  const out: Ranked[] = [];
  for (const f of res.features ?? []) {
    const c = f.geometry?.coordinates;
    const pr = (f.properties ?? {}) as Record<string, string | undefined>;
    if (!c || !pr.name) continue;
    const t = { key: pr.osm_key ?? '', value: pr.osm_value ?? '' };
    const kind = kindOf(t);
    const label = joinLabel([pr.name, pr.city ?? pr.county, pr.state, pr.country === 'United States' ? undefined : pr.country]);
    const e = pr.extent as unknown as number[] | undefined;
    const box = Array.isArray(e) && e.length === 4 ? ([e[3], e[0], e[1], e[2]] as const) : null;
    const place = withArea({ label, center: { lat: c[1], lon: c[0] }, kind, rank: rank(t, kind) }, box);
    out.push(withOsmId(place, waterOsmId(kind, pr.osm_type, pr.osm_id)));
  }
  return finish(out);
}

interface NominatimHit {
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  category?: string;
  class?: string;
  type?: string;
  address?: Record<string, string>;
  boundingbox?: string[];
  osm_type?: string;
  osm_id?: number;
}

export function parseNominatim(res: NominatimHit[]): Place[] {
  const out: Ranked[] = [];
  for (const h of Array.isArray(res) ? res : []) {
    const t = { key: h.category ?? h.class ?? '', value: h.type ?? '' };
    const kind = kindOf(t);
    const a = h.address ?? {};
    const name = h.name || h.display_name?.split(',')[0];
    const town = a.city ?? a.town ?? a.village ?? a.municipality ?? a.county;
    const label = joinLabel([name, town, a.state, a.country_code === 'us' ? undefined : a.country]);
    const b = h.boundingbox?.map(Number);
    const box = b && b.length === 4 ? ([b[0], b[2], b[1], b[3]] as const) : null;
    const place = withArea({ label, center: { lat: Number(h.lat), lon: Number(h.lon) }, kind, rank: rank(t, kind) }, box);
    out.push(withOsmId(place, waterOsmId(kind, h.osm_type, h.osm_id)));
  }
  return finish(out);
}

function photonUrl(q: string): string {
  const u = new URL(PHOTON_URL);
  u.searchParams.set('q', q);
  u.searchParams.set('limit', '15');
  u.searchParams.set('lang', 'en');
  return u.toString();
}

function nominatimUrl(q: string): string {
  const u = new URL(NOMINATIM_URL);
  u.searchParams.set('q', q);
  u.searchParams.set('format', 'jsonv2');
  u.searchParams.set('addressdetails', '1');
  u.searchParams.set('limit', String(LIMIT));
  return u.toString();
}

/** A search gives up after this long (ms) and says it timed out. */
export const SEARCH_DEADLINE_MS = 10_000;

/**
 * Places matching `q`, water first. Photon is asked first, Nominatim if
 * Photon fails or finds nothing. The whole search stops after `deadlineMs`.
 * Failures throw a LakeError whose `kind` and `service` say what failed;
 * an abort of `signal` throws an AbortError.
 */
export async function searchPlaces(q: string, signal?: AbortSignal, deadlineMs = SEARCH_DEADLINE_MS): Promise<Place[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  if (signal?.aborted) throw abortError();
  const dl = deadline(deadlineMs, signal);
  const s = dl.signal;
  const timeUp = (service: 'photon' | 'nominatim') =>
    new LakeError(`Search took longer than ${deadlineMs} ms (during ${service})`, undefined, { kind: 'timeout', service });
  const failures: unknown[] = [];
  try {
    try {
      // A Photon timeout is not retried: Nominatim is the retry, and a second
      // 6 s wait would leave it no time before the search deadline.
      const res = await fetchJson<{ features?: PhotonFeature[] }>(photonUrl(query), {}, TIMEOUT_MS, s, {
        retryTimeouts: false,
      });
      const places = parsePhoton(res);
      if (places.length > 0) return places;
    } catch (e) {
      if (signal?.aborted) throw abortError();
      if (dl.expired()) throw timeUp('photon');
      failures.push(e);
    }
    try {
      const res = await gatedFetchJson<NominatimHit[]>(
        nominatimGate, nominatimUrl(query), { headers: { Accept: 'application/json' } }, TIMEOUT_MS, s);
      return parseNominatim(res);
    } catch (e) {
      if (signal?.aborted) throw abortError();
      throw mainError([...failures, dl.expired() ? timeUp('nominatim') : e]);
    }
  } finally {
    dl.done();
  }
}
