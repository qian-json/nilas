// The first screen: the logo as blocks of ice that hang from the frozen top of a lake, with what Nilas
// does and the search box under them. The ice grows once when the page opens. After that the picture moves
// with the pointer and the scroll, and with nothing else.
import { LINE, LOGO_WIDE, logoSvg } from '../../logo';
import type { LettersStage } from '../ice/letters';
import { ease } from '../ice/camera';
import { h, prefersStill, setVars } from './dom';
import { LAND_WORDS } from './words';

export interface Hero {
  el: HTMLElement;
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
  const el = h('section', { class: 'hero' }, h('p', { class: 'unseen' }, name), canvas, flat, line, text);

  let stage: LettersStage | null = null;
  let place: typeof import('../ice/letters').placeLetters | null = null;
  let disposed = false;
  let queued = 0;
  const still = prefersStill();
  const eye: [number, number] = [0, 0];
  const goal: [number, number] = [0, 0];
  let from = 0;
  let grown = still || grownBefore ? 1 : 0;

  function frame(now: number): void {
    queued = 0;
    if (disposed || !stage) return;
    if (grown < 1) {
      from ||= now;
      const t = Math.min(1, (now - from) / GROW_MS);
      grown = t >= 1 ? 1 : 1 - (1 - t) ** 3;
      if (grown === 1) grownBefore = true;
    }
    const down = Math.min(1, Math.max(0, scrollY / innerHeight));
    const want = [goal[0], goal[1] + ease(down) * 1.5] as const;
    let near = true;
    for (const i of [0, 1] as const) {
      const d = want[i] - eye[i];
      eye[i] += d * FOLLOW;
      if (Math.abs(d) > 0.002) near = false;
    }
    stage.draw(eye, grown);
    if (!near || grown < 1) ask();
  }
  const ask = () => { if (!queued && stage) queued = requestAnimationFrame(frame); };

  /** Puts the page's text where the letters leave room. */
  function layout(): void {
    const w = el.clientWidth;
    const hh = canvas.clientHeight;
    if (!place || !w || !hh) return;
    const p = place(w, hh);
    setVars(el, {
      '--line-y': `${(p.y + p.deep * LINE * p.scale).toFixed(1)}px`, '--deep-y': `${(p.y + p.deep * p.scale).toFixed(1)}px`,
      '--logo-x': `${p.x}px`, '--logo-y': `${p.y.toFixed(1)}px`, '--logo-w': `${(LOGO_WIDE * p.scale).toFixed(1)}px`,
    });
    if (!stage) flat.innerHTML = logoSvg(p.deep);
  }

  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch' || still) return;
    goal[0] = (e.clientX / innerWidth) * 2 - 1;
    goal[1] = (e.clientY / innerHeight) * 2 - 1;
    ask();
  };
  const scrolled = () => { if (!still && scrollY < innerHeight) ask(); };
  const resized = () => { layout(); stage?.resize(); };
  const goFlat = () => {
    stage?.dispose();
    stage = null;
    el.classList.remove('drawn');
    layout();
  };

  void import('../ice/letters').then((m) => {
    if (disposed) return;
    place = m.placeLetters;
    stage = m.createLetters(canvas, goFlat);
    layout();
    if (!stage) return;
    el.classList.add('drawn');
    ask();
  }).catch((e: unknown) => console.warn(e));
  el.addEventListener('pointermove', move);
  addEventListener('scroll', scrolled, { passive: true });
  const seen = typeof ResizeObserver === 'function' ? new ResizeObserver(resized) : null;
  seen?.observe(el);

  return {
    el,
    dispose() {
      disposed = true;
      cancelAnimationFrame(queued);
      seen?.disconnect();
      removeEventListener('scroll', scrolled);
      stage?.dispose();
      stage = null;
    },
  };
}
