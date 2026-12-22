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
  /** True if the river's destination=* tag names the sea (see flowsToSea). */
  toSea?: boolean;
}

/**
 * Why a point counts as salt or tidal water.
 * - salt       the water's tags say salt=yes (Great Salt Lake)
 * - tidal      tidal=yes (Chesapeake Bay)
 * - ocean      ocean=yes or sea=yes (Bay of Fundy, Gulf of Maine), or
 *              place=sea or place=ocean
 * - sea-level  a bay or strait with no tag that settles it, or no mapped
 *              water at all, at a point whose ground height is at sea level
 *              or below (SEA_LEVEL_MAX_M) in Open-Meteo's elevation model
 *              (Gulf of Bothnia, Tokyo Bay, open Hudson Bay)
 * - estuary    a river line that ends in the sea, at a point at sea level
 *              (Río de la Plata, mapped as a river 200 km wide)
 */
export type SeaEvidence = 'salt' | 'tidal' | 'ocean' | 'sea-level' | 'estuary';

/** Salt or tidal water found at a point: a sea, a gulf, a tidal bay, an estuary or a salt lake. */
export interface SeaWater {
  /** OpenStreetMap id, as Lake ids are written; null when no mapped object holds the point. */
  id: string | null;
  name: string | null;
  /** The OpenStreetMap value (bay, strait, lake, river), or 'sea' when nothing is mapped there. */
  type: string;
  evidence: SeaEvidence;
  /** Ground height at the point (m) from Open-Meteo, when it was asked. */
  elevationM?: number;
  /**
   * Not set on a sea answer. Present so that code that reads
   * OtherWaterError.water.sure for rivers also compiles for the sea.
   */
  sure?: undefined;
  /** As `sure`: a FlowingWater field, never set here. */
  distanceM?: undefined;
}

/**
 * Highest ground height (m) at a point that still counts as sea level.
 * Open-Meteo's elevation model (Copernicus DEM, 90 m) gave exactly 0 m at
 * every sea point of the sweep of 22 December 2026 (Hudson Bay, Bothnia,
 * Tokyo Bay, Puget Sound and 10 more) and -28 m on the Caspian; the lowest
 * fresh lake bay was Lake Ladoga at 4 m. Lakes at sea level (Mälaren,
 * IJsselmeer, the Curonian Lagoon) also read 0 m, so the height is asked
 * only about a bay, strait or river line whose tags do not settle it.
 */
export const SEA_LEVEL_MAX_M = 0.5;

/** What a water body's own tags say about salt water. */
export type SaltTags = 'salt' | 'tidal' | 'ocean' | 'fresh' | 'low' | null;

/**
 * Reads OpenStreetMap tags (Nominatim's extratags) for salt water.
 * 'salt', 'tidal' and 'ocean' as in SeaEvidence. salt=* is read first:
 * Lake Ladoga carries both salt=no and tidal=yes, and salt=no wins.
 * 'fresh' when the tags say the water is not the sea: salt=no, tidal=no,
 * a water=* value of still
 * water (lake, lagoon, reservoir and so on), or an ele=* above
 * SEA_LEVEL_MAX_M. 'low' for an ele=* at sea level or below, which is
 * evidence for a bay but not for a lake (lakes below sea level exist).
 * null when the tags say nothing either way.
 */
export function saltTags(tags: Record<string, string> | null | undefined): SaltTags {
  const t = tags ?? {};
  if (t.salt === 'yes') return 'salt';
  if (t.salt === 'no') return 'fresh';
  if (t.tidal === 'yes') return 'tidal';
  if (t.ocean === 'yes' || t.sea === 'yes' || t.water === 'sea') return 'ocean';
  if (t.tidal === 'no') return 'fresh';
  if (t.water && STILL_WATER.has(t.water)) return 'fresh';
  const ele = Number.parseFloat(t.ele ?? '');
  if (Number.isFinite(ele)) return ele > SEA_LEVEL_MAX_M ? 'fresh' : 'low';
  return null;
}

/**
 * True if a river's destination=* tag names a sea, an ocean, a gulf or a
 * bay, in the languages the sweep met (Río de la Plata: "Atlantic Ocean").
 */
export function flowsToSea(destination: string | undefined): boolean {
  if (!destination) return false;
  return /\b(ocean|sea|gulf|bay)\b|oc[eé]an|oceano|ozean|\bmar\b|\bmer\b|\bmeer\b|\bgolf[eo]?\b|море|океан|залив/i.test(destination);
}

/**
 * Kinds of water that are not a lake.
 * - river: flowing water (rivers, canals, streams)
 * - sea: salt or tidal water (seas, gulfs, tidal bays, fjords, estuaries,
 *   salt lakes). Nilas does not estimate sea ice: salt water freezes at a
 *   lower temperature and its ice holds brine, so the lake model does not apply.
 */
export type OtherWaterKind = 'river' | 'sea';

/** The water an OtherWaterError is about. */
export type OtherWater = FlowingWater | SeaWater;

/**
 * Thrown by lakeAt when the point is on water that Nilas does not estimate,
 * such as a river or the sea. Not a failure: the lookup worked and the
 * answer is that this water is not a lake. `kind` says what the water is;
 * `water` is a FlowingWater for 'river' and a SeaWater for 'sea'.
 */
export class OtherWaterError extends Error {
  readonly kind: OtherWaterKind;

  constructor(readonly water: OtherWater, kind: OtherWaterKind = 'river') {
    super(
      kind === 'sea'
        ? `Salt or tidal water at this point: ${water.name ?? 'unnamed'} (${water.type}, ${water.evidence})`
        : `Flowing water at this point: ${water.name ?? 'unnamed'} (${water.type}, ${water.evidence}` +
            `${(water as FlowingWater).sure === false ? ', a lake not ruled out' : ''})`,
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
