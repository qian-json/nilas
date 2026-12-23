// The numbers behind the cut through the ice: the ice of a day, the names of the depths, and the timing of
// the growth. Depths are cm below the top surface of the ice; snow sits above it.

import { THRESHOLDS_CM } from '../../core/ice/params';

import type { IceDay, IceStory } from '../../core/types';

/** The state of the ice at a (possibly fractional) day. */
export interface IceSample {
  clear: number;
  white: number;
  snow: number;
  low: number;
  high: number;
}

const ZERO: IceSample = { clear: 0, white: 0, snow: 0, low: 0, high: 0 };

const EPS = 1e-6;

export function sampleDay(d: IceDay | undefined): IceSample {
  if (!d || !d.frozen) return { ...ZERO };
  const mid = Math.max(0, d.ice.mid);
  const white = Math.min(mid, Math.max(0, d.whiteIceCm));
  return {
    clear: mid - white,
    white,
    snow: Math.max(0, d.snowOnTopCm),
    low: Math.max(0, Math.min(d.ice.low, mid)),
    high: Math.max(mid, d.ice.high),
  };
}

/** Total ice in a sample: what the block draws, top surface to underside. */
export const iceTotal = (s: IceSample) => s.clear + s.white;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Ice at a fractional day index, interpolated between neighbouring days. */
export function sampleAt(story: IceStory, t: number): IceSample {
  const n = story.days.length;
  if (n === 0) return { ...ZERO };
  const x = Math.min(n - 1, Math.max(0, t));
  const i = Math.floor(x);
  const f = x - i;
  const a = sampleDay(story.days[i]);
  if (f < EPS || i + 1 >= n) return a;
  const b = sampleDay(story.days[i + 1]);
  return {
    clear: lerp(a.clear, b.clear, f),
    white: lerp(a.white, b.white, f),
    snow: lerp(a.snow, b.snow, f),
    low: lerp(a.low, b.low, f),
    high: lerp(a.high, b.high, f),
  };
}

/** The day the scene opens on: today if the story has it, else the last observed day. */
export function startDayIndex(story: IceStory): number {
  const n = story.days.length;
  if (n === 0) return 0;
  if (story.today) {
    const i = story.days.findIndex((d) => d.date === story.today?.date);
    if (i >= 0) return i;
  }
  for (let i = n - 1; i >= 0; i--) if (!story.days[i].forecast) return i;
  return 0;
}

/**
 * Where the growth replay starts: the open-water night before the first night
 * whose estimate has any ice. That is the middle estimate or, on a lake where
 * only the high end of the estimate has ice so far, the high estimate (the
 * saved copy of Lake Bemidji, src/data/lake-bemidji.json, has low and middle
 * 0 cm and high 15.7 cm on its last observed night). A story with no ice on
 * any night has nothing to replay: the replay starts on its last night.
 */
export function growthStartIndex(story: IceStory): number {
  const first = story.days.findIndex((d) => {
    const s = sampleDay(d);
    return iceTotal(s) > 0 || s.high > 0;
  });
  if (first < 0) return Math.max(0, story.days.length - 1);
  return first === 0 ? 0 : first - 1;
}

export const cmToIn = (cm: number) => cm / 2.54;

/** The label of the red line: who set the minimum, then the depth. Two lines, the same on every screen. */
export function minimumLabel(cm: number): string[] {
  return ['DNR minimum', `${Math.round(cmToIn(cm))} in (${Math.round(cm)} cm)`];
}

/**
 * The high end in inches, rounded up. A high end under the 10 cm minimum never reads as 4: between 3
 * and 4 inches it gets one decimal, so 9 cm is "3.6" and stays above the red line.
 */
export function highInches(highCm: number): string {
  const up = Math.max(1, Math.ceil(cmToIn(highCm)));
  if (highCm >= THRESHOLDS_CM.walk || up < 4) return `${up}`;
  return Math.min(3.9, Math.ceil(cmToIn(highCm) * 10) / 10).toFixed(1);
}

/** The label at the bottom of the ice that every run agrees on, and at the most ice it can be. Inches round outward, as in the answer. */
export function edgeLabels(lowCm: number, highCm: number): { low: string; high: string } {
  // The low end stays on its own side of 4 inches (10 cm), as rangeParts in format.ts does.
  const lo = Math.floor(cmToIn(Math.max(0, lowCm)));
  const low = lowCm >= THRESHOLDS_CM.walk ? Math.max(4, lo) : Math.min(3, lo);
  return { low: `Low ${low} in`, high: `High ${highInches(highCm)} in` };
}

/** The first sentence of the key under the block: what the part between the two labels is. */
export const RANGE_KEY = 'The ice can end at any depth from Low to High.';

/** The layers that a person could take for something else, and the level every depth is measured from. */
export const LAYER_LABELS = { snow: 'Snow', zero: '0 in', white: 'White ice' } as const;

/** Written on the range itself, where it has room. */
export const RANGE_LABEL = 'The ice can end here';

/**
 * Where the label on the range goes, in cm below the surface: the middle of the widest part of the
 * range that the red line does not cross. Null when that part is thinner than `need` cm.
 */
export function rangeLabelDepth(range: { top: number; bottom: number } | null, lineCm: number, need: number): number | null {
  if (!range) return null;
  const [top, bottom] = [-range.top, -range.bottom];
  const cuts = lineCm > top && lineCm < bottom ? [top, lineCm, bottom] : [top, bottom];
  let best: number | null = null;
  let widest = need;
  for (let i = 1; i < cuts.length; i++) {
    const w = cuts[i] - cuts[i - 1];
    if (w >= widest) [widest, best] = [w, (cuts[i] + cuts[i - 1]) / 2];
  }
  return best;
}

/**
 * The day the scene shows for a setDay call, clamped to the story. Scrubbing
 * (`immediate`) may land between two nights; everything else lands on a night.
 */
export function clampDay(story: IceStory, i: number, immediate = false): number {
  const last = Math.max(0, story.days.length - 1);
  const x = Number.isFinite(i) ? i : 0;
  return Math.min(last, Math.max(0, immediate ? x : Math.round(x)));
}

/**
 * Spread label centres apart so no two overlap, keeping their order and
 * moving each as little as possible. y grows downward (screen pixels).
 * `heights` is one height for all labels, or one for each.
 */
export function dodgeLabels(ys: readonly number[], heights: number | readonly number[], lo = -Infinity, hi = Infinity): number[] {
  const hOf = (i: number) => (typeof heights === 'number' ? heights : heights[i]);
  const order = ys.map((y, i) => ({ y, i, h: hOf(i) })).sort((a, b) => a.y - b.y || a.i - b.i);
  const out = order.map((o) => o.y);
  const gap = (k: number) => (order[k - 1].h + order[k].h) / 2;
  // Push down from the top, then back up from the bottom.
  for (let k = 0; k < out.length; k++) {
    const min = k === 0 ? lo + order[0].h / 2 : out[k - 1] + gap(k);
    if (out[k] < min) out[k] = min;
  }
  for (let k = out.length - 1; k >= 0; k--) {
    const max = k === out.length - 1 ? hi - order[k].h / 2 : out[k + 1] - gap(k + 1);
    if (out[k] > max) out[k] = max;
  }
  const res = new Array<number>(ys.length);
  order.forEach((o, k) => (res[o.i] = out[k]));
  return res;
}

// Motion

/** The growth replay lasts about 3 s; a short season grows a little faster. */
export function growMs(nights: number): number {
  if (nights <= 0) return 0;
  return Math.min(3000, Math.max(1200, nights * 220));
}

/** Each night's layer eases in over this long, then holds until the next night. */
export const SETTLE_MS = 180;

/** In a replay of many nights a night eases in over at most this share of its slot, so it holds for the rest. */
export const SETTLE_SHARE = 0.6;

/**
 * Night-by-night growth: the shown day after `elapsed` ms of a replay from
 * day `from` to day `to`. Each night gets an equal slot and eases in at the
 * start of it, then holds, so the ice steps down a night at a time and stops
 * on `to`. Even a long season (slots under SETTLE_MS) holds each night for
 * part of its slot.
 */
export function growthAt(elapsed: number, from: number, to: number, totalMs = growMs(to - from)): number {
  const nights = to - from;
  if (nights <= 0 || totalMs <= 0 || elapsed >= totalMs) return to;
  if (elapsed <= 0) return from;
  const slot = totalMs / nights;
  const x = elapsed / slot;
  const i = Math.floor(x);
  const f = Math.min(1, ((x - i) * slot) / Math.min(SETTLE_MS, slot * SETTLE_SHARE));
  return Math.min(to, from + i + easeOutCubic(f));
}

/** Steps and jumps (keys, play, taps) ease over a short tween, never more than 0.4 s. Drags use setDay's `immediate`. */
export function tweenSeconds(fromDay: number, toDay: number): number {
  const d = Math.abs(toDay - fromDay);
  if (d < EPS) return 0;
  return Math.min(0.4, 0.12 + 0.01 * d);
}

export function easeOutCubic(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return 1 - Math.pow(1 - t, 3);
}
