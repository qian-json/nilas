// Puts corrected bands into a physics story. The app's hook and the ship gate's verdict
// export (scripts/learn/verdicts.ts) both use this, so the gate judges the bands the app
// would show. Pure, no DOM.

import type { Band, IceDay, IceStory } from '../../types';

/**
 * A corrected band is used only if every number is finite and 0 <= low <= mid <= high.
 * Anything else keeps the physics band for that day.
 */
export function validBand(b: Band | null | undefined): b is Band {
  return (
    !!b &&
    Number.isFinite(b.low) &&
    Number.isFinite(b.mid) &&
    Number.isFinite(b.high) &&
    b.low >= 0 &&
    b.low <= b.mid &&
    b.mid <= b.high
  );
}

/**
 * Returns a new story in which each day takes the band `bandOf` gives it. The input is
 * not changed. Rules:
 * - A day whose physics band has no ice (high <= 0) keeps it: a correction never creates ice.
 * - A missing or invalid band (see validBand) keeps the physics band.
 * - White ice, slush and snow stay as the physics run gave them; the safety review caps
 *   white ice at the low end.
 * - `today` points at the same day of the new story. The verdict is not recomputed here:
 *   the safety review runs after this step.
 */
export function withBands(story: IceStory, bandOf: (day: IceDay, index: number) => Band | null): IceStory {
  let changed = false;
  const days = story.days.map((d, i): IceDay => {
    if (!(d.ice.high > 0)) return d;
    const b = bandOf(d, i);
    if (!validBand(b)) return d;
    changed = true;
    return { ...d, ice: { low: b.low, mid: b.mid, high: b.high }, frozen: b.high > 0 };
  });
  if (!changed) return story;
  let today: IceDay | null = null;
  if (story.today) {
    const at = story.days.indexOf(story.today);
    const i = at >= 0 ? at : story.days.map((d) => d.date).lastIndexOf(story.today.date);
    today = i >= 0 ? days[i]! : story.today;
  }
  return { ...story, days, today };
}
