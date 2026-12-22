// The safety review: the last step of every ice story. It runs after the ice
// model and after any learned correction, reads the days it is given, and can
// only lower the answer. Cases and sources: notes/safety-cases.md.

import type { CautionId, DayWeather, DepthClass, HeldBack, IceDay, IceStory, Lake } from '../types';
import { THRESHOLDS_CM } from '../ice/params';
import { VERDICT_RANK, clearEquivalentCm, moreCautious, verdictFor } from './rules';
import { CLASSES_TRIED, asClass, lacksOutline, waterBodyReason, type WaterBodyFacts } from './water';
import { coldDrop, recentReason } from './recent';
import { seasonReason } from './season';
import { gapNearToday, staleDays } from './stale';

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
 * 6. Water body (src/core/safety/water.ts), when `lake` is given: salt, tidal or
 *    sea water, a bay or strait not shown to be fresh, or flowing water gives
 *    "not yet" at any thickness, open water included, and with no row for today.
 *    It outranks every other reason: the lake model does not apply there.
 * 7. Stale weather (src/core/safety/stale.ts): the row the answer would come from
 *    is dated before today (the weather ends early, or has no row for today).
 *    "Not yet" at any thickness, open water included, with the date the weather
 *    ends; the old row stays the story's today so the screen can date its numbers.
 *    It outranks every reason but a water body.
 * Caution: every open-water answer gets 'ice-on-open-water' as its first caution:
 * shore ice or skim ice beside "no ice today" must not read as permission, so the
 * person is told to stay off any ice they can see. A sharp cold drop into today
 * or yesterday adds 'cold-drop' to any answer with ice in the band. Open water at the end of today after a row with
 * ice adds 'melts-today'. A lake with no outline adds 'no-outline'. A filled or
 * missing day of weather today or yesterday adds 'filled-weather' to any answer
 * but a stale one, which already says the weather for today is missing.
 */
export function reviewStory(story: IceStory, today: string, weather?: readonly DayWeather[], lake?: WaterBodyFacts): IceStory {
  const i = todayIndex(story.days, today);
  const day = i >= 0 ? story.days[i]! : null;
  const prev = i > 0 ? story.days[i - 1]! : null;
  const water = lake ? waterBodyReason(lake) : null;
  // No row for today: nothing to review. The answer is "not yet" with no numbers,
  // and the story keeps its shape (no heldBack, no cautions), except that a
  // refused water body keeps its reason.
  if (!day) {
    if (water) return { ...story, today: null, verdict: 'not-yet', heldBack: { reason: water, lowCm: 0 } };
    return { ...story, today: null, verdict: 'not-yet' };
  }

  // The rule on total ice alone, as the app first had it. The sentences for
  // "not yet" say the low end is under 4 inches, so whenever this rule says
  // "maybe" and the review lowers it, the review must say why (heldBack).
  const totalRule = verdictFor(day ? day.ice : null);
  let verdict = moreCautious(story.verdict, totalRule);
  let heldBack: HeldBack | null = null;
  const cautions: CautionId[] = [];

  if (water) {
    verdict = 'not-yet';
    const startClear = Math.min(prev ? lowEndClearCm(prev) : 0, lowEndClearCm(day));
    heldBack = { reason: water, lowCm: round1(Math.max(0, startClear)) };
  } else if (day.date < today) {
    // Nothing is known about the ice at the start of today, so the low end judged is 0.
    verdict = 'not-yet';
    heldBack = { reason: 'stale-weather', lowCm: 0, weatherEndsOn: day.date, daysBehind: staleDays(day.date, today) };
  } else if (totalRule === 'maybe-drill') {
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
  if (lake && lacksOutline(lake)) cautions.push('no-outline');
  if (heldBack?.reason !== 'stale-weather' && gapNearToday(weather, today)) cautions.push('filled-weather');

  // Case 19: open water, first, so the screen shows it right after the open-water sentence.
  if (verdict === 'open-water') cautions.unshift('ice-on-open-water');

  return { ...story, today: day, verdict, heldBack, cautions };
}

/** Most cautious first: the lower answer, then less ice at the low end today. */
function moreCautiousStory(a: IceStory, b: IceStory): IceStory {
  const ra = VERDICT_RANK[a.verdict];
  const rb = VERDICT_RANK[b.verdict];
  if (rb !== ra) return rb < ra ? b : a;
  const la = a.today ? a.today.ice.low : -Infinity;
  const lb = b.today ? b.today.ice.low : -Infinity;
  return lb < la ? b : a;
}

/**
 * The review for a lake, as growIce runs it. For a lake with an outline (or a
 * lake object with no ring field) this is reviewStory with the lake. For a lake
 * with no outline the size class is not known, and the size class decides the
 * freeze-up and the snow: `rerun` runs the whole estimate for each size class
 * (CLASSES_TRIED, with the outline question settled), and the answer is the run
 * with the most cautious answer and, among those, the least ice at the low end
 * today. On a tie the larger class wins. The answer adds the 'no-outline' caution.
 * No one size class is the most cautious on every day: on the 1,439 readings of
 * the cached backtest, 'large' gave the lowest low end on 940 and was above
 * another class on 499, by up to 24.1 cm (scripts/safety/classes.ts).
 */
export function reviewForLake<L extends Pick<Lake, 'depthClass'> & WaterBodyFacts>(
  story: IceStory,
  today: string,
  weather: readonly DayWeather[],
  lake: L,
  rerun: (lake: L) => IceStory,
): IceStory {
  if (!lacksOutline(lake)) return reviewStory(story, today, weather, lake);
  const runs = CLASSES_TRIED.map((c: DepthClass) => rerun(asClass(lake, c)));
  const best = runs.reduce(moreCautiousStory);
  if (!best.today) return best;
  return { ...best, cautions: [...(best.cautions ?? []), 'no-outline'] };
}

/** The answer the app would give if `date` were today. For replays and the backtest. */
export function verdictOnDay(story: IceStory, date: string, weather?: readonly DayWeather[]): IceStory {
  return reviewStory({ ...story, verdict: 'maybe-drill' }, date, weather);
}
