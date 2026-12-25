// The globe that the search and the way to a lake show: it turns, flies to a place, and outlines the lake
// there. ui/voyage.ts says when. It draws only while something moves.
import type { Lake, LatLon } from '../../core/types';
import { climbAt, ease, EARTH_IN, groundScale, offMap, seenAt, viewAt, type Climb } from '../ice/camera';
import { clamp, project, TILE, tileUrl, type Pt } from '../map/geo';
import { pointInRing } from '../../core/lake/geo';
import { TileCache, type Loader } from '../map/tiles';
import { createGlobeDraw, type GlobeDraw } from './draw';
import {
  angle, along, fitPlaces, fitRing, flight, frameOf, middle, radiusFor, shift, tilesIn, toPlace, toScreen, unit, zoomAt, zoomFor, type Eye, type Flight, type Room, type TileAt, type Vec,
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

/** What is at a point of the picture. */
export interface Spot {
  at: LatLon;
  /** The number of the mark there, or -1. */
  mark: number;
  /** In the outlined lake. */
  lake: boolean;
  /** The map shows a lake there, large enough to be meant. False when it is not loaded. */
  water: boolean;
}

export interface Globe {
  el: HTMLElement;
  /** Where the globe or the lake is on the screen. now: without a move. */
  room(r: Room, now?: boolean): void;
  /** Starts over a place, scale times as large as the whole globe. */
  start(at: LatLon, scale: number): void;
  /** One picture of the flight from the ice to the globe (climbAt). over: the place under the eye. last: it has arrived, and turns. off: how much it is still at the map it leaves (hold), 1 to 0. */
  rise(c: Climb, over: LatLon, room: Room, last: boolean, off?: number): void;
  /** Stops where it is, so that rise can go down from there, with the map and the outline that show. The eye, the place to go down to, and whether that is the whole globe. */
  hold(): { r: number; to: LatLon; whole: boolean };
  /** Whether the whole globe shows. */
  whole(): boolean;
  /** How large the whole globe is in a room, px. */
  radius(room: Room): number;
  /** The whole globe, turning. */
  out(ms?: number): Promise<void>;
  /** Marks the places and shows them all. */
  places(list: readonly LatLon[]): void;
  /** Marks the places. */
  marks(list: readonly LatLon[]): void;
  /** Flies to a place. ms: the least and the most time. Ends when it is there, or when another move starts. */
  go(goal: Goal, ms?: readonly [number, number]): Promise<void>;
  /** Outlines the lake at the place it flew to. zoom: the closest look at it. */
  outline(lake: Lake, zoom: number): void;
  /** Stops the map under the hand. */
  grab(): void;
  /** Moves the picture with the hand, px. */
  drag(dx: number, dy: number): void;
  /** The hand let go at this speed, px a ms: it runs out. */
  release(vx: number, vy: number): void;
  /** Zooms at a point, by dz levels. now: without a delay. How many times the whole globe it will be. */
  zoom(dz: number, at?: Pt, now?: boolean): number;
  /** Flies closer to a place. How many times the whole globe it will be. */
  closer(at: LatLon): number;
  /** What is at a point; null beside the globe. */
  spot(at: Pt): Spot | null;
  /** Where a mark is on the screen, or null. */
  markAt(i: number): Pt | null;
  /** A person moved it since the last flight. */
  loose(): boolean;
  /** Turns the colours to the ones of the lake screen (1) or back (0). */
  day(on: boolean, ms: number): void;
  /** Goes down into the lake. */
  dive(ms: number): Promise<void>;
  /** Nobody can see it: it finishes its move and does not turn. */
  hide(on: boolean): void;
  /** Draws and loads nothing while it is off. */
  run(on: boolean): void;
  dispose(): void;
}

/** Most pixels in one frame, and on the flight, where all of it moves fast. */
const MAX_PIXELS = 2_400_000;
const CLIMB_PIXELS = 1_000_000;
/** From this zoom on the map tiles cover the drawn earth. */
const TILES_FROM = 4.7;
const FIRST_LEVEL = 5;
/** The part of the smaller side of its room that the globe fills. */
const FILL = 0.84;
/** How fast it turns, degrees a second. */
const TURN = 2.4;
/** A new tile takes this long to show, ms. */
const TILE_MS = 260;
/** The map comes over the drawn earth, or goes from it, in no less than this, ms. */
const COVER_MS = 160;
/** The line around a lake runs once around it in this time, ms. */
const LINE_MS = 750;
const PAD = 24;
/** Under this height the lake of the flight has its own size again, inches. */
const LOW = 24_000;

/** The hand can go in to this zoom of the flat map. */
const CLOSEST = 17;
/** A zoom by the wheel follows its goal in this time, and a map that was let go runs out in that, ms. */
const ZOOM_MS = 70;
const RUN_MS = 230;
/** From this zoom on a press chooses a lake (PICK_MIN_ZOOM of the flat map); further out it goes closer. */
const PICKS_FROM = 8.5;
const LARGE_FROM = 6.4;
/** A press this near to a mark is on it, px. */
const ON_MARK = 16;

const inOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const out = (t: number) => 1 - (1 - t) ** 3;
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const dot3 = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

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
  let unseen = false;
  /** On the flight from the ice. */
  let climb: Climb | null = null;
  /** The map that the flight down leaves: the eye over it, how much of it still shows, its lake's size (Climb.lake), and the height there. */
  let held: { eye: Eye; show: number; lake: number; high: number } | null = null;
  let marks: readonly LatLon[] = [];
  let goal: Goal | null = null;
  let outlined = 0;
  let day = 0;
  let tint: { t0: number; ms: number; from: number; to: number } | null = null;
  let fly: { way: Flight; to: Eye; t0: number; ms: number; ease(t: number): number; rooms: [Room, Room]; done(): void } | null = null;

  /** What the hand still does: the zoom goes to this size at this point, and the map runs on at this speed. */
  let toward: { r: number; at: Pt } | null = null;
  let run: { x: number; y: number } | null = null;
  let loose = false;
  /** One pixel, to read the colour of the map. */
  const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });

  const cache = new TileCache<Shown>({ url: tileUrl, load, onReady: () => ask(), maxItems: 220 });
  const whole = (r = place) => (Math.min(r.w, r.h) / 2) * FILL;

  function ask(): void {
    // On the flight each picture comes from rise.
    if (running && !frame && !climb) frame = requestAnimationFrame(draw);
  }
  /** At once: a new size has cleared the canvas, and nobody may see that. */
  function paint(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    draw(performance.now());
  }
  function stop(): void {
    running = false;
    cancelAnimationFrame(frame);
    frame = 0;
    still();
    held = null;
  }
  /** Nothing moves it any more. */
  function still(): void {
    fly?.done();
    [fly, toward, run, turning] = [null, null, null, false];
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
    const risen = climb !== null;
    held = null;
    if (climb) { climb = null; size(); }
    still();
    loose = false;
    const way = flight(eye, to, w, whole(room));
    const ms = clamp(way.length * 210, least, most);
    return new Promise((done) => {
      fly = { way, to, t0: performance.now(), ms, ease: late ? out : inOut, rooms: [place, room], done };
      if (risen) paint(); else ask();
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
  const seen = new ResizeObserver(() => { size(); if (running) paint(); });
  seen.observe(el);

  /** Whether the map is blue there, so water. */
  function blue(p: Pt): boolean {
    const at = toPlace(frameOf(eye), eye.r, middle(place), p);
    const z = clamp(Math.round(zoomFor(eye.r, eye.lat)), FIRST_LEVEL, 19);
    for (let l = z; at && probe && l >= Math.max(FIRST_LEVEL, z - 3); l--) {
      const q = project(at, l);
      const [x, y] = [Math.floor(q.x / TILE), Math.floor(q.y / TILE)];
      const got = cache.peek(l, x, y);
      if (!got) continue;
      probe.drawImage(got.image, -Math.floor(q.x - x * TILE), -Math.floor(q.y - y * TILE));
      const [r, g, b] = probe.getImageData(0, 0, 1, 1).data as unknown as [number, number, number];
      return b - r > 28 && b >= g;
    }
    return false;
  }
  /** How many of the point and the eight points around it, r px away, are water. */
  function wet(p: Pt, r: number): number {
    let n = blue(p) ? 1 : 0;
    for (let i = 0; i < 8; i++) if (blue({ x: p.x + r * Math.cos((i * Math.PI) / 4), y: p.y + r * Math.sin((i * Math.PI) / 4) })) n++;
    return n;
  }

  /** With nothing to look at it turns. */
  function turn(): void {
    if (running && !fly && !loose && !goal && !marks.length) { turning = true; ask(); }
  }

  /** The tiles to load: the ones at the end of the way first, then the ones here when the eye is slow. */
  function want(at: Pt): void {
    const level = (e: Eye) => clamp(Math.round(zoomFor(e.r, e.lat)), 0, 19);
    const list: TileAt[] = [];
    const add = (e: Eye, p: Pt, z: number) => { if (z >= FIRST_LEVEL) list.push(...tilesIn(e, p, w, h, z)); };
    if (fly) {
      const [to, p] = [fly.to, middle(fly.rooms[1])];
      const z = level(to);
      // Two looks at the way down first, as they show first. The outer one fills the window where the map takes over from the drawn earth.
      for (const l of [FIRST_LEVEL, z - 5]) if (l >= FIRST_LEVEL) add({ ...to, r: to.r / 2 ** (z - l) }, p, l);
      for (const up of [3, 0]) add(to, p, z - up);
    } else {
      const z = level(eye);
      for (const up of [3, 0]) add(eye, at, z - up);
    }
    cache.want(list);
  }

  /** The tiles that are there and show now, the ones from further out first. */
  let covers = 0;
  function tiles(at: Pt, now: number, dt: number): { at: TileAt; image: HTMLImageElement; alpha: number }[] {
    const zoom = zoomFor(eye.r, eye.lat);
    // In time as well as in height: a fast way out passes these heights in one frame.
    const all = (covers += clamp(clamp((zoom - TILES_FROM) / 0.9, 0, 1) - covers, -dt / COVER_MS, dt / COVER_MS));
    if (!all) return [];
    const z = clamp(Math.round(zoom), FIRST_LEVEL, 19);
    const list: { at: TileAt; image: HTMLImageElement; alpha: number }[] = [];
    // While the map comes in it is half clear, and one level on another would show as a brighter patch.
    const top = all < 1 ? Math.min(z, FIRST_LEVEL) : z;
    for (let l = Math.min(top, Math.max(FIRST_LEVEL, z - 6)); l <= top; l++) {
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
    } else if (toward || run) {
      if (toward) {
        const far = Math.log2(toward.r / eye.r);
        eye = zoomAt(eye, Math.abs(far) < 0.004 ? toward.r : eye.r * 2 ** (far * (1 - Math.exp(-dt / ZOOM_MS))), middle(place), toward.at);
        if (eye.r === toward.r) toward = null;
      }
      if (run) {
        eye = shift(eye, run.x * dt, run.y * dt);
        const slow = Math.exp(-dt / RUN_MS);
        run = { x: run.x * slow, y: run.y * slow };
        if (Math.hypot(run.x, run.y) < 0.015) run = null;
      }
    } else if (turning) eye = { ...eye, lon: eye.lon + (TURN * dt) / 1000 };
    const at = middle(place);
    if (climb) {
      over.style.opacity = String(held?.show ?? 0);
      if (!held?.show) {
        gl.climb(climb, eye, at, now / 1000);
        return pen.clearRect(0, 0, w, h);
      }
      // The map and its lake lie on the ground of the flight, and go as they grow out of the screen.
      const [c, f, far, show] = [climb, frameOf(eye), 1 + climb.height / EARTH_IN, held.show];
      const on = (v: Vec) => {
        const up = dot3(f.u, v);
        const p = seenAt(c, w, h, dot3(f.e, v), up - far, -dot3(f.n, v));
        return { ...p, z: up - 1 / far };
      };
      gl.climb(c, eye, at, now / 1000, tiles(on(f.u), now, dt).map((t) => ({ ...t, alpha: t.alpha * show })), on);
      return marksOver((p) => on(unit(p)), now);
    }
    over.style.opacity = '';
    want(at);
    gl.draw({ eye, at, day, tiles: tiles(at, now, dt), time: now / 1000 });
    if (cache.size > 200) gl.sweep((t) => cache.peek(t.z, t.x, t.y) !== undefined);
    const f = frameOf(eye);
    marksOver((p) => toScreen(f, eye.r, at, unit(p)), now);
    if (fly || tint || toward || run || (turning && !unseen)) ask();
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
  function marksOver(on: (p: LatLon) => Pt & { z: number }, now: number): void {
    pen.clearRect(0, 0, w, h);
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
      if (!unseen) ask();
      return;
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
      if (now || loose) { place = r; return ask(); }
      const all = marks[0] ? fitPlaces(marks, r, 70, whole(r), radiusFor(8, marks[0].lat)) : { ...eye, r: whole(r) };
      void move(goal ? eyeFor(goal, r) : all, r, 500, 900).then(turn);
    },
    start(at, scale) {
      still();
      loose = false;
      if (climb) { climb = null; size(); }
      goal = null;
      marks = [];
      tint = null;
      day = 0;
      eye = { ...at, r: whole() * scale };
      ask();
    },
    rise(c, over, room, last, off = 0) {
      still();
      [tint, day, loose] = [null, 0, false];
      if (last) held = null;
      if (!held?.show) [goal, marks] = [null, []];
      const was = climb;
      climb = last ? null : c;
      if (!was !== !climb) size();
      place = room;
      eye = { ...over, r: c.radius };
      if (held) {
        const r = groundScale(c, h);
        held.high ||= c.height;
        climb = { ...offMap(c, held.eye.r, off, w, h, middle(room)), lake: held.lake ** clamp(Math.log(c.height / LOW) / Math.log(held.high / LOW), 0, 1) };
        eye = { ...along(over, held.eye, off), r };
        // It does not come back when the flight turns round.
        held.show = Math.min(held.show, 1 - ease((Math.abs(Math.log2(r / held.eye.r)) - 0.6) / 2.6));
      }
      turning = last;
      // At once: the letters over it move in the same frame.
      paint();
    },
    radius: (room) => whole(room),
    whole: () => Math.abs(eye.r / whole() - 1) < 0.02,
    hold() {
      still();
      const deep = inside();
      // Larger than the outline, so that its shore is out of the picture when the map goes.
      const lake = (Math.sqrt((goal?.lake?.areaKm2 ?? 0) / Math.PI) / 0.52) * 1.7;
      held = { eye, show: 1, lake: Math.max(1, lake), high: 0 };
      return { r: eye.r, to: angle(deep, eye) * eye.r < w / 2 ? deep : eye, whole: Math.abs(eye.r / whole() - 1) < 0.02 };
    },
    out(ms = 1300) {
      goal = null;
      marks = [];
      return move({ lat: clamp(eye.lat, 20, 41), lon: eye.lon + 9, r: whole() }, place, ms, ms).then(turn);
    },
    places(list) {
      marks = list;
      goal = null;
      if (list.length) void move(fitPlaces(list, place, 70, whole(), radiusFor(8, list[0]!.lat)), place, 900, 1600);
    },
    marks(list) { marks = list; ask(); },
    hide(on) {
      if (unseen === on) return;
      unseen = on;
      if (!on) ask();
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
      // The person has gone on to another part of the map.
      if (loose) return ask();
      const to = eyeFor(goal, fly ? fly.rooms[1] : place);
      // Still on the way: the end of it moves a little, and nobody sees a second start.
      if (fly) {
        const left = Math.max(420, fly.ms - (performance.now() - fly.t0));
        const { rooms, done } = fly;
        fly = { way: flight(eye, to, w, whole()), to, t0: performance.now(), ms: left, ease: out, rooms: [place, rooms[1]], done };
        ask();
      } else void move(to, place, 500, 900);
    },
    grab() { still(); loose = true; ask(); },
    drag(dx, dy) { still(); loose = true; eye = shift(eye, dx, dy); ask(); },
    release(x, y) {
      if (Math.hypot(x, y) < 0.05) return;
      run = { x, y };
      ask();
    },
    zoom(dz, at = middle(place), now = false) {
      const r = clamp((toward?.r ?? eye.r) * 2 ** dz, whole(), radiusFor(CLOSEST, eye.lat));
      still();
      loose = true;
      if (now) eye = zoomAt(eye, r, middle(place), at);
      else toward = { r, at };
      ask();
      return r / whole();
    },
    closer(at) {
      const z = zoomFor(eye.r, eye.lat);
      const r = Math.max(eye.r, radiusFor(z < PICKS_FROM ? clamp(z + 3.5, 5.5, PICKS_FROM + 1) : Math.min(z + 1.5, CLOSEST - 1), at.lat));
      void move({ ...at, lat: clamp(at.lat, -78, 78), r }, place, 450, 1300);
      loose = true;
      return r / whole();
    },
    spot(p) {
      const at = toPlace(frameOf(eye), eye.r, middle(place), p);
      if (!at) return null;
      const f = frameOf(eye);
      let [mark, near] = [-1, ON_MARK];
      marks.forEach((m, i) => {
        const s = toScreen(f, eye.r, middle(place), unit(m));
        const d = Math.hypot(s.x - p.x, s.y - p.y);
        if (s.z > 0.02 && d < near) [mark, near] = [i, d];
      });
      const ring = goal?.lake?.ring ?? [];
      const zoom = zoomFor(eye.r, eye.lat);
      // Further out only a press well inside a large lake chooses it. A stream is too thin for either.
      const water = zoom >= PICKS_FROM ? wet(p, 3) >= 4 : zoom >= LARGE_FROM && wet(p, 8) >= 8;
      return { at, mark, lake: ring.length > 2 && pointInRing(at, ring), water };
    },
    markAt(i) {
      if (!marks[i]) return null;
      const s = toScreen(frameOf(eye), eye.r, middle(place), unit(marks[i]));
      return s.z > 0.02 ? s : null;
    },
    loose: () => loose,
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
      unseen = false;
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

