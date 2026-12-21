// Pure formatting helpers: no DOM, so they can be tested in node.
import type { Band, IceStory } from '../../core/types';
import { WORDS } from './words';

const CM_PER_IN = 2.54;
const DAY_MS = 86_400_000;

function span(lo: number, hi: number): string {
  return lo === hi ? `${lo}` : `${lo}–${hi}`;
}

/** Range as text. The low end rounds down and the high end up, so the range only widens. */
export function rangeText(b: Band): { inches: string; cm: string } | null {
  if (!(b.high >= 0.5)) return null;
  const lo = Math.max(0, b.low);
  return {
    inches: `${span(Math.floor(lo / CM_PER_IN), Math.max(1, Math.ceil(b.high / CM_PER_IN)))} in`,
    cm: `${span(Math.floor(lo), Math.ceil(b.high))} cm`,
  };
}

/** "Dec 14" for a YYYY-MM-DD date, whatever the viewer's time zone. */
export function dayLabel(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return date;
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export function freezeText(story: IceStory, today: string): string {
  const d = story.freezeUp.likely ?? story.freezeUp.early;
  if (!d) return WORDS.noFreeze;
  return (d <= today ? WORDS.froze : WORDS.freezes) + dayLabel(d);
}

/** The day the scrubber starts on: today if present, else the last observed day. */
export function defaultDayIndex(story: IceStory): number {
  const { days } = story;
  if (story.today) {
    const i = days.findIndex((d) => d.date === story.today!.date);
    if (i >= 0) return i;
  }
  for (let i = days.length - 1; i >= 0; i--) if (!days[i].forecast) return i;
  return days.length - 1;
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
