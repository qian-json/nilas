// Lakes from OpenStreetMap: search by name, and find the lake under a point.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { pickLake, queryOverpass, type OverpassOptions } from './overpass';
import { nearbyWater, parseOsmRef, reverseWater, waterById, type WaterHit } from './nominatim';
import { LakeError, abortError, mainError } from './http';
import { deadline, type Service } from './retry';
import type { Place } from './search';

export { depthClassFor, POND_MAX_KM2, SMALL_MAX_KM2 } from './depth';
export { searchPlaces, type Place } from './search';
export { LakeError, mainError, type LakeErrorKind } from './http';
export { retryPolicy, type Service } from './retry';
export { ringAreaKm2, pointInRing } from './geo';
export {
  reverseWater, lakeFromReverse, waterFromReverse, waterFromLookup, nearbyWater, waterCandidates, waterById, parseOsmRef,
  type WaterHit, type OsmRef,
} from './nominatim';

const cache = new Map<string, Lake | null>();
const CACHE_MAX = 64;

function cacheKey(p: LatLon): string {
  // About 10 m; close enough that it is the same spot on the same lake.
  return `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
}

/** The lake lookup gives up after this long (ms) and says it timed out. */
export const LAKE_DEADLINE_MS = 12_000;

/** Options for lakeAt. All are optional. */
export interface LakeAtOptions extends OverpassOptions {
  /**
   * OpenStreetMap id of the lake the person picked by name: a search
   * result's `osmId`, such as "osm:relation/1997948". Pass it only together
   * with that result's own centre. lakeAt then fetches that object's outline
   * first, instead of working out the lake from the point.
   */
  osmId?: string;
  /** Overall time limit in ms. Default LAKE_DEADLINE_MS. */
  deadlineMs?: number;
}

/**
 * Lake containing `p`, or null if the point is not on mapped still water.
 * A mapped bay of a lake (`natural=bay`) counts when no lake outline holds
 * the point; the result is then the bay's own outline and area.
 *
 * With `opts.osmId` (a lake picked from search results), the lake is that
 * object, even if its search centre sits on an island or just off the
 * shore. If that object is not still water, the point decides as usual.
 *
 * The whole lookup stops after `opts.deadlineMs` (about 12 s). A bay found
 * before then is still returned. Failures throw a LakeError whose `kind`
 * and `service` say what failed; an abort of `signal` throws an AbortError.
 */
export async function lakeAt(p: LatLon, signal?: AbortSignal, opts: LakeAtOptions = {}): Promise<Lake | null> {
  if (signal?.aborted) throw abortError();
  const ref = parseOsmRef(opts.osmId);
  const key = ref ? `${ref.osmType}${ref.osmId}@${cacheKey(p)}` : cacheKey(p);
  if (cache.has(key)) return cache.get(key) ?? null;

  const limit = opts.deadlineMs ?? LAKE_DEADLINE_MS;
  const dl = deadline(limit, signal);
  const timeUp = (service: Service) =>
    new LakeError(`Lake lookup took longer than ${limit} ms (during ${service})`, undefined, { kind: 'timeout', service });

  // A failure other than an abort counts as nothing found, and is kept so
  // that a miss after a failure is not cached (a retry asks again) and the
  // error thrown at the end names what failed.
  const failures: unknown[] = [];
  const attempt = async (service: Service, find: () => Promise<WaterHit | null>): Promise<WaterHit | null> => {
    if (dl.signal.aborted) {
      if (signal?.aborted) throw abortError();
      return null;
    }
    try {
      return await find();
    } catch (e) {
      if (signal?.aborted) throw abortError();
      failures.push(dl.expired() ? timeUp(service) : e);
      return null;
    }
  };

  try {
    // Nominatim and Photon answer in well under a second and include the
    // outline. Overpass is slower and often overloaded, so it comes last.
    // At most 2 Nominatim requests per point, plus 1 for a picked lake,
    // each 1.1 s after the one before (nominatimGate), plus retries after
    // HTTP 429 or 5xx, which wait at the same gate.
    const s = dl.signal;
    const picked = ref ? await attempt('nominatim', () => waterById(ref, p, s)) : null;
    let lake: Lake | null = picked && !picked.bay ? picked.lake : null;
    if (!lake) {
      const first = await attempt('nominatim', () => reverseWater(p, s));
      if (first && !first.bay) {
        lake = first.lake;
      } else {
        const near = await attempt('photon', () => nearbyWater(p, s, undefined, first?.lake.id));
        if (near && !near.bay) lake = near.lake;
        else lake = picked?.lake ?? first?.lake ?? near?.lake ?? null;
      }
    }
    if (!lake) {
      if (dl.expired()) throw mainError(failures);
      try {
        lake = pickLake(await queryOverpass(p, s, opts), p);
      } catch (e) {
        if (signal?.aborted) throw abortError();
        throw mainError([...failures, dl.expired() ? timeUp('overpass') : e]);
      }
    }
    // A result cut short by the deadline is not kept: a retry may find the lake itself.
    if (!dl.expired() && (lake || failures.length === 0)) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(key, lake);
    }
    return lake;
  } finally {
    dl.done();
  }
}

export function clearLakeCache(): void {
  cache.clear();
}

/**
 * A stand-in lake built from a search result, for when Overpass is down.
 * No outline; area comes from the result's bounding box if it had one.
 */
export function roughLake(place: Place): Lake {
  const areaKm2 = place.approxAreaKm2 ?? 1;
  return {
    id: `place:${place.center.lat.toFixed(5)},${place.center.lon.toFixed(5)}`,
    name: place.label.split(',')[0].trim() || null,
    center: place.center,
    ring: [],
    areaKm2,
    depthClass: depthClassFor(areaKm2),
  };
}
