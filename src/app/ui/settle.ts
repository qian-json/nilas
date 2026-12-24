// The page moves from one complete picture to the next. A scroll starts the move under the finger; as soon
// as the finger lets go, or a mouse wheel clicks once, the page takes over at the speed it already has, so
// there is no stop on the way. What is left of that same scroll is ignored. A new scroll in the other
// direction, a key or a touch takes the page back.

/** A pause longer than this between two wheel events starts a new scroll, ms. */
const GAP = 120;
/** A wheel event of this many px after a pause is one click of a mouse wheel. */
const CLICK_PX = 80;
/** Less than this is a finger that rests on the trackpad, px. */
const REST_PX = 14;
/** The finger stopped without letting go, ms. */
const HELD = 70;
/** After a swipe on a touch screen the page takes over at this speed, px a ms. */
const SWIPE_SPEED = 1.3;
/** How fast the page moves on: 90% of the way after 3.9 / PULL ms. */
const PULL = 0.0046;

export type Push = 'drive' | 'click' | 'fade';

/**
 * Tells from the wheel events what the hand does: it drives the page, it clicked a mouse wheel, or it let
 * go and the rest is momentum. scroll: a number for each separate scroll.
 */
export function wheelSense(): (t: number, d: number) => { scroll: number; push: Push } {
  let [scroll, last, dir, peak, low, less, sum] = [0, -1e9, 0, 0, 0, 0, 0];
  return (t, d) => {
    const a = Math.abs(d);
    const rest = t - last > GAP;
    // Momentum only gets weaker, so a clear rise is a new push.
    if (rest || Math.sign(d) !== dir || (less > 1 && a > low * 1.6 + 6)) {
      scroll++;
      [dir, peak, low, less, sum] = [Math.sign(d), a, a, 0, 0];
    }
    last = t;
    sum += a;
    less = a < peak * 0.86 ? less + 1 : 0;
    peak = Math.max(peak, a);
    low = less ? Math.min(low, a) : a;
    return { scroll, push: rest && a >= CLICK_PX ? 'click' : less > 1 && sum > REST_PX ? 'fade' : 'drive' };
  };
}

/** One step of the way to the goal: off is the distance to it (px), v the speed (px a ms). It never swings past. */
export function pull(off: number, v: number, dt: number): [number, number] {
  const c = v + PULL * off;
  const k = Math.exp(-PULL * dt);
  return [(off + c * dt) * k, (v - c * PULL * dt) * k];
}

export interface Rests {
  /** The next complete picture in this direction, px, or null where the page scrolls freely. */
  next(y: number, dir: 1 | -1): number | null;
  /** Where a page that stopped at y goes on to, px, or null to leave it. */
  from(y: number, dir: 1 | -1): number | null;
}

export interface Settle {
  /** Moves the page to y. */
  go(y: number): void;
  dispose(): void;
}

export function settleScroll(rests: Rests): Settle {
  const sense = wheelSense();
  let dir: 1 | -1 = 1;
  let [last, lastAt, speed] = [scrollY, performance.now(), 0];
  let touching = false;
  let swiped = false;
  let timer = 0;
  let frame = 0;
  let goal = 0;
  /** The scroll whose rest is ignored, because the page already moves for it. */
  let done = -1;

  const stop = () => { cancelAnimationFrame(frame); frame = 0; };
  function go(to: number, v = 0): void {
    stop();
    clearTimeout(timer);
    goal = to;
    let y = scrollY;
    // Faster than this it would swing past the goal.
    const most = PULL * Math.abs(to - y);
    v = Math.sign(to - y) * Math.min(most, Math.max(0, v * Math.sign(to - y)));
    let before = performance.now();
    const step = (now: number) => {
      // The first frame can carry a time from before the start; it still has to move.
      const [off, w] = pull(y - to, v, Math.min(120, Math.max(8, now - before)));
      before = now;
      [y, v] = [to + off, w];
      const there = Math.abs(off) < 0.5 && Math.abs(v) < 0.02;
      scrollTo({ top: there ? to : y, behavior: 'instant' });
      frame = there ? 0 : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  function check(): void {
    if (frame || touching) return;
    swiped = false;
    const to = rests.from(scrollY, dir);
    if (to !== null && Math.abs(to - scrollY) >= 2) go(to, speed);
  }

  function wheel(e: WheelEvent): void {
    // A pinch, a sideways scroll, and lists and windows that scroll by themselves are not for the page.
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
    const own = (e.target as Element | null)?.closest?.('.results, .recent ul, dialog');
    if (own && own.scrollHeight > own.clientHeight + 1) return;
    const d = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1);
    const s = sense(e.timeStamp, d);
    const way = d > 0 ? 1 : -1;
    if (s.scroll === done) return e.preventDefault();
    if (frame || s.push !== 'drive') {
      // On the way already: a new scroll goes one picture further, or back.
      const to = rests.next(frame && way === Math.sign(goal - scrollY) ? goal : scrollY, way);
      if (to !== null) {
        e.preventDefault();
        done = s.scroll;
        dir = way;
        return go(to, speed);
      }
      stop();
    }
    clearTimeout(timer);
    timer = window.setTimeout(check, HELD);
  }

  function scrolled(): void {
    const now = performance.now();
    const by = scrollY - last;
    if (by) dir = by > 0 ? 1 : -1;
    speed = by / Math.max(8, now - lastAt);
    [last, lastAt] = [scrollY, now];
    if (frame) return;
    if (swiped && !touching && Math.abs(speed) < SWIPE_SPEED) check();
    else if (!touching) {
      clearTimeout(timer);
      timer = window.setTimeout(check, GAP);
    }
  }
  const down = () => { touching = true; stop(); };
  const up = () => {
    touching = false;
    swiped = true;
    clearTimeout(timer);
    timer = window.setTimeout(check, HELD);
  };

  const on = [['scroll', scrolled], ['keydown', stop], ['pointerdown', stop], ['touchstart', down], ['touchend', up], ['touchcancel', up]] as const;
  for (const [name, f] of on) addEventListener(name, f, { passive: true });
  addEventListener('wheel', wheel, { passive: false });
  return {
    go: (y) => go(y),
    dispose() {
      stop();
      clearTimeout(timer);
      for (const [name, f] of on) removeEventListener(name, f);
      removeEventListener('wheel', wheel);
    },
  };
}
