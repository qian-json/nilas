// What kind of water an OpenStreetMap object is: still water (a lake), a
// bay, flowing water, or something else. Shared by the Nominatim, Photon
// and Overpass paths so all three reject the same things.
//
// Research note 05 item 7: reject water=river|canal|stream|ditch|lock|
// fish_pass|wastewater and intermittent=yes as lakes. Research note 06
// item 7: a point on moving water gets its own answer, not "no lake".
import type { LatLon } from '../types';

/** water=* values (and Nominatim types) of still water: these can be lakes. */
export const STILL_WATER = new Set(['water', 'lake', 'pond', 'reservoir', 'lagoon', 'basin', 'oxbow']);

/**
 * water=* and waterway=* values of moving water. `riverbank` is the old
 * tagging for a river's outline (waterway=riverbank).
 */
export const FLOWING_WATER = new Set([
  'river', 'riverbank', 'canal', 'stream', 'brook', 'ditch', 'drain', 'lock', 'fish_pass', 'rapids',
]);

/**
 * Flowing water drawn as a line wide enough to tap on: a point within
 * RIVER_NEAR_M of the line counts as on it. Other flowing lines (streams,
 * ditches, drains) are a few metres wide and count within SMALL_NEAR_M.
 */
export const WIDE_FLOWING = new Set(['river', 'canal']);

/**
 * How far (m) from a river or canal's centre line a point still counts as
 * on it. Measured in the sweep of 22 December 2026: points on the
 * St. Lawrence at Quebec City and the Neva lay 283 m and 275 m from the
 * line Nominatim gave; the nearest lake point whose lake was not found
 * (Mjøsa) lay 2.8 km from a river line.
 */
export const RIVER_NEAR_M = 500;
/** As RIVER_NEAR_M, for streams, ditches and drains (m). */
export const SMALL_NEAR_M = 30;

/**
 * still    a lake, pond or reservoir
 * bay      natural=bay
 * flowing  a river, canal, stream, ditch, lock or fish pass
 * other    anything else, including wastewater, fountains, moats and
 *          water marked intermittent=yes
 */
export type WaterClass = 'still' | 'bay' | 'flowing' | 'other';

/** Classifies OpenStreetMap tags (as Overpass returns them). */
export function classifyTags(tags: Record<string, string> | undefined): WaterClass {
  const t = tags ?? {};
  if (t.waterway && FLOWING_WATER.has(t.waterway)) return 'flowing';
  if (t.natural === 'bay') return 'bay';
  if (t.natural !== 'water' && !t.water) return 'other';
  if (t.water && FLOWING_WATER.has(t.water)) return 'flowing';
  if (t.intermittent === 'yes') return 'other';
  if (t.water && !STILL_WATER.has(t.water)) return 'other';
  return 'still';
}

/**
 * Flowing water found at or near a point.
 * - evidence 'area': the point is inside the outline of flowing water
 * - evidence 'line': the point is within RIVER_NEAR_M (rivers, canals) or
 *   SMALL_NEAR_M (streams) of flowing water mapped as a line
 */
export interface FlowingWater {
  /** OpenStreetMap id, as Lake ids are written ("osm:relation/6122656"). */
  id: string;
  name: string | null;
  /** The OpenStreetMap value: river, canal, stream and so on. */
  type: string;
  evidence: 'area' | 'line';
  /** Distance from the point to the line (m); 0 for 'area'. */
  distanceM: number;
  /**
   * False when a lake there cannot be ruled out: the evidence is a line and
   * Overpass, the one service that lists every lake holding a point, did
   * not answer. A river that flows through a lake (the Yahara through Lake
   * Monona) passes within a few hundred metres of points on the lake, so
   * the person should then be told to search for the lake by name.
   * Set by lakeAt; absent on answers read from one service.
   */
  sure?: boolean;
}

/**
 * Kinds of water that are not a lake.
 * - river: flowing water (rivers, canals, streams)
 */
export type OtherWaterKind = 'river';

/**
 * Thrown by lakeAt when the point is on water that Nilas does not estimate,
 * such as a river. Not a failure: the lookup worked and the answer is that
 * this water is not a lake. `kind` says what the water is.
 */
export class OtherWaterError extends Error {
  readonly kind: OtherWaterKind;

  constructor(readonly water: FlowingWater, kind: OtherWaterKind = 'river') {
    super(
      `Flowing water at this point: ${water.name ?? 'unnamed'} (${water.type}, ${water.evidence}` +
        `${water.sure === false ? ', a lake not ruled out' : ''})`,
    );
    this.name = 'OtherWaterError';
    this.kind = kind;
  }
}

const RAD = Math.PI / 180;
const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LON = 111_320;

/**
 * Shortest distance (m) from `p` to a polyline, on a flat projection around
 * `p`. Good to well under 1% within a few kilometres, which is all it is
 * used for.
 */
export function distanceToLineM(p: LatLon, line: LatLon[]): number {
  if (line.length === 0) return Infinity;
  const kx = M_PER_DEG_LON * Math.cos(p.lat * RAD);
  const xy = (q: LatLon) => {
    let dLon = q.lon - p.lon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    return [dLon * kx, (q.lat - p.lat) * M_PER_DEG_LAT] as const;
  };
  if (line.length === 1) return Math.hypot(...xy(line[0]));
  let best = Infinity;
  for (let i = 0; i + 1 < line.length; i++) {
    const [ax, ay] = xy(line[i]);
    const [bx, by] = xy(line[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** How far from a flowing line of this OpenStreetMap type a point counts as on it (m). */
export function nearLimitM(type: string): number {
  return WIDE_FLOWING.has(type) ? RIVER_NEAR_M : SMALL_NEAR_M;
}
