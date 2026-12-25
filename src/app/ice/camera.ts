// Where the camera of the landing page is at each point of the scroll, and what the picture shows there.
// Every value is a function of the scroll alone, so a frame can be drawn again and tested without a screen.
// Lengths are inches.
import type { Band } from '../../core/types';

const CM_PER_IN = 2.54;
const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const ease = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };

/** How far the picture is for a part of the scroll: slower at the ends, but it moves from the first pixel on. */
export const go = (x: number) => (clamp(x) + ease(x)) / 2;

/**
 * The parts of the scroll and how long each one is, in hundredths of the screen's height. They follow each
 * other without a gap, so every pixel of the scroll moves something: the camera rises from the letters in
 * the water to a view of the lake from above (rise), it goes down to the cut through both sides (down), it
 * goes over to the thin side and falls into the water under it (fall), the camera comes back up while that
 * ice goes away (clear), and the days of one winter pass (days).
 */
export const LENGTHS = { rise: 110, down: 115, fall: 110, clear: 90, days: 215 } as const;
const TOTAL = LENGTHS.rise + LENGTHS.down + LENGTHS.fall + LENGTHS.clear + LENGTHS.days;
/** The length of the whole scroll in screens. */
export const SCREENS = TOTAL / 100;
const E1 = LENGTHS.rise / TOTAL;
const E2 = E1 + LENGTHS.down / TOTAL;
const E3 = E2 + LENGTHS.fall / TOTAL;
const E4 = E3 + LENGTHS.clear / TOTAL;
export const BEATS = { rise: [0, E1], down: [E1, E2], fall: [E2, E3], clear: [E3, E4], days: [E4, 1] } as const;

/** Where the picture stands complete: the letters, the question, both sides cut open, the water under the thin side, the start of the winter. */
export const RESTS = [0, E1, E2, E3, E4] as const;

/** Less of a move than this goes back. More of it goes on to the end, in the direction of the scroll. */
const NUDGE = 0.06;

/**
 * Where the scroll goes on to when it stops at p, or null when the picture is complete there. The winter
 * can stop on any day. dir: the direction of the last scroll, 1 down, -1 up.
 */
export function restFor(p: number, dir: 1 | -1): number | null {
  const last = RESTS[RESTS.length - 1]!;
  if (p <= 0 || p >= last) return null;
  const i = RESTS.findLastIndex((r) => r <= p);
  const [a, b] = [RESTS[i]!, RESTS[i + 1]!];
  const f = (p - a) / (b - a);
  if (f < 1e-3 || f > 1 - 1e-3) return null;
  return dir > 0 ? (f > NUDGE ? b : a) : f < 1 - NUDGE ? a : b;
}

/** The two sides of the first picture, inches of ice. */
export const SIDES = { thin: 2, thick: 12 } as const;
export type Side = 'left' | 'right';

/** The part of the clearing in which the ice goes away. The camera comes back at the same time, so the picture never stands still. */
const GONE = 0.6;

/** How far p is through a part of the scroll, 0 to 1. */
export const part = (p: number, [a, b]: readonly [number, number]) => clamp((p - a) / (b - a));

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
  /** How far the camera has gone over to one side: -1 is all left, 1 all right. The middle of the lake is then off the screen. */
  aside?: number;
  /** How dark the deep water is, 0 to 1. */
  deep?: number;
  /** Moves the picture sideways; without it, so far that the cut face stays where it is. */
  pan?: number;
}

/** The eye at the start of the rise, inches over the ice: as low as the one that sees the letters. */
const RISE_EYE = 0.8;
/** Where the letters' top edge is on the screen when nobody says it, from the top. */
const TOP_EDGE = 0.09;

/** Where the front edge of the top of the ice is on the screen, from the top edge. Over 1 is under the screen. */
export function edgeAt(v: View): number {
  const l = Math.tan(v.pitch - Math.atan2(v.cam[1], v.cam[2] - v.cut));
  return 0.5 - (l - v.shift) / v.half / 2;
}

type M3 = readonly [number, number, number, number, number, number, number, number, number];

/** From a point of the cut face (x, y, 1; inches) to the screen (px, times the third number). */
function faceTo(v: View, w: number, h: number): M3 {
  const [c, s] = [Math.cos(v.pitch), Math.sin(v.pitch)];
  const [cx, cy, cz] = v.cam;
  const dz = v.cut - cz;
  // Away from the eye: a Y + b. Up in the picture: c Y + d.
  const [a, b] = [-s, cy * s - dz * c];
  const d = -cy * c - dz * s;
  const pan = v.pan ?? cx / cz;
  const k = h / 2 / v.half;
  return [
    k, k * pan * a + (w / 2) * a, -k * cx + k * pan * b + (w / 2) * b,
    0, -k * (c - v.shift * a) + (h / 2) * a, -k * (d - v.shift * b) + (h / 2) * b,
    0, a, b,
  ];
}

/**
 * How the drawing of the letters stands in space: they are on the cut face, so when the camera moves from one
 * view to another they turn and shrink as that face does. The answer is a CSS matrix3d from the top left corner,
 * or null when the face is behind the eye.
 */
export function faceMatrix(from: View, to: View, w: number, h: number): string | null {
  const [m, n] = [faceTo(from, w, h), faceTo(to, w, h)];
  const [a, b, c, d, e, f, g, i, j] = m;
  const det = a * (e * j - f * i) - b * (d * j - f * g) + c * (d * i - e * g);
  if (Math.abs(det) < 1e-9) return null;
  const inv = [e * j - f * i, c * i - b * j, b * f - c * e, f * g - d * j, a * j - c * g, c * d - a * f, d * i - e * g, b * g - a * i, a * e - b * d].map((x) => x / det);
  const at = (r: number, k: number) => n[r * 3]! * inv[k]! + n[r * 3 + 1]! * inv[k + 3]! + n[r * 3 + 2]! * inv[k + 6]!;
  const q = [0, 1, 2].map((r) => [at(r, 0), at(r, 1), at(r, 2)] as const);
  const one = q[2]![2];
  if (!(one > 1e-6)) return null;
  const x = (r: number, k: number) => Number((q[r]![k]! / one).toPrecision(9));
  return `matrix3d(${[x(0, 0), x(1, 0), 0, x(2, 0), x(0, 1), x(1, 1), 0, x(2, 1), 0, 0, 1, 0, x(0, 2), x(1, 2), 0, 1].join(', ')})`;
}

/** Where a depth in inches on the cut face is on the screen, from the top edge, for a camera that does not tilt. */
export function depthAt(v: View, inches: number): number {
  return 0.5 + ((v.cam[1] + inches) / v.cam[2] + v.shift) / v.half / 2;
}

/** Under the thin side: where the top of the ice is, and how much larger it is than in the cut view. */
const FALL_SURFACE = 0.15;
const FALL_ZOOM = 1.45;

/** How far the eye goes to the side and up while the letters show, inches, for a look of 1. */
const LOOK = { side: 5, up: 0.5 } as const;

/**
 * edge: where the top of the letters is on the screen; the rise starts with the front of the ice there.
 * look: where the eye of the letters is, -1 to 1 to the right and down (hero.ts). The front of the ice stays at
 * the letters and all behind it moves, as it does behind the letters. It ends as the camera rises.
 */
export function viewAt(p: number, edge = TOP_EDGE, thin: Side = 'left', look: readonly [number, number] = [0, 0]): View {
  const half = HALF / NEAR;
  if (p < BEATS.rise[1]) {
    const t = part(p, BEATS.rise);
    const free = 1 - ease(t / 0.5);
    const low = RISE_EYE - LOOK.up * look[1] * free;
    // The eye goes up first, then it looks down.
    const v: View = { cam: [free && LOOK.side * look[0] * free, mix(low, START.y, go(t) ** 1.6), NEAR], pitch: START.pitch * ease((t - 0.12) / 0.88), half, shift: 0, cut: START.cut * ease(t) };
    const level = Math.tan(-Math.atan2(low, NEAR)) - (1 - 2 * edge) * half;
    v.shift = level * (1 - ease(t / 0.9));
    return v;
  }
  const t = go(part(p, BEATS.down));
  // Down into the water, and back.
  const under = go(part(p, BEATS.fall)) * (1 - go(part(p, BEATS.clear)));
  const near = half / mix(1, FALL_ZOOM, under);
  const level = LOW_EYE / NEAR + (0.5 - mix(SURFACE, FALL_SURFACE, under)) * 2 * near;
  return {
    cam: [0, mix(START.y, LOW_EYE, t), NEAR],
    pitch: START.pitch * (1 - t),
    half: near,
    shift: -level * ease((t - 0.2) / 0.8),
    aside: under && (thin === 'left' ? -under : under),
    deep: under,
    cut: START.cut * (1 - ease(t / 0.8)),
  };
}

/**
 * How far the eye can lean after the first screen, inches, for a look of 1. The view from above is as far from the
 * ice as a person is, so there it goes further. In front of the cut it goes down and almost not up (bend): the trees
 * must stay under the words over them.
 */
const LEAN = { above: { side: 7, down: 5, bend: 0 }, cut: { side: 3.5, down: 0.68, bend: 0.52 } } as const;

/** How much of the lean there is at p: none at the letters, which have an eye of their own, all of it from the question on. */
export const leanAt = (p: number) => ease((part(p, BEATS.rise) - 0.5) / 0.5);

/**
 * The same view for an eye that has moved: look is -1 to 1, to the right and down. The page is a window, and the cut
 * face is the glass: the lens shifts back by as much as the eye moves, so in front of the cut every depth on the face
 * stays where it is on the screen, with its name, and only what is behind the face moves.
 */
export function leanView(v: View, p: number, look: readonly [number, number]): View {
  const free = leanAt(p);
  if (!free) return v;
  const above = clamp(v.pitch / START.pitch);
  const far = (k: 'side' | 'down' | 'bend') => mix(LEAN.cut[k], LEAN.above[k], above) * free;
  // In the water under the thin side the shore stays out of the picture.
  const by = -(far('down') * look[1] + far('bend') * look[1] ** 2) * (1 - 0.9 * (v.deep ?? 0));
  const [x, y, z] = v.cam;
  const [c, s] = [Math.cos(v.pitch), Math.sin(v.pitch)];
  // The front edge of the ice, from the eye: how far away, and how far up in the picture.
  const away = (eye: number) => eye * s + (z - v.cut) * c;
  const up = (eye: number) => ((z - v.cut) * s - eye * c) / away(eye);
  const side = look[0] * far('side');
  return { ...v, cam: [x + side, y + by, z], pan: (v.pan ?? x / z) + side / away(y + by), shift: v.shift + up(y + by) - up(y) };
}

/** One day of the replay. */
export interface ReplayDay { date: string; ice: Band; snowOnTopCm: number; tMean: number | null }

export interface Shown {
  /** The day the words name. */
  day: number;
  /** Low and high estimate, inches, moving between two days. */
  low: number;
  high: number;
  snow: number;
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
  const two = 1 - go(part(p, BEATS.clear) / GONE);
  if (two > 0) {
    // The thick side is off the screen when the clearing starts. It is thin from then on, so it does not come back with the camera.
    const thick = p > BEATS.clear[0] ? SIDES.thin : SIDES.thick;
    const [left, right] = thin === 'left' ? [SIDES.thin, thick] : [thick, SIDES.thin];
    return { day: 0, low: left * two, high: left * two, right: right * two, snow: 0, cut: part(p, BEATS.down) };
  }
  return {
    day: Math.round(at),
    low: a && b ? inch(a.ice.low, b.ice.low) : 0,
    high: a && b ? inch(a.ice.high, b.ice.high) : 0,
    snow: a && b ? inch(a.snowOnTopCm, b.snowOnTopCm) : 0,
    cut: part(p, BEATS.down),
  };
}

// ---------- The thin ice breaks ----------

/** The number is on its way through the ice from this part of the fall on. */
const HIT = 0.4;
/** After this many seconds everything there is still again. */
export const BREAK_S = 4.8;

/** How much of the break shows at p: it goes back with the scroll, and it goes with that ice. */
export const brokenAt = (p: number) => ease((part(p, BEATS.fall) - HIT + 0.04) / 0.08) * (1 - ease(part(p, BEATS.clear) / 0.5));

/** The seconds since the break, dt later. It starts when the number meets the ice; from the other side the ice is broken already. */
export function breakClock(s: number, p: number, dt: number): number {
  if (part(p, BEATS.fall) < HIT) return 0;
  if (p > BEATS.clear[0] && (s === 0 || brokenAt(p) === 0)) return BREAK_S;
  return Math.min(BREAK_S, s + dt);
}

/** How far the crack has run after s seconds, 0 to 1. Ice gives way in steps: it runs, it holds, it runs again. */
export function crackAt(s: number): number {
  const run = (from: number, long: number) => 1 - (1 - clamp((s - from) / long)) ** 3;
  return 0.36 * run(0, 0.5) + 0.26 * run(1.1, 0.7) + 0.38 * run(2.5, 2.2);
}

export interface Broken {
  /** The camera at rest under the thin side, and where the middle of the number is there, a part of the screen's width. */
  rest: View;
  mid: number;
  /** Seconds since the break, and how much of it shows, 0 to 1. */
  s: number;
  on: number;
}

// ---------- The light of the winter ----------

/** The sun's height at noon on a date, as a sine. */
export function noonSun(date: string, lat: number): number {
  const day = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${date.slice(0, 4)}-01-01T00:00:00Z`)) / 864e5;
  const tilt = -23.44 * Math.cos((2 * Math.PI * (day + 11)) / 365);
  return Math.max(0, Math.cos(((lat - tilt) * Math.PI) / 180));
}

/** How low the sun of the season stands over the lake, 0 to 1: from the start of November to the shortest days, and only once the camera is up again. */
export function lowSunAt(p: number, days: readonly ReplayDay[], lat: number): number {
  const at = part(p, BEATS.days) * Math.max(0, days.length - 1);
  const [a, b] = [days[Math.floor(at)], days[Math.ceil(at)]];
  if (!a || !b) return 0;
  return ease((0.22 - mix(noonSun(a.date, lat), noonSun(b.date, lat), at % 1)) / 0.15) * ease((part(p, BEATS.clear) - 0.3) / 0.7);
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

// ---------- From the ice to the globe ----------

/** The earth's radius, inches. */
export const EARTH_IN = 6.371e6 * 39.37;
/** The last distance from the middle of the earth, in radii: so far that the globe looks flat, as globe/draw.ts draws it. */
const FAR = 200;
/** The height where the globe starts to shrink on the screen as a globe, radii. */
const LEAVE = 0.5;
/** The length of the last part of the way, in the measure of the part before it: a factor of e in height is 1. */
const LAST = 3;
/** A person's eye over the ice, inches. */
const STAND = 58;

export interface Climb extends View {
  /** Height over the ice, inches; the same as cam[1]. */
  height: number;
  /** The globe's radius on the screen, px. */
  radius: number;
  /** How large the lake under the eye is; 1 is the one of the first screen. */
  lake?: number;
}

const smooth = (x: number) => { const t = clamp(x); return t * t * t * (t * (6 * t - 15) + 10); };

/**
 * One flight, k from 0 to 1. The camera comes up from the letters to the height of a person who stands on the ice,
 * looks over it, goes up through the air while it turns down to the ground, and leaves the earth until the whole
 * globe is at a place on the screen (at, with its radius, px). It starts as start does and ends as globe/draw.ts draws.
 * sinks: 1 on the way back. The camera then sinks to the letters while it still comes down, and does not stand first.
 */
export function climbAt(k: number, start: View, w: number, h: number, at: { x: number; y: number }, radius: number, sinks = 0): Climb {
  const stand = ease(k / mix(0.34, 0.46, sinks));
  // The height grows by the same factor in the same time, slower at both ends. Once the whole earth is in sight
  // the way is counted in how much the globe shrinks (LAST), not in how far the eye goes.
  const t = clamp((k - 0.13) / 0.87);
  const top = Math.log((FAR - 1) * EARTH_IN);
  const leave = Math.log(LEAVE * EARTH_IN);
  const up = (t < 0.5 ? 0.5 * (2 * t) ** 1.25 : 1 - 0.5 * (2 - 2 * t) ** 1.6) * (leave + LAST);
  const past = Math.max(0, up - leave);
  const height = mix(start.cam[1], STAND, stand) + Math.exp(up + (top - leave - LAST) * (past / LAST) ** 2) - 1;
  const log = Math.log(height);
  // Level over the ice, then down to the ground, straight down from space.
  const down = smooth((log - Math.log(STAND)) / (Math.log(2.4e6) - Math.log(STAND)));
  const pitch = mix(start.pitch, 0, stand) + (Math.PI / 2) * down;
  const F = h / 2 / start.half;
  const D = 1 + height / EARTH_IN;
  let px = F / Math.sqrt(D * D - 1);
  let half = start.half;
  if (past > 0) {
    // From here the lens gets longer, so that the last picture has no perspective.
    const s = past / LAST;
    const a = Math.log(F / Math.sqrt((1 + LEAVE) ** 2 - 1));
    const m = (-(1 + LEAVE) * LEAVE) / ((1 + LEAVE) ** 2 - 1) * LAST;
    const [s2, s3] = [s * s, s * s * s];
    px = Math.exp((2 * s3 - 3 * s2 + 1) * a + (s3 - 2 * s2 + s) * m + (3 * s2 - 2 * s3) * Math.log(radius));
    half = h / 2 / (px * Math.sqrt(D * D - 1));
  }
  // The straight look moves from the middle of the screen to the place of the globe.
  const aside = smooth((log - Math.log(2e4)) / (leave - Math.log(2e4)));
  const [ax, ay] = [((2 * mix(w / 2, at.x, aside) - w) / h) * half, ((h - 2 * mix(h / 2, at.y, aside)) / h) * half];
  return {
    cam: [start.cam[0] * (1 - stand), height, mix(start.cam[2], start.cam[2] + 26, stand)],
    pitch, half, cut: start.cut,
    shift: mix(start.shift, -ay, stand),
    pan: mix(start.cam[0] / start.cam[2], ax, stand),
    height, radius: px,
  };
}

/** How large the ground under the eye is on the screen: px for one radius of the earth, as r of an eye over the map. */
export const groundScale = (c: Climb, h: number): number => ((h / 2 / c.half) * EARTH_IN) / c.height;

/** The point of the flight where the ground is as large as on a map with this r. */
export function climbFrom(r: number, start: View, w: number, h: number, at: { x: number; y: number }, radius: number): number {
  let [a, b] = [0.46, 1];
  for (let i = 0; i < 24; i++) {
    const m = (a + b) / 2;
    if (groundScale(climbAt(m, start, w, h, at, radius, 1), h) > r) a = m;
    else b = m;
  }
  return b;
}

/**
 * The flight as it leaves a map. The map is flat, with the place under the eye at a point of the screen (at), so
 * with b = 1 the eye is so far away that it sees the same, and with b = 0 it is on the flight. The ground stays
 * as large as c has it, so the picture only ever comes nearer.
 */
export function offMap(c: Climb, r: number, b: number, w: number, h: number, at: { x: number; y: number }): Climb {
  if (!b) return c;
  const flat = Math.min(FAR - 1, 2e8 / r ** 2) * EARTH_IN;
  const height = c.height * Math.max(1, flat / c.height) ** b;
  const half = ((h / 2) * EARTH_IN) / (height * groundScale(c, h));
  const D = 1 + height / EARTH_IN;
  return {
    ...c, height, half, cam: [c.cam[0], height, c.cam[2]], pitch: mix(c.pitch, Math.PI / 2, b),
    pan: mix((c.pan ?? 0) / c.half, (2 * at.x - w) / h, b) * half,
    shift: mix(c.shift / c.half, (2 * at.y - h) / h, b) * half,
    radius: h / 2 / half / Math.sqrt(D * D - 1),
  };
}

/** Where a point is on the screen, px. x, y, z: from the eye to the right, up and back. z of the answer is over 0 in front of the eye. */
export function seenAt(v: View, w: number, h: number, x: number, y: number, z: number): { x: number; y: number; z: number } {
  const [c, s] = [Math.cos(v.pitch), Math.sin(v.pitch)];
  const far = -(y * s + z * c);
  return { x: (((x / far + (v.pan ?? 0)) / v.half) * h + w) / 2, y: (h - (((y * c - z * s) / far - v.shift) / v.half) * h) / 2, z: far };
}
