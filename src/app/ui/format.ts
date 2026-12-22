// Pure formatting helpers: no DOM, so they can be tested in node.
// The words come from words.ts; this file works out the numbers and dates.
import type { Band, IceDay, IceStory } from '../../core/types';
import { SAY, WORDS, type DayKind } from './words';
import { THRESHOLDS_CM } from '../../core/ice';
import { highInches } from '../scene/layout';

const CM_PER_IN = 2.54;
const DAY_MS = 86_400_000;

/**
 * The ends of a band. The low end rounds down and the high end up, in whole numbers, so the range only
 * widens. A high end just under 4 inches (10 cm) keeps one decimal: 9.1 cm is 3.6 inches, never 4.
 */
export interface RangeParts { inLo: number; inHi: number; cmLo: number; cmHi: number }

/** The high end in cm, rounded up. Between 9 and 10 cm it has one decimal, so it never reads as the 10 cm minimum. */
function highCm(cm: number): number {
  const up = Math.ceil(cm);
  if (cm >= THRESHOLDS_CM.walk || up < THRESHOLDS_CM.walk) return up;
  return Math.min(THRESHOLDS_CM.walk - 0.1, Math.ceil(Number((cm * 10).toFixed(6))) / 10);
}

export function rangeParts(b: Band): RangeParts | null {
  if (!(b.high >= 0.5)) return null;
  const lo = Math.max(0, b.low);
  return {
    // The verdict compares cm with the 10 cm line; keep the inches on the same side of 4.
    inLo: lo >= THRESHOLDS_CM.walk ? Math.max(4, Math.floor(lo / CM_PER_IN)) : Math.min(3, Math.floor(lo / CM_PER_IN)),
    inHi: Number(highInches(b.high)),
    cmLo: Math.floor(lo),
    cmHi: highCm(b.high),
  };
}

/** One end or the middle of a band, in whole inches and whole centimetres. */
export interface Thickness { inches: number; cm: number }

/** Low, middle and high. Null when the band has no ice. */
export interface BandParts { low: Thickness; mid: Thickness; high: Thickness }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Low, middle and high as written numbers. The ends round outward as in rangeParts (so the low
 * end stays on the same side of 4 inches as the verdict); the middle rounds to the nearest whole
 * number and never falls outside the rounded ends.
 */
export function bandParts(b: Band): BandParts | null {
  const p = rangeParts(b);
  if (!p) return null;
  const lo = Math.max(0, b.low);
  const mid = Number.isFinite(b.mid) ? Math.max(0, b.mid) : (lo + b.high) / 2;
  return {
    low: { inches: p.inLo, cm: p.cmLo },
    mid: { inches: clamp(Math.round(mid / CM_PER_IN), p.inLo, p.inHi), cm: clamp(Math.round(mid), p.cmLo, p.cmHi) },
    high: { inches: p.inHi, cm: p.cmHi },
  };
}

/** Range for a sentence: "3 to 7 inches (9 to 18 cm)". Null when the band has no ice or no number. */
export function iceAmountText(b: Band): string | null {
  const p = rangeParts(b);
  if (p) return SAY.iceAmount(p.inLo, p.inHi, p.cmLo, p.cmHi);
  return b.high > 0 ? SAY.iceTrace : null;
}

/** "14 December" for a YYYY-MM-DD date, whatever the viewer's time zone. */
export function dayLabel(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return date;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

/** "21 December 2026" for a YYYY-MM-DD date, whatever the viewer's time zone. */
export function dayLabelWithYear(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return date;
  return new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** "Friday 26 December" for a YYYY-MM-DD date, whatever the viewer's time zone. */
export function dayLabelLong(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return date;
  const weekday = new Date(t).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  return `${weekday} ${dayLabel(date)}`;
}

/** "26 Dec" for a chart axis. */
export function dayLabelShort(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return date;
  const [d, m] = dayLabel(date).split(' ');
  return `${d} ${m.slice(0, 3)}`;
}

/** "on 14 December", "between 12 and 19 December", "between 28 November and 3 December". */
export function dateRangeText(a: string, b: string): string {
  if (a === b) return SAY.onDate(dayLabel(a));
  const [lo, hi] = a < b ? [a, b] : [b, a];
  const loText = lo.slice(0, 7) === hi.slice(0, 7) ? String(Number(lo.slice(8, 10))) : dayLabel(lo);
  return SAY.betweenDates(loText, dayLabel(hi));
}

/** The freeze-up line, with the date range the model gives. */
export function freezeText(story: IceStory, today: string): string {
  const { early, likely, late } = story.freezeUp;
  const first = early ?? likely ?? late;
  const last = late ?? likely ?? early;
  if (!first || !last) {
    const end = story.days.at(-1);
    return end && end.date > today ? SAY.noFreezeBy(dayLabel(end.date)) : WORDS.noFreeze;
  }
  const when = dateRangeText(first, last);
  if (last <= today) return SAY.froze(when);
  if (first > today) return SAY.willFreeze(when);
  return SAY.frozeOrWill(when);
}

export function dayKind(day: IceDay, today: string): DayKind {
  if (day.date === today) return 'today';
  return day.forecast || day.date > today ? 'forecast' : 'past';
}

/** The scrubber's aria-valuetext for the chosen day. */
export function dayAriaText(day: IceDay, today: string): string {
  const amount = day.frozen ? iceAmountText(day.ice) : null;
  return SAY.dayAria(dayKind(day, today), dayLabel(day.date), amount);
}

/** A map zoom that roughly fits a lake of this area. */
export function zoomForArea(km2: number): number {
  if (!(km2 > 0)) return 14;
  const z = Math.round(14 - Math.log2(Math.sqrt(km2)));
  return Math.min(16, Math.max(7, z));
}

/** The viewer's local calendar date as YYYY-MM-DD. */
export function todayISO(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}
