// Lakes from OpenStreetMap: search by name, and find the lake under a point.
import type { LatLon, Lake } from '../types';
import { depthClassFor } from './depth';
import { pickLake, queryOverpass, type OverpassOptions } from './overpass';
import { nearbyWater, reverseWater, type WaterHit } from './nominatim';
import { isAbort } from './http';
import type { Place } from './search';

export { depthClassFor, POND_MAX_KM2, SMALL_MAX_KM2 } from './depth';
export { searchPlaces, type Place } from './search';
export { LakeError } from './http';
export { ringAreaKm2, pointInRing } from './geo';
export { reverseWater, lakeFromReverse, waterFromReverse, nearbyWater, waterCandidates, type WaterHit } from './nominatim';

const cache = new Map<string, Lake | null>();
const CACHE_MAX = 64;

function cacheKey(p: LatLon): string {
  // About 10 m; close enough that it is the same spot on the same lake.
  return `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
}

/** Runs `find`; a failure other than an abort counts as nothing found. */
async function attempt(find: () => Promise<WaterHit | null>): Promise<WaterHit | null> {
  try {
    return await find();
  } catch (e) {
    if (isAbort(e)) throw e;
    return null;
  }
}

/**
 * Lake containing `p`, or null if the point is not on mapped still water.
 * A mapped bay of a lake (`natural=bay`) counts when no lake outline holds
 * the point; the result is then the bay's own outline and area.
 */
export async function lakeAt(p: LatLon, signal?: AbortSignal, opts?: OverpassOptions): Promise<Lake | null> {
  const key = cacheKey(p);
  if (cache.has(key)) return cache.get(key) ?? null;
  // Nominatim and Photon answer in well under a second and include the
  // outline. Overpass is slower and often overloaded, so it comes last.
  // At most 2 Nominatim requests per point, 1.1 s apart (nominatimGate).
  let lake: Lake | null = null;
  const first = await attempt(() => reverseWater(p, signal));
  if (first && !first.bay) {
    lake = first.lake;
  } else {
    const near = await attempt(() => nearbyWater(p, signal, undefined, first?.lake.id));
    if (near && !near.bay) lake = near.lake;
    else lake = first?.lake ?? near?.lake ?? null;
  }
  if (!lake) lake = pickLake(await queryOverpass(p, signal, opts), p);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, lake);
  return lake;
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
