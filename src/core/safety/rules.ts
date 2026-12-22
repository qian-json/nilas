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
