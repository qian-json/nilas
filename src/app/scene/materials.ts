// The look of each kind of ice, as numbers the shaders and the tests share.
// Colors are display colors (0 to 1), written to the screen as they are.
//
// Clear ice is see-through: daylight enters from the top, so it is a pale blue
// there and bluer the deeper you look. It grows down from the bottom of the ice
// in long vertical crystals and holds few bubbles. White (snow) ice forms when
// water floods the snow and freezes: it is full of small bubbles and grains, so
// it is opaque and milky, paler than clear ice and greyer than the snow on top.

export type Rgb = readonly [number, number, number];

export const PALETTE = {
  /** Clear ice just under the top of the ice, where the most light gets in: a little over Pale King's Blue. */
  blackTop: [0.7, 0.865, 0.92] as Rgb,
  /** Clear ice deep down: the water shows through. */
  blackDeep: [0.4, 0.68, 0.79] as Rgb,
  /** The top face of clear ice with no snow. */
  blackSurfaceFront: [0.62, 0.81, 0.88] as Rgb,
  blackSurfaceBack: [0.74, 0.89, 0.94] as Rgb,
  /** The ice colour laid over water in the range of the estimate: a stronger blue, so the mix does not go grey. */
  veil: [0.52, 0.83, 0.93] as Rgb,
  /** White ice, at its top and at its bottom. */
  whiteTop: [0.885, 0.94, 0.96] as Rgb,
  whiteBottom: [0.83, 0.91, 0.94] as Rgb,
  /** Snow on the cut faces, at its bottom and at its top. */
  snowBottom: [0.925, 0.96, 0.975] as Rgb,
  snowTop: [0.975, 0.988, 0.994] as Rgb,
  /** The snow's side in shade: blue, as snow in shade is. A factor on the two above. */
  snowShade: [0.85, 0.91, 0.94] as Rgb,
  /** Open water at its surface and at the bottom of the block: Vandar Poel's Blue, and the same darkened. */
  waterTop: [0.024, 0.31, 0.431] as Rgb,
  waterDeep: [0.014, 0.235, 0.33] as Rgb,
  /** Open water toward the back, where the sky reflects. */
  waterSky: [0.2, 0.48, 0.59] as Rgb,
} as const;

/** How fast clear ice darkens with depth below the top of the ice, per cm. */
export const BLACK_DARKEN_PER_CM = 0.075;

/** The color of clear ice at a depth in cm below the top of the ice, before lighting. */
export function blackIceAt(depthCm: number): Rgb {
  const t = 1 - Math.exp(-Math.max(0, depthCm) * BLACK_DARKEN_PER_CM);
  return mixRgb(PALETTE.blackTop, PALETTE.blackDeep, t);
}

/** The color of white ice at a fraction (0 top, 1 bottom) of its thickness, before lighting and grain. */
export function whiteIceAt(frac: number): Rgb {
  return mixRgb(PALETTE.whiteTop, PALETTE.whiteBottom, Math.min(1, Math.max(0, frac)));
}

/** Relative luminance of a display color (Rec. 709 weights on the display values). */
export function luma(c: Rgb): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Night rings. Each night of growth is a layer with a slightly different
 * shade, and a hairline where it begins. When layers are short on screen the
 * rings would read as a barcode, so the shade fades out between hidePx and
 * showPx of layer height, and the hairline (a 1 px line, which the eye picks
 * out sooner than a band of shade) between hairHidePx and hairShowPx.
 */
export const RING = { shade: 0.012, hairline: 0.09, hidePx: 7, showPx: 16, hairHidePx: 18, hairShowPx: 32 } as const;

/** 0 to 1: how much of a night's shade shows when its layer is `layerPx` tall on screen. */
export function ringFade(layerPx: number): number {
  return smoothstep(RING.hidePx, RING.showPx, layerPx);
}

/** 0 to 1: how much of a night's hairline shows when its layer is `layerPx` tall on screen. */
export function hairFade(layerPx: number): number {
  return smoothstep(RING.hairHidePx, RING.hairShowPx, layerPx);
}

/**
 * The range of the estimate, low to high: how much ice colour lies over the water, at the low and at
 * the high estimate. Near a half, so it never looks like the ice above it or the water below it.
 * skim: the same for the top of the water when the low estimate is 0, between and in the patches of new ice.
 */
export const VEIL = { top: 0.56, bottom: 0.4, skimThin: 0.15, skimThick: 0.62 } as const;

/** The colour of the range at a fraction (0 low, 1 high) of its depth, before lighting. */
export function veilAt(t: number): Rgb {
  return mixRgb(PALETTE.waterTop, PALETTE.veil, VEIL.top + (VEIL.bottom - VEIL.top) * t);
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** A color as a GLSL vec3 literal. */
export function vec3(c: Rgb): string {
  return `vec3(${c.map((x) => x.toFixed(4)).join(', ')})`;
}

/** A number as a GLSL float literal. */
export function float(x: number): string {
  const s = String(x);
  return s.includes('.') || s.includes('e') ? s : `${s}.0`;
}

/** Labels: text colour (0 to 255) and alpha, the page's ink on the clear colour of the canvas (CLEAR_COLOR). */
export const LABEL_INK = { rgb: [3, 41, 58] as Rgb, alpha: 1 } as const;

/** A label ink as a CSS colour for the 2D canvas. */
export function inkCss(ink: { rgb: Rgb; alpha: number }): string {
  return `rgba(${ink.rgb.join(', ')}, ${ink.alpha})`;
}

/** WCAG contrast ratio of a label ink at `opacity` over `bg` (both 0 to 255, sRGB), blended in display values. */
export function inkContrast(ink: { rgb: Rgb; alpha: number }, opacity: number, bg: Rgb): number {
  const a = ink.alpha * opacity;
  const fg = ink.rgb.map((c, i) => a * c + (1 - a) * bg[i]) as unknown as Rgb;
  const lin = (c: number) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const lum = (c: Rgb) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
