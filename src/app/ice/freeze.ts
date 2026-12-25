// While a lake loads, the panel of its answer is dark water that freezes over (frost.ts). When the answer is there,
// the ice breaks, falls out of the panel, and the answer stands behind it.
import { createFrost, type Frost, type Piece } from './frost';

export interface Freeze {
  el: HTMLCanvasElement;
  /** Freezes on, until this part of the panel is ice, 0 to 1. After that it goes on slowly. */
  grow(part: number): void;
  /** Breaks the ice. */
  smash(): void;
  /** Takes it away. */
  clear(): void;
  dispose(): void;
}

/** The pace once the step is as good as done, so that it never looks as if it had stopped. */
const SLOW = 0.16;
/** The cracks show for this long, then the pieces fall in that time, ms. */
const CRACK_MS = 90;
const FALL_MS = 560;
const RAYS = 11;
const LOOK = [{ wide: 2.2, alpha: 0.85 }, { wide: 1.3, alpha: 0.6 }, { wide: 0.9, alpha: 0.42 }] as const;

interface Pt { x: number; y: number }
interface Shard { path: Pt[]; mid: Pt; vx: number; vy: number; turn: number; wait: number }

export function createFreeze(still: boolean): Freeze {
  const el = document.createElement('canvas');
  el.className = 'freeze';
  el.setAttribute('aria-hidden', 'true');
  el.hidden = true;
  const ctx = typeof el.getContext === 'function' ? el.getContext('2d') : null;
  let [w, h, ratio] = [0, 0, 1];
  let frost: Frost | null = null;
  let [goal, frame, before] = [0, 0, 0];
  let colours = { ice: '', page: '', deep: '' };

  function stop(): void {
    cancelAnimationFrame(frame);
    [frame, before] = [0, 0];
  }

  function start(c: CanvasRenderingContext2D): boolean {
    const box = el.parentElement;
    if (!box?.clientWidth || !box.clientHeight) return false;
    [w, h, ratio] = [box.clientWidth, box.clientHeight, Math.min(devicePixelRatio || 1, 2)];
    [el.width, el.height] = [Math.round(w * ratio), Math.round(h * ratio)];
    // Its own size: the panel can change its height when the answer comes, and the ice must not stretch.
    [el.style.width, el.style.height] = [`${w}px`, `${h}px`];
    const css = getComputedStyle(box);
    const name = (n: string) => css.getPropertyValue(n).trim();
    colours = { ice: name('--c-ice'), page: name('--c-page'), deep: css.backgroundColor };
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.lineCap = 'round';
    frost = createFrost(w, h);
    return true;
  }

  function draw(c: CanvasRenderingContext2D, pieces: readonly Piece[]): void {
    const lines = (list: readonly Piece[], colour: string, alpha: number, wide: number, round: number) => {
      if (!list.length) return;
      c.strokeStyle = colour;
      c.globalAlpha = alpha;
      // By width in a few steps: one path for each is much faster than one for each piece.
      for (let i = 1; i <= round; i++) {
        c.lineWidth = (wide * i) / round;
        c.beginPath();
        for (const p of list) if (Math.ceil(p.wide * round) === i) { c.moveTo(p.x0, p.y0); c.lineTo(p.x1, p.y1); }
        c.stroke();
      }
    };
    // The thin sheet between the needles, then the needles.
    lines(pieces, colours.ice, 0.06, 16, 1);
    LOOK.forEach((l, gen) => { lines(pieces.filter((p) => p.gen === gen), gen ? colours.ice : colours.page, l.alpha, l.wide, 3); });
    c.globalAlpha = 1;
  }

  function step(now: number): void {
    frame = 0;
    if (!ctx || !frost) return;
    const dt = Math.min(50, now - (before || now - 16));
    before = now;
    const have = frost.covered();
    draw(ctx, frost.grow(dt, have < goal ? 1 : SLOW));
    if (have < 1) frame = requestAnimationFrame(step);
  }

  /** The panel in pieces around the point that was hit. */
  function shards(): Shard[] {
    const hit = { x: w * (0.45 + Math.random() * 0.35), y: h * (0.35 + Math.random() * 0.3) };
    const far = Math.hypot(w, h);
    const ray = Array.from({ length: RAYS }, (_, i) => ((i + 0.25 + Math.random() * 0.5) / RAYS) * Math.PI * 2);
    const near = ray.map(() => Math.min(w, h) * (0.22 + Math.random() * 0.22));
    const on = (i: number, r: number): Pt => ({ x: hit.x + Math.cos(ray[i % RAYS]!) * r, y: hit.y + Math.sin(ray[i % RAYS]!) * r });
    return ray.flatMap((a, i) => {
      const j = (i + 1) % RAYS;
      const b = ray[j]! + (j ? 0 : Math.PI * 2);
      const m = (a + b) / 2;
      return ([[hit, on(i, near[i]!), on(j, near[j]!)], [on(i, near[i]!), on(i, far), on(j, far), on(j, near[j]!)]] as Pt[][]).map((path, out) => ({
        path, mid: { x: hit.x + Math.cos(m) * near[i]! * (out ? 1.6 : 0.6), y: hit.y + Math.sin(m) * near[i]! * (out ? 1.6 : 0.6) },
        vx: Math.cos(m) * (out ? 150 : 90) * (0.6 + Math.random() * 0.8), vy: Math.sin(m) * (out ? 110 : 60) - 40, turn: (Math.random() - 0.5) * 1.1,
        wait: out ? Math.random() * 90 : 0,
      }));
    });
  }

  function clear(): void {
    stop();
    frost = null;
    el.hidden = true;
    el.classList.remove('breaks');
  }

  return {
    el,
    grow(part) {
      if (!ctx) return;
      goal = part;
      el.classList.remove('breaks');
      if (!frost) {
        stop();
        el.hidden = false;
        if (!start(ctx)) return clear();
        if (still) { for (let i = 0; i < 400 && frost!.covered() < 1; i++) draw(ctx, frost!.grow(16, 1)); return; }
      }
      if (!frame && !still) { before = 0; frame = requestAnimationFrame(step); }
    },
    smash() {
      if (!ctx || !frost || still) return clear();
      stop();
      frost = null;
      // The ice with its dark water behind it is one plate, and it lies over the answer now.
      const plate = document.createElement('canvas');
      [plate.width, plate.height] = [el.width, el.height];
      const p = plate.getContext('2d');
      if (!p) return clear();
      p.fillStyle = colours.deep;
      p.fillRect(0, 0, plate.width, plate.height);
      p.drawImage(el, 0, 0);
      el.classList.add('breaks');
      const all = shards();
      const trace = (s: Shard) => { ctx.beginPath(); s.path.forEach((q, i) => { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); }); ctx.closePath(); };
      let t0 = 0;
      const fall = (now: number) => {
        frame = 0;
        t0 ||= now;
        const t = now - t0 - CRACK_MS;
        if (t > FALL_MS) return clear();
        ctx.clearRect(0, 0, w, h);
        for (const s of all) {
          const k = Math.min(1, Math.max(0, t - s.wait) / (FALL_MS - 90));
          if (k === 1) continue;
          const sec = (Math.max(0, t - s.wait)) / 1000;
          ctx.save();
          ctx.globalAlpha = 1 - k * k;
          ctx.translate(s.mid.x + s.vx * sec, s.mid.y + s.vy * sec + 620 * sec * sec);
          ctx.rotate(s.turn * sec);
          ctx.scale(1 - 0.12 * k, 1 - 0.12 * k);
          ctx.translate(-s.mid.x, -s.mid.y);
          trace(s);
          ctx.save();
          ctx.clip();
          ctx.drawImage(plate, 0, 0, w, h);
          ctx.restore();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = colours.page;
          ctx.stroke();
          ctx.restore();
        }
        frame = requestAnimationFrame(fall);
      };
      // Now: the answer under it may not show for one frame before the ice is over it.
      fall(performance.now());
    },
    clear,
    dispose: clear,
  };
}
