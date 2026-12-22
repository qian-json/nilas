// Stands in for src/core/safety in tests of scripts/learn/apprule.ts: answers "not-yet"
// unless the day's low end is 30 cm or more, and records the story it was given.
import type { DayWeather, IceStory } from '../../../src/core/types';

export const seen: { date: string; low: number | null; weatherDays: number }[] = [];

export function verdictOnDay(story: IceStory, date: string, weather?: readonly DayWeather[]): IceStory {
  let low: number | null = null;
  for (const d of story.days) if (d.date <= date) low = d.ice.low;
  seen.push({ date, low, weatherDays: weather?.length ?? 0 });
  return { ...story, verdict: low !== null && low >= 30 ? 'maybe-drill' : 'not-yet' };
}
