// Early ice and decaying ice. Both rules read the days of the story (and the
// weather, when given), never a month or a hemisphere, so they work the same in
// the southern hemisphere. Cases and sources: notes/safety-cases.md, cases 3 and 4.

import type { DayWeather, HeldBackReason, IceDay } from '../types';
import { NEW_ICE_DAYS, THAW_WINDOW_DAYS } from './rules';

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** True when the low end of the band has no ice (a track has not frozen, or melted out). */
const noIceAtLowEnd = (d: IceDay): boolean => !(d.ice.low > 0);

/**
 * Index of the first row of the ice cover that today's low end stands on: the
 * row after the last one, up to row i, with no ice at the low end. The model
 * starts every season on open water, so with no such row the cover starts at
 * row 0. Returns -1 when row i itself has no ice at the low end.
 */
export function coverStartIndex(days: readonly IceDay[], i: number): number {
  if (i < 0 || noIceAtLowEnd(days[i]!)) return -1;
  let j = i;
  while (j > 0 && !noIceAtLowEnd(days[j - 1]!)) j--;
  return j;
}

/** Days from the latest freeze or refreeze of the low end to `today`. Null when the low end has no ice. */
export function daysSinceLowEndFroze(days: readonly IceDay[], i: number, today: string): number | null {
  const j = coverStartIndex(days, i);
  return j < 0 ? null : daysBetween(days[j]!.date, today);
}

/**
 * Dates in the thaw window (today and the THAW_WINDOW_DAYS - 1 days before it)
 * that count as thaw days: the daily mean air temperature was above 0 °C, or
 * any of the three ice estimates was thinner at the end of the day than at the
 * end of the day before (the ice model melts ice only on days above 0 °C).
 */
export function thawDays(days: readonly IceDay[], i: number, today: string, weather?: readonly DayWeather[]): string[] {
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - (THAW_WINDOW_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  const out = new Set<string>();
  for (const w of weather ?? []) {
    if (w.date >= from && w.date <= today && typeof w.tMean === 'number' && w.tMean > 0) out.add(w.date);
  }
  for (let k = 1; k <= i; k++) {
    const d = days[k]!;
    if (d.date < from || d.date > today) continue;
    const p = days[k - 1]!;
    if (d.ice.low < p.ice.low || d.ice.mid < p.ice.mid || d.ice.high < p.ice.high) out.add(d.date);
  }
  return [...out].sort();
}

/**
 * The early-ice and decaying-ice rules for row i, read as of `today`.
 * new-ice: the low end froze, or froze again, NEW_ICE_DAYS days ago or less.
 * decaying-ice: the low end at the start of today is below its highest value
 * at the end of a day before today since it froze, and there was a thaw day in the last THAW_WINDOW_DAYS days.
 * Returns null when neither applies.
 */
export function seasonReason(
  days: readonly IceDay[],
  i: number,
  today: string,
  weather?: readonly DayWeather[],
): Extract<HeldBackReason, 'new-ice' | 'decaying-ice'> | null {
  const j = coverStartIndex(days, i);
  // No ice at the low end today: the thickness rule already gives "not yet".
  if (j < 0) return null;
  if (daysBetween(days[j]!.date, today) <= NEW_ICE_DAYS) return 'new-ice';

  // The peak comes from the ends of the days before today. Today's end comes
  // from the forecast; growth during today is not a peak the ice thinned from.
  // A cover that starts today has only today's row.
  let peak = 0;
  for (let k = j; k <= (i > j ? i - 1 : i); k++) peak = Math.max(peak, days[k]!.ice.low);
  const startOfToday = i > 0 ? Math.min(days[i - 1]!.ice.low, days[i]!.ice.low) : days[i]!.ice.low;
  if (startOfToday < peak && thawDays(days, i, today, weather).length > 0) return 'decaying-ice';
  return null;
}
