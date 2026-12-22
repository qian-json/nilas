// Lakes from OpenStreetMap: search by name, and find the lake under a point.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { pickWater, queryOverpass, type OverpassOptions } from './overpass';
import { RIVER_ZOOM, nearbyAnswer, parseOsmRef, reverseAnswer, waterById, type WaterAnswer, type WaterHit } from './nominatim';
import { OtherWaterError, SEA_LEVEL_MAX_M, type FlowingWater, type SeaWater } from './water';
import { groundHeightM } from './elevation';
import { LakeError, abortError, mainError } from './http';
import { deadline, type Service } from './retry';
import type { Place } from './search';
import { savedLakeAt } from '../../data';

export { depthClassFor, POND_MAX_KM2, SMALL_MAX_KM2 } from './depth';
export { searchPlaces, type Place } from './search';
export { LakeError, mainError, type LakeErrorKind } from './http';
export { retryPolicy, type Service } from './retry';
export { ringAreaKm2, pointInRing } from './geo';
export {
  reverseWater, lakeFromReverse, waterFromReverse, waterFromLookup, nearbyWater, waterCandidates, waterById, parseOsmRef,
  flowingFrom, waterClass, type WaterHit, type OsmRef,
} from './nominatim';
export {
  OtherWaterError, SEA_LEVEL_MAX_M, saltTags, type FlowingWater, type OtherWater, type OtherWaterKind, type SeaEvidence,
  type SeaWater,
} from './water';
export { groundHeightM, elevationUrl } from './elevation';

/** A cached answer: a lake, no lake, flowing water, or salt water. */
type Cached = { lake: Lake | null } | { flowing: FlowingWater } | { sea: SeaWater };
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
  /**
   * Answer a point inside a saved demo lake (src/data) with its saved
   * outline, with no request. Default savedLakes.use (true). scripts/snapshot.ts
   * and the sweep pass false to ask the services.
   */
  saved?: boolean;
}

/**
 * Whether lakeAt answers points inside the saved demo lakes from src/data.
 * On by default: a demo lake then opens at once with conference wifi down
 * or hung. Tests of the live lookup at demo points turn it off.
 */
export const savedLakes = { use: true };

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
 * A point on salt or tidal water throws an OtherWaterError with kind 'sea'
 * (Nilas does not estimate sea ice). This is checked before rivers, so an
 * estuary mapped as a river line gets the sea answer. The evidence (see
 * SeaEvidence), checked on the water body that holds the point:
 * - its tags (saltTags): salt=yes on any water body (Great Salt Lake);
 *   tidal=yes or ocean=yes on a bay or strait (Chesapeake Bay, Bay of
 *   Fundy), or on a lake whose ground height is at sea level (Lake Ladoga
 *   carries tidal=yes, but also salt=no, which wins);
 * - for a bay or strait whose tags do not say fresh or salt: ground height
 *   at sea level (SEA_LEVEL_MAX_M) from Open-Meteo's elevation service
 *   (Gulf of Bothnia, Tokyo Bay, Puget Sound);
 * - no still or flowing water found at all, Nominatim having answered (it
 *   says "Unable to geocode" on open sea): ground height at sea level;
 * - a river line whose destination is the sea, at a point at sea level.
 * If the height is needed for a bay and cannot be had, lakeAt throws a
 * LakeError rather than give lake ice for what may be the sea.
 *
 * With `opts.osmId` (a lake picked from search results), the lake is that
 * object, even if its search centre sits on an island or just off the
 * shore. If that object is not still water, the point decides as usual.
 *
 * A point inside a saved demo lake's outline (src/data), or the id of a
 * saved demo lake, gets the saved outline at once, with no request (see
 * `opts.saved`).
 *
 * The whole lookup stops after `opts.deadlineMs` (about 12 s). A bay found
 * before then is still returned, once its tags or the ground height show
 * that it is not the sea. Failures throw a LakeError whose `kind`
 * and `service` say what failed; an abort of `signal` throws an AbortError.
 */
export async function lakeAt(p: LatLon, signal?: AbortSignal, opts: LakeAtOptions = {}): Promise<Lake | null> {
  if (signal?.aborted) throw abortError();
  if (opts.saved ?? savedLakes.use) {
    const saved = await savedLakeAt(p, opts.osmId || null);
    if (signal?.aborted) throw abortError();
    if (saved) return saved;
  }
  const ref = parseOsmRef(opts.osmId);
  const key = ref ? `${ref.osmType}${ref.osmId}@${cacheKey(p)}` : cacheKey(p);
  const known = cache.get(key);
  if (known) {
    if ('flowing' in known) throw new OtherWaterError(known.flowing);
    if ('sea' in known) throw new OtherWaterError(known.sea, 'sea');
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

    /** Salt or tidal water: kept in the cache, thrown as kind 'sea'. */
    const sea = (found: SeaWater): never => {
      keep({ sea: found });
      throw new OtherWaterError(found, 'sea');
    };
    /** Ground height at p (m), asked at most once; null if it could not be had. */
    let height: number | null | undefined;
    const heightAt = async (): Promise<number | null> => {
      if (height === undefined) height = await attempt('open-meteo', () => groundHeightM(p, s));
      return height;
    };
    const seaFrom = (hit: WaterHit, evidence: SeaWater['evidence'], elevationM?: number): SeaWater => ({
      id: hit.lake.id,
      name: hit.lake.name,
      type: hit.type ?? (hit.bay ? 'bay' : 'water'),
      evidence,
      ...(elevationM === undefined ? {} : { elevationM }),
    });
    /** The tags say salt or tidal water. */
    const saltSaid = (hit: WaterHit | null): boolean =>
      hit?.salt === 'salt' || hit?.salt === 'tidal' || hit?.salt === 'ocean';

    const picked = ref ? await attempt('nominatim', () => waterById(ref, p, s)) : null;
    let hit: WaterHit | null = picked && !picked.bay ? picked : null;
    /** Flowing water whose outline holds the point. */
    let flowingArea: FlowingWater | null = null;
    /** Flowing water drawn as a line near the point. */
    let flowingLine: FlowingWater | null = null;
    /** Nominatim's reverse lookup answered (with or without water). */
    let nominatimAnswered = false;
    if (!hit) {
      const first: WaterAnswer | null = await attempt('nominatim', () => reverseAnswer(p, s));
      nominatimAnswered = first !== null;
      const firstHit: WaterHit | null = first?.hit ?? null;
      if (first?.flowing?.evidence === 'area') flowingArea = first.flowing;
      else if (first?.flowing) flowingLine = first.flowing;
      // A bay whose tags already say salt water needs no search for a lake:
      // Nominatim gives the smallest water body at the point, so a lake there
      // would have been named instead.
      if (firstHit && (!firstHit.bay || saltSaid(firstHit))) {
        hit = firstHit;
      } else {
        const near = await attempt('photon', () => nearbyAnswer(p, s, undefined, firstHit?.lake.id));
        if (near?.hit && !near.hit.bay) hit = near.hit;
        else hit = picked ?? firstHit ?? near?.hit ?? null;
        flowingArea ??= near?.flowing ?? null;
      }
      // No water found yet: Nominatim again at a coarser zoom, which names
      // the big river where zoom 18 names a side channel or a stream. Not
      // if the first reverse lookup failed: Nominatim is then likely down.
      if (!hit && !flowingArea && !flowingLine && first !== null) {
        const wide = await attempt('nominatim', () => reverseAnswer(p, s, undefined, RIVER_ZOOM));
        if (wide?.hit && !wide.hit.bay) hit = wide.hit;
        else if (wide?.flowing?.evidence === 'area') flowingArea = wide.flowing;
        else if (wide?.flowing) flowingLine = wide.flowing;
      }
    }

    // Salt and tidal water, before rivers and lakes. salt=yes settles it
    // for any water body; tidal=yes and ocean=yes settle it for a bay, but
    // on a lake need the ground height too (Lake Ladoga, 4 m, is tagged
    // tidal=yes).
    if (hit?.salt === 'salt' || (hit?.bay && saltSaid(hit))) sea(seaFrom(hit, hit.salt as SeaWater['evidence']));
    if (hit && saltSaid(hit)) {
      const h = await heightAt();
      if (h !== null && h <= SEA_LEVEL_MAX_M) sea(seaFrom(hit, hit.salt as SeaWater['evidence'], h));
    }
    if (hit?.bay && hit.salt !== 'fresh') {
      if (hit.salt === 'low') sea(seaFrom(hit, 'sea-level'));
      const h = await heightAt();
      // Without the height a bay of a lake and a bay of the sea look the same.
      if (h === null) throw dl.expired() ? timeUp('open-meteo') : mainError(failures);
      if (h <= SEA_LEVEL_MAX_M) sea(seaFrom(hit, 'sea-level', h));
    }
    if (!hit && !flowingArea && flowingLine?.toSea) {
      const h = await heightAt();
      if (h !== null && h <= SEA_LEVEL_MAX_M) {
        sea({ id: flowingLine.id, name: flowingLine.name, type: flowingLine.type, evidence: 'estuary', elevationM: h });
      }
    }
    // From the height alone only if every lookup answered: a failed Photon
    // request may have hidden a lake at sea level (IJsselmeer and Mälaren
    // read 0 m). Overpass then decides, as for any other point.
    if (!hit && !flowingArea && !flowingLine && nominatimAnswered && failures.length === 0) {
      const h = await heightAt();
      if (h !== null && h <= SEA_LEVEL_MAX_M) sea({ id: null, name: null, type: 'sea', evidence: 'sea-level', elevationM: h });
    }

    let lake: Lake | null = hit?.lake ?? null;
    // A lake or bay outline beats flowing water; an outline of flowing water
    // that holds the point needs no Overpass.
    if (!lake && flowingArea) return river(flowingArea);
    // Without Overpass, a river line near the point counts only if Nominatim
    // and Photon both answered: a failed Photon request may have hidden the
    // lake. (A failed elevation request hides no lake.)
    const lookupFailed = failures.some((e) => !(e instanceof LakeError && e.service === 'open-meteo'));
    const lineCounts = flowingLine !== null && !lookupFailed;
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
