// Pure geometry for the ice cross-section. No three.js here, so it can be tested in node.
// Units are cm. World y = 0 is the top of the ice; ice goes down, snow goes up.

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

export interface Frame {
  top: number;
  bottom: number;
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

/** Vertical extent of the view: room for the deepest guess, the reference lines and the snow. */
export function frameFor(story: IceStory, thresholdsCm: readonly number[], pad = { above: 14, below: 14 }): Frame {
  let maxIce = 0;
  let maxSnow = 0;
  for (const d of story.days) {
    const s = sampleDay(d);
    maxIce = Math.max(maxIce, s.high, s.clear + s.white);
    maxSnow = Math.max(maxSnow, s.snow);
  }
  const deepest = Math.max(maxIce, ...thresholdsCm, 0);
  return { top: maxSnow + pad.above, bottom: -(deepest + pad.below) };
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

export const cmToIn = (cm: number) => cm / 2.54;

/** e.g. "walk  4 in · 10 cm" */
export function thresholdLabel(name: string, cm: number): string {
  return `${name}  ${Math.round(cmToIn(cm))} in · ${cm} cm`;
}

/** Longer jumps take a little longer, within limits. Seconds. */
export function tweenSeconds(fromDay: number, toDay: number): number {
  const d = Math.abs(toDay - fromDay);
  if (d < EPS) return 0;
  return Math.min(1.8, 0.45 + 0.025 * d);
}

export function easeInOutCubic(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
