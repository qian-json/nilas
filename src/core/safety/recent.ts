// Weather of the last 2 days: thaw, rain, slush, heavy new snow, and a sharp
// cold drop. Each rule reads dates (never row positions or months), so a gap in
// the weather does not shift "today" and southern lakes work the same way.
// Today's weather comes from the forecast and counts like any other day: a
// forecast thaw makes the answer more cautious. Cases and sources:
// notes/safety-cases.md, cases 5 to 9.

import type { DayWeather, HeldBackReason, IceDay } from '../types';
import { COLD_DROP_C, HEAVY_SNOW_CM, RAIN_MM, RECENT_DAYS } from './rules';

const DAY_MS = 86_400_000;
const shift = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The dates of the recent window: today and the RECENT_DAYS - 1 days before it, oldest first. */
export function recentDates(today: string): string[] {
  return Array.from({ length: RECENT_DAYS }, (_, k) => shift(today, k - (RECENT_DAYS - 1)));
}

function byDate(weather: readonly DayWeather[] | undefined): Map<string, DayWeather> {
  const m = new Map<string, DayWeather>();
  for (const w of weather ?? []) m.set(w.date, w);
  return m;
}

/** Model slush (flooded snow not yet frozen) on the low or middle run at the end of this day, cm. */
function slushOn(d: IceDay | undefined): number {
  const s = d?.slushCm;
  if (!s) return 0;
  return Math.max(finite(s.low) ? s.low : 0, finite(s.mid) ? s.mid : 0);
}

/**
 * The recent-weather rule for row i, read as of `today`, or null when none applies.
 * Checked in this order, and the first that applies names the reason:
 * - thaw: the day's lowest air temperature was above 0 °C on today or yesterday,
 *   so the air stayed above freezing for a whole day (CRREL: 24 hours or more
 *   above freezing, stay off).
 * - rain: RAIN_MM or more of rain on today or yesterday. Applies only to weather
 *   that carries DayWeather.rainMm.
 * - slush: the model holds slush on its low or middle run at the end of today or
 *   at the end of yesterday (the start of today). Applies only to days that
 *   carry IceDay.slushCm.
 * - heavy-snow: HEAVY_SNOW_CM or more of new snow over today and yesterday together.
 */
export function recentReason(
  days: readonly IceDay[],
  i: number,
  today: string,
  weather?: readonly DayWeather[],
): Extract<HeldBackReason, 'thaw' | 'rain' | 'slush' | 'heavy-snow'> | null {
  const wx = byDate(weather);
  const window = recentDates(today).map((d) => wx.get(d)).filter((w): w is DayWeather => w !== undefined);

  if (window.some((w) => finite(w.tMin) && w.tMin > 0)) return 'thaw';
  if (window.some((w) => finite(w.rainMm) && w.rainMm >= RAIN_MM)) return 'rain';

  const day = i >= 0 ? days[i] : undefined;
  const prev = i > 0 ? days[i - 1] : undefined;
  // The row before today stands for the start of today only when it is dated yesterday.
  const prevIsYesterday = prev !== undefined && day !== undefined && prev.date === shift(day.date, -1);
  if (slushOn(day) > 0 || (prevIsYesterday && slushOn(prev) > 0)) return 'slush';

  let snow = 0;
  for (const w of window) if (finite(w.snowfallCm) && w.snowfallCm > 0) snow += w.snowfallCm;
  if (snow >= HEAVY_SNOW_CM) return 'heavy-snow';
  return null;
}

/**
 * True when the daily mean air temperature fell by COLD_DROP_C or more from one
 * day to the next, the later day being today or yesterday. CRREL: a rapid, large
 * drop in air temperature makes an ice sheet brittle for 24 hours or more.
 * A missing day on either side is not a drop.
 */
export function coldDrop(weather: readonly DayWeather[] | undefined, today: string): boolean {
  const wx = byDate(weather);
  for (const date of recentDates(today)) {
    const a = wx.get(shift(date, -1))?.tMean;
    const b = wx.get(date)?.tMean;
    if (finite(a) && finite(b) && a - b >= COLD_DROP_C) return true;
  }
  return false;
}
