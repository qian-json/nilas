// The first screen: the logo as blocks of ice that hang from the frozen top of a lake, with what Nilas
// does and the search box under them. The opening, once: the loading line is the 4 inch line, light comes
// through from above, the ice freezes down through the line, and the words follow. Then light and bubbles
// move in the water, a gleam crosses the letters now and then, and the pointer is a lamp. The scroll takes the camera up: the letters go down with the water, and
// the lake from above (landing.ts) shows over them.
import { LEGS, LINE, LOGO_WIDE, logoSvg } from '../../logo';
import type { LettersStage } from '../ice/letters';
import { ease } from '../ice/camera';
import { coverUntil, shown } from './cover';
import { h, prefersStill, setVars } from './dom';
import { iconButton } from './icons';
import { LAND_WORDS } from './words';

export interface Hero {
  el: HTMLElement;
  /** Where the top of the ice is before the camera rises, as a part of the screen's height. past: px of extra() scrolled so far. */
  edge(past: number): number;
  /** How much taller than the window this screen is, px. */
  extra(): number;
  /** t: how far the camera has risen, 0 to 1. at: where the top of the ice is now, a part of the screen's height. stands: how the letters stand in space (faceMatrix), or null. */
  rise(t: number, at: number, stands: string | null): void;
  /** The same for the flight to the globe. They keep their last picture on it. null: they are as they were. */
  stand(matrix: string | null): void;
  /** What the arrow at the bottom does. */
  onDown(f: () => void): void;
  /** f runs when the letters have a new place, so the picture under them can follow. */
  onPlaced(f: () => void): void;
  /** f runs in each frame that the letters are drawn in, with where their eye is: -1 to 1, to the right and down. */
  onEye(f: (eye: readonly [number, number]) => void): void;
  /** The letters are out of sight, so they are not drawn. */
  rest(on: boolean): void;
  dispose(): void;
}

/** The light comes first; then the ice takes this long to grow, ms. */
const DARK_MS = 450;
const GROW_MS = 2700;
/** After this the last words have come, ms. */
const TOLD_MS = 4500;
/** What a person does who does not want to wait for the opening. */
const HURRY = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
/** How many times faster the rest of the opening goes then. */
const HURRY_RATE = 5;
/** A gleam crosses the letters when they are done, and then once in this many seconds. */
const GLEAM_EVERY = 9;
const GLEAM_S = 1.7;
/** Slower frames than this, ms on average, and the water stands still. */
const SLOW_MS = 42;
/** From this part of the rise on the words are going, and a click is for the picture under them. */
const LEAVING = 0.08;
/** Part of the way to the pointer that the eye moves in one frame. */
const FOLLOW = 0.09;

/** Set once the ice has grown, so the way back from a lake does not start with it again. */
let grownBefore = false;

/** The picture begins this much left of the screen, in % of its own width (SIDES in ice/letters.ts); matrices count from the screen. */
const LEFT = (100 * 0.12) / 1.24;
const inPlace = (matrix: string | null) => matrix && `translateX(${LEFT}%) ${matrix} translateX(${-LEFT}%)`;

export function createHero(name: string, text: HTMLElement): Hero {
  const canvas = h('canvas', { 'aria-hidden': 'true' });
  const flat = h('div', { class: 'hero-flat', 'aria-hidden': 'true' });
  const line = h('p', { class: 'hero-line' }, h('strong', null, LAND_WORDS.min), ' ', h('span', null, LAND_WORDS.minSource));
  const down = iconButton('down', LAND_WORDS.down, 'hero-down');
  const el = h('section', { class: 'hero' }, h('p', { class: 'unseen' }, name), canvas, flat, line, text, down);

  let stage: LettersStage | null = null;
  let place: typeof import('../ice/letters').placeLetters | null = null;
  let disposed = false;
  let queued = 0;
  const still = prefersStill();
  const eye: [number, number] = [0, 0];
  const goal: [number, number] = [0, 0];
  let from = 0;
  let risen = 0;
  let top = 0;
  let tall = 1;
  let extra = 0;
  let past = 0;
  /** The camera has turned away from the letters (voyage.ts). */
  let away = false;
  /** They stand on the way of that camera, and keep their picture unless it is stale: their size is new. */
  let stood = false;
  let stale = true;
  let placed = () => {};
  let looked: (eye: readonly [number, number]) => void = () => {};
  let grown = still || grownBefore ? 1 : 0;
  /** A key, a tap or a scroll during the opening: the rest of it goes fast. */
  let rush = false;
  let lively = !still;
  let [time, doneAt, before, frames, spent] = [0, 0, 0, 0, 0];
  const lamp: [number, number, number] = [0, 0, 0];
  let lit = 0;
  if (grown < 1) el.classList.add('hush');

  function frame(now: number): void {
    queued = 0;
    if (disposed || !stage || away || (stood && grown === 1 && !stale)) return;
    // The ice waits for the loading screen to go.
    if (grown < 1 && open) {
      from ||= now;
      const t = Math.min(1, Math.max(0, now - from - DARK_MS) / GROW_MS);
      grown = t >= 1 ? 1 : Math.max(grown, 1 - (1 - t) ** 2.2);
      if (rush) grown = Math.min(1, grown + 0.07);
      if (grown === 1) grownBefore = true;
    }
    const dt = Math.min(100, now - (before || now));
    before = now;
    // A device that cannot keep up gets the still picture.
    if (lively && grown === 1 && frames < 90 && dt) {
      spent += dt;
      if (++frames === 90 && spent / 90 > SLOW_MS) lively = false;
    }
    if (lively) time += dt / 1000;
    if (grown === 1) doneAt ||= time;
    const gleam = (time - doneAt) % GLEAM_EVERY / GLEAM_S;
    lamp[2] += (lit - lamp[2]) * FOLLOW;
    // Out of sight the letters come to rest, so that they are not drawn any more.
    const sway = lively && risen < 1 ? [Math.sin(time * 0.34) * 0.09, Math.sin(time * 0.27) * 0.07] : [0, 0];
    const want = [goal[0] + sway[0]!, goal[1] + sway[1]! - ease(risen) * 1.6] as const;
    let near = true;
    for (const i of [0, 1] as const) {
      const d = want[i] - eye[i];
      eye[i] += d * FOLLOW;
      if (Math.abs(d) > 0.002) near = false;
    }
    looked([eye[0], eye[1] + ease(risen) * 1.6]);
    stale = false;
    stage.draw({ eye, grown, time, lamp, sheen: lively && doneAt && gleam < 1 ? gleam : null }, stood || risen > 0);
    if (!near || (open && (lively || grown < 1)) && risen < 1) ask();
  }
  const ask = () => { if (!queued && stage) queued = requestAnimationFrame(frame); };

  /** The picture under this screen stays that much longer. */
  function setExtra(px: number): void {
    extra = px;
    setVars(el.parentElement ?? el, { '--extra': `${px}px` });
  }

  /** Puts the page's text where the letters leave room. */
  function layout(): void {
    const w = el.clientWidth;
    const hh = canvas.clientHeight;
    if (!place || !w || !hh) return;
    const p = place(w, hh);
    [top, tall] = [p.y, hh];
    setVars(el, {
      '--line-y': `${(p.y + p.deep * LINE * p.scale).toFixed(1)}px`, '--leg-y': `${(p.y + p.deep * LEGS[1] * p.scale).toFixed(1)}px`,
      '--deep-y': `${(p.y + p.deep * p.scale).toFixed(1)}px`,
      '--logo-x': `${p.x}px`, '--logo-y': `${p.y.toFixed(1)}px`, '--logo-w': `${(LOGO_WIDE * p.scale).toFixed(1)}px`,
    });
    if (!stage) flat.innerHTML = logoSvg(p.deep);
    placed();
  }

  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || still) return;
    goal[0] = (e.clientX / innerWidth) * 2 - 1;
    goal[1] = (e.clientY / innerHeight) * 2 - 1;
    const box = canvas.getBoundingClientRect();
    [lamp[0], lamp[1], lit] = [e.clientX - box.left, e.clientY - box.top, 1];
    ask();
  };
  const resized = () => { stale = true; layout(); stage?.resize(); ask(); };
  const goFlat = () => {
    stage?.dispose();
    stage = null;
    el.classList.remove('drawn');
    layout();
  };

  let open = false;
  void shown().then(() => {
    if (disposed) return;
    open = true;
    if (el.classList.replace('hush', 'told')) {
      for (const e of HURRY) addEventListener(e, hurry, { passive: true, once: true });
      // It is all there: nothing of the opening may cut off a focus ring or the results.
      setTimeout(() => el.classList.remove('told'), TOLD_MS);
    }
    ask();
  });
  const hurry = () => {
    if (rush) return;
    rush = true;
    // What is still to come comes fast, and nothing jumps. The arrow's own nod goes on as it is.
    for (const a of el.getAnimations({ subtree: true })) if (a.effect?.getTiming().iterations === 1) a.updatePlaybackRate(HURRY_RATE);
  };
  coverUntil(import('../ice/letters').then((m) => {
    if (disposed) return;
    place = m.placeLetters;
    stage = m.createLetters(canvas, goFlat);
    layout();
    if (!stage) return;
    el.classList.add('drawn');
    // At once: the loading screen goes when this is done, and the picture has to be there by then.
    frame(performance.now());
  }).catch((e: unknown) => console.warn(e)));
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerleave', () => { lit = 0; });
  // The search box stays in reach of the Tab key; the page goes back to it.
  el.addEventListener('focusin', () => { if (risen > 0.3) scrollTo({ top: 0, behavior: 'auto' }); });
  const seen = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;
  seen?.observe(el);

  return {
    el,
    edge(p) {
      past = p;
      return top ? (top - p) / tall : 0.09;
    },
    extra() {
      if (el.closest('.apart')) return 0;
      const now = Math.max(0, el.offsetHeight - canvas.clientHeight);
      if (now !== extra) setExtra(now);
      return extra;
    },
    rise(t, at, stands) {
      if (t === risen && t > 0) return;
      risen = t;
      setVars(el, { '--sink': `${(at * tall - top + past).toFixed(1)}px`, '--stands': inPlace(stands) ?? 'none', '--said': (1 - ease(t / 0.3)).toFixed(3),
        // On a tall screen the edge of the ice stays in sight; the question under it stands without the letters.
        '--near': (1 - ease((t - 0.82) / 0.13)).toFixed(3) });
      // Near the top this screen is still all there, so everything on it can still be clicked.
      el.classList.toggle('leaving', t > LEAVING);
      el.classList.toggle('gone', t >= 1);
      if (!still) ask();
    },
    onDown(f) { down.addEventListener('click', f); },
    onEye(f) { looked = f; },
    onPlaced(f) { placed = f; },
    stand(matrix) {
      canvas.style.transform = inPlace(matrix) ?? '';
      if (stood === !!matrix) return;
      stood = !!matrix;
      // Once with the water past the sides of the screen; that picture stays while the camera moves.
      stale = true;
      el.classList.toggle('stood', stood);
      ask();
    },
    rest(on) {
      if (away === on) return;
      away = on;
      canvas.style.visibility = on ? 'hidden' : '';
      ask();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      for (const e of HURRY) removeEventListener(e, hurry);
      seen?.disconnect();
      stage?.dispose();
      stage = null;
    },
  };
}
