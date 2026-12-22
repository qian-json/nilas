// Pure geometry and timing for the ice block. No three.js here, so it can be tested in node.
// Units are cm. World y = 0 is the top surface of the ice. Ice and every
// reference line go down from there; snow sits above it.

import { THRESHOLDS_CM } from '../../core/ice/params';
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
  /** The night this ice formed. Its ring keeps this night after a thaw trims it. */
  day: number;
  forecast: boolean;
  /**
   * The nights on which this piece of ice exists: from `showFrom` up to but
   * not including `showUntil`. A thaw ends a layer and starts a trimmed copy
   * of it, so the ice that grows back after a thaw gets rings of its own.
   */
  showFrom: number;
  showUntil: number;
}

/** What the ice is doing on a night. */
export type IceState = 'open' | 'growing' | 'melting' | 'refrozen' | 'forecast';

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

/** The renderer's clear colour: --c-frost, the same as .stage in base.css, so the block stands on the page's own panel. */
export const CLEAR_COLOR = 0xeaf5f9;

/** Canvas labels: the page's typeface (loaded by the CSS), then the platform sans. */
export const LABEL_FONT = "'Schibsted Grotesk Variable', ui-sans-serif, system-ui, sans-serif";

/** Snow thinner than this is not drawn. */
export const SNOW_MIN_CM = 0.3;

/**
 * The snow on top of the ice, in world y. It starts at the top surface of the
 * ice and is exactly as many cm tall as the model's snow, on the same scale as
 * the ice and the reference lines. Null when there is too little to draw.
 */
export function snowSpan(s: IceSample): { bottom: number; top: number } | null {
  if (s.snow < SNOW_MIN_CM) return null;
  return { bottom: 0, top: s.snow };
}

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

/** Ice that thins by less than this (cm) from one night to the next is not a thaw. */
export const MELT_MIN_CM = 0.05;

/**
 * Growth rings, one per night that adds ice. Clear ice grows at the bottom and
 * white ice on top. When a night thins the ice, the layers past the new
 * thickness end after that night and what is left of them carries on, so the
 * ice that grows back later belongs to the nights it grew on.
 */
export function growthLayers(story: IceStory): GrowthLayer[] {
  const out: GrowthLayer[] = [];
  const cur: Record<LayerKind, number> = { clear: 0, white: 0 };
  story.days.forEach((d, i) => {
    const s = sampleDay(d);
    for (const kind of ['clear', 'white'] as const) {
      const x = s[kind];
      if (x > cur[kind] + EPS) {
        out.push({ kind, from: cur[kind], to: x, day: i, forecast: d.forecast, showFrom: i, showUntil: Infinity });
        cur[kind] = x;
      } else if (x < cur[kind] - EPS) {
        const live = out.filter((l) => l.kind === kind && l.showUntil === Infinity && l.to > x + EPS);
        for (const l of live) {
          l.showUntil = i + 1;
          if (l.from < x - EPS) out.push({ ...l, to: x, showFrom: i + 1, showUntil: Infinity });
        }
        cur[kind] = x;
      }
    }
  });
  return out;
}

/**
 * The night whose layers a fractional day shows: the night the ice is moving
 * toward. Between nights 29 and 30 the scene shows night 30's layers, clipped
 * to the ice in between.
 */
export function nightAt(story: IceStory, t: number): number {
  const last = Math.max(0, story.days.length - 1);
  return Math.min(last, Math.max(0, Math.ceil((Number.isFinite(t) ? t : 0) - EPS)));
}

/**
 * What the ice is doing at day `t` (fractional days use the night the ice is
 * moving toward). Forecast nights are 'forecast' whatever the ice does. A
 * night with no ice in the estimate is 'open'. A night thinner than the night
 * before is 'melting'. Ice that grows or holds after a thaw, until the lake
 * opens again, is 'refrozen'. Anything else is 'growing'.
 */
export function stateAt(story: IceStory, t: number): IceState {
  if (story.days.length === 0) return 'open';
  const k = nightAt(story, t);
  const d = story.days[k];
  if (d.forecast) return 'forecast';
  const iceOf = (i: number) => iceTotal(sampleDay(story.days[i]));
  const isOpen = (i: number) => {
    const s = sampleDay(story.days[i]);
    return iceTotal(s) <= EPS && s.high <= EPS;
  };
  if (isOpen(k)) return 'open';
  if (k > 0 && iceOf(k) < iceOf(k - 1) - MELT_MIN_CM) return 'melting';
  for (let i = k - 1; i > 0 && !isOpen(i); i--) {
    if (iceOf(i) < iceOf(i - 1) - MELT_MIN_CM) return 'refrozen';
  }
  return 'growing';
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

/**
 * Clip the growth layers to the ice in a sample and place them in world y.
 * `night` (see nightAt) picks the layers that exist on that night; without it,
 * the layers that exist at the end of the story.
 */
export function spansFor(layers: GrowthLayer[], s: IceSample, night = Infinity): Span[] {
  const out: Span[] = [];
  layers.forEach((l, i) => {
    if (night === Infinity ? l.showUntil !== Infinity : l.showFrom > night || l.showUntil <= night) return;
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

/** A range thinner than this (cm) is not drawn. */
export const RANGE_MIN_CM = 0.3;
/** Solid ice thinner than this (cm) is not drawn. */
const DRAW_MIN_CM = 0.05;

/**
 * How the estimate is drawn, in world y. The cautious (low) estimate is solid
 * ice, because the verdict reads the low end. From the low to the high
 * estimate the block is pale and hatched: there may be ice there or not. When
 * the low estimate is 0 and the high is not, there is no solid ice: the
 * hatching starts at the water surface.
 */
export interface RangeSpans {
  /** Solid ice from the top surface down to the low estimate. Null when the low estimate is (about) 0. */
  solid: { top: number; bottom: number } | null;
  /** The see-through range from the low (or the water surface) down to the high estimate. Null when too thin. */
  range: { top: number; bottom: number } | null;
  /** True when there is a range but no solid ice: the top of the block is water. */
  underWater: boolean;
  /**
   * low / middle. The night layers belong to the middle estimate; they are
   * scaled by this factor so they fill the solid ice and keep their order.
   */
  scale: number;
}

export function rangeSpans(s: IceSample): RangeSpans {
  const mid = iceTotal(s);
  const low = Math.max(0, Math.min(s.low, mid));
  const high = Math.max(s.high, mid);
  const solid = low > DRAW_MIN_CM ? { top: 0, bottom: -low } : null;
  const rangeTop = solid ? low : 0;
  const range = high - rangeTop >= RANGE_MIN_CM ? { top: rangeTop === 0 ? 0 : -rangeTop, bottom: -high } : null;
  return {
    solid,
    range,
    underWater: !solid && range !== null,
    scale: solid && mid > EPS ? low / mid : 0,
  };
}

/** The night layers placed in the solid ice: spansFor, scaled from the middle estimate down to the low one. */
export function solidSpans(layers: GrowthLayer[], s: IceSample, night = Infinity): Span[] {
  const k = rangeSpans(s).scale;
  if (k <= 0) return [];
  return spansFor(layers, s, night).map((sp) => ({ ...sp, top: sp.top * k, bottom: sp.bottom * k }));
}

/** Water drawn under the deepest line or estimate, in cm: enough to read as water, no more. */
export const WATER_BELOW_CM = 7;

/** How tall the block is over a season: room for the snow, the deepest guess and every reference line. */
export function extentFor(story: IceStory, thresholdsCm: readonly number[], waterBelow = WATER_BELOW_CM): Extent {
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

/** The one label on a day with no ice in the estimate. */
export const WATER_LABEL = 'Water surface';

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

/** Size of the canvas labels in CSS px, by canvas width. Never under 14 px. */
export const labelPx = (canvasW: number) => (canvasW < 480 ? 14 : 16);

/**
 * Whether the red line and the low and high labels show. They measure ice, so
 * they show only when the estimate has ice somewhere between its low and high
 * ends. On open water only the water surface has a label.
 */
export function depthLinesShown(s: IceSample): boolean {
  const r = rangeSpans(s);
  return r.solid !== null || r.range !== null;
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
