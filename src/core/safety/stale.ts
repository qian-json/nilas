// Stale and filled weather near today. Case 15 in notes/safety-cases.md.
// Open-Meteo's reanalysis archive runs 5 days behind (https://open-meteo.com/en/docs/historical-weather-api),
// and the forecast API fills the recent days. If a feed ends before today, the
// last row is an older day's ice; if a day near today is filled or missing, any
// snow, rain or thaw on it does not show. Dates only, never row positions.

import type { DayWeather } from '../types';
import { recentDates } from './recent';

const DAY_MS = 86_400_000;

/** Whole days from `date` to `today` (0 when they are the same day). */
export function staleDays(date: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / DAY_MS);
}

/**
 * True when today or yesterday is a filled day (DayWeather.filled), or is
 * missing from the weather while the weather has a row before it (a gap inside
 * the season, not the days before the season starts). False with no weather.
 */
export function gapNearToday(weather: readonly DayWeather[] | undefined, today: string): boolean {
  if (!weather || weather.length === 0) return false;
  const byDate = new Map<string, DayWeather>();
  let first: string | null = null;
  for (const w of weather) {
    byDate.set(w.date, w);
    if (first === null || w.date < first) first = w.date;
  }
  for (const date of recentDates(today)) {
    const w = byDate.get(date);
    if (w) {
      if (w.filled === true) return true;
    } else if (first !== null && first < date) {
      return true;
    }
  }
  return false;
}
