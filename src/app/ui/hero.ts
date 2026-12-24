// The first screen: the logo as blocks of ice that hang from the frozen top of a lake, with what Nilas
// does and the search box under them. The ice grows once when the page opens. After that the picture moves
// with the pointer and the scroll. The scroll takes the camera up: the letters go down with the water, and
// the lake from above (landing.ts) shows over them.
import { LEGS, LINE, LOGO_WIDE, logoSvg } from '../../logo';
import type { LettersStage } from '../ice/letters';
import { ease } from '../ice/camera';
import { coverUntil, uncovered } from './cover';
import { h, prefersStill, setVars } from './dom';
import { iconButton } from './icons';
import { LAND_WORDS } from './words';

export interface Hero {
  el: HTMLElement;
  /** Where the top of the ice is before the camera rises, as a part of the screen's height. past: px of extra() scrolled so far. */
  edge(past: number): number;
  /** How much taller than the window this screen is, px. */
  extra(): number;
  /** t: how far the camera has risen, 0 to 1. at: where the top of the ice is now, a part of the screen's height. flat: how much of its height the water shows from up there. */
  rise(t: number, at: number, flat: number): void;
  /** What the arrow at the bottom does. */
  onDown(f: () => void): void;
  /** f runs when the letters have a new place, so the picture under them can follow. */
  onPlaced(f: () => void): void;
  dispose(): void;
}

/** How long the ice takes to grow, ms. */
const GROW_MS = 2100;
/** Part of the way to the pointer that the eye moves in one frame. */
const FOLLOW = 0.09;

/** Set once the ice has grown, so the way back from a lake does not start with it again. */
let grownBefore = false;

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
  let placed = () => {};
  let grown = still || grownBefore ? 1 : 0;

  function frame(now: number): void {
    queued = 0;
    if (disposed || !stage) return;
    // The ice waits for the loading screen to go.
    if (grown < 1 && open) {
      from ||= now;
      const t = Math.min(1, (now - from) / GROW_MS);
      grown = t >= 1 ? 1 : 1 - (1 - t) ** 3;
      if (grown === 1) grownBefore = true;
    }
    const want = [goal[0], goal[1] - ease(risen) * 1.6] as const;
    let near = true;
    for (const i of [0, 1] as const) {
      const d = want[i] - eye[i];
      eye[i] += d * FOLLOW;
      if (Math.abs(d) > 0.002) near = false;
    }
    stage.draw(eye, grown);
    if (!near || (grown < 1 && open)) ask();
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
    ask();
  };
  const resized = () => { layout(); stage?.resize(); };
  const goFlat = () => {
    stage?.dispose();
    stage = null;
    el.classList.remove('drawn');
    layout();
  };

  let open = false;
  void uncovered.then(() => { open = true; ask(); });
  coverUntil(import('../ice/letters').then((m) => {
    if (disposed) return;
    place = m.placeLetters;
    stage = m.createLetters(canvas, goFlat);
    layout();
    if (!stage) return;
    el.classList.add('drawn');
    ask();
  }).catch((e: unknown) => console.warn(e)));
  el.addEventListener('pointermove', move);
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
    rise(t, at, squash) {
      if (t === risen && t > 0) return;
      risen = t;
      setVars(el, { '--sink': `${(at * tall - top + past).toFixed(1)}px`, '--squash': squash.toFixed(4), '--said': (1 - ease(t / 0.3)).toFixed(3) });
      el.classList.toggle('leaving', t > 0);
      el.classList.toggle('gone', t >= 1);
      if (!still) ask();
    },
    onDown(f) { down.addEventListener('click', f); },
    onPlaced(f) { placed = f; },
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      seen?.disconnect();
      stage?.dispose();
      stage = null;
    },
  };
}
