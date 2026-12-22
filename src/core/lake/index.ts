// Lakes from OpenStreetMap: search by name, and find the lake under a point.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { pickWater, queryOverpass, type OverpassOptions } from './overpass';
import { RIVER_ZOOM, nearbyAnswer, parseOsmRef, reverseAnswer, waterById, type WaterAnswer, type WaterHit } from './nominatim';
import { OtherWaterError, type FlowingWater } from './water';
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
  flowingFrom, waterClass, type WaterHit, type OsmRef,
} from './nominatim';
export { OtherWaterError, type FlowingWater, type OtherWaterKind } from './water';

/** A cached answer: a lake, no lake, or flowing water. */
type Cached = { lake: Lake | null } | { flowing: FlowingWater };
const cache = new Map<string, Cached>();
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
 * A point on flowing water throws an OtherWaterError with kind 'river'
 * (research note 06 item 7: Nilas does not estimate ice on moving water).
 * That answer needs one of:
 * - an outline of flowing water (water=river, canal, stream and so on, or
 *   waterway=riverbank) that holds the point, from Nominatim, Photon's
 *   candidates or Overpass, with no lake or bay outline holding it; or
 * - Nominatim's reverse lookup (at zoom 18, or at zoom 13 when zoom 18 and
 *   Photon found no water) naming a river or canal line within 500 m (a
 *   stream within 30 m), no lake or bay from Nominatim or Photon, and
 *   either Overpass answering with no lake, or Overpass not answering and
 *   Photon having answered. In the second case `water.sure` is false: a
 *   river through a lake the other services missed looks the same, so the
 *   person should be told to search for the lake by name.
 * Water tagged water=wastewater or intermittent=yes is not a lake either;
 * it gives null.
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
  const known = cache.get(key);
  if (known) {
    if ('flowing' in known) throw new OtherWaterError(known.flowing);
    return known.lake;
  }

  const limit = opts.deadlineMs ?? LAKE_DEADLINE_MS;
  const dl = deadline(limit, signal);
  const timeUp = (service: Service) =>
    new LakeError(`Lake lookup took longer than ${limit} ms (during ${service})`, undefined, { kind: 'timeout', service });

  // A failure other than an abort counts as nothing found, and is kept so
  // that a miss after a failure is not cached (a retry asks again) and the
  // error thrown at the end names what failed.
  const failures: unknown[] = [];
  const attempt = async <T>(service: Service, find: () => Promise<T | null>): Promise<T | null> => {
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
    // At most 3 Nominatim requests per point (reverse, outline lookup, and
    // a second reverse at zoom 13 when no water was found), plus 1 for a
    // picked lake, each 1.1 s after the one before (nominatimGate), plus
    // retries after HTTP 429 or 5xx, which wait at the same gate.
    const s = dl.signal;
    const keep = (entry: Cached) => {
      // A result cut short by the deadline is not kept: a retry may find the lake itself.
      if (dl.expired()) return;
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
      cache.set(key, entry);
    };
    /** A river answer every service agreed with: kept in the cache. */
    const river = (found: FlowingWater): never => {
      const flowing = { ...found, sure: true };
      keep({ flowing });
      throw new OtherWaterError(flowing);
    };
    /** A river answer from a line only, with Overpass not answering: not kept. */
    const maybeRiver = (found: FlowingWater): never => {
      throw new OtherWaterError({ ...found, sure: false });
    };

    const picked = ref ? await attempt('nominatim', () => waterById(ref, p, s)) : null;
    let lake: Lake | null = picked && !picked.bay ? picked.lake : null;
    /** Flowing water whose outline holds the point. */
    let flowingArea: FlowingWater | null = null;
    /** Flowing water drawn as a line near the point. */
    let flowingLine: FlowingWater | null = null;
    if (!lake) {
      const first: WaterAnswer | null = await attempt('nominatim', () => reverseAnswer(p, s));
      const firstHit: WaterHit | null = first?.hit ?? null;
      if (first?.flowing?.evidence === 'area') flowingArea = first.flowing;
      else if (first?.flowing) flowingLine = first.flowing;
      if (firstHit && !firstHit.bay) {
        lake = firstHit.lake;
      } else {
        const near = await attempt('photon', () => nearbyAnswer(p, s, undefined, firstHit?.lake.id));
        if (near?.hit && !near.hit.bay) lake = near.hit.lake;
        else lake = picked?.lake ?? firstHit?.lake ?? near?.hit?.lake ?? null;
        flowingArea ??= near?.flowing ?? null;
      }
      // No water found yet: Nominatim again at a coarser zoom, which names
      // the big river where zoom 18 names a side channel or a stream. Not
      // if the first reverse lookup failed: Nominatim is then likely down.
      if (!lake && !flowingArea && !flowingLine && first !== null) {
        const wide = await attempt('nominatim', () => reverseAnswer(p, s, undefined, RIVER_ZOOM));
        if (wide?.hit && !wide.hit.bay) lake = wide.hit.lake;
        else if (wide?.flowing?.evidence === 'area') flowingArea = wide.flowing;
        else if (wide?.flowing) flowingLine = wide.flowing;
      }
    }
    // A lake or bay outline beats flowing water; an outline of flowing water
    // that holds the point needs no Overpass.
    if (!lake && flowingArea) return river(flowingArea);
    // Without Overpass, a river line near the point counts only if Nominatim
    // and Photon both answered: a failed Photon request may have hidden the lake.
    const lineCounts = flowingLine !== null && failures.length === 0;
    if (!lake) {
      if (dl.expired()) {
        if (lineCounts) maybeRiver(flowingLine!);
        throw mainError(failures);
      }
      let found: ReturnType<typeof pickWater>;
      try {
        found = pickWater(await queryOverpass(p, s, opts), p);
      } catch (e) {
        if (signal?.aborted) throw abortError();
        // Overpass down: the river line still answers, marked not sure.
        if (lineCounts) maybeRiver(flowingLine!);
        throw mainError([...failures, dl.expired() ? timeUp('overpass') : e]);
      }
      if (found?.flowing) return river(found.flowing);
      lake = found?.lake ?? null;
      // Overpass lists every named lake that holds the point, so a river
      // line with no lake from Overpass is a river.
      if (!lake && flowingLine) return river(flowingLine);
    }
    if (lake || failures.length === 0) keep({ lake });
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
