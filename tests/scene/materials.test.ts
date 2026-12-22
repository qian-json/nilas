import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera } from 'three';
import { describe, expect, test } from 'vitest';
import {
  BLACK_DARKEN_PER_CM,
  blackIceAt,
  float,
  hairFade,
  HATCH,
  inkContrast,
  LABEL_INK,
  luma,
  PALETTE,
  RING,
  ringFade,
  vec3,
  whiteIceAt,
} from '../../src/app/scene/materials';
import { blockFor, fitCamera, measureFrame, VIEW } from '../../src/app/scene/frame';
import { CLEAR_COLOR, extentFor, growthLayers, nightAt, sampleAt, solidSpans } from '../../src/app/scene/layout';
import { sampleStory, TODAY } from '../../dev/scene.sample';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const shaders = read('../../src/app/scene/shaders.ts');
const index = read('../../src/app/scene/index.ts');
const section = (from: string, to: string) => shaders.slice(shaders.indexOf(from), shaders.indexOf(to));

describe('black ice and white ice are different materials', () => {
  test('white ice is brighter than the brightest clear ice, at every depth, and much greyer', () => {
    const brightestBlack = luma(blackIceAt(0));
    for (let f = 0; f <= 1; f += 0.1) expect(luma(whiteIceAt(f))).toBeGreaterThan(1.05 * brightestBlack);
    // By daylight both are pale at the top; the blue of clear ice tells them apart. Spread: blue minus red.
    const spread = (c: readonly number[]) => c[2] - c[0];
    expect(spread(blackIceAt(0))).toBeGreaterThan(1.8 * spread(whiteIceAt(1)));
  });

  test('white ice is greyer than the snow on top of it', () => {
    expect(luma(PALETTE.snowBottom) - luma(PALETTE.whiteTop)).toBeGreaterThanOrEqual(0.015);
    expect(luma(PALETTE.snowTop)).toBeGreaterThan(luma(PALETTE.snowBottom));
  });

  test('black ice darkens with depth below the top of the ice: the dark water shows through', () => {
    const at = [0, 2, 5, 10, 20, 40].map((d) => luma(blackIceAt(d)));
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeLessThan(at[i - 1]);
    // 40 cm down it is close to the deep color.
    expect(luma(blackIceAt(40))).toBeLessThan(luma(PALETTE.blackDeep) * 1.15);
    // The top face of bare clear ice is darker than white ice: it is water seen through clear ice.
    expect(luma(PALETTE.blackSurfaceFront)).toBeLessThan(luma(PALETTE.whiteTop) * 0.9);
    // Water is far darker than any ice, so the bottom of the ice is easy to see.
    expect(luma(PALETTE.waterTop)).toBeLessThan(luma(PALETTE.blackDeep) / 2);
  });

  test('the shaders use the same numbers', () => {
    const clear = section('export const clearFragment', 'export const whiteFragment');
    const white = section('export const whiteFragment', 'export const plainVertex');
    expect(clear).toMatch(/\$\{vec3\(PALETTE\.blackTop\)\}, \$\{vec3\(PALETTE\.blackDeep\)\}, 1\.0 - exp\(-d \* \$\{float\(BLACK_DARKEN_PER_CM\)\}\)/);
    expect(white).toMatch(/mix\(\$\{vec3\(PALETTE\.whiteTop\)\}, \$\{vec3\(PALETTE\.whiteBottom\)\}, frac\)/);
    expect(BLACK_DARKEN_PER_CM).toBeGreaterThan(0);
  });

  test('black ice has vertical crystals and sparse bubbles at three depths, drawn only inside the ice', () => {
    const clear = section('export const clearFragment', 'export const whiteFragment');
    expect(clear).toMatch(/float crystals\(float u, float y\)/);
    const bubbleCalls = clear.match(/bubbles\(p \+ into \* [\d.]+,/g) ?? [];
    expect(bubbleCalls).toHaveLength(3);
    // Each layer of bubbles is masked to points above the bottom of the ice.
    expect(clear.match(/step\(uIceBottom, vWorld\.y \+ into\.y \* [\d.]+\)/g)).toHaveLength(3);
    // Sparse: no more than 1 cell in 10 holds a bubble.
    for (const m of clear.matchAll(/bubbles\(p \+ into \* [\d.]+, [\d.]+, ([\d.]+),/g)) expect(Number(m[1])).toBeLessThanOrEqual(0.1);
  });

  test('white ice is granular: a grain pattern that fades to an even tone when grains are under a few px', () => {
    const white = section('export const whiteFragment', 'export const plainVertex');
    expect(white).toMatch(/float grains\(vec2 p\)/);
    expect(white).toMatch(/float lod = smoothstep\(2\.5, 6\.0, 1\.0 \/ px\)/);
  });

  test('GLSL literals are valid floats', () => {
    expect(float(7)).toBe('7.0');
    expect(float(0.075)).toBe('0.075');
    expect(vec3([0.1, 0.2, 0.3])).toBe('vec3(0.1000, 0.2000, 0.3000)');
  });
});

describe('night rings do not read as a barcode', () => {
  test('a ring fades out under RING.hidePx of layer height and is whole at RING.showPx', () => {
    expect(ringFade(0)).toBe(0);
    expect(ringFade(RING.hidePx)).toBe(0);
    expect(ringFade(RING.showPx)).toBe(1);
    expect(ringFade(10)).toBeGreaterThan(0);
    expect(ringFade(10)).toBeLessThan(1);
    // The 1 px hairline needs a taller layer than the shade.
    expect(hairFade(RING.showPx)).toBe(0);
    expect(hairFade(RING.hairShowPx)).toBe(1);
    expect(RING.hairHidePx).toBeGreaterThan(RING.showPx);
    expect(shaders).toMatch(/smoothstep\(\$\{float\(RING\.hairHidePx\)\}, \$\{float\(RING\.hairShowPx\)\}, h\)/);
    // The shade step between two nights is small even when shown in full.
    expect(RING.shade).toBeLessThanOrEqual(0.025);
    expect(index).toMatch(/RING\.shade : -RING\.shade/);
    expect(shaders).toMatch(/col \*= 1\.0 \+ vShade \* r;/);
  });

  test('at 375 x 812 most nights of the sample story are too thin on screen to draw a ring', () => {
    const s = sampleStory();
    const w = 375;
    const h = 300; // the phone's block
    const extent = extentFor(s, [10]);
    const camera = new PerspectiveCamera(VIEW.fov, w / h, 10, 4000);
    const block = blockFor(extent, 235 / 260);
    fitCamera(camera, { w, h, labelW: 120, pad: 20, extent, block, view: VIEW });
    const m = measureFrame(camera, w, h, extent, block);
    const pxPerCm = m.iceEdge.px / Math.abs(extent.deepest);
    expect(pxPerCm).toBeGreaterThan(2);
    const layers = growthLayers(s);
    const spans = solidSpans(layers, sampleAt(s, TODAY), nightAt(s, TODAY));
    const fades = spans.map((sp) => ringFade((sp.top - sp.bottom) * pxPerCm));
    const hidden = fades.filter((f) => f === 0).length;
    expect(hidden / fades.length).toBeGreaterThanOrEqual(0.7);
    // No ring is ever drawn at more than half strength on the phone, and no hairline at all.
    expect(Math.max(...fades)).toBeLessThanOrEqual(0.5);
    expect(Math.max(...spans.map((sp) => hairFade((sp.top - sp.bottom) * pxPerCm)))).toBe(0);
  });
});

describe('the range is neither ice nor open water', () => {
  test('it is paler than clear ice at every depth and far from the dark of the water', () => {
    // The brightest clear ice is its top; the range must never look like more of the same slab.
    expect(luma(PALETTE.range)).toBeGreaterThan(1.08 * luma(blackIceAt(0)));
    expect(luma(PALETTE.range)).toBeGreaterThan(2 * luma(PALETTE.waterTop));
    // Even its lines are no darker than ice 10 cm down.
    expect(luma(PALETTE.rangeLine)).toBeGreaterThan(luma(blackIceAt(10)));
  });

  test('it is hatched with thin lines that can be told from the ground', () => {
    expect(HATCH.linePx / HATCH.gapPx).toBeLessThan(0.25);
    expect(HATCH.gapPx).toBeGreaterThanOrEqual(6);
    expect(luma(PALETTE.range) - luma(PALETTE.rangeLine)).toBeGreaterThan(0.12);
  });

  test('the shader uses the same colours and the same lines', () => {
    expect(shaders).toMatch(/mix\(\$\{vec3\(PALETTE\.range\)\}, \$\{vec3\(PALETTE\.rangeLine\)\}, line\)/);
    expect(shaders).toMatch(/\$\{float\(HATCH\.gapPx\)\} \* uPx/);
    expect(shaders).not.toMatch(/gl_FragCoord/);
  });
});

describe('labels are readable', () => {
  const bg = [(CLEAR_COLOR >> 16) & 255, (CLEAR_COLOR >> 8) & 255, CLEAR_COLOR & 255] as const;

  test('the label ink has a contrast of 7 to 1 or more on the canvas', () => {
    expect(inkContrast(LABEL_INK, 1, bg)).toBeGreaterThanOrEqual(7);
    expect(index).toMatch(/inkCss\(LABEL_INK\)/);
  });

  test('the contrast check matches known values', () => {
    expect(inkContrast({ rgb: [255, 255, 255], alpha: 1 }, 1, [0, 0, 0])).toBeCloseTo(21, 5);
    expect(inkContrast({ rgb: [0, 0, 0], alpha: 1 }, 0, [0, 0, 0])).toBeCloseTo(1, 5);
  });
});
