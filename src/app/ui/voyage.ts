// The way from the first screen to a lake. When a person types, the camera comes up from the letters, stands on the
// ice, and flies through the sky into space, in one picture without a cut (climbAt in ice/camera.ts). A result under
// the pointer turns the globe to its lake and outlines it. When a lake opens, from the search, the list of
// opened lakes, the example lakes or the map, the globe flies down to it, moves into the place of the lake
// screen's map, and goes down through the ice as the answer comes.
// Without WebGL 2, and for people who want less motion, none of this happens and every screen changes at once.
//
// There is one mode at a time, and one question after every event (sync): should the globe show now? So whatever a
// person does, and how fast, the answer is the same as if they had done only the last of it.
import type { Lake, LatLon } from '../../core/types';
import type { Globe, Room, Spot } from '../globe/index';
import { climbAt, climbFrom, ease, faceMatrix } from '../ice/camera';
import { ZOOM_BUTTONS } from '../map/index';
import { coverUntil, shown } from './cover';
import { h as make, prefersStill, setText, setVars } from './dom';
import { zoomForArea } from './format';
import { bindHand, wheelZoom } from './hand';
import type { Hero } from './hero';
import type { Landing } from './landing';
import { MAX_RESULTS, resultLines, type Place } from './search';
import { HOME_WORDS } from './words';

export interface HomeVoyage {
  /** What the search found; an empty list when the box is cleared. */
  found(list: readonly Place[]): void;
  dispose(): void;
}

export interface Voyage {
  /** Binds the first screen: its search box and the list of results. */
  home(p: { hero: Hero; landing: Pick<Landing, 'view'>; form: HTMLFormElement; input: HTMLInputElement; results: HTMLElement; browse: HTMLElement; found: readonly Place[]; pick(p: Place): void; open(at: LatLon): void }): HomeVoyage;
  /** Starts the way to a lake. Ends when the globe covers the window, so the screen under it can change. */
  leave(at: LatLon): Promise<void>;
  /** The lake screen is there: the globe goes to the place of its map. */
  arrive(root: HTMLElement): void;
  /** The outline is known. */
  outline(lake: Lake): void;
  /** The lake screen has its answer. dive: the drawing of the ice takes the place of the map. */
  land(lake: Lake | null, dive: boolean): void;
  /** Takes the globe away at once. */
  stop(): void;
  dispose(): void;
}

/** Wide enough for the globe beside the search box. */
const WIDE = '(min-width: 1024px)';
/** The first screen has scrolled away by more than this part of the window: no globe there. */
const NEAR = 0.1;
/** A pointer that only passes over a result does not move the globe, ms. */
const REST_MS = 90;
/** It rests on one this long before its outline is asked for: the service allows one question a second. */
const ASK_MS = 260;
/** The words of the first screen go in this time, and the globe covers another screen in the same time, ms. */
const FADE_MS = 240;
/** The list goes in this time (--dur-fast), ms. */
const LIST_MS = 120;
/** From the letters to the globe; the same on the way to a lake, ms. */
const OUT_MS = 2000;
const HURRY_MS = 1400;
/** The camera takes this long to change its speed, so it never starts or turns with a jerk; and to change from one path to the other, ms. */
const TURN_MS = 80;
const BEND_MS = 60;
/** The map lies flat until the flight has it for this long, ms. */
const OFF_MS = 260;
/**
 * The way back is an arrival, so it has a pace of its own: [k, how much k goes down in a second]. Calm while the
 * ground comes nearer, quicker over the ice, where little moves, and slow to the letters.
 */
const BACK = [[0, 0.2], [0.08, 0.5], [0.16, 0.8], [0.3, 1.1], [0.4, 1], [0.5, 0.6], [0.72, 0.6], [0.88, 1.2], [1, 2.4]] as const;
function down(k: number): number {
  const i = Math.max(1, BACK.findIndex(([at]) => at >= k));
  const [[a, v], [b, w]] = [BACK[i - 1]!, BACK[i]!];
  return v + ((w - v) * (k - a)) / (b - a);
}
/** On that way the letters are out of sight from here on, and the words from there on. */
const PASSED = 0.46;
const WORDS = 0.08;
/** The place under the eye when it leaves the ice, and when it sees the globe. */
const FROM: LatLon = { lat: 46.9, lon: -94.6 };
const TO: LatLon = { lat: 41, lon: -92 };
/** The globe is worth waiting for this long, ms. After that the lake opens without it. */
const READY_MS = 500;
/** The outlined lake shows at least this long before the answer takes its place, ms. */
const LOOK_MS = 320;
/** The globe never keeps the answer waiting longer than this, and never stays on a lake screen longer than that, ms. */
const ANSWER_MS = 2400;
const LEAVE_MS = 20_000;
const TOWN_ZOOM = 11;
/** From this many times the whole globe on, the map is behind the words of the first screen. */
const CLOSE = 1.25;
const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ']);

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/**
 * off: the letters. flight: between the letters and the globe, at k. globe: the globe is there and moves by itself.
 * leaving: a lake is chosen, and nothing but the
 * back button changes that. over: the globe lies over the lake screen.
 */
type Mode = 'off' | 'flight' | 'globe' | 'leaving' | 'over';

/** What the first screen gives, while it is there. */
interface Stand {
  hero: Hero;
  landing: Pick<Landing, 'view'>;
  /** There is something in the search box, or the map was opened without it. */
  asks(): boolean;
  /** The map is open and nobody searches. */
  browses(): boolean;
  /** Empties the search box, and closes the map that was opened without a search. */
  end(): void;
  /** The wheel at a point of the window, over the globe. */
  wheel(e: WheelEvent): void;
  /** The globe came, or it went: what belongs to the hand on it goes with it. */
  hand(on: boolean): void;
  /** Turns the globe to what the person looks at. Only in the mode globe. */
  aim(ms?: readonly [number, number]): void;
}

export function createVoyage(root: HTMLElement, lakeAt: (p: LatLon, signal?: AbortSignal, o?: { osmId?: string }) => Promise<Lake | null>): Voyage {
  const calm = prefersStill();
  let globe: Globe | null = null;
  let asked: Promise<Globe | null> | null = null;
  let ended = false;
  let mode: Mode = 'off';
  let here: Stand | null = null;

  /** The flight: where it is, 0 at the letters and 1 at the globe; its speed, a ms; where it goes; and how long the whole way out takes. */
  let [k, v, to, pace] = [0, 0, 1, OUT_MS];
  let [tick, before] = [0, 0];
  /** The place under the eye when it leaves the ice, and when it sees the globe. */
  let [from, over] = [FROM, TO];
  /** How much the eye is still over the map that the way back began on, 1 to 0. */
  let off = 0;
  /** 1 on the way back, when the camera sinks as it comes down; it follows bend, which follows the direction. */
  let [bend, sinks] = [0, 0];
  /** The way back began on a map, which is bright, so the words wait until the letters are there. */
  let bright = false;
  /** Who waits for the flight to end, at either end. */
  let landed: (() => void)[] = [];

  /** Each way to a lake has a number, so that an old one stops. */
  let trip = 0;
  let flying: Promise<void> = Promise.resolve();
  let target: LatLon | null = null;
  /** The last lake that was outlined, and the place it was found for. */
  let known: { at: LatLon; lake: Lake } | null = null;

  const wide = () => typeof matchMedia === 'function' && matchMedia(WIDE).matches;
  const near = (px = innerHeight * NEAR) => scrollY <= (here?.hero.extra() ?? 0) + px;
  const span = (a: number, b: number) => ease((k - a) / (b - a));
  const words = (x: number) => { if (here) setVars(here.hero.el, { '--words': x.toFixed(3) }); };

  function be(m: Mode): void {
    mode = m;
    here?.hand(m === 'globe');
    // The page stands still behind the search, and the Tab key stays in it.
    const main = here?.hero.el.closest('main');
    const alone = m !== 'off' && m !== 'over';
    for (const el of main ? [...main.children, ...main.querySelectorAll('.land')] : []) if (!el.contains(here!.hero.el)) (el as HTMLElement).inert = alone;
  }

  /** A person searches, so the page does not scroll: there is a map to move. */
  const searching = () => here !== null && (mode === 'flight' || mode === 'globe') && here.asks();

  function load(): Promise<Globe | null> {
    if (calm || ended) return Promise.resolve(null);
    asked ??= import('../globe/index')
      .then(({ createGlobe }) => createGlobe(new URL('land.webp', document.baseURI).href, () => { stop(); globe = null; asked = Promise.resolve(null); }))
      .then((g) => (globe = g))
      .catch((e: unknown) => { console.warn(e); return null; });
    return asked;
  }

  /** The globe is right of the search box. */
  function beside(): Room {
    const [w, h] = [innerWidth, innerHeight];
    return { x: w * 0.47, y: h * 0.02, w: w * 0.51, h: h * 0.96 };
  }

  // ---------- The first screen ----------

  /** The one question. It can be asked at any time and as often as anybody likes. */
  function sync(): void {
    if (!here || mode === 'leaving' || mode === 'over') return;
    // The flight starts from the picture of the unscrolled page. A scroll back up asks again.
    const show = here.asks() && wide() && (near(4) || mode !== 'off');
    if (show && !globe) return void load().then((g) => { if (g) sync(); });
    if (!globe) return;
    // The page has scrolled on, or the window is too narrow: no flight there. It starts again at the top.
    if (mode !== 'off' && (!wide() || (mode === 'flight' && !near()))) return clear();
    globe.hide(!near() && mode === 'globe');
    if (show) {
      if (mode === 'off') lift(globe, here);
      if (mode === 'flight') fly(1);
    } else {
      if (mode === 'flight') fly(0);
      if (mode === 'globe') back(globe);
    }
  }

  /** Puts the globe behind the words of the first screen, at the very picture that is there. */
  function lift(g: Globe, on: Stand): void {
    drop(g);
    g.el.className = 'globe in-hero';
    on.hero.el.prepend(g.el);
    g.run(true);
    on.hero.el.classList.add('orbit');
    be('flight');
    [k, v, bright, off, bend, sinks] = [0, 0, false, 0, 0, 0];
    [from, over] = [FROM, TO];
    pose();
  }

  function fly(end: 0 | 1, ms = OUT_MS): void {
    [to, pace] = [end, ms];
    if (!tick) { before = 0; tick = requestAnimationFrame(step); }
  }

  /** The whole globe, with nothing chosen. Over a map the words wait until the dark is behind them. */
  function rest(): void {
    if (!globe) return;
    if (!globe.whole()) words(0);
    void globe.out(900).then(() => { if (mode === 'globe') words(1); });
  }

  /** Back to the letters: the flight the other way, from the globe, or from the height of the map that shows. */
  function back(g: Globe): void {
    if (!here) return;
    const [w, h, room] = [innerWidth, innerHeight, beside()];
    const eye = g.hold();
    // Counted so that the way to it from FROM is the short one.
    over = { lat: eye.to.lat, lon: FROM.lon + ((((eye.to.lon - FROM.lon + 180) % 360) + 360) % 360) - 180 };
    [bright, from] = eye.whole ? [false, FROM] : [true, over];
    k = eye.whole ? 1 : climbFrom(eye.r, here.landing.view(), w, h, { x: room.x + room.w / 2, y: room.y + room.h / 2 }, g.radius(room));
    be('flight');
    [v, off, bend, sinks] = [0, 1, 1, 1];
    fly(0);
  }

  function step(now: number): void {
    tick = 0;
    if (mode !== 'flight' && mode !== 'leaving') return;
    const dt = Math.min(50, now - (before || now - 8));
    before = now;
    v += ((to ? 1 / pace : -down(k) / 1000) - v) * (1 - Math.exp(-dt / TURN_MS));
    const soon = 1 - Math.exp(-dt / BEND_MS);
    bend += (1 - to - bend) * soon;
    sinks += (bend - sinks) * soon;
    off = Math.max(0, off - dt / OFF_MS);
    k = Math.min(1, Math.max(0, k + v * dt));
    if (k === 0 && !to) return clear();
    pose();
    if (k < 1 || !to) { tick = requestAnimationFrame(step); return; }
    before = 0;
    if (mode === 'flight') { be('globe'); here?.aim(); }
    tell();
  }

  function pose(): void {
    if (!globe || !here) return;
    const [w, h, room] = [innerWidth, innerHeight, beside()];
    const start = here.landing.view();
    const c = climbAt(k, start, w, h, { x: room.x + room.w / 2, y: room.y + room.h / 2 }, globe.radius(room), sinks);
    const s = span(0.72, 1);
    globe.rise(c, { lat: from.lat + (over.lat - from.lat) * s, lon: from.lon + (over.lon - from.lon) * s }, room, k >= 1 && to === 1, ease(off));
    const face = k < PASSED ? faceMatrix(start, c, w, h) : null;
    here.hero.stand(face);
    here.hero.rest(!face);
    // What belongs to the letters alone comes back with them.
    here.hero.el.classList.toggle('orbit', to === 1 || k > WORDS);
    // The words go before the bright ice and sky come behind them.
    words(1 - span(0.03, WORDS) + (bright && !to ? 0 : span(0.76, 0.92)));
  }

  function tell(): void {
    const all = landed;
    landed = [];
    for (const f of all) f();
  }

  /** The letters are there and the globe is out of the page. */
  function clear(): void {
    cancelAnimationFrame(tick);
    be('off');
    [k, v, to, tick, before] = [0, 0, 1, 0, 0];
    if (here) {
      here.hero.stand(null);
      here.hero.rest(false);
      here.hero.el.classList.remove('orbit', 'going');
      words(1);
    }
    if (globe) drop(globe);
    tell();
  }

  /** Takes the globe out of the page, with nothing left of its last move. */
  function drop(g: Globe): void {
    g.run(false);
    for (const a of g.el.getAnimations()) a.cancel();
    g.el.removeAttribute('style');
    g.el.remove();
  }

  /** Draws the first picture of the flight in its place and size, unseen, so that the real one starts without a wait. */
  function prime(): void {
    if (!globe || !here || mode !== 'off' || !wide() || !near()) return;
    lift(globe, here);
    globe.el.style.visibility = 'hidden';
    k = 0.02;
    pose();
    clear();
  }

  function stop(): void {
    trip++;
    target = null;
    clear();
  }

  // ---------- The way to a lake ----------

  /** The page stands still from the click until the lake screen is there. */
  const still = (e: Event) => {
    if (mode === 'leaving') {
      if (e instanceof KeyboardEvent && !SCROLL_KEYS.has(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    } else if (searching()) hold(e, here!);
  };
  /** And while a person searches: the wheel is for the globe, and the list of results still scrolls. */
  function hold(e: Event, on: Stand): void {
    const at = e.target instanceof Element ? e.target : document.body;
    if (e instanceof KeyboardEvent) {
      const [box, button] = [at.matches('input'), at.closest('button, a')];
      // In the search box Escape belongs to the search, unless there is none.
      if (e.key === 'Escape' && !e.isComposing && (on.browses() || !at.closest('.search, .results'))) on.end();
      if (SCROLL_KEYS.has(e.key) && !(box && !e.key.startsWith('Page')) && !(button && e.key === ' ')) e.preventDefault();
      return;
    }
    const list = at.closest('.results');
    if (list && list.scrollHeight > list.clientHeight && !(e as WheelEvent).ctrlKey) return;
    if (e.cancelable) e.preventDefault();
    // The page's own way to scroll (settle.ts) stays out of it too.
    e.stopPropagation();
    if (e instanceof WheelEvent && mode === 'globe' && !list) on.wheel(e);
  }
  /** The bar at the side of the window, or a way we do not know. */
  const pinned = () => {
    const top = here?.hero.extra() ?? 0;
    if (searching() && Math.abs(scrollY - top) > 1 && scrollY > top) scrollTo({ top, behavior: 'instant' });
  };
  // The place of the map is another one then.
  const moved = () => { if (mode === 'over') stop(); };
  for (const name of ['wheel', 'touchmove', 'keydown'] as const) addEventListener(name, still, { capture: true, passive: false });
  addEventListener('resize', moved);

  /** Whatever happens to the answer, the globe goes in the end. */
  function guard(): void {
    const mine = trip;
    void wait(LEAVE_MS).then(() => { if (mine === trip) stop(); });
  }

  const goalFor = (at: LatLon) => (known?.at.lat === at.lat && known.at.lon === at.lon ? { at, lake: known.lake, zoom: zoomForArea(known.lake.areaKm2) } : { at, zoom: 12 });

  return {
    home(p) {
      let disposed = false;
      let [pause, ask] = [0, 0];
      let ctl: AbortController | null = null;
      let list: readonly Place[] = [];
      /** The result that the person looks at, or -1. */
      let on = -1;

      // ---------- The hand on the globe ----------
      const sign = make('p', { class: 'globe-sign', hidden: '' }, make('strong'), make('span'));
      const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      const zooms = make('div', { class: 'globe-zoom', role: 'group', 'aria-label': HOME_WORDS.globeZoom }, ...ZOOM_BUTTONS.map(({ glyph, label, dz }) => {
        const b = make('button', { type: 'button', 'aria-label': label, title: label }, glyph);
        b.addEventListener('click', () => { if (globe && mode === 'globe') close(globe.zoom(dz) > CLOSE); });
        return b;
      }));
      const tools = make('div', { class: 'globe-tools', hidden: '' }, make('p', null, touch ? HOME_WORDS.globeTouch : HOME_WORDS.globeHint), zooms);
      p.hero.el.append(sign, tools);
      let unbind = () => {};
      /** The person opened the map with its button. */
      let browse = false;
      function show(is: boolean): void {
        browse = is;
        setText(p.browse.lastElementChild as HTMLElement, is ? HOME_WORDS.globeClose : HOME_WORDS.globeOpen);
        p.browse.setAttribute('aria-expanded', String(is));
      }
      const toggled = () => {
        if (browse) return mine.end();
        void load().then((g) => {
          if (disposed) return;
          // Without the globe there is the flat map further down the page.
          if (!g) return document.querySelector('.home-map')?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
          show(true);
          if (!near(4)) scrollTo({ top: p.hero.extra(), behavior: 'smooth' });
          sync();
        });
      };
      /** The words of the first screen do not stand on a map. */
      const close = (is: boolean) => { p.hero.el.classList.toggle('close', is); };
      function name(i: number, at: { x: number; y: number } | null): void {
        const q = list[i];
        sign.hidden = !q || !at;
        if (!q || !at) return;
        const { name, where } = resultLines(q);
        setText(sign.firstElementChild as HTMLElement, name);
        setText(sign.lastElementChild as HTMLElement, where);
        setVars(sign, { '--x': `${at.x.toFixed(0)}px`, '--y': `${at.y.toFixed(0)}px` });
        sign.classList.toggle('left', at.x > innerWidth - 300);
      }
      /** Whether a press there opens a lake. */
      const opens = (s: Spot | null) => !!s && (s.mark >= 0 || s.lake || s.water);
      const hand = {
        grab() { name(-1, null); globe?.grab(); },
        drag(dx: number, dy: number) { globe?.drag(dx, dy); },
        release(vx: number, vy: number) { globe?.release(vx, vy); },
        zoom(dz: number, at: { x: number; y: number }, now: boolean) {
          if (!globe || !dz) return;
          name(-1, null);
          close(globe.zoom(dz, at, now) > CLOSE);
        },
        over(at: { x: number; y: number } | null) {
          const s = at && globe && mode === 'globe' ? globe.spot(at) : null;
          globe?.el.classList.toggle('opens', opens(s));
          name(s?.mark ?? -1, s && globe ? globe.markAt(s.mark) : null);
        },
        tap(at: { x: number; y: number }) {
          const s = globe && mode === 'globe' ? globe.spot(at) : null;
          if (!s || !globe) return;
          const q = list[s.mark] ?? (s.lake ? list[on] : undefined);
          if (q) return p.pick(q);
          if (opens(s)) return p.open(s.at);
          close(globe.closer(s.at) > CLOSE);
        },
      };

      const mine: Stand = {
        hero: p.hero, landing: p.landing,
        asks: () => p.input.value !== '' || browse,
        browses: () => browse && p.input.value === '',
        end() { const was = mine.browses(); p.form.reset(); (was ? p.browse : p.input).focus({ preventScroll: true }); },
        wheel(e) { hand.zoom(wheelZoom(e), { x: e.clientX, y: e.clientY }, false); },
        hand(is) {
          tools.hidden = !is;
          p.hero.el.classList.toggle('free', is);
          unbind();
          unbind = is && globe ? bindHand(globe.el, hand) : () => {};
          if (!is) { name(-1, null); close(false); globe?.el.classList.remove('opens'); }
        },
        aim(ms) {
          if (!globe || mode !== 'globe') return;
          close(false);
          const q = list[on];
          if (!q) return list.length > 1 ? globe.places(list.map((x) => x.center)) : undefined;
          globe.marks(list.map((x) => x.center));
          const water = q.osmId !== undefined || q.approxAreaKm2 !== undefined;
          void globe.go(known?.at === q.center ? goalFor(q.center) : { at: q.center, zoom: water ? zoomForArea(q.approxAreaKm2 ?? 1) : TOWN_ZOOM }, ms);
          if (!q.osmId || known?.at === q.center) return;
          const mine = (ctl = new AbortController());
          ask = window.setTimeout(() => {
            lakeAt(q.center, mine.signal, { osmId: q.osmId }).then((l) => {
              if (!l || mine.signal.aborted) return;
              known = { at: q.center, lake: l };
              if (mode === 'globe' && list[on] === q) globe?.outline(l, zoomForArea(l.areaKm2));
            }, () => {});
          }, ASK_MS);
        },
      };
      here = mine;

      let under = -1;
      /** Forgets what the pointer rested on, and the question for its outline. */
      function forget(): void {
        [on, under] = [-1, -1];
        clearTimeout(pause);
        clearTimeout(ask);
        ctl?.abort();
      }
      function look(i: number): void {
        // The same one again flies back to it, when the hand has moved the map.
        if (!list[i] || (i === on && !(mode === 'globe' && globe?.loose()))) return;
        forget();
        on = i;
        sync();
        mine.aim();
      }
      const row = (e: Event) => {
        const b = (e.target as Element).closest('li')?.querySelector('button');
        return b ? [...p.results.querySelectorAll('button')].indexOf(b) : -1;
      };
      const focused = (e: Event) => { if (row(e) >= 0) look(row(e)); };
      // Only a pointer that moves: a list that comes up under a resting one has not been looked at.
      const pointed = (e: PointerEvent) => {
        const i = row(e);
        if (i === under || (!e.movementX && !e.movementY)) return;
        under = i;
        clearTimeout(pause);
        if (i >= 0) pause = window.setTimeout(() => look(i), REST_MS);
      };
      // Gone from the list before the globe was there: then it shows all of them.
      const away = () => { under = -1; clearTimeout(pause); if (mode === 'flight') forget(); };
      // A new search begins: the old lake goes from the map with the old list.
      const asked = () => { forget(); list = []; if (mode === 'globe') { name(-1, null); close(false); rest(); } };
      // The box is there also a little further down the page: the picture behind it starts at the top.
      const begin = () => { if (globe && mode === 'off' && p.input.value && wide() && !near(4) && near(innerHeight * 0.6)) scrollTo({ top: p.hero.extra(), behavior: 'smooth' }); };
      const resized = () => { if (browse && !wide()) show(false); sync(); if (mode === 'globe') globe?.room(beside()); };
      // The box is empty by now; the results go with it (search.ts).
      const cleared = () => { forget(); list = []; show(false); sync(); };
      show(false);
      p.browse.addEventListener('click', toggled);
      p.input.addEventListener('input', sync);
      p.form.addEventListener('reset', cleared);
      p.form.addEventListener('submit', asked);
      p.results.addEventListener('focusin', focused);
      p.results.addEventListener('pointermove', pointed);
      p.results.addEventListener('pointerleave', away);
      addEventListener('resize', resized);
      addEventListener('scroll', pinned, { passive: true });
      addEventListener('scroll', sync, { passive: true });
      p.input.addEventListener('input', begin);
      // The code and the picture of the globe come when the first screen is done, before anybody types.
      void shown().then(() => wait(1200)).then(() => (disposed ? null : load())).then(() => { if (!disposed) prime(); });
      // The way back from a lake finds the list as it was, and the globe over it, before the loading screen goes.
      if (p.found.length > 1 && p.input.value) {
        list = p.found.slice(0, MAX_RESULTS);
        if (wide()) coverUntil(load().then((g) => {
          if (!g || disposed || !near(4)) return;
          // The focus that came back to a result can have started the flight.
          if (mode === 'off') lift(g, mine);
          cancelAnimationFrame(tick);
          [k, v, to, tick] = [1, 0, 1, 0];
          be('globe');
          pose();
          mine.aim([1, 1]);
        }));
      }
      void shown().then(() => { if (!disposed) sync(); });

      return {
        found(next) {
          forget();
          // As many as the list shows.
          list = next.slice(0, MAX_RESULTS);
          if (mode === 'globe') mine.aim();
        },
        dispose() {
          disposed = true;
          forget();
          p.browse.removeEventListener('click', toggled);
          p.input.removeEventListener('input', sync);
          p.input.removeEventListener('input', begin);
          removeEventListener('scroll', pinned);
          unbind();
          p.form.removeEventListener('reset', cleared);
          p.form.removeEventListener('submit', asked);
          p.results.removeEventListener('focusin', focused);
          p.results.removeEventListener('pointermove', pointed);
          p.results.removeEventListener('pointerleave', away);
          removeEventListener('resize', resized);
          removeEventListener('scroll', sync);
          if (here === mine) {
            if (mode !== 'over') stop();
            here = null;
          }
        },
      };
    },

    async leave(at) {
      const mine = ++trip;
      target = at;
      if (calm) return;
      const g = await Promise.race([load(), wait(READY_MS).then(() => null)]);
      if (!g || mine !== trip) return;
      const gone = () => mine !== trip || mode !== 'leaving';
      const goal = goalFor(at);
      if (here && wide() && near() && (mode !== 'off' || near(4))) {
        const was = mode;
        if (was === 'off') lift(g, here);
        be('leaving');
        here.hero.el.classList.add('orbit', 'going');
        if (was === 'off' || was === 'flight') {
          // Up to the globe first, and down to the lake from there.
          const up = new Promise<void>((r) => { landed.push(r); });
          fly(1, HURRY_MS);
          await Promise.race([up, wait(HURRY_MS * 2)]);
          if (gone()) return;
          cancelAnimationFrame(tick);
          tick = 0;
          flying = g.go(goal, [1700, 2400]);
          await wait(120);
        } else await wait(LIST_MS);
      } else {
        clear();
        be('leaving');
        g.el.className = 'globe';
        setVars(g.el, { top: `${scrollY}px` });
        root.append(g.el);
        g.run(true);
        g.room({ x: 0, y: 0, w: innerWidth, h: innerHeight }, true);
        g.start({ lat: Math.min(58, Math.max(18, at.lat - 6)), lon: at.lon - 28 }, 1.3);
        flying = g.go(goal, [1700, 2400]);
        g.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
        await wait(FADE_MS);
      }
      if (gone()) return;
      // Out of the first screen before it goes, and over the next one.
      cancelAnimationFrame(tick);
      tick = 0;
      be('over');
      g.el.className = 'globe over';
      setVars(g.el, { top: '0px' });
      root.append(g.el);
    },

    arrive(screen) {
      const g = globe;
      if (!g || !target || mode !== 'over') return;
      const box = screen.querySelector('.place .map')?.getBoundingClientRect();
      const [w, h] = [innerWidth, innerHeight];
      const at = target;
      const into = (room: Room, ms: number, way: readonly [number, number]) => {
        g.day(true, 1100);
        const to = `inset(${room.y}px ${w - room.x - room.w}px ${h - room.y - room.h}px ${room.x}px)`;
        g.el.animate([{ clipPath: 'inset(0px 0px 0px 0px)' }, { clipPath: to }], { duration: ms, easing: 'cubic-bezier(0.35, 0, 0.15, 1)', fill: 'both' });
        flying = g.go({ ...goalFor(at), room }, way);
        guard();
      };
      // On a phone the answer moves the map down the page, so the globe keeps the window under the answer's field and then goes.
      if (!wide()) {
        const y = Math.min(h * 0.6, Math.max(0, screen.querySelector('.field')?.getBoundingClientRect().bottom ?? 0));
        return into({ x: 0, y, w, h: h - y }, 700, [1000, 2000]);
      }
      if (!box || box.width < 40 || box.height < 40 || box.top > h - 80) return stop();
      const y = Math.max(0, box.top);
      into({ x: box.left, y, w: box.width, h: Math.min(h, box.bottom) - y }, 1000, [1000, 1500]);
    },

    outline(lake) {
      if (mode === 'over') globe?.outline(lake, zoomForArea(lake.areaKm2));
    },

    land(lake, dive) {
      const g = globe;
      const mine = trip;
      if (!g || !target || mode !== 'over') return;
      target = null;
      if (lake) g.outline(lake, zoomForArea(lake.areaKm2));
      void (async () => {
        await Promise.all([Promise.race([flying, wait(ANSWER_MS)]), wait(lake ? LOOK_MS : 0)]);
        if (mine !== trip) return;
        // Down into the lake until its blue fills the place, and out of that blue comes the ice.
        const ms = dive ? 950 : 260;
        if (dive) void g.dive(ms);
        g.el.animate([{ opacity: 1 }, { opacity: 1, offset: dive ? 0.66 : 0.1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });
        await wait(ms);
        if (mine === trip) stop();
      })();
    },

    stop,
    dispose() {
      ended = true;
      for (const name of ['wheel', 'touchmove', 'keydown'] as const) removeEventListener(name, still, { capture: true });
      removeEventListener('resize', moved);
      stop();
      globe?.dispose();
      globe = null;
    },
  };
}
