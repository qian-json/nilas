// The water-body gate (case 10 in notes/safety-cases.md). The ice model is a
// model of fresh lake ice. On salt or tidal water, on a bay or strait of the
// sea, and on flowing water it does not apply, so the answer is "not yet" at
// any thickness, with the reason. The lake lookup (src/core/lake) already
// tries to answer "not a lake" for these; this gate reads what the lookup
// hands the estimate and refuses again, so a lookup miss cannot become "maybe".
//
// Sources:
// - Environment and Climate Change Canada, Ice strength overview: "Salt water
//   ice is not as strong as fresh water ice of the same thickness."
//   https://www.canada.ca/en/environment-climate-change/services/ice-forecasts-observations/latest-conditions/educational-resources/sea/strength-overview.html
// - Minnesota DNR, Ice safety: "Ice formed over flowing water and currents is
//   often dangerous." https://www.dnr.state.mn.us/safety/ice/index.html

import type { DepthClass, HeldBackReason, Lake, LatLon, SaltClass } from '../types';

/** The facts the gate reads. Every field is optional: the backtest passes only size and centre. */
export interface WaterBodyFacts {
  name?: string | null;
  ring?: readonly LatLon[];
  waterTag?: string;
  salt?: SaltClass | null;
}

export type WaterBodyReason = Extract<HeldBackReason, 'salt-water' | 'sea-bay' | 'flowing-water'>;

export const WATER_BODY_REASONS: readonly WaterBodyReason[] = ['salt-water', 'sea-bay', 'flowing-water'];

export function isWaterBodyReason(r: HeldBackReason): r is WaterBodyReason {
  return (WATER_BODY_REASONS as readonly string[]).includes(r);
}

/** water=* and natural=* values of moving water (as FLOWING_WATER in src/core/lake/water.ts, plus tidal_channel). */
const FLOWING_VALUES = new Set([
  'river', 'riverbank', 'canal', 'stream', 'brook', 'ditch', 'drain', 'lock', 'fish_pass', 'rapids', 'tidal_channel',
]);

/** Tag values of a part of the sea, or of water that may be one: a bay, a strait, a fjord, a sound, the sea. */
const SEA_VALUES = new Set(['bay', 'strait', 'sea', 'ocean', 'fjord', 'sound']);

/**
 * Names that mark salt water. Word-bounded so that "Saltdal" or "Salzach" do not match.
 * "Great Salt Lake", "Laguna Salada", "Lac Salé", "Salzsee", "Солёное озеро".
 */
const SALT_NAME = /(^|[^\p{L}])(salt|salty|salad[ao]|sal[ée]e?|salzsee|сол[её]ное)([^\p{L}]|$)/iu;

/**
 * Names that mark a part of the sea. Word-bounded. "meer" is left out: in Dutch
 * it means lake (IJsselmeer). "bay" is left out: lakes have bays of that name
 * (Saginaw Bay, Whitefish Bay), so a bay is judged by its tag and salt field.
 * 湾 (bay, gulf) appears in the names of sea bays, not of lakes (湖).
 */
const SEA_NAME =
  /(^|[^\p{L}])(gulf|golfe|golfo|sea|ocean|oc[eé]an|oc[eé]ano|fjord|fjorden|fiord|sound|strait|straits|estuary|firth|sund|sundet|mer|mar|море|океан|пролив|залив)([^\p{L}]|$)|fjorden$|湾|灣/iu;

/**
 * Names that mark flowing water. Word-bounded; the Finnish -joki, Swedish -älven
 * and the CJK river signs only at the end of the name, so "Jokijärvi" and
 * 河口湖 (a lake whose name holds 河) pass.
 */
const FLOW_NAME =
  /(^|[^\p{L}])(river|creek|canal|channel|stream|brook|rivi[eè]re|fleuve|r[ií]o|fluss|kanal|kanaal|canale|река|канал|канавка|протока)([^\p{L}]|$)|joki$|älven$|[川河江]$/iu;

function splitTag(tag: string | undefined): { key: string; value: string } | null {
  if (!tag) return null;
  const at = tag.indexOf('=');
  if (at <= 0) return null;
  return { key: tag.slice(0, at).trim().toLowerCase(), value: tag.slice(at + 1).trim().toLowerCase() };
}

/**
 * Why the lake model does not apply to this water body, or null. In order:
 * 1. salt-water: the salt field says salt, tidal or ocean (the lookup read the tags).
 * 2. flowing-water: the tag is waterway=*, or a water=* or natural=* value of moving water.
 * 3. sea-bay: the tag is a bay, strait, fjord, sound, sea or ocean, and the salt
 *    field does not say fresh. A bay of a lake passes only when the lookup showed
 *    it fresh (by its tags or the ground height), as it does for Saginaw Bay.
 * 4. Names, when the salt field does not say fresh: a salt word gives salt-water,
 *    a sea word gives sea-bay.
 * 5. Names, when there is no tag: a river word gives flowing-water.
 * A still-water tag or a fresh salt field outranks the name, so a reservoir named
 * after a river and the Curonian Lagoon ("Куршский залив", water=lagoon) pass.
 */
export function waterBodyReason(lake: WaterBodyFacts): WaterBodyReason | null {
  const salt = lake.salt ?? null;
  if (salt === 'salt' || salt === 'tidal' || salt === 'ocean') return 'salt-water';

  const tag = splitTag(lake.waterTag);
  if (tag) {
    if (tag.key === 'waterway') return 'flowing-water';
    if ((tag.key === 'water' || tag.key === 'natural') && FLOWING_VALUES.has(tag.value)) return 'flowing-water';
    const seaTag = SEA_VALUES.has(tag.value) && (tag.key === 'natural' || tag.key === 'water' || tag.key === 'place');
    if (seaTag && salt !== 'fresh') return 'sea-bay';
  }

  const name = (lake.name ?? '').trim();
  if (name && salt !== 'fresh') {
    if (SALT_NAME.test(name)) return 'salt-water';
    if (SEA_NAME.test(name)) return 'sea-bay';
  }
  if (name && !tag && FLOW_NAME.test(name)) return 'flowing-water';
  return null;
}

/**
 * True when the lookup gave this lake no outline (fewer than 3 points), so its
 * size is not known. A lake object with no ring field at all (the backtest
 * passes only size and centre) is not judged.
 */
export function lacksOutline(lake: WaterBodyFacts): boolean {
  return Array.isArray(lake.ring) && lake.ring.length < 3;
}

/** Size classes tried for a lake with no outline. On a tie the first wins: the largest lake freezes last. */
export const CLASSES_TRIED: readonly DepthClass[] = ['large', 'small', 'pond'];

/** The lake object for one size class, with the outline question settled, so the run does not ask it again. */
export function asClass<L extends Pick<Lake, 'depthClass'> & WaterBodyFacts>(lake: L, depthClass: DepthClass): L {
  const copy = { ...lake, depthClass };
  delete copy.ring;
  return copy;
}
