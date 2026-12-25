// The way from the first screen to a lake. When a person types, the camera comes up from the letters, stands on the
// ice, and flies through the sky into space, in one picture without a cut (climbAt in ice/camera.ts). A result under
// the pointer turns the globe to its lake and outlines it. When a lake opens, from the search, the list of
// opened lakes, the example lakes or the map, the globe flies down to it, moves
// into the place of the lake screen's map, and goes down through the ice as the answer comes.
// Without WebGL 2, and for people who want less motion, none of this happens and every screen changes at once.
import type { Lake, LatLon } from '../../core/types';
import type { Globe, Room } from '../globe/index';
import { climbAt, ease, faceMatrix } from '../ice/camera';
import { shown } from './cover';
import { prefersStill, setVars } from './dom';
import { zoomForArea } from './format';
import type { Hero } from './hero';
import type { Landing } from './landing';
import type { Place } from './search';

export interface HomeVoyage {
  /** What the search found; an empty list when the box is cleared. */
  found(list: readonly Place[]): void;
  dispose(): void;
}

export interface Voyage {
  /** Binds the first screen: its search box and the list of results. */
  home(p: { hero: Hero; landing: Pick<Landing, 'view'>; form: HTMLFormElement; input: HTMLInputElement; results: HTMLElement; found: readonly Place[] }): HomeVoyage;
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
/** A pointer that only passes over a result does not move the globe, ms. */
const REST_MS = 90;
/** It rests on one this long before its outline is asked for: the service allows one question a second. */
const ASK_MS = 260;
/** The words of the first screen go in this time, and the globe covers another screen in the same time, ms. */
const FADE_MS = 240;
/** From the letters to the globe; the same on the way to a lake; and back, ms. */
const OUT_MS = 2000;
const HURRY_MS = 1400;
const BACK_MS = 1100;
/** On that way: the letters are out of sight, and the globe is so small that it can start to turn. */
const PASSED = 0.3;
const THERE = 0.93;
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

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

export function createVoyage(root: HTMLElement, lakeAt: (p: LatLon, signal?: AbortSignal, o?: { osmId?: string }) => Promise<Lake | null>): Voyage {
  const calm = prefersStill();
  let globe: Globe | null = null;
  let asked: Promise<Globe | null> | null = null;
  let hero: Hero | null = null;
  /** The globe is behind the search box. */
  let open = false;
  /** Each way to a lake has a number, so that an old one stops. */
  let trip = 0;
  let flying: Promise<void> = Promise.resolve();
  let target: LatLon | null = null;
  /** The last lake that was outlined, and the place it was found for. */
  let known: { at: LatLon; lake: Lake } | null = null;
  let ended = false;

  const wide = () => typeof matchMedia === 'function' && matchMedia(WIDE).matches;

  function load(): Promise<Globe | null> {
    if (calm || ended) return Promise.resolve(null);
    asked ??= import('../globe/index')
      .then(({ createGlobe }) => createGlobe(`${import.meta.env.BASE_URL}land.webp`, () => { stop(); globe = null; asked = Promise.resolve(null); }))
      .then((g) => (globe = g))
      .catch((e: unknown) => { console.warn(e); return null; });
    return asked;
  }

  /** The globe is right of the search box. */
  function beside(): Room {
    const [w, h] = [innerWidth, innerHeight];
    return { x: w * 0.47, y: h * 0.02, w: w * 0.51, h: h * 0.96 };
  }

  /** Where the camera is between the letters (0) and the globe (1), and where it goes. One number, so it can turn back anywhere. */
  let [k, to, tick, before] = [0, 0, 0, 0];
  /** The globe is still on its way up; after that it moves by itself. */
  let rising = false;
  let landing: Pick<Landing, 'view'> | null = null;
  let passed: (() => void) | null = null;
  let pace = OUT_MS;
  /** The place under the globe where the flight ends, or starts on the way back. */
  let over: LatLon = TO;
  /** The way back began on a map, which is bright, so the words wait until the letters are there. */
  let bright = false;

  const span = (a: number, b: number) => ease((k - a) / (b - a));

  function pose(): void {
    if (!globe || !landing || !hero) return;
    if (rising) {
      const [w, h, room] = [innerWidth, innerHeight, beside()];
      const start = landing.view();
      const c = climbAt(k, start, w, h, { x: room.x + room.w / 2, y: room.y + room.h / 2 }, globe.radius(room));
      const s = span(0.72, 1);
      globe.rise(c, { lat: FROM.lat + (over.lat - FROM.lat) * s, lon: FROM.lon + (over.lon - FROM.lon) * s }, room, k >= 1 && to === 1);
      const face = k > 0 && k < PASSED ? faceMatrix(start, c, w, h) : null;
      hero.stand(face);
      hero.rest(k > 0 && !face);
      // On the way back it starts at 1 too.
      if (k >= 1 && to) rising = false;
    }
    // The words go before the bright ice and sky come behind them.
    setVars(hero.el, { '--words': (1 - span(0.03, 0.13) + (bright ? 0 : span(0.76, 0.92))).toFixed(3) });
    if (k >= THERE && passed) {
      const f = passed;
      [k, rising, passed] = [1, false, null];
      f();
    }
  }

  function step(now: number): void {
    tick = 0;
    // The first frame moves too.
    const dt = Math.min(50, now - (before || now - 8));
    before = now;
    k = to ? Math.min(1, k + dt / pace) : Math.max(0, k - dt / BACK_MS);
    pose();
    if (k !== to) { tick = requestAnimationFrame(step); return; }
    before = 0;
    if (!k) shut();
  }
  const run = () => { if (!tick) { before = 0; tick = requestAnimationFrame(step); } };

  /** The globe is out of the first screen, and the screen is as it was. */
  function shut(): void {
    cancelAnimationFrame(tick);
    [k, to, tick, before] = [0, 0, 0, 0];
    [rising, open, passed] = [false, false, null];
    hero?.stand(null);
    hero?.rest(false);
    hero?.el.classList.remove('orbit', 'going');
    if (hero) setVars(hero.el, { '--words': 1 });
    if (globe?.el.classList.contains('in-hero')) lift(globe);
  }

  /** Takes the globe out of the page, with nothing left of its last move. */
  function lift(g: Globe): void {
    g.run(false);
    for (const a of g.el.getAnimations()) a.cancel();
    g.el.removeAttribute('style');
    g.el.remove();
  }

  /** Draws the first picture of the flight in its place and size, unseen, so that the real one starts without a wait. */
  function prime(host: Hero): void {
    if (!globe || globe.el.isConnected || !wide() || scrollY > 4) return;
    globe.el.className = 'globe in-hero';
    globe.el.style.visibility = 'hidden';
    host.el.prepend(globe.el);
    globe.run(true);
    [k, rising] = [0.02, true];
    pose();
    shut();
  }

  /** Goes out to the globe, from wherever the camera is. */
  function openIn(host: Hero, ms = OUT_MS): void {
    if (!globe) return;
    [open, to, pace, bright] = [true, 1, ms, false];
    if (!globe.el.classList.contains('in-hero') || !globe.el.isConnected) {
      lift(globe);
      globe.el.className = 'globe in-hero';
      host.el.prepend(globe.el);
      globe.run(true);
      [k, rising, over] = [0, true, TO];
      pose();
    } else if (!rising) globe.out(900);
    host.el.classList.add('orbit');
    if (rising) run();
  }

  /** The same place, counted so that the way to it from FROM is the short one. */
  const near = (p: LatLon): LatLon => ({ lat: p.lat, lon: FROM.lon + ((((p.lon - FROM.lon + 180) % 360) + 360) % 360) - 180 });

  /** Goes back to the letters: first to the whole globe, then the same flight the other way. */
  function close(): void {
    if (!open || !globe) return;
    [open, to, passed] = [false, 0, null];
    hero?.el.classList.remove('orbit');
    if (rising) return run();
    const down = () => {
      if (open || to || !globe?.el.classList.contains('in-hero')) return;
      [k, rising] = [1, true];
      run();
    };
    // The whole globe is there already: down from where it is. From a map it goes out first.
    const eye = globe.eye();
    bright = !eye.whole;
    over = eye.whole ? near(eye) : TO;
    if (eye.whole) return down();
    setVars(hero?.el ?? globe.el, { '--words': 0 });
    void globe.home(TO, 520).then(down);
  }

  const goalFor = (at: LatLon) => (known?.at.lat === at.lat && known.at.lon === at.lon ? { at, lake: known.lake, zoom: zoomForArea(known.lake.areaKm2) } : { at, zoom: 12 });

  function stop(): void {
    trip++;
    target = null;
    shut();
    if (globe) lift(globe);
  }

  return {
    home(p) {
      [hero, landing] = [p.hero, p.landing];
      let disposed = false;
      let rest = 0;
      let ask = 0;
      let ctl: AbortController | null = null;
      let list: readonly Place[] = [];
      let on = -1;
      let wanted = false;

      async function begin(): Promise<void> {
        wanted = true;
        if (open || !wide() || scrollY > innerHeight * 0.2) return;
        const g = await load();
        if (!g || disposed || !wanted || open) return;
        openIn(p.hero);
        if (list.length) find();
      }
      /** Shows where the places are, once the globe can be seen. */
      function find(): void {
        const now = () => { globe?.places(list.map((q) => q.center)); };
        if (!rising) now();
        else passed = () => { if (open && list.length) now(); };
      }
      function end(): void {
        wanted = false;
        on = -1;
        list = [];
        clearTimeout(rest);
        clearTimeout(ask);
        ctl?.abort();
        close();
      }
      function look(i: number): void {
        const q = list[i];
        if (!q || !globe || !open || i === on) return;
        // Still on the way up: the globe turns to this lake as soon as it is there.
        if (rising) { passed = () => { if (open) look(i); }; return; }
        on = i;
        passed = null;
        ctl?.abort();
        clearTimeout(ask);
        const water = q.osmId !== undefined || q.approxAreaKm2 !== undefined;
        void globe.go({ at: q.center, zoom: water ? zoomForArea(q.approxAreaKm2 ?? 1) : TOWN_ZOOM });
        if (!q.osmId) return;
        const mine = (ctl = new AbortController());
        ask = window.setTimeout(() => {
          lakeAt(q.center, mine.signal, { osmId: q.osmId }).then((l) => {
            if (!l || mine.signal.aborted || !open) return;
            known = { at: q.center, lake: l };
            globe?.outline(l, zoomForArea(l.areaKm2));
          }, () => {});
        }, ASK_MS);
      }

      const typed = () => (p.input.value ? void begin() : end());
      const over = (e: Event) => {
        const li = (e.target as Element).closest('li');
        const i = li ? [...p.results.children].indexOf(li) : -1;
        clearTimeout(rest);
        if (i < 0) return;
        if (e.type === 'focusin') look(i);
        else rest = window.setTimeout(() => look(i), REST_MS);
      };
      const resized = () => { if (!open) return; if (!wide()) end(); else if (!rising) globe?.room(beside()); };
      p.input.addEventListener('input', typed);
      p.form.addEventListener('reset', end);
      for (const name of ['pointerover', 'focusin']) p.results.addEventListener(name, over);
      addEventListener('resize', resized);
      // The code and the picture of the globe come when the first screen is done, before anybody types.
      void shown().then(() => wait(1200)).then(() => (disposed ? null : load())).then((g) => { if (g && !disposed && !open) prime(p.hero); });
      // The way back from a lake finds the list as it was.
      if (p.found.length > 1 && p.input.value) {
        list = p.found;
        void shown().then(() => { if (!disposed) void begin(); });
      }

      return {
        found(next) {
          list = next;
          on = -1;
          ctl?.abort();
          if (open && next.length > 1) find();
        },
        dispose() {
          disposed = true;
          end();
          if (!globe?.el.classList.contains('over')) shut();
          for (const name of ['pointerover', 'focusin']) p.results.removeEventListener(name, over);
          removeEventListener('resize', resized);
          [hero, landing] = [null, null];
        },
      };
    },

    async leave(at) {
      const mine = ++trip;
      target = at;
      if (calm) return;
      const g = await Promise.race([load(), wait(READY_MS).then(() => null)]);
      if (!g || mine !== trip) return;
      const goal = goalFor(at);
      const cover: Room = { x: 0, y: 0, w: innerWidth, h: innerHeight };
      if (open) {
        // It is there already, so only the words go.
        hero?.el.classList.add('going');
        await wait(FADE_MS);
      } else if (hero && wide() && scrollY < 4) {
        openIn(hero, HURRY_MS);
        hero.el.classList.add('going');
        await Promise.race([new Promise<void>((r) => { passed = r; }), wait(HURRY_MS * 2)]);
        if (mine !== trip) return;
        flying = g.go(goal, [1700, 2400]);
        await wait(120);
      } else {
        lift(g);
        g.el.className = 'globe';
        setVars(g.el, { top: `${scrollY}px` });
        root.append(g.el);
        g.run(true);
        g.room(cover, true);
        g.start({ lat: Math.min(58, Math.max(18, at.lat - 6)), lon: at.lon - 28 }, 1.3);
        flying = g.go(goal, [1700, 2400]);
        g.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
        await wait(FADE_MS);
      }
      if (mine !== trip) return;
      // Out of the first screen before it goes, and over the next one.
      cancelAnimationFrame(tick);
      [k, to, tick, before] = [0, 0, 0, 0];
      [open, rising] = [false, false];
      g.el.className = 'globe over';
      setVars(g.el, { top: '0px' });
      root.append(g.el);
    },

    arrive(screen) {
      const g = globe;
      if (!g || !target || !g.el.classList.contains('over')) return;
      const box = screen.querySelector('.place .map')?.getBoundingClientRect();
      const [w, h] = [innerWidth, innerHeight];
      const at = target;
      if (!box || box.width < 40 || box.height < 40 || box.top > h - 80) return stop();
      const y = Math.max(0, box.top);
      const room: Room = { x: box.left, y, w: box.width, h: Math.min(h, box.bottom) - y };
      g.day(true, 1100);
      const to = `inset(${room.y}px ${w - room.x - room.w}px ${h - room.y - room.h}px ${room.x}px)`;
      g.el.animate([{ clipPath: 'inset(0px 0px 0px 0px)' }, { clipPath: to }], { duration: 1000, delay: 120, easing: 'cubic-bezier(0.6, 0, 0.15, 1)', fill: 'both' });
      flying = g.go({ ...goalFor(at), room }, [1000, 2000]);
      const mine = trip;
      void wait(LEAVE_MS).then(() => { if (mine === trip) stop(); });
    },

    outline(lake) {
      if (globe?.el.isConnected && globe.el.classList.contains('over')) globe.outline(lake, zoomForArea(lake.areaKm2));
    },

    land(lake, dive) {
      const g = globe;
      const mine = trip;
      if (!g || !target || !g.el.classList.contains('over')) return;
      target = null;
      if (lake) g.outline(lake, zoomForArea(lake.areaKm2));
      void (async () => {
        await Promise.race([flying, wait(ANSWER_MS)]);
        if (lake) await wait(LOOK_MS);
        if (mine !== trip) return;
        // Down into the lake until its blue fills the place, and out of that blue comes the ice.
        const ms = dive ? 950 : 420;
        if (dive) void g.dive(ms);
        g.el.animate([{ opacity: 1 }, { opacity: 1, offset: dive ? 0.66 : 0.1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });
        await wait(ms);
        if (mine === trip) stop();
      })();
    },

    stop,
    dispose() {
      ended = true;
      stop();
      globe?.dispose();
      globe = null;
    },
  };
}
