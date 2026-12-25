// Frost that grows over a panel as it does on cold water: long needles from the edges, with side arms at 60
// degrees, until they meet. No DOM here; freeze.ts draws the pieces.

/** A straight piece of a needle, px. gen: 0 is a long needle, 1 its arms, 2 the arms of those. */
export interface Piece { x0: number; y0: number; x1: number; y1: number; gen: 0 | 1 | 2; wide: number }

export interface Frost {
  /** Grows for dt ms at this pace (1 is the full one) and gives the new pieces. */
  grow(dt: number, pace: number): Piece[];
  /** How much of the panel is ice, 0 to 1. */
  covered(): number;
}

interface Tip { x: number; y: number; a: number; bend: number; left: number; all: number; gen: 0 | 1 | 2; since: number; next: number; owed: number; age: number }

/** One piece, and one square of the map of what is ice, px. */
const PIECE = 3;
const CELL = 4;
/** px a second. */
const SPEED = [330, 170, 95] as const;
/** From one pair of arms to the next, px. */
const APART = [13, 9] as const;
const SIXTY = Math.PI / 3;
/** A new arm is on its needle's own ice for this many pieces. */
const YOUNG = 3;
/** Frost this dense counts as covered: there is water between the arms. */
const DENSE = 0.5;
/** This many needles start at once, for each 100 px of edge, and the most tips. */
const SEEDS = 1.5;
const MOST = 900;

export function createFrost(w: number, h: number, random: () => number = Math.random): Frost {
  const [nx, ny] = [Math.max(1, Math.ceil(w / CELL)), Math.max(1, Math.ceil(h / CELL))];
  const ice = new Uint8Array(nx * ny);
  let full = 0;
  let tips: Tip[] = [];
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const cell = (x: number, y: number) => Math.floor(y / CELL) * nx + Math.floor(x / CELL);
  const some = (a: number, b: number) => a + (b - a) * random();

  function seed(x: number, y: number, a: number, left: number, gen: 0 | 1 = 0): void {
    tips.push({ x, y, a, bend: some(-0.0022, 0.0022), left, all: left, gen, since: 0, next: some(6, 14), owed: 0, age: 0 });
  }
  /** A needle from somewhere on the edge, more or less straight in. */
  function edge(): void {
    const at = random() * 2 * (w + h);
    const long = some(0.35, 0.95) * Math.max(w, h) * 0.75;
    const lean = some(-0.75, 0.75);
    if (at < w) seed(at, 0, Math.PI / 2 + lean, long * 0.7);
    else if (at < 2 * w) seed(at - w, h - 0.01, -Math.PI / 2 + lean, long);
    else if (at < 2 * w + h) seed(0, at - 2 * w, lean, long * 0.7);
    else seed(w - 0.01, at - 2 * w - h, Math.PI + lean, long);
  }
  for (let i = Math.ceil(((2 * (w + h)) / 100) * SEEDS); i > 0; i--) edge();

  /** Where there is still water, a new needle starts by itself. */
  function fill(): void {
    for (let i = 0; i < 40; i++) {
      const [x, y] = [random() * w, random() * h];
      if (ice[cell(x, y)]) continue;
      const a = random() * Math.PI * 2;
      for (let j = 0; j < 6; j++) seed(x, y, a + j * SIXTY, some(30, 90), 1);
      return;
    }
  }

  return {
    covered: () => Math.min(1, full / (nx * ny) / DENSE),
    grow(dt, pace) {
      const out: Piece[] = [];
      if (tips.length < 6 && full < nx * ny * DENSE) fill();
      const born: Tip[] = [];
      for (const t of tips) {
        t.owed += (SPEED[t.gen] * pace * dt) / 1000;
        while (t.owed >= PIECE && t.left > 0) {
          t.owed -= PIECE;
          t.a += t.bend * PIECE;
          const [x, y] = [t.x + Math.cos(t.a) * PIECE, t.y + Math.sin(t.a) * PIECE];
          if (!inside(x, y)) { t.left = 0; break; }
          const [was, is] = [cell(t.x, t.y), cell(x, y)];
          // It meets other ice.
          if (is !== was && ice[is] && t.age >= YOUNG) { t.left = 0; break; }
          if (!ice[is]) { ice[is] = 1; full++; }
          const k = t.left / t.all;
          out.push({ x0: t.x, y0: t.y, x1: x, y1: y, gen: t.gen, wide: 0.35 + 0.65 * k });
          [t.x, t.y] = [x, y];
          t.left -= PIECE;
          t.age++;
          t.since += PIECE;
          if (t.gen < 2 && t.since >= t.next && tips.length + born.length < MOST) {
            t.since = 0;
            t.next = APART[t.gen as 0 | 1] * some(0.75, 1.3);
            const gen = (t.gen + 1) as 1 | 2;
            // Shorter to the end, so that the needle has the shape of a feather.
            const long = gen === 1 ? Math.min(120, t.left * 0.42) : Math.min(26, t.left * 0.4);
            for (const side of [1, -1]) {
              const left = long * some(0.7, 1.15);
              if (left >= PIECE * 2) born.push({ x, y, a: t.a + side * SIXTY, bend: 0, left, all: left, gen, since: 0, next: some(5, 10), owed: 0, age: 0 });
            }
          }
        }
      }
      tips = tips.filter((t) => t.left > 0).concat(born);
      return out;
    },
  };
}
