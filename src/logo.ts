// The Nilas logo. Five letters hang from the top of the ice, and a red line crosses them at 4 inches. The N
// has one leg on each side of the line, and the same N alone is the mark. After it the letters get deeper:
// the I ends above the line, and L, A and S go past it.
// The letters are polygons, so the same shapes make the icons, the inline logo and the ice of the first
// screen (src/app/ice/letters.ts). Lengths are units; y goes down from the top of the ice.
export type Pt = readonly [number, number];
export type Loop = readonly Pt[];

/** Width of a stem, of a letter, and of the space between two letters. */
export const STEM = 30;
export const WIDE = 100;
const GAP = 16;
const L_WIDE = 82;
/** Thickness of the parts that run across. */
const BAR = 26;
/** The corners cut off A and S. */
const CORNER = 16;

/** The two legs of the N, as parts of the deepest letter. They stand to the line as the legs of the mark do. */
export const LEGS = [0.46, 0.84] as const;
/** The depth of I, L, A and S as a part of the deepest one, and the depth of the line. */
export const STEPS = [0.5, 0.75, 0.88, 1] as const;
export const LINE = 0.59;
/** Depth of the last letter where the logo has its own size. */
export const DEEP = 230;

/** An N whose legs end at their own depths; the diagonal meets the right leg at the end of the left one. */
export function letterN(x: number, left: number, right: number, stem = STEM, wide = WIDE): Loop {
  const r = x + wide - stem;
  const drop = stem * 1.22;
  return [
    [x, 0], [x + stem * 1.12, 0], [r, left - drop], [r, 0], [x + wide, 0], [x + wide, right], [r, right],
    ...(right > left ? [[r, left] as const, [r - stem * 0.12, left] as const] : [[r - stem * 0.12, left] as const]),
    [x + stem, drop], [x + stem, left], [x, left],
  ];
}

const letterI = (x: number, d: number): Loop[] => [[[x, 0], [x + STEM, 0], [x + STEM, d], [x, d]]];

const letterL = (x: number, d: number): Loop[] => [
  [[x, 0], [x + STEM, 0], [x + STEM, d - BAR], [x + L_WIDE, d - BAR], [x + L_WIDE, d], [x, d]],
];

function letterA(x: number, d: number): Loop[] {
  const [r, b] = [x + WIDE, d * 0.52];
  return [
    [[x + CORNER, 0], [r - CORNER, 0], [r, CORNER], [r, d], [r - STEM, d], [r - STEM, b + BAR], [x + STEM, b + BAR], [x + STEM, d], [x, d], [x, CORNER]],
    [[x + STEM, BAR], [x + STEM, b], [r - STEM, b], [r - STEM, BAR]],
  ];
}

function letterS(x: number, d: number): Loop[] {
  const [r, m] = [x + WIDE, (d - BAR) / 2];
  return [[
    [x + CORNER, 0], [r, 0], [r, BAR], [x + STEM, BAR], [x + STEM, m], [r - CORNER, m], [r, m + CORNER], [r, d - CORNER], [r - CORNER, d],
    [x, d], [x, d - BAR], [r - STEM, d - BAR], [r - STEM, m + BAR], [x + CORNER, m + BAR], [x, m + BAR - CORNER], [x, CORNER],
  ]];
}

/** Width of the five letters. */
export const LOGO_WIDE = WIDE + STEM + L_WIDE + 2 * WIDE + 4 * GAP;

/** The five letters as closed polygons; the last one ends at deep. */
export function logoLoops(deep = DEEP): Loop[] {
  const d = STEPS.map((s) => s * deep);
  let x = 0;
  const next = (w: number) => { const at = x; x += w + GAP; return at; };
  return [
    letterN(next(WIDE), LEGS[0] * deep, LEGS[1] * deep), ...letterI(next(STEM), d[0]!), ...letterL(next(L_WIDE), d[1]!),
    ...letterA(next(WIDE), d[2]!), ...letterS(next(WIDE), d[3]!),
  ];
}

const n = (v: number) => String(Math.round(v * 100) / 100);
/** Polygons as SVG path data; a hole needs fill-rule="evenodd". */
export const pathOf = (loops: readonly Loop[]): string => loops.map((l) => `M${l.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`).join('');

/** The logo as SVG markup in the colour of the text around it, with the line in the class "line". */
export function logoSvg(deep = DEEP): string {
  const y = LINE * deep;
  return `<svg viewBox="0 0 ${LOGO_WIDE} ${n(deep)}" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${pathOf(logoLoops(deep))}"/>`
    + `<path class="line" d="M0 ${n(y - 4)}H${LOGO_WIDE}V${n(y + 4)}H0Z"/></svg>`;
}

/** The mark on a square of 160 units: the N hangs from the top edge. */
export const MARK = { side: 160, loop: letterN(27, 76, 138, 35, 106), line: [92, 103] } as const;

export interface MarkColours { ground: string; ice: string; line: string }

/** The mark as a whole SVG file. pad: units added on every side, for icons that a system crops. */
export function markSvg(c: MarkColours, pad = 0): string {
  const { side, loop, line: [a, b] } = MARK;
  const box = side + 2 * pad;
  // With padding the N still reaches the top edge.
  const up = pad ? `M${n(loop[0]![0])} ${-pad}h39.2v${pad}h-39.2ZM${n(27 + 106 - 35)} ${-pad}h35v${pad}h-35Z` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${box} ${box}"><path fill="${c.ground}" d="M${-pad} ${-pad}h${box}v${box}h${-box}z"/>`
    + `<path fill="${c.ice}" d="${up}${pathOf([loop])}"/><path fill="${c.line}" d="M${-pad} ${a}h${box}v${b - a}h${-box}z"/></svg>`;
}
