// The look of each kind of ice, as numbers the shaders and the tests share.
// Colors are display colors (0 to 1), written to the screen as they are.
//
// Black (clear) ice is see-through: on a cut face you look into the ice and
// past it to the dark water, so it is dark, and darker the deeper you look.
// It grows down from the bottom of the ice in long vertical crystals and holds
// few bubbles. White (snow) ice forms when water floods the snow and freezes:
// it is full of small bubbles and grains, so it is opaque and milky, brighter
// than black ice and greyer than the snow on top of it.

export type Rgb = readonly [number, number, number];

export const PALETTE = {
  /** Black ice just under the top of the ice, where the most light gets in. */
  blackTop: [0.15, 0.255, 0.3] as Rgb,
  /** Black ice deep down: the dark water shows through. */
  blackDeep: [0.035, 0.075, 0.1] as Rgb,
  /** The top face of black ice with no snow: dark water seen through clear ice. */
  blackSurfaceFront: [0.075, 0.135, 0.165] as Rgb,
  blackSurfaceBack: [0.16, 0.24, 0.28] as Rgb,
  /** White ice, at its top and at its bottom. */
  whiteTop: [0.71, 0.765, 0.79] as Rgb,
  whiteBottom: [0.64, 0.7, 0.735] as Rgb,
  /** Snow on the cut faces, at its bottom and at its top. */
  snowBottom: [0.9, 0.925, 0.94] as Rgb,
  snowTop: [0.949, 0.965, 0.973] as Rgb,
} as const;

/** How fast black ice darkens with depth below the top of the ice, per cm. */
export const BLACK_DARKEN_PER_CM = 0.075;

/** The color of black ice at a depth in cm below the top of the ice, before lighting. */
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
export const RING = { shade: 0.022, hairline: 0.09, hidePx: 7, showPx: 16, hairHidePx: 18, hairShowPx: 32 } as const;

/** 0 to 1: how much of a night's shade shows when its layer is `layerPx` tall on screen. */
export function ringFade(layerPx: number): number {
  return smoothstep(RING.hidePx, RING.showPx, layerPx);
}

/** 0 to 1: how much of a night's hairline shows when its layer is `layerPx` tall on screen. */
export function hairFade(layerPx: number): number {
  return smoothstep(RING.hairHidePx, RING.hairShowPx, layerPx);
}

/**
 * The hatch on the range of the estimate: diagonal lines fixed to the cut
 * faces, `periodCm` apart. Below `hidePx` between lines on screen the hatch
 * fades to an even tint, so it cannot alias.
 */
export const HATCH = { periodCm: 1.4, hidePx: 3, showPx: 6, gain: 0.12 } as const;

export function hatchFade(periodPx: number): number {
  return smoothstep(HATCH.hidePx, HATCH.showPx, periodPx);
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

/**
 * Depth line labels: text colour (0 to 255) and alpha, drawn on the clear
 * colour of the canvas (CLEAR_COLOR, #0A1721). The 4 inch label is the
 * primary one.
 */
export const LABEL_INK = {
  primary: { rgb: [255, 180, 138] as Rgb, alpha: 1 },
  other: { rgb: [242, 246, 248] as Rgb, alpha: 0.88 },
} as const;

/**
 * A depth line no edge of the estimate has reached is drawn dim: these are
 * the opacities of its stroke, its outline and its label. The label stays at
 * a contrast of 4.5 to 1 or more on the canvas (WCAG AA for 12 px text).
 */
export const LINE_DIM = { stroke: 0.32, outline: 0.45, label: 0.7 } as const;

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
