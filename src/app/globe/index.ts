// The globe that the search and the way to a lake show: it turns, flies to a place, and outlines the lake
// there. ui/voyage.ts says when. It draws only while something moves.
import type { Lake, LatLon } from '../../core/types';
import { climbAt, viewAt, type Climb } from '../ice/camera';
import { clamp, tileUrl, type Pt } from '../map/geo';
import { pointInRing } from '../../core/lake/geo';
import { TileCache, type Loader } from '../map/tiles';
import { createGlobeDraw, type GlobeDraw } from './draw';
import {
  fitPlaces, fitRing, flight, frameOf, middle, radiusFor, tilesIn, toScreen, unit, zoomFor, type Eye, type Flight, type Room, type TileAt,
} from './sphere';

export type { Room } from './sphere';

export interface Goal {
  at: LatLon;
  /** The zoom of the flat map there; the outline can need less. */
  zoom: number;
  lake?: Lake | null;
  /** Where on the screen it ends; without it, where it is now. */
  room?: Room;
}

export interface Globe {
  el: HTMLElement;
  /** Where the globe or the lake is on the screen. now: without a move. */
  room(r: Room, now?: boolean): void;
  /** Starts over a place, scale times as large as the whole globe. */
  start(at: LatLon, scale: number): void;
  /** One picture of the flight from the ice to the globe (climbAt). over: the place under the eye. last: it has arrived, and turns. */
  rise(c: Climb, over: LatLon, room: Room, last: boolean): void;
  /** How large the whole globe is in a room, px. */
  radius(room: Room): number;
  /** The place under the eye, and whether the whole globe shows and nothing moves it. */
  eye(): LatLon & { whole: boolean };
  /** Turns back to the whole globe over a place. */
  home(over: LatLon, ms: number): Promise<void>;
  /** The whole globe, turning. */
  out(ms?: number): void;
  /** Marks the places and shows them all. */
  places(list: readonly LatLon[]): void;
  /** Flies to a place. ms: the least and the most time. Ends when it is there, or when another move starts. */
  go(goal: Goal, ms?: readonly [number, number]): Promise<void>;
  /** Outlines the lake at the place it flew to. zoom: the closest look at it. */
  outline(lake: Lake, zoom: number): void;
  /** Turns the colours to the ones of the lake screen (1) or back (0). */
  day(on: boolean, ms: number): void;
  /** Goes down into the lake. */
  dive(ms: number): Promise<void>;
  /** Draws and loads nothing while it is off. */
  run(on: boolean): void;
  dispose(): void;
}

/** Most pixels in one frame, and on the flight, where all of it moves fast. */
const MAX_PIXELS = 2_400_000;
const CLIMB_PIXELS = 1_300_000;
/** From this zoom on the map tiles cover the drawn earth. */
const TILES_FROM = 4.7;
const FIRST_LEVEL = 5;
/** The part of the smaller side of its room that the globe fills. */
const FILL = 0.84;
/** How fast it turns, degrees a second. */
const TURN = 2.4;
/** A new tile takes this long to show, ms. */
const TILE_MS = 260;
/** The line around a lake runs once around it in this time, ms. */
const LINE_MS = 750;
const PAD = 24;

const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const out = (t: number) => 1 - (1 - t) ** 3;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

interface Shown { image: HTMLImageElement; born: number }
/** The tile as it came: draw.ts colours it. */
const load: Loader<Shown> = (url, done) => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => { void image.decode().catch(() => {}).then(() => done({ image, born: performance.now() })); };
  image.onerror = () => done(null);
  image.src = url;
  return () => { image.onload = image.onerror = null; image.src = ''; };
};

/** Null without WebGL 2. onLost: the picture is gone. */
export async function createGlobe(land: string, onLost: () => void): Promise<Globe | null> {
  const el = document.createElement('div');
  el.className = 'globe';
  el.setAttribute('aria-hidden', 'true');
  const under = document.createElement('canvas');
  const over = document.createElement('canvas');
  const credit = document.createElement('p');
  credit.className = 'globe-credit';
  credit.textContent = '© OpenStreetMap contributors';
  el.append(under, over, credit);
  const made = await createGlobeDraw(under, land, () => { stop(); onLost(); });
  const ctx = over.getContext('2d');
  if (!made || !ctx) return null;
  const pen = ctx;
  made.warm(climbAt(0.2, viewAt(0), 64, 40, { x: 32, y: 20 }, 20));
  const gl: GlobeDraw = made;
  const css = getComputedStyle(document.documentElement);
  const colour = (name: string) => css.getPropertyValue(name).trim();
  const [ice, water, page, red] = ['--c-ice', '--c-water', '--c-page', '--c-stop'].map(colour) as [string, string, string, string];

  let [w, h] = [1, 1];
  let running = false;
  let frame = 0;
  let before = 0;
  let eye: Eye = { lat: 47, lon: -95, r: 300 };
  let place: Room = { x: 0, y: 0, w: 1, h: 1 };
  let turning = false;
  /** On the flight from the ice. */
  let climb: Climb | null = null;
  let marks: readonly LatLon[] = [];
  let goal: Goal | null = null;
  let outlined = 0;
  let day = 0;
  let tint: { t0: number; ms: number; from: number; to: number } | null = null;
  let fly: { way: Flight; to: Eye; t0: number; ms: number; ease(t: number): number; rooms: [Room, Room]; done(): void } | null = null;

  const cache = new TileCache<Shown>({ url: tileUrl, load, onReady: () => ask(), maxItems: 220 });
  const whole = (r = place) => (Math.min(r.w, r.h) / 2) * FILL;

  function ask(): void {
    if (running && !frame) frame = requestAnimationFrame(draw);
  }
  function stop(): void {
    running = false;
    cancelAnimationFrame(frame);
    frame = 0;
    fly?.done();
    fly = null;
  }

  /** The eye for a goal in a room. */
  function eyeFor(g: Goal, r: Room): Eye {
    const c = g.lake?.center ?? g.at;
    const most = radiusFor(g.zoom, c.lat);
    return { lat: c.lat, lon: c.lon, r: g.lake?.ring.length ? fitRing(c, g.lake.ring, r, PAD, most) : most };
  }

  /** The point of the outlined lake that is farthest from its shore, of some tried: the middle of a bent lake can be land. */
  function inside(): LatLon {
    const lake = goal?.lake;
    if (!lake || lake.ring.length < 3) return { lat: eye.lat, lon: eye.lon };
    const [lats, lons] = [lake.ring.map((p) => p.lat), lake.ring.map((p) => p.lon)];
    const [s, n, w0, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
    const flat = Math.cos((lake.center.lat * Math.PI) / 180);
    let [best, deep] = [lake.center, -1];
    for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
      const p = { lat: mix(s, n, i / 12), lon: mix(w0, e, j / 12) };
      if (!pointInRing(p, lake.ring)) continue;
      const d = Math.min(...lake.ring.map((q) => Math.hypot(q.lat - p.lat, (q.lon - p.lon) * flat)));
      if (d > deep) [best, deep] = [p, d];
    }
    return best;
  }

  function move(to: Eye, room: Room, least: number, most: number): Promise<void> {
    const late = fly !== null;
    if (climb) { climb = null; size(); }
    fly?.done();
    turning = false;
    const way = flight(eye, to, w, whole(room));
    const ms = clamp(way.length * 210, least, most);
    return new Promise((done) => {
      fly = { way, to, t0: performance.now(), ms, ease: late ? out : inOut, rooms: [place, room], done };
      ask();
    });
  }

  function size(): void {
    [w, h] = [el.clientWidth, el.clientHeight];
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt((climb ? CLIMB_PIXELS : MAX_PIXELS) / (w * h)));
    gl.size(w, h, ratio);
    const fine = Math.min(devicePixelRatio || 1, 2);
    [over.width, over.height] = [Math.round(w * fine), Math.round(h * fine)];
    pen.setTransform(fine, 0, 0, fine, 0, 0);
    ask();
  }
  const seen = new ResizeObserver(size);
  seen.observe(el);

  /** The tiles to load: the ones at the end of the way first, then the ones here when the eye is slow. */
  function want(at: Pt): void {
    const level = (e: Eye) => clamp(Math.round(zoomFor(e.r, e.lat)), 0, 19);
    const list: TileAt[] = [];
    const add = (e: Eye, p: Pt, z: number) => { if (z >= FIRST_LEVEL) list.push(...tilesIn(e, p, w, h, z)); };
    if (fly) {
      const [to, p] = [fly.to, middle(fly.rooms[1])];
      const z = level(to);
      for (const up of [3, 0]) add(to, p, z - up);
      // Two looks at the way down, so that something of it shows.
      if (z > FIRST_LEVEL + 5) add({ ...to, r: to.r / 32 }, p, z - 5);
    } else {
      const z = level(eye);
      for (const up of [3, 0]) add(eye, at, z - up);
    }
    cache.want(list);
  }

  /** The tiles that are there and show now, the ones from further out first. */
  function tiles(at: Pt, now: number): { at: TileAt; image: HTMLImageElement; alpha: number }[] {
    const zoom = zoomFor(eye.r, eye.lat);
    const all = clamp((zoom - TILES_FROM) / 0.9, 0, 1);
    if (!all) return [];
    const z = clamp(Math.round(zoom), FIRST_LEVEL, 19);
    const list: { at: TileAt; image: HTMLImageElement; alpha: number }[] = [];
    for (let l = Math.max(FIRST_LEVEL, z - 6); l <= z; l++) {
      for (const t of tilesIn(eye, at, w, h, l, l === z ? 110 : 160)) {
        const got = cache.get(t.z, t.x, t.y);
        if (!got) continue;
        const age = (now - got.born) / TILE_MS;
        if (age < 1) ask();
        list.push({ at: t, image: got.image, alpha: all * clamp(age, 0.02, 1) });
      }
    }
    return list;
  }

  function draw(now: number): void {
    frame = 0;
    if (!running || !w || !h) return;
    const dt = Math.min(60, now - (before || now));
    before = now;
    if (tint) {
      const k = clamp((now - tint.t0) / tint.ms, 0, 1);
      day = mix(tint.from, tint.to, inOut(k));
      if (k === 1) tint = null;
    }
    let landed: (() => void) | null = null;
    if (fly) {
      const t = clamp((now - fly.t0) / fly.ms, 0, 1);
      const k = fly.ease(t);
      const [a, b] = fly.rooms;
      eye = fly.way.at(k);
      place = { x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), w: mix(a.w, b.w, k), h: mix(a.h, b.h, k) };
      if (t === 1) { landed = fly.done; fly = null; }
    } else if (turning) eye = { ...eye, lon: eye.lon + (TURN * dt) / 1000 };
    const at = middle(place);
    if (climb) {
      gl.climb(climb, eye, at, now / 1000);
      pen.clearRect(0, 0, w, h);
      return;
    }
    want(at);
    gl.draw({ eye, at, day, tiles: tiles(at, now), time: now / 1000 });
    if (cache.size > 200) gl.sweep((t) => cache.peek(t.z, t.x, t.y) !== undefined);
    marksOver(at, now);
    if (fly || tint || turning) ask();
    landed?.();
  }

  function dot(p: Pt, r: number, fill: string, line: string): void {
    pen.beginPath();
    pen.arc(p.x, p.y, r, 0, Math.PI * 2);
    pen.fillStyle = fill;
    pen.fill();
    pen.lineWidth = 2;
    pen.strokeStyle = line;
    pen.stroke();
  }

  /** The places found, and the line around the lake. */
  function marksOver(at: Pt, now: number): void {
    pen.clearRect(0, 0, w, h);
    const f = frameOf(eye);
    const on = (p: LatLon) => toScreen(f, eye.r, at, unit(p));
    pen.globalAlpha = 1 - day;
    if (day < 1) for (const m of marks) {
      const p = on(m);
      if (p.z > 0.02 && m !== goal?.at) dot(p, 5, page, water);
    }
    pen.globalAlpha = 1;
    if (!goal) return;
    const ring = goal.lake?.ring ?? [];
    if (ring.length < 3) {
      // Until the outline is there: a ring that opens around the place.
      const p = on(goal.at);
      if (p.z <= 0) return;
      const k = (now / 1300) % 1;
      pen.globalAlpha = 1 - k;
      pen.lineWidth = 3;
      pen.strokeStyle = red;
      pen.beginPath();
      pen.arc(p.x, p.y, 8 + 26 * k, 0, Math.PI * 2);
      pen.stroke();
      pen.globalAlpha = 1;
      dot(p, 6, red, page);
      return ask();
    }
    outlined ||= now;
    const k = clamp((now - outlined) / LINE_MS, 0, 1);
    pen.beginPath();
    let long = 0;
    let last: Pt | null = null;
    for (const q of ring) {
      const p = on(q);
      if (last) { pen.lineTo(p.x, p.y); long += Math.hypot(p.x - last.x, p.y - last.y); } else pen.moveTo(p.x, p.y);
      last = p;
    }
    pen.closePath();
    pen.lineJoin = 'round';
    pen.fillStyle = ice;
    pen.globalAlpha = k;
    pen.fill();
    pen.globalAlpha = 1;
    // Red on a white edge, as the 4 inch line. On the lake screen it is the line of the map there.
    pen.setLineDash(k < 1 ? [long * inOut(k), long * 1.2] : []);
    for (const [line, width, alpha] of [[page, 7, 1 - day], [red, 3.5, 1 - day], [water, 2, day]] as const) {
      if (!alpha) continue;
      pen.globalAlpha = alpha;
      pen.strokeStyle = line;
      pen.lineWidth = width;
      pen.stroke();
    }
    pen.setLineDash([]);
    pen.globalAlpha = 1;
    if (k < 1) ask();
  }

  return {
    el,
    room(r, now = false) {
      if (now) { place = r; return ask(); }
      void move(goal ? eyeFor(goal, r) : { ...eye, r: whole(r) }, r, 500, 900);
    },
    start(at, scale) {
      fly?.done();
      fly = null;
      climb = null;
      goal = null;
      marks = [];
      tint = null;
      day = 0;
      eye = { ...at, r: whole() * scale };
      ask();
    },
    rise(c, over, room, last) {
      fly?.done();
      [fly, goal, marks, tint, day] = [null, null, [], null, 0];
      const was = climb;
      climb = last ? null : c;
      if (!was !== !climb) size();
      place = room;
      eye = { ...over, r: c.radius };
      turning = last;
      // At once: the letters over it move in the same frame.
      cancelAnimationFrame(frame);
      draw(performance.now());
    },
    radius: (room) => whole(room),
    eye: () => ({ lat: eye.lat, lon: eye.lon, whole: !fly && Math.abs(eye.r / whole() - 1) < 0.02 }),
    home(over, ms) {
      [goal, marks] = [null, []];
      return move({ ...over, r: whole() }, place, ms, ms);
    },
    out(ms = 1300) {
      goal = null;
      marks = [];
      void move({ lat: clamp(eye.lat, 20, 41), lon: eye.lon + 9, r: whole() }, place, ms, ms).then(() => {
        if (!fly && !goal && !marks.length) { turning = true; ask(); }
      });
    },
    places(list) {
      marks = list;
      goal = null;
      if (list.length) void move(fitPlaces(list, place, 70, whole(), radiusFor(8, list[0]!.lat)), place, 900, 1600);
    },
    go(g, [least, most] = [650, 2000]) {
      // The line around a lake that has one already stays.
      if (!g.lake || g.lake.id !== goal?.lake?.id) outlined = 0;
      goal = g;
      const to = g.room ?? place;
      return move(eyeFor(g, to), to, least, most);
    },
    outline(lake, zoom) {
      if (!goal || goal.lake?.id === lake.id) return;
      goal = { ...goal, lake, zoom };
      outlined = 0;
      const to = eyeFor(goal, fly ? fly.rooms[1] : place);
      // Still on the way: the end of it moves a little, and nobody sees a second start.
      if (fly) {
        const left = Math.max(420, fly.ms - (performance.now() - fly.t0));
        const { rooms, done } = fly;
        fly = { way: flight(eye, to, w, whole()), to, t0: performance.now(), ms: left, ease: out, rooms: [place, rooms[1]], done };
        ask();
      } else void move(to, place, 500, 900);
    },
    day(on, ms) {
      tint = { t0: performance.now(), ms, from: day, to: on ? 1 : 0 };
      ask();
    },
    dive(ms) {
      return move({ ...eye, ...inside(), r: eye.r * 14 }, place, ms, ms);
    },
    run(on) {
      if (on === running) return;
      if (!on) return stop();
      running = true;
      before = 0;
      size();
      ask();
    },
    dispose() {
      stop();
      seen.disconnect();
      cache.dispose();
      gl.dispose();
      el.remove();
    },
  };
}

