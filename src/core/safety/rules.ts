// The verdict rule and the order of caution. Pure functions, no DOM.
// Every rule here can only make the answer more cautious. Cases and sources: notes/safety-cases.md.

import type { Band, Verdict } from '../types';
import { THRESHOLDS_CM } from '../ice/params';

/**
 * Strength of white (snow) ice as a share of new clear ice. Minnesota DNR:
 * white ice is "only about half as strong as new, clear ice"; double the
 * guidelines on white ice. https://www.dnr.state.mn.us/safety/ice/thickness.html
 */
export const WHITE_ICE_STRENGTH = 0.5;

/**
 * Early ice: for this many days after the low end of the band freezes, or
 * freezes again after melting out, the answer is "not yet" at any thickness.
 * The number is a call made for Nilas, not an agency figure: the Minnesota DNR
 * says early ice varies across the same lake and gives no number of days, and
 * the model's freeze-up date misses by 5 days at the median (notes/baseline.md).
 */
export const NEW_ICE_DAYS = 7;

/**
 * Decaying ice: a thaw day in this many days, ending today, on ice that has
 * thinned from its peak gives "not yet". Minnesota DNR: thickness guidelines do
 * not apply to honeycomb ice, which forms when ice thaws. The number is a call made for Nilas.
 */
export const THAW_WINDOW_DAYS = 7;

/**
 * Recent weather: the thaw, rain and heavy-snow rules read today and the day
 * before it (48 hours of daily data). The cold-drop caution reads drops into
 * today or yesterday. A call made for Nilas from the CRREL wording: 24 hours or
 * more above freezing, and brittle ice for 24 hours or more after a sharp drop.
 * https://webarchive.library.unt.edu/eot2008/20080922173326/http://www.crrel.usace.army.mil/ierd/ice_safety/safety.html
 */
export const RECENT_DAYS = 2;

/**
 * Rain that counts, mm in one day. 1 mm is the wet-day line of the ETCCDI
 * climate indices (http://etccdi.pacificclimate.org/list_27_indices.shtml);
 * it keeps the trace amounts that reanalysis reports on dry days out.
 */
export const RAIN_MM = 1;

/**
 * Heavy new snow, cm over today and yesterday together. The US National Weather
 * Service calls 6 inches (15 cm) or more in 24 hours heavy snow
 * (https://forecast.weather.gov/glossary.php?word=HEAVY+SNOW); summing 2 days
 * also catches a storm that crosses midnight. CRREL: heavy new snow can push
 * the ice below the water line and flood it with slush.
 */
export const HEAVY_SNOW_CM = 15;

/**
 * A sharp cold drop: the daily mean air temperature falls by this many °C or
 * more from one day to the next. CRREL gives no number for a "rapid, large"
 * drop; 10 °C (18 °F) is a call made for Nilas.
 */
export const COLD_DROP_C = 10;

/**
 * Lower is more cautious. "open-water" sits between the other two: it tells a
 * person there is no ice to stand on, which is less cautious than "not yet"
 * (stay off) and more cautious than "maybe" (drill and measure).
 */
export const VERDICT_RANK: Record<Verdict, number> = { 'not-yet': 0, 'open-water': 1, 'maybe-drill': 2 };

/** The more cautious of two answers. */
export function moreCautious(a: Verdict, b: Verdict): Verdict {
  return VERDICT_RANK[b] < VERDICT_RANK[a] ? b : a;
}

/** Thickness of clear ice that white ice of this total stands for: clear + 0.5 × white. */
export function clearEquivalentCm(totalCm: number, whiteCm: number): number {
  const total = Math.max(0, totalCm);
  const white = Math.min(Math.max(0, whiteCm), total);
  return total - (1 - WHITE_ICE_STRENGTH) * white;
}

/**
 * Verdict from the cautious (low) end of a band. Never "safe".
 * No ice anywhere in the band: open water. Low end, with its white ice
 * counted at half, under the walking threshold: not yet. Otherwise: maybe,
 * drill and measure. With no white ice and finite numbers this is the rule
 * the app started with.
 */
export function verdictFor(ice: Band | null, whiteIceCm = 0): Verdict {
  if (ice === null) return 'not-yet';
  if (ice.high <= 0) return 'open-water';
  // Written as "not at least" so a missing or broken number gives "not yet".
  if (!(clearEquivalentCm(ice.low, whiteIceCm) >= THRESHOLDS_CM.walk)) return 'not-yet';
  return 'maybe-drill';
}
