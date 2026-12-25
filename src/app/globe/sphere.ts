// The mathematics of the globe: a sphere seen from far away, straight from above one point, north up. The
// same picture holds from the whole earth to one lake, where it is the same as the flat map. No DOM here.
import type { LatLon } from '../../core/types';
import { MAX_LAT, TILE, clamp, project, unproject, worldSize, wrapLon, type Pt } from '../map/geo';

export type Vec = readonly [number, number, number];
/** What the eye sees: the point under it, and the radius of the earth in px. */
export interface Eye { lat: number; lon: number; r: number }
/** A part of the screen, px. */
export interface Room { x: number; y: number; w: number; h: number }
/** East, north and up at the point under the eye. */
export interface Frame { e: Vec; n: Vec; u: Vec }

const RAD = Math.PI / 180;
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function unit({ lat, lon }: LatLon): Vec {
  const c = Math.cos(lat * RAD);
  return [c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

export function place(v: Vec): LatLon {
  return { lat: Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD, lon: Math.atan2(v[1], v[0]) / RAD };
}

export function frameOf({ lat, lon }: LatLon): Frame {
  const [sa, ca, so, co] = [Math.sin(lat * RAD), Math.cos(lat * RAD), Math.sin(lon * RAD), Math.cos(lon * RAD)];
  return { e: [-so, co, 0], n: [-sa * co, -sa * so, ca], u: [ca * co, ca * so, sa] };
}

export const middle = (r: Room): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Where a point of the earth is on the screen. z over 0: on the side that shows. */
export function toScreen(f: Frame, r: number, at: Pt, v: Vec): Pt & { z: number } {
  return { x: at.x + r * dot(f.e, v), y: at.y - r * dot(f.n, v), z: dot(f.u, v) };
}

/** The place at a point of the screen, or null beside the globe. */
export function toPlace(f: Frame, r: number, at: Pt, p: Pt): LatLon | null {
  const [x, y] = [(p.x - at.x) / r, (at.y - p.y) / r];
  const d = x * x + y * y;
  if (d > 1) return null;
  const z = Math.sqrt(1 - d);
  return place([0, 1, 2].map((i) => x * f.e[i]! + y * f.n[i]! + z * f.u[i]!) as unknown as Vec);
}

/** The radius at which the globe has the scale of the flat map at this zoom, and the way back. */
export const radiusFor = (zoom: number, lat: number): number => worldSize(zoom) / (2 * Math.PI * Math.cos(lat * RAD));
export const zoomFor = (r: number, lat: number): number => Math.log2((r * 2 * Math.PI * Math.cos(lat * RAD)) / TILE);

/** The angle between two places, radians. */
export function angle(a: LatLon, b: LatLon): number {
  const [p, q] = [unit(a), unit(b)];
  return Math.atan2(Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]), dot(p, q));
}

/** The place a part k of the way from a to b, on the shortest way. */
export function along(a: LatLon, b: LatLon, k: number): LatLon {
  const d = angle(a, b);
  if (d < 1e-9) return k < 1 ? a : b;
  const [p, q] = [unit(a), unit(b)];
  const [s, t] = [Math.sin((1 - k) * d), Math.sin(k * d)];
  return place([0, 1, 2].map((i) => s * p[i]! + t * q[i]!) as unknown as Vec);
}

/** The largest radius, no more than most, at which the ring fits the room around its centre. */
export function fitRing(center: LatLon, ring: readonly LatLon[], room: Room, pad: number, most: number): number {
  const f = frameOf(center);
  let r = most;
  for (const p of ring) {
    const s = toScreen(f, 1, { x: 0, y: 0 }, unit(p));
    r = Math.min(r, (room.w / 2 - pad) / Math.max(1e-9, Math.abs(s.x)), (room.h / 2 - pad) / Math.max(1e-9, Math.abs(s.y)));
  }
  return r;
}

/** The eye that sees every place, between the whole globe (least) and most. */
export function fitPlaces(places: readonly LatLon[], room: Room, pad: number, least: number, most: number): Eye {
  const sum = places.map(unit).reduce<Vec>((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]);
  const at = Math.hypot(...sum) < 1e-6 ? places[0]! : place(sum);
  const far = Math.max(...places.map((p) => angle(at, p)), 1e-6);
  const half = Math.min(room.w, room.h) / 2 - pad;
  return { ...at, r: clamp(half / Math.sin(Math.min(far, Math.PI / 2)), least, Math.max(least, most)) };
}

/** The hand takes the map no nearer to a pole than this, degrees: north stays up. */
const POLE = 78;

/** The eye after the picture moved by dx and dy px under it. */
export function shift(e: Eye, dx: number, dy: number): Eye {
  const lat = clamp(e.lat + dy / e.r / RAD, -POLE, POLE);
  return { ...e, lat, lon: wrapLon(e.lon - dx / (e.r * Math.max(0.2, Math.cos(e.lat * RAD))) / RAD) };
}

/** The eye at another size, with the place at the point p still there; at: the point under the eye. */
export function zoomAt(e: Eye, r: number, at: Pt, p: Pt): Eye {
  const held = toPlace(frameOf(e), e.r, at, p);
  let next = { ...e, r };
  // Close to the edge of the globe a point of the screen is too many places for that.
  if (!held || angle(held, e) > 0.9) return next;
  for (let i = 0; i < 3; i++) {
    const s = toScreen(frameOf(next), r, at, unit(held));
    if (s.z <= 0) return next;
    next = shift(next, p.x - s.x, p.y - s.y);
  }
  return next;
}

export interface Flight {
  /** How long the way feels: 1 is about one doubling of the scale. */
  length: number;
  /** The eye at a part k of the way, 0 to 1. */
  at(k: number): Eye;
}

/** How much the eye goes up on a long way. */
const RISE = 1.25;

/**
 * The smooth way from one eye to another: up, over and down, so that the picture passes at one pace
 * (van Wijk and Nuij, "Smooth and efficient zooming and panning", 2003). width: of the screen, px. least: the
 * whole globe; the eye goes no higher.
 */
export function flight(a: Eye, b: Eye, width: number, least: number): Flight {
  const [w0, w1, u1] = [width / a.r, width / b.r, angle(a, b)];
  const at = (k: number, w: number): Eye => ({ ...along(a, b, k), r: Math.max(Math.min(least, a.r, b.r), width / w) });
  const p2 = RISE * RISE;
  if (u1 < 1e-7 || u1 / Math.min(w0, w1) < 1e-3) {
    return { length: Math.abs(Math.log2(w1 / w0)), at: (k) => at(k, w0 * (w1 / w0) ** k) };
  }
  const turn = (sign: 1 | -1, w: number) => -Math.asinh((w1 * w1 - w0 * w0 + sign * p2 * p2 * u1 * u1) / (2 * w * p2 * u1));
  const [r0, r1] = [turn(1, w0), turn(-1, w1)];
  const span = r1 - r0;
  return {
    length: span / RISE / Math.LN2,
    at(k) {
      if (k <= 0) return a;
      if (k >= 1) return b;
      const s = k * span + r0;
      const u = (w0 / p2) * (Math.cosh(r0) * Math.tanh(s) - Math.sinh(r0));
      return at(clamp(u / u1, 0, 1), (w0 * Math.cosh(r0)) / Math.cosh(s));
    },
  };
}

export interface TileAt { z: number; x: number; y: number }

/** The tiles of level z that show, the ones at the middle first. step: how close the looks are, px. */
export function tilesIn(eye: Eye, at: Pt, width: number, height: number, z: number, step = 110): TileAt[] {
  const f = frameOf(eye);
  const n = 2 ** z;
  const seen = new Map<string, TileAt & { d: number }>();
  const [nx, ny] = [Math.ceil(width / step), Math.ceil(height / step)];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = { x: (i / nx) * width, y: (j / ny) * height };
      const g = toPlace(f, eye.r, at, p);
      if (!g || Math.abs(g.lat) > MAX_LAT) continue;
      const q = project(g, z);
      const [x, y] = [Math.min(n - 1, Math.floor(q.x / TILE)), Math.min(n - 1, Math.max(0, Math.floor(q.y / TILE)))];
      const key = `${x}/${y}`;
      const d = Math.hypot(p.x - at.x, p.y - at.y);
      const old = seen.get(key);
      if (!old || d < old.d) seen.set(key, { z, x, y, d });
    }
  }
  return [...seen.values()].sort((a, b) => a.d - b.d).map(({ d: _, ...t }) => t);
}

/** The corners of a tile cut into n by n parts: for each, where it is on the earth and in the tile. */
export function tileGrid(t: TileAt, n: number): { v: Vec; s: number; t: number }[] {
  const out: { v: Vec; s: number; t: number }[] = [];
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const p = unproject({ x: (t.x + i / n) * TILE, y: (t.y + j / n) * TILE }, t.z);
      out.push({ v: unit({ lat: p.lat, lon: wrapLon(p.lon) }), s: i / n, t: j / n });
    }
  }
  return out;
}
