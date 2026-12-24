// When the scroll stops half way through a move of the picture, the page goes on to the end of that move,
// so the picture is never left between two views. Any touch, wheel or key takes the page back at once.

/** ms for a short and for a whole move. */
const SHORT = 420;
const WHOLE = 1150;
/** Without the scrollend event: no scroll for this long means that it stopped, ms. */
const QUIET = 150;

/** goal: where the page should stand when it stopped here, px, or null to leave it. dir: 1 down, -1 up. */
export function settleScroll(goal: (y: number, dir: 1 | -1) => number | null): () => void {
  let dir: 1 | -1 = 1;
  let last = scrollY;
  let touching = false;
  let timer = 0;
  let moving = 0;
  const hasEnd = 'onscrollend' in window;

  const stop = () => { cancelAnimationFrame(moving); moving = 0; };
  function check(): void {
    if (moving || touching) return;
    const from = scrollY;
    const to = goal(from, dir);
    if (to === null || Math.abs(to - from) < 2) return;
    const ms = SHORT + (WHOLE - SHORT) * Math.min(1, Math.abs(to - from) / innerHeight);
    let start = 0;
    const step = (now: number) => {
      start ||= now;
      const t = Math.min(1, (now - start) / ms);
      scrollTo({ top: from + ((to - from) * (1 - Math.cos(Math.PI * t))) / 2, behavior: 'instant' });
      moving = t < 1 ? requestAnimationFrame(step) : 0;
    };
    moving = requestAnimationFrame(step);
  }
  const later = () => { clearTimeout(timer); timer = window.setTimeout(check, QUIET); };
  const scrolled = () => {
    if (scrollY !== last) dir = scrollY > last ? 1 : -1;
    last = scrollY;
    if (!hasEnd && !moving) later();
  };
  const down = () => { touching = true; stop(); };
  const up = () => { touching = false; later(); };

  const on = [
    ['scroll', scrolled], ['scrollend', check], ['wheel', stop], ['keydown', stop], ['pointerdown', stop],
    ['touchstart', down], ['touchend', up], ['touchcancel', up],
  ] as const;
  for (const [name, f] of on) addEventListener(name, f, { passive: true });
  return () => {
    stop();
    clearTimeout(timer);
    for (const [name, f] of on) removeEventListener(name, f);
  };
}
