// Where the camera of the landing page is at each point of the scroll, and what the picture shows there.
// Every value is a function of the scroll alone, so a frame can be drawn again and tested without a screen.
// Lengths are inches.
import type { Band } from '../../core/types';

const CM_PER_IN = 2.54;
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };

/**
 * The parts of the scroll, 0 to 1: the camera goes down and shows two sides of different ice, that ice
 * goes away, the days of one winter pass, the hole is drilled.
 */
export const BEATS = { down: [0.03, 0.19], clear: [0.36, 0.43], days: [0.46, 0.87], drill: [0.9, 0.98] } as const;

/** The two sides of the first picture, inches of ice. */
export const SIDES = { thin: 2, thick: 12 } as const;
export type Side = 'left' | 'right';

const part = (p: number, [a, b]: readonly [number, number]) => clamp((p - a) / (b - a));

/** Distance from the cut face at the end, and half the height of the view there: 36 inches from top to bottom. */
const NEAR = 60;
const HALF = 18;
/** Where the top of the ice is on the screen in the cut view, from the top edge. */
export const SURFACE = 0.44;
const LOW_EYE = 4;
const START = { y: 58, pitch: (52 * Math.PI) / 180, cut: 40 } as const;

export interface View {
  cam: [number, number, number];
  pitch: number;
  /** Half the view's height at distance 1. */
  half: number;
  /** Moves the picture up or down without tilting the uprights. */
  shift: number;
  /** z of the cut face. */
  cut: number;
}

export function viewAt(p: number): View {
  const t = ease(part(p, BEATS.down));
  const atSurface = (0.5 - SURFACE) * 2 * HALF;
  return {
    cam: [0, mix(START.y, LOW_EYE, t), NEAR],
    pitch: START.pitch * (1 - t),
    half: HALF / NEAR,
    shift: (-(LOW_EYE + atSurface) / NEAR) * ease((t - 0.2) / 0.8),
    cut: START.cut * (1 - ease(t / 0.8)),
  };
}

/** Where a depth in inches is in the cut view, as a part of the screen's height from the top. */
export const depthToScreen = (inches: number): number => SURFACE + inches / (2 * HALF);

/** One day of the replay. */
export interface ReplayDay { date: string; ice: Band; snowOnTopCm: number; tMean: number | null }

export interface Shown {
  /** The day the words name. */
  day: number;
  /** Low and high estimate, inches, moving between two days. */
  low: number;
  high: number;
  snow: number;
  /** How far the drill is, 0 to 1. */
  drill: number;
  /** 1 when the camera has reached the cut view. */
  cut: number;
  /** While the picture has two sides: the ice right of the middle, inches; low and high are then the left side. */
  right?: number;
}

/** What the picture shows at p. The words change with the day; the ice moves between the days. */
export function shownAt(p: number, days: readonly ReplayDay[], thin: Side = 'left'): Shown {
  const last = Math.max(0, days.length - 1);
  const at = part(p, BEATS.days) * last;
  const i = Math.min(last, Math.floor(at));
  const j = Math.min(last, i + 1);
  const f = at - i;
  const inch = (a: number, b: number) => mix(a, b, f) / CM_PER_IN;
  const a = days[i];
  const b = days[j];
  const two = 1 - ease(part(p, BEATS.clear));
  if (two > 0) {
    const [left, right] = thin === 'left' ? [SIDES.thin, SIDES.thick] : [SIDES.thick, SIDES.thin];
    return { day: 0, low: left * two, high: left * two, right: right * two, snow: 0, drill: 0, cut: part(p, BEATS.down) };
  }
  return {
    day: Math.round(at),
    low: a && b ? inch(a.ice.low, b.ice.low) : 0,
    high: a && b ? inch(a.ice.high, b.ice.high) : 0,
    snow: a && b ? inch(a.snowOnTopCm, b.snowOnTopCm) : 0,
    drill: ease(part(p, BEATS.drill)),
    cut: part(p, BEATS.down),
  };
}

/** The cut of one lake, for the lake screen: how much depth it shows and where the parts are. */
export interface CutView {
  view: View;
  /** A depth in inches as a part of the height from the top. */
  at(inches: number): number;
}

/** Where the top of the ice is on the lake screen's cut, from the top edge. */
const LAKE_SURFACE = 0.3;
/** Part of the height left for water under the deepest ice. */
const WATER_ROOM = 0.1;

/** deepest: the most ice of the season or the 4 inch line, inches. snow: the most snow, inches. */
export function lakeCut(deepest: number, snow: number): CutView {
  const half = deepest / (1 - LAKE_SURFACE - WATER_ROOM) / 2;
  const dist = (half * NEAR) / HALF;
  // The eye stays over the snow, so the lake's top and the far shore show behind the cut.
  const eye = Math.max(half * 0.2, snow * 1.3 + 0.4);
  const atSurface = (0.5 - LAKE_SURFACE) * 2 * half;
  return {
    view: { cam: [0, eye, dist], pitch: 0, half: half / dist, shift: -(eye + atSurface) / dist, cut: 0 },
    at: (inches) => LAKE_SURFACE + inches / (2 * half),
  };
}
