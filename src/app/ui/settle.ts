// The page moves from one complete picture to the next. A slow scroll moves it under the finger; as soon as
// the finger lets go, or a mouse wheel clicks once, the page takes over at the speed it already has, so
// there is no stop on the way. One scroll never passes the next picture, however hard the flick is, and the
// winter and the sections after it have a stop for each scroll too. What is left of that same scroll is
// ignored. A new scroll in the other direction, a key or a touch takes the page back.
// On a touch screen the browser does the same with scroll snapping (landing.css).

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

/** A picture stands still at least this long before a scroll that came early goes on, ms. */
const HOLD = 260;
/** With this part of a move left, the picture is as good as there. */
const NEARLY = 0.05;
/** A scroll in this last part of a move counts for the next one. Before that it is ignored. */
const LATE = 0.3;
/** Events of this many px that have moved this part of the screen are a hard flick: the page takes over at once. */
const HARD_PX = 30;
const HARD_PART = 0.18;
/** Where the page scrolls freely, it is this far behind the hand, ms. It takes the steps out of a mouse wheel. */
const BEHIND = 45;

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

export interface Leg {
  /** One scroll goes no further than this, px. */
  to: number;
  /** Between two complete pictures: the page goes all the way. Otherwise it moves as far as the hand does. */
  snap: boolean;
  /** The most px a ms. */
  pace: number;
}

/** Where the page can stand, px from its top. */
export interface Stops {
  /** The complete pictures; the last one is the start of the winter. */
  pictures: readonly number[];
  winterEnd: number;
  /** The tops of the sections after it, and the end of the page. */
  later: readonly number[];
}

/** The winter takes at least this long to pass, ms, so that a hard flick still shows the ice grow. */
export const WINTER_MS = 2200;

/** What one scroll from y can do. However hard the flick is, it never passes the next stop. */
export function legFor({ pictures, winterEnd, later }: Stops, y: number, way: 1 | -1): Leg {
  const [first, last] = [pictures[0]!, pictures[pictures.length - 1]!];
  const pace = (winterEnd - last) / WINTER_MS;
  if (way > 0) {
    if (y < first - 1) return { to: first, snap: false, pace: Infinity };
    if (y < last - 1) return { to: pictures.find((p) => p > y + 1)!, snap: true, pace: Infinity };
    if (y < winterEnd - 1) return { to: winterEnd, snap: false, pace };
    return { to: later.find((p) => p > y + 1) ?? y, snap: false, pace: Infinity };
  }
  if (y <= first + 1) return { to: 0, snap: false, pace: Infinity };
  if (y <= last + 1) return { to: pictures.findLast((p) => p < y - 1)!, snap: true, pace: Infinity };
  if (y <= winterEnd + 1) return { to: last, snap: false, pace };
  return { to: later.findLast((p) => p < y - 1) ?? winterEnd, snap: false, pace: Infinity };
}

export interface Rests {
  /** Where the page can stand now, or null while there is no picture. */
  stops(): Stops | null;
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
  /** move: on the way to a picture. free: behind the hand, at most at the pace of the leg. */
  let mode: 'move' | 'free' = 'move';
  let [goal, start, y] = [0, 0, 0];
  /** This scroll, where it began, how far it may go, and the scroll whose rest is ignored. */
  let [now_, began, done] = [-1, 0, -1];
  let leg: Leg | null = null;
  /** A scroll that came as the page arrived: it goes on once the picture has been there for a moment. */
  let next: 0 | 1 | -1 = 0;
  /** Since when the last picture has been there, or as good as. 0: it is still on its way. */
  let thereAt = -1e9;

  /** Where this code put the page last. That scroll event is not the hand's. */
  let ours = -1;

  const stop = () => { cancelAnimationFrame(frame); frame = 0; next = 0; };
  /** A key that a control has used can have started this move (the search box, home.ts), so it does not stop it. */
  const key = (e: Event) => { if (!e.defaultPrevented) stop(); };
  const put = (top: number) => scrollTo({ top, behavior: 'instant' });
  const ahead = (from: number, way: 1 | -1) => { const s = rests.stops(); return s && legFor(s, from, way); };

  function go(to: number, v = 0): void {
    stop();
    clearTimeout(timer);
    mode = 'move';
    thereAt = 0;
    [goal, start, y] = [to, scrollY, scrollY];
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
      put(there ? to : y);
      if (Math.abs(off) < NEARLY * Math.abs(to - start)) thereAt ||= performance.now();
      if (next && thereAt && performance.now() - thereAt >= HOLD) {
        const l = ahead(to, next);
        if (l?.snap) return go(l.to, v);
        next = 0;
      }
      frame = there && !next ? 0 : requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  /** Follows the hand to goal. */
  function follow(): void {
    if (frame) return;
    mode = 'free';
    y = scrollY;
    let before = performance.now();
    const step = (now: number) => {
      const dt = Math.min(120, Math.max(8, now - before));
      before = now;
      const most = (leg?.pace ?? Infinity) * dt;
      y += Math.max(-most, Math.min(most, (goal - y) * (1 - Math.exp(-dt / BEHIND))));
      const there = Math.abs(goal - y) < 0.5;
      put(there ? goal : y);
      frame = there ? 0 : requestAnimationFrame(step);
      if (there) thereAt = performance.now();
    };
    frame = requestAnimationFrame(step);
  }

  function check(): void {
    if (frame || touching) return;
    swiped = false;
    ours = -1;
    const to = rests.from(scrollY, dir);
    if (to !== null && Math.abs(to - scrollY) >= 2) go(to, speed);
  }

  function wheel(e: WheelEvent): void {
    // A pinch, a sideways scroll, and lists and windows that scroll by themselves are not for the page.
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !e.deltaY) return;
    const own = (e.target as Element | null)?.closest?.('.results, .recent ul, dialog');
    if (own && (own.tagName === 'DIALOG' || own.scrollHeight > own.clientHeight + 1)) return;
    const d = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? innerHeight : 1);
    const way = d > 0 ? 1 : -1;
    let from = scrollY;
    // Past the ends of the page the browser does what it always does. It also keeps a scroll it has begun.
    if (!e.cancelable || (!frame && (way < 0 ? from <= 0 : from >= document.documentElement.scrollHeight - innerHeight - 1))) return;
    const s = sense(e.timeStamp, d);
    const at = performance.now();
    if (!rests.stops()) return;
    // The page takes every event of a scroll from the first one on: a browser that has begun to scroll
    // by itself goes on under the page's own move, and that carried a flick past whole pictures.
    e.preventDefault();
    if (s.scroll === done) return;
    if (frame && mode === 'move' && way === Math.sign(goal - start) && thereAt && at - thereAt >= HOLD) {
      // The last few px of a move: the picture has been seen, so this scroll starts from it.
      from = goal;
      stop();
    }
    if (frame && mode === 'move') {
      done = s.scroll;
      if (way !== Math.sign(goal - start)) {
        const back = ahead(from, way);
        if (back) go(back.to);
      } else if (Math.abs(goal - from) < LATE * Math.abs(goal - start)) next = way;
      return;
    }
    if (s.scroll !== now_) {
      [now_, began] = [s.scroll, from];
      leg = ahead(from, way);
      if (frame) goal = from;
    }
    if (!leg) return;
    dir = way;
    const within = (to: number) => (way > 0 ? Math.min(leg!.to, to) : Math.max(leg!.to, to));
    clearTimeout(timer);
    if (!leg.snap) {
      goal = within((frame ? goal : from) + d);
      if (goal === leg.to) done = s.scroll;
      return follow();
    }
    const hard = Math.abs(d) > HARD_PX && Math.abs(from + d - began) > HARD_PART * innerHeight;
    if (s.push !== 'drive' || hard) {
      done = s.scroll;
      return go(leg.to, Math.max(Math.abs(speed), hard ? 2 : 0) * way);
    }
    const to = within(from + d);
    put(to);
    ours = scrollY;
    if (to === leg.to) [done, thereAt] = [s.scroll, at];
    else timer = window.setTimeout(check, HELD);
  }

  function scrolled(): void {
    const now = performance.now();
    const by = scrollY - last;
    if (by) dir = by > 0 ? 1 : -1;
    speed = by / Math.max(8, now - lastAt);
    [last, lastAt] = [scrollY, now];
    // The wheel has its own, shorter wait (HELD).
    if (frame || Math.abs(scrollY - ours) < 1) return;
    if (swiped && !touching && Math.abs(speed) < SWIPE_SPEED) check();
    else if (!touching) {
      clearTimeout(timer);
      timer = window.setTimeout(check, GAP);
    }
  }
  /** An arrow key moves the page by a few px, which would go back again. On the pictures it goes to the next one. */
  const arrow = (e: KeyboardEvent) => {
    const way = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!way || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element | null)?.closest?.('input, dialog, .results, .map')) return;
    const l = ahead(scrollY, way);
    if (!l?.snap) return;
    e.preventDefault();
    go(l.to);
  };
  const down = () => { touching = true; stop(); };
  const up = () => {
    touching = false;
    swiped = true;
    clearTimeout(timer);
    timer = window.setTimeout(check, HELD);
  };

  const on = [['scroll', scrolled], ['keydown', key], ['pointerdown', stop], ['touchstart', down], ['touchend', up], ['touchcancel', up]] as const;
  for (const [name, f] of on) addEventListener(name, f, { passive: true });
  addEventListener('wheel', wheel, { passive: false });
  addEventListener('keydown', arrow);
  return {
    go: (y) => go(y),
    dispose() {
      stop();
      clearTimeout(timer);
      for (const [name, f] of on) removeEventListener(name, f);
      removeEventListener('wheel', wheel);
      removeEventListener('keydown', arrow);
    },
  };
}
