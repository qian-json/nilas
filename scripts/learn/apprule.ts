// The answer the app gives on a day, for the ship gate. It calls the app's own rule:
// src/core/safety's verdictOnDay when that module is in the tree (the safety review the
// app runs last), else src/core/ice's verdictFor on the day's band (what growIce answers
// on a branch without the review). The gate prints which one it used.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verdictFor } from '../../src/core/ice';
import type { DayWeather, IceDay, IceStory, Verdict } from '../../src/core/types';

export interface AppRule {
  /** Which function gives the answer, for the report. */
  name: string;
  verdictOn(story: IceStory, date: string, weather: readonly DayWeather[]): Verdict;
}

const SAFETY = fileURLToPath(new URL('../../src/core/safety/index.ts', import.meta.url));

/** The day that counts as `date`: the row dated `date`, or the last row before it (runSeason's rule). */
export function dayAt(story: IceStory, date: string): IceDay | null {
  let out: IceDay | null = null;
  for (const d of story.days) if (d.date <= date) out = d;
  return out;
}

/** The band-only rule growIce applies without the safety review. */
export const bandRule: AppRule = {
  name: 'verdictFor in src/core/ice (src/core/safety is not in this tree)',
  verdictOn: (story, date) => {
    const d = dayAt(story, date);
    return verdictFor(d ? d.ice : null);
  },
};

type VerdictOnDay = (story: IceStory, date: string, weather?: readonly DayWeather[]) => IceStory;

/** The app's rule in this tree. `safetyPath` is for tests. */
export async function appRule(safetyPath: string = SAFETY): Promise<AppRule> {
  if (!existsSync(safetyPath)) return bandRule;
  // A computed path: the module exists only on branches that carry the safety review.
  const mod = (await import(/* @vite-ignore */ safetyPath)) as { verdictOnDay?: VerdictOnDay };
  const fn = mod.verdictOnDay;
  if (typeof fn !== 'function') throw new Error(`${safetyPath} has no verdictOnDay`);
  return {
    name: 'verdictOnDay in src/core/safety (the safety review the app runs last)',
    verdictOn: (story, date, weather) => fn(story, date, weather).verdict,
  };
}
