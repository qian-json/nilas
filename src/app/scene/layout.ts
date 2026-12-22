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
  /** True for the first layer that grows back after a thaw: its older edge is the melt seam. */
  seam: boolean;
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

/** The renderer's clear colour: the `deep` token, #0A1721. */
export const CLEAR_COLOR = 0x0a1721;

/** Forecast nights, and the ice they would add, are drawn at this opacity. */
export const FORECAST_OPACITY = 0.3;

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
 * ice that grows back later belongs to the nights it grew on. The first layer
 * that grows back is marked as the melt seam.
 */
export function growthLayers(story: IceStory): GrowthLayer[] {
  const out: GrowthLayer[] = [];
  const cur: Record<LayerKind, number> = { clear: 0, white: 0 };
  const thawed: Record<LayerKind, boolean> = { clear: false, white: false };
  story.days.forEach((d, i) => {
    const s = sampleDay(d);
    for (const kind of ['clear', 'white'] as const) {
      const x = s[kind];
      if (x > cur[kind] + EPS) {
        out.push({ kind, from: cur[kind], to: x, day: i, forecast: d.forecast, showFrom: i, showUntil: Infinity, seam: thawed[kind] && cur[kind] > EPS });
        thawed[kind] = false;
        cur[kind] = x;
      } else if (x < cur[kind] - EPS) {
        const live = out.filter((l) => l.kind === kind && l.showUntil === Infinity && l.to > x + EPS);
        for (const l of live) {
          l.showUntil = i + 1;
          if (l.from < x - EPS) out.push({ ...l, to: x, showFrom: i + 1, showUntil: Infinity });
        }
        if (cur[kind] - x >= MELT_MIN_CM) thawed[kind] = true;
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
/** Solid ice or a middle line thinner than this (cm) is not drawn. */
const DRAW_MIN_CM = 0.05;

/**
 * How the estimate is drawn, in world y. The cautious (low) estimate is solid
 * ice, because the verdict reads the low end. From the low to the high
 * estimate is a see-through range. The middle estimate is a dashed line
 * inside the range. When the low estimate is 0 and the high is not, there is
 * no solid ice: the range hangs under a water surface.
 */
export interface RangeSpans {
  /** Solid ice from the top surface down to the low estimate. Null when the low estimate is (about) 0. */
  solid: { top: number; bottom: number } | null;
  /** The see-through range from the low (or the water surface) down to the high estimate. Null when too thin. */
  range: { top: number; bottom: number } | null;
  /** World y of the middle estimate's dashed line. Null when there is no range to draw it in. */
  mid: number | null;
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
    mid: range && mid > DRAW_MIN_CM ? -mid : null,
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

/**
 * Where the forecast ice meets the ice up to today, in world y, for one
 * dashed line per kind of ice instead of one per forecast night. Forecast
 * clear ice hangs under today's clear ice, so its edge is the top of the
 * highest forecast clear span; forecast white ice sits on top of today's
 * white ice, so its edge is the bottom of the lowest forecast white span.
 * Null where there is no forecast ice of that kind.
 */
export function forecastEdges(layers: GrowthLayer[], spans: Span[]): { clear: number | null; white: number | null } {
  let clear: number | null = null;
  let white: number | null = null;
  for (const sp of spans) {
    if (!layers[sp.layer]?.forecast) continue;
    if (sp.kind === 'clear') clear = clear === null ? sp.top : Math.max(clear, sp.top);
    else white = white === null ? sp.bottom : Math.min(white, sp.bottom);
  }
  return { clear, white };
}

/** Water drawn under the deepest line or estimate, in cm: enough to read as water, no more. */
export const WATER_BELOW_CM = 8;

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

/**
 * What a line means, for the lines that carry a published minimum, as a full
 * sentence. Never says "safe". The Minnesota DNR doubles its clear-ice
 * guideline for white ice, which is about half as strong.
 */
export function thresholdNote(cm: number): string | null {
  if (Math.round(cm) === 10) return 'The Minnesota DNR advises staying off new clear ice thinner than 4 inches.';
  if (Math.round(cm) === 20) return 'The Minnesota DNR advises staying off white ice thinner than 8 inches.';
  return null;
}

export const TOP_LABEL = 'Top of the ice';
/** On open water the lines are measured down from the water surface. */
export const WATER_LABEL = 'Water surface';

/** Canvases narrower than this (CSS px) get labels wrapped onto short lines, so the block keeps the width. */
export const COMPACT_LABELS_BELOW_PX = 560;
/** Widest line of a wrapped label, in CSS px. */
export const COMPACT_LABEL_MAX_PX = 52;

/**
 * Whether the depth lines and their labels show. They measure ice, so they
 * show only when the estimate has ice somewhere between its low and high
 * ends. On open water only the water surface line shows, so a reader cannot
 * take the lines for ice.
 */
export function depthLinesShown(s: IceSample): boolean {
  const r = rangeSpans(s);
  return r.solid !== null || r.range !== null;
}

/**
 * Whether the label of the line at `cm` shows on a canvas `canvasW` px wide.
 * On a phone the 4, 5 and 6 inch lines are about 10 px apart, closer than a
 * label is tall, so only the lines with a published minimum (4 and 8 inches)
 * keep their labels there; the 5 and 6 inch lines show without one. Wide
 * canvases label every line.
 */
export function depthLabelShown(cm: number, canvasW: number): boolean {
  return canvasW >= COMPACT_LABELS_BELOW_PX || thresholdNote(cm) !== null;
}

/**
 * The lines of a reference label for a canvas `canvasW` px wide. Wide
 * canvases get one line ("4 inches (10 cm)"); narrow ones wrap the same words
 * at spaces ("4 inches" over "(10 cm)"). The words never change.
 */
export function labelLines(text: string, canvasW: number, measure: (s: string) => number): string[] {
  return canvasW < COMPACT_LABELS_BELOW_PX ? wrapLines(text, COMPACT_LABEL_MAX_PX, measure) : [text];
}

/**
 * Break text into lines no wider than `maxWidth`, at spaces. A single word
 * wider than `maxWidth` gets a line of its own.
 */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && measure(next) > maxWidth) {
      out.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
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

/** Camera drift while idle: small angle offsets in degrees for a phase in radians. */
export function driftAngles(phase: number): { az: number; el: number } {
  return { az: 3 * Math.sin(phase), el: 1.2 * Math.sin(phase * 0.71 + 0.6) - 1.2 * Math.sin(0.6) };
}
