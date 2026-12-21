// Pure geometry and timing for the ice block. No three.js here, so it can be tested in node.
// Units are cm. World y = 0 is the top surface of the ice. Ice and every
// reference line go down from there; snow sits above it.

import type { IceDay, IceStory } from '../../core/types';

export type LayerKind = 'clear' | 'white';

/**
 * One night's growth. Clear ice grows at the bottom, so its coordinate runs
 * down from the top of the clear ice. White ice forms on top, so its
 * coordinate runs up from the white/clear boundary.
 */
export interface GrowthLayer {
  kind: LayerKind;
  from: number;
  to: number;
  day: number;
  forecast: boolean;
}

/** The state of the ice at a (possibly fractional) day. */
export interface IceSample {
  clear: number;
  white: number;
  snow: number;
  low: number;
  high: number;
}

/** A visible slice in world y, top above bottom. */
export interface Span {
  kind: LayerKind;
  layer: number;
  top: number;
  bottom: number;
}

/** Vertical extent of the block for a whole season, in world y. */
export interface Extent {
  /** Highest snow of the season (0 if none). */
  snowTop: number;
  /** Deepest thing that must show: the high estimate or the deepest reference line. */
  deepest: number;
  /** Bottom of the water drawn under the ice (negative). */
  waterBottom: number;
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

/** World y of a depth measured down from the top surface of the ice. */
export const depthY = (cm: number) => -cm;

/** World y of the underside of the ice. Same scale as the reference lines. */
export const iceBottomY = (s: IceSample) => depthY(iceTotal(s));

/** Growth rings: a layer is only added when a night pushes past every earlier night. */
export function growthLayers(story: IceStory): GrowthLayer[] {
  const out: GrowthLayer[] = [];
  let maxClear = 0;
  let maxWhite = 0;
  story.days.forEach((d, i) => {
    const s = sampleDay(d);
    if (s.clear > maxClear + EPS) {
      out.push({ kind: 'clear', from: maxClear, to: s.clear, day: i, forecast: d.forecast });
      maxClear = s.clear;
    }
    if (s.white > maxWhite + EPS) {
      out.push({ kind: 'white', from: maxWhite, to: s.white, day: i, forecast: d.forecast });
      maxWhite = s.white;
    }
  });
  return out;
}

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

/** Clip the growth layers to the ice in a sample and place them in world y. */
export function spansFor(layers: GrowthLayer[], s: IceSample): Span[] {
  const out: Span[] = [];
  layers.forEach((l, i) => {
    const limit = l.kind === 'clear' ? s.clear : s.white;
    if (l.from >= limit - EPS) return;
    const to = Math.min(l.to, limit);
    if (l.kind === 'white') {
      out.push({ kind: 'white', layer: i, top: -s.white + to, bottom: -s.white + l.from });
    } else {
      out.push({ kind: 'clear', layer: i, top: -s.white - l.from, bottom: -s.white - to });
    }
  });
  return out;
}

/** How tall the block is over a season: room for the snow, the deepest guess and every reference line. */
export function extentFor(story: IceStory, thresholdsCm: readonly number[], waterBelow = 16): Extent {
  let maxIce = 0;
  let maxSnow = 0;
  for (const d of story.days) {
    const s = sampleDay(d);
    maxIce = Math.max(maxIce, s.high, iceTotal(s));
    maxSnow = Math.max(maxSnow, s.snow);
  }
  const deepest = Math.max(maxIce, ...thresholdsCm, 0);
  return { snowTop: maxSnow, deepest, waterBottom: depthY(deepest + waterBelow) };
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

/** Where the growth replay starts: the open-water night before the first frozen night. */
export function growthStartIndex(story: IceStory): number {
  const first = story.days.findIndex((d) => iceTotal(sampleDay(d)) > 0);
  return first <= 0 ? 0 : first - 1;
}

/**
 * The ice the forecast nights reach past the shown day, for the ghost under
 * the block. 0 when nothing after `t` is a forecast or the forecast ice is not thicker.
 */
export function forecastReach(story: IceStory, t: number): number {
  const n = story.days.length;
  if (n === 0 || t >= n - 1) return 0;
  const last = story.days[n - 1];
  if (!last.forecast) return 0;
  const now = iceTotal(sampleAt(story, t));
  const end = iceTotal(sampleDay(last));
  return end > now + EPS ? end : 0;
}

export const cmToIn = (cm: number) => cm / 2.54;

/** e.g. "4 inches (10 cm)". Inches first, then cm, in words. */
export function thresholdLabel(cm: number): string {
  const inches = Math.round(cmToIn(cm));
  return `${inches} ${inches === 1 ? 'inch' : 'inches'} (${Math.round(cm)} cm)`;
}

/** What a line means, for the lines that carry a published minimum. Never says "safe". */
export function thresholdNote(cm: number): string | null {
  if (Math.round(cm) === 10) return 'Minnesota DNR minimum for walking on new clear ice';
  if (Math.round(cm) === 20) return 'The walking minimum, doubled for white ice';
  return null;
}

export const TOP_LABEL = 'Top of the ice';

/**
 * Spread label centres apart so no two overlap, keeping their order and
 * moving each as little as possible. y grows downward (screen pixels).
 */
export function dodgeLabels(ys: readonly number[], height: number, lo = -Infinity, hi = Infinity): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  const out = order.map((o) => o.y);
  // Push down from the top, then back up from the bottom.
  for (let k = 0; k < out.length; k++) {
    const min = k === 0 ? lo + height / 2 : out[k - 1] + height;
    if (out[k] < min) out[k] = min;
  }
  for (let k = out.length - 1; k >= 0; k--) {
    const max = k === out.length - 1 ? hi - height / 2 : out[k + 1] - height;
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

/**
 * How long the scene's growth replay runs when a story loads and grows to day
 * `to` (default: today). Seconds; 0 when there is nothing to grow. The UI can
 * use it to land the verdict after the ice. Does not check reduced motion.
 */
export function growthSeconds(story: IceStory, to = startDayIndex(story)): number {
  const from = Math.min(growthStartIndex(story), to);
  return to - from < 1 ? 0 : growMs(to - from) / 1000;
}

/** Each night's layer eases in over this long, then holds until the next night. */
export const SETTLE_MS = 180;

/**
 * Night-by-night growth: the shown day after `elapsed` ms of a replay from
 * day `from` to day `to`. Each night gets an equal slot and eases in at the
 * start of it, so the ice steps down a night at a time and stops on `to`.
 */
export function growthAt(elapsed: number, from: number, to: number, totalMs = growMs(to - from)): number {
  const nights = to - from;
  if (nights <= 0 || totalMs <= 0 || elapsed >= totalMs) return to;
  if (elapsed <= 0) return from;
  const slot = totalMs / nights;
  const x = elapsed / slot;
  const i = Math.floor(x);
  const f = Math.min(1, ((x - i) * slot) / Math.min(SETTLE_MS, slot));
  return Math.min(to, from + i + easeOutCubic(f));
}

/** Scrubbing follows the slider closely: short tweens, never more than 0.4 s. */
export function tweenSeconds(fromDay: number, toDay: number): number {
  const d = Math.abs(toDay - fromDay);
  if (d < EPS) return 0;
  return Math.min(0.4, 0.12 + 0.01 * d);
}

export function easeOutCubic(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return 1 - Math.pow(1 - t, 3);
}

/** Camera drift while idle: small angle offsets in degrees for a phase in radians. */
export function driftAngles(phase: number): { az: number; el: number } {
  return { az: 3 * Math.sin(phase), el: 1.2 * Math.sin(phase * 0.71 + 0.6) - 1.2 * Math.sin(0.6) };
}
