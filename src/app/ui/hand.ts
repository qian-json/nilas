// The hand on the globe of the search: one finger or the mouse drags it, two fingers or the wheel zoom it, and a
// short press chooses what is there. It says where the hand is; globe/index.ts moves the map.
import { isTap, wheelZoomDelta, type Pt } from '../map/geo';

export interface HandOn {
  /** A finger or the button went down: the map stops where it is. */
  grab(): void;
  drag(dx: number, dy: number): void;
  /** It let go while it moved, px a ms. */
  release(vx: number, vy: number): void;
  /** dz: zoom levels. now: with the fingers, so without a delay. */
  zoom(dz: number, at: Pt, now: boolean): void;
  tap(at: Pt): void;
  /** The mouse is over the map, with no button down; null when it leaves. */
  over(at: Pt | null): void;
}

/** The speed at the end is the one of this last time, ms. */
const LAST_MS = 90;

export function bindHand(el: HTMLElement, on: HandOn): () => void {
  const down = new Map<number, Pt>();
  let [moved, t0, many, touch] = [0, 0, false, false];
  let from: Pt = { x: 0, y: 0 };
  let last: { p: Pt; wide: number } = { p: from, wide: 0 };
  let way: { t: number; dx: number; dy: number }[] = [];

  const at = (e: PointerEvent): Pt => {
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  function middle(): { p: Pt; wide: number } {
    const [a, b] = [...down.values()] as [Pt, Pt?];
    return b ? { p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, wide: Math.hypot(a.x - b.x, a.y - b.y) } : { p: a, wide: 0 };
  }

  function start(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { el.setPointerCapture(e.pointerId); } catch { /* it is gone already */ }
    if (!down.size) [moved, t0, many, touch, from, way] = [0, performance.now(), false, e.pointerType === 'touch', at(e), []];
    down.set(e.pointerId, at(e));
    if (down.size > 1) many = true;
    last = middle();
    on.over(null);
    on.grab();
  }
  function move(e: PointerEvent): void {
    if (!down.has(e.pointerId)) {
      if (e.pointerType !== 'touch') on.over(at(e));
      return;
    }
    down.set(e.pointerId, at(e));
    const next = middle();
    moved = Math.max(moved, Math.hypot(next.p.x - from.x, next.p.y - from.y));
    // A hand that shakes a little does not move the map.
    if (isTap(moved, 0, touch, many)) return;
    el.classList.add('held');
    const [dx, dy] = [next.p.x - last.p.x, next.p.y - last.p.y];
    on.drag(dx, dy);
    way.push({ t: performance.now(), dx, dy });
    if (last.wide > 0 && next.wide > 0) on.zoom(Math.log2(next.wide / last.wide), next.p, true);
    last = next;
  }
  function end(e: PointerEvent): void {
    if (!down.delete(e.pointerId)) return;
    if (down.size) { last = middle(); return; }
    el.classList.remove('held');
    const now = performance.now();
    if (e.type !== 'pointerup') return;
    if (isTap(moved, now - t0, touch, many)) return on.tap(at(e));
    way = way.filter((s) => now - s.t < LAST_MS);
    if (!many && way.length) on.release(way.reduce((a, s) => a + s.dx, 0) / LAST_MS, way.reduce((a, s) => a + s.dy, 0) / LAST_MS);
  }
  const leave = () => on.over(null);
  /** The box keeps the cursor while the hand is on the map. */
  const keep = (e: Event) => e.preventDefault();

  el.addEventListener('pointerdown', start);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', leave);
  el.addEventListener('mousedown', keep);
  return () => {
    el.classList.remove('held');
    el.removeEventListener('pointerdown', start);
    el.removeEventListener('pointermove', move);
    el.removeEventListener('pointerup', end);
    el.removeEventListener('pointercancel', end);
    el.removeEventListener('pointerleave', leave);
    el.removeEventListener('mousedown', keep);
  };
}

/** The wheel over the map, in zoom levels. */
export const wheelZoom = (e: WheelEvent): number => wheelZoomDelta(e.deltaY, e.deltaMode, e.ctrlKey);
