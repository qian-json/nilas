// The safety review: the last step of every ice story. It runs after the ice
// model and after any learned correction, reads the days it is given, and can
// only lower the answer. Cases and sources: notes/safety-cases.md.

import type { CautionId, DayWeather, HeldBack, IceDay, IceStory } from '../types';
import { THRESHOLDS_CM } from '../ice/params';
import { clearEquivalentCm, moreCautious, verdictFor } from './rules';
import { coldDrop, recentReason } from './recent';
import { seasonReason } from './season';

const round1 = (n: number) => Math.round(n * 10) / 10;

/** White ice the review counts against the low end: the larger of the two figures a day carries. */
export function whiteForLowEnd(d: IceDay): number {
  const low = d.whiteIceLowCm;
  return Math.max(d.whiteIceCm, typeof low === 'number' && Number.isFinite(low) ? low : 0);
}

/** Clear-ice equivalent of a day's low end. */
export function lowEndClearCm(d: IceDay): number {
  return clearEquivalentCm(d.ice.low, whiteForLowEnd(d));
}

/** The row the answer is for: the one dated `today`, or the last one before it. */
function todayIndex(days: IceDay[], today: string): number {
  let at = -1;
  for (let i = 0; i < days.length; i++) if (days[i]!.date <= today) at = i;
  return at;
}

/**
 * Reviews a story for `today` (YYYY-MM-DD) and returns a new story; the input is not changed.
 *
 * Rules (each can only lower the answer):
 * 1. White ice counts at half the strength of clear ice (Minnesota DNR).
 * 2. The answer is for the start of today. A day's row holds the ice at the end
 *    of that day, grown from that day's weather, and today's weather comes from
 *    the forecast. The start of today is the end of the row before it, so the
 *    low end judged is the lower of the two rows. With no row before today the
 *    start of today has no known ice.
 * 3. Early ice: the low end froze, or froze again, 7 days ago or less (read
 *    from the days, so a melt-out and refreeze counts; not from freezeUp).
 * 4. Decaying ice: the low end at the start of today is below its peak since it
 *    froze, and a thaw day falls in the last 7 days. `weather`, when given, adds
 *    days with a mean above 0 °C to the thaw days the ice band shows.
 * 5. Recent weather (src/core/safety/recent.ts): a whole day above 0 °C, 1 mm
 *    of rain or more, model slush, or 15 cm of new snow or more, on today or
 *    yesterday.
 * Rules 1 and 2 name the reason first, because they state the thickness; then
 * rule 3, then rule 5, then rule 4. Rule 5 goes before rule 4 because its
 * sentences name one event of the last 2 days, which the person can check.
 * Rule 4 also counts any day with a mean above 0 °C, so a whole day above
 * freezing that rule 5 names would most often have given rule 4 as well.
 * Caution: a sharp cold drop into today or yesterday adds 'cold-drop' to any
 * answer with ice in the band. Open water at the end of today after a row with
 * ice adds 'melts-today'.
 */
export function reviewStory(story: IceStory, today: string, weather?: readonly DayWeather[]): IceStory {
  const i = todayIndex(story.days, today);
  const day = i >= 0 ? story.days[i]! : null;
  const prev = i > 0 ? story.days[i - 1]! : null;
  // No row for today: nothing to review. The answer is "not yet" with no numbers,
  // and the story keeps its shape (no heldBack, no cautions).
  if (!day) return { ...story, today: null, verdict: 'not-yet' };

  // The rule on total ice alone, as the app first had it. The sentences for
  // "not yet" say the low end is under 4 inches, so whenever this rule says
  // "maybe" and the review lowers it, the review must say why (heldBack).
  const totalRule = verdictFor(day ? day.ice : null);
  let verdict = moreCautious(story.verdict, totalRule);
  let heldBack: HeldBack | null = null;
  const cautions: CautionId[] = [];

  if (day && totalRule === 'maybe-drill') {
    const walk = THRESHOLDS_CM.walk;
    const endClear = lowEndClearCm(day);
    const startClear = Math.min(prev ? lowEndClearCm(prev) : 0, endClear);
    const startTotal = Math.min(prev ? Math.max(0, prev.ice.low) : 0, day.ice.low);

    if (!(startClear >= walk)) {
      verdict = 'not-yet';
      // White ice is the reason when counting it whole would have passed at the start of
      // today, or when it holds even the end of today under the line. Otherwise the reason
      // is that the ice reaches the line only from today's growth.
      const reason = startTotal >= walk || !(endClear >= walk) ? 'white-ice' : 'grows-today';
      heldBack = { reason, lowCm: round1(Math.max(0, startClear)) };
    } else if (verdict === 'maybe-drill') {
      const season = seasonReason(story.days, i, today, weather);
      const reason =
        season === 'new-ice' ? season : (recentReason(story.days, i, today, weather) ?? season);
      if (reason !== null) {
        verdict = 'not-yet';
        heldBack = { reason, lowCm: round1(startClear) };
      } else if (whiteForLowEnd(day) > 0 || (prev !== null && whiteForLowEnd(prev) > 0)) {
        cautions.push('white-ice-counted');
      }
    }
  }

  if (day.ice.high > 0 && coldDrop(weather, today)) cautions.push('cold-drop');
  // Open water at the end of today with ice in the band at the start of it: the
  // last ice melts during today. The answer stays open water (no amount to show),
  // and the caution tells the person to stay off what is left.
  if (verdict === 'open-water' && prev !== null && prev.ice.high > 0) cautions.push('melts-today');

  return { ...story, today: day, verdict, heldBack, cautions };
}

/** The answer the app would give if `date` were today. For replays and the backtest. */
export function verdictOnDay(story: IceStory, date: string, weather?: readonly DayWeather[]): IceStory {
  return reviewStory({ ...story, verdict: 'maybe-drill' }, date, weather);
}
