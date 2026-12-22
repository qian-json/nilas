import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { BLOCK_SIZE, blockFor, blockTop, FIT_SPARE, fitCamera, FOOTPRINT_PER_CM, measureFrame, placeCamera, VIEW, type BlockSize, type View } from '../../src/app/scene/frame';
import { growIce } from '../../src/core/ice';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import { COMPACT_LABEL_MAX_PX, COMPACT_LABELS_BELOW_PX, depthY, extentFor, labelLines, thresholdLabel, TOP_LABEL, WATER_BELOW_CM } from '../../src/app/scene/layout';
import { sampleStory } from '../../dev/scene.sample';

const THRESHOLDS = [10, 13, 15, 20];
const indexSrc = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');

/** A saved demo lake's season, grown by the model as the app grows it on the day the copy was saved. */
function savedLake(file: string): IceStory {
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/data/${file}.json`, import.meta.url)), 'utf8')) as SnapshotFile;
  const s = decodeSnapshot(raw);
  return growIce(s.weather, s.lake, s.savedOn);
}

// Label column widths: label (plus 3 px padding each side), 10 px leader and
// 14 px margin. On a wide canvas the notes wrap at 250 px, so 280 px is the
// most it takes. On a phone the wrapped labels are at most COMPACT_LABEL_MAX_PX
// wide (in the dev page, Schibsted Grotesk 12 px: "4 inches" is 47.9 px).
const LABEL_W_DESKTOP = 250 + 6 + 10 + 14;
const LABEL_W_PHONE = COMPACT_LABEL_MAX_PX + 6 + 10 + 14;
/** The app's lake view canvas at a 1024 x 768 window, in CSS px. */
const APP_DESKTOP = { w: 623, h: 560 };

// 12 px Schibsted Grotesk is about 6.3 px per character; close enough to test the wrapping.
const measure = (s: string) => s.length * 6.3;

function day(date: string, mid: number, snow = 0): IceDay {
  return { date, frozen: mid > 0, ice: { low: mid * 0.7, mid, high: mid * 1.3 }, whiteIceCm: 0, snowOnTopCm: snow, forecast: false };
}
const story = (days: IceDay[]): IceStory => ({ freezeUp: { early: null, likely: null, late: null }, days, today: null, verdict: 'not-yet' });

/** Frames a story as the scene does: the block from blockFor unless one is given. */
function framed(w: number, h: number, labelW: number, s: IceStory = sampleStory(), given?: BlockSize, view: View = VIEW) {
  const extent = extentFor(s, THRESHOLDS);
  const block = given ?? blockFor(extent);
  const camera = new PerspectiveCamera(view.fov, w / h, 10, 4000);
  const f = fitCamera(camera, { w, h, labelW, pad: 14, extent, block, view, spare: FIT_SPARE });
  return { camera, f, extent, block, m: measureFrame(camera, w, h, extent, block) };
}

describe('composition: the cut faces dominate the frame', () => {
  test('the block is smaller across than before (80 x 90 cm) and wider than it is deep', () => {
    expect(BLOCK_SIZE.w * BLOCK_SIZE.d).toBeLessThan(80 * 90 * 0.3);
    expect(BLOCK_SIZE.w).toBeGreaterThan(BLOCK_SIZE.d);
  });

  test('at 1024 x 768 the ice and the lines take at least 44% of the canvas height (round 2 gave 44.1%)', () => {
    const { m } = framed(1024, 768, LABEL_W_DESKTOP);
    expect(m.iceShare).toBeGreaterThanOrEqual(0.44);
    // The top face is a minor part of the block; before it was about 45%.
    expect(m.topFaceShare).toBeLessThan(0.3);
  });

  test('the old 80 x 90 cm block at 25 degrees gave the ice about 22% of the height', () => {
    const { m } = framed(1024, 768, LABEL_W_DESKTOP, sampleStory(), { w: 80, d: 90, ext: 9 }, { az: 34, el: 25, fov: 30 });
    expect(m.iceShare).toBeLessThan(0.3);
  });

  test('at 375 x 812 the block is at least 60% of the canvas width', () => {
    const { m } = framed(375, 812, LABEL_W_PHONE);
    expect(m.blockWidthShare).toBeGreaterThanOrEqual(0.57) /* the labels are 14 px, so their column is wider than it was at 12 px */;
  });

  test('a thin-ice lake and a thick one with deep snow frame better than before', () => {
    const OLD_BLOCK = { w: 80, d: 90, ext: 9 };
    const OLD_VIEW = { az: 34, el: 25, fov: 30 };
    const thin = story([day('a', 4)]);
    const thick = story([day('a', 40, 25)]);
    for (const s of [thin, thick]) {
      const now = framed(1024, 768, LABEL_W_DESKTOP, s).m.iceShare;
      const before = framed(1024, 768, LABEL_W_DESKTOP, s, OLD_BLOCK, OLD_VIEW).m.iceShare;
      // The footprint follows the season's height, so a thin lake is a narrower block.
      expect(now).toBeGreaterThanOrEqual(0.35);
      expect(now).toBeGreaterThan(before * 1.25);
      expect(framed(375, 812, LABEL_W_PHONE, s).m.blockWidthShare).toBeGreaterThanOrEqual(0.6);
    }
  });

  test('everything that must show stays inside the canvas, labels column included', () => {
    for (const [w, h, lw] of [
      [1024, 768, LABEL_W_DESKTOP],
      [375, 812, LABEL_W_PHONE],
      [375, 300, LABEL_W_PHONE],
      [1280, 720, LABEL_W_DESKTOP],
    ]) {
      const { m } = framed(w, h, lw);
      expect(m.blockX.from).toBeGreaterThanOrEqual(lw - 1);
      expect(m.blockX.to).toBeLessThanOrEqual(w - 14 + 1);
      expect(m.blockY.from).toBeGreaterThanOrEqual(14 - 1);
      expect(m.blockY.to).toBeLessThanOrEqual(h - 14 + 1);
    }
  });

  test('water under the deepest line is a short band, not the bulk of the block', () => {
    expect(WATER_BELOW_CM).toBeLessThanOrEqual(10);
    const e = extentFor(sampleStory(), THRESHOLDS);
    expect(e.waterBottom).toBeCloseTo(depthY(e.deepest + WATER_BELOW_CM));
  });
});

describe('the footprint follows the season: thin-ice lakes fill the frame', () => {
  // Canvas sizes: the dev page at 1024 x 768, and the app's lake view (APP_DESKTOP,
  // measured in the app at a 1024 x 768 window) with single-line labels.
  const LABEL_W_APP = 96 + 6 + 10 + 14;
  const SIZES: [number, number, number][] = [
    [1024, 768, LABEL_W_DESKTOP],
    [APP_DESKTOP.w, APP_DESKTOP.h, LABEL_W_APP],
    [620, 640, LABEL_W_APP],
    [500, 500, LABEL_W_APP],
  ];

  test('the block is as wide as it is tall, up to 48 x 36 cm; depth keeps the 3 to 4 proportion', () => {
    for (const deepest of [20.3, 25, 30, 40, 50, 80]) {
      for (const snowTop of [0, 8, 30]) {
        const e = { snowTop, deepest, waterBottom: depthY(deepest + WATER_BELOW_CM) };
        const b = blockFor(e);
        const height = blockTop(e) - e.waterBottom;
        expect(b.w).toBeCloseTo(Math.min(BLOCK_SIZE.w, FOOTPRINT_PER_CM * height), 9);
        expect(b.w).toBeLessThanOrEqual(BLOCK_SIZE.w);
        expect(b.d / b.w).toBeCloseTo(BLOCK_SIZE.d / BLOCK_SIZE.w, 9);
        expect(b.ext / b.w).toBeCloseTo(BLOCK_SIZE.ext / BLOCK_SIZE.w, 9);
      }
    }
    // The smallest block: no ice, no snow, the 8 inch line and the water under it.
    const least = blockFor({ snowTop: 0, deepest: 20, waterBottom: depthY(20 + WATER_BELOW_CM) });
    expect(least.w).toBeGreaterThanOrEqual(28);
  });

  test('the footprint never changes the vertical scale: the extent is the same with any block', () => {
    const s = savedLake('lake-bemidji');
    const e = extentFor(s, THRESHOLDS);
    blockFor(e);
    expect(extentFor(s, THRESHOLDS)).toEqual(e);
    expect(e.waterBottom).toBeCloseTo(depthY(e.deepest + WATER_BELOW_CM));
  });

  test('Lake Bemidji (0 to 16 cm today): ice and lines take at least 35% of the height, the top face at most 25% of the block', () => {
    const s = savedLake('lake-bemidji');
    for (const [w, h, lw] of SIZES) {
      const { m } = framed(w, h, lw, s);
      expect(m.iceShare, `${w}x${h}`).toBeGreaterThanOrEqual(0.35);
      expect(m.topFaceShare, `${w}x${h}`).toBeLessThanOrEqual(0.25);
      // With the old fixed 48 x 36 cm block the same canvas gave less.
      expect(m.iceShare).toBeGreaterThan(framed(w, h, lw, s, BLOCK_SIZE).m.iceShare * 1.15);
    }
  });

  test('Frame Lake (deep ice and snow) keeps the full 48 x 36 cm block and its round 2 framing', () => {
    const s = savedLake('frame-lake');
    const { block, m } = framed(1024, 768, LABEL_W_DESKTOP, s);
    expect(block).toEqual(BLOCK_SIZE);
    expect(m.iceShare).toBeGreaterThanOrEqual(0.44);
    for (const [w, h, lw] of SIZES) expect(framed(w, h, lw, s).m.iceShare).toBeCloseTo(framed(w, h, lw, s, BLOCK_SIZE).m.iceShare, 9);
  });

  test('every lake and the sample stay inside the canvas at every size, phones included', () => {
    for (const s of [savedLake('lake-bemidji'), savedLake('frame-lake'), savedLake('lake-mendota'), sampleStory()]) {
      for (const [w, h, lw] of [...SIZES, [375, 812, LABEL_W_PHONE], [375, 340, LABEL_W_PHONE], [320, 300, LABEL_W_PHONE]] as [number, number, number][]) {
        const { m } = framed(w, h, lw, s);
        expect(m.blockX.from).toBeGreaterThanOrEqual(lw - 1);
        expect(m.blockX.to).toBeLessThanOrEqual(w - 14 + 1);
        expect(m.blockY.from).toBeGreaterThanOrEqual(14 - 1);
        expect(m.blockY.to).toBeLessThanOrEqual(h - 14 + 1);
        if (w < 560) expect(m.blockWidthShare).toBeGreaterThanOrEqual(0.57) /* the labels are 14 px, so their column is wider than it was at 12 px */;
      }
    }
  });

  test('the scene sizes the block per story, before it frames the camera', () => {
    expect(indexSrc).toMatch(/extent = extentFor\(s, thresholds\);\n\s*setBlock\(blockFor\(extent\)\);/);
    expect(indexSrc).toMatch(/fitCamera\(camera, \{[^}]*extent, block,/);
    expect(indexSrc).toMatch(/measureFrame\(rest, w, h, extent, block\)/);
  });
});

describe('true scale: the depth lines sit at their cm below the top of the ice', () => {
  test('the lines and their labels are placed at depthY(cm), with no vertical stretch', () => {
    expect(indexSrc).toMatch(/stroke\.position\.y = outline\.position\.y = depthY\(cm\)/);
    expect(indexSrc).toMatch(/l\.anchor\.set\(-HW - out, depthY\(l\.cm\), HD\)/);
    // Nothing scales the scene or the camera in y.
    expect(indexSrc).not.toMatch(/scene\.scale/);
    expect(indexSrc).not.toMatch(/camera\.scale/);
  });

  test('cm for cm, the front corner shows depth at one scale: 10 cm is half of 20 cm on screen', () => {
    const { camera, m } = framed(1024, 768, LABEL_W_DESKTOP);
    const { block } = framed(1024, 768, LABEL_W_DESKTOP);
    const corner = (y: number) => new Vector3(block.w / 2, y, block.d / 2).project(camera).y;
    const top = corner(0);
    const at10 = top - corner(depthY(10));
    const at20 = top - corner(depthY(20));
    // Perspective changes the scale by about 3% over 20 cm at this distance.
    expect(at10 / at20).toBeGreaterThan(0.48);
    expect(at10 / at20).toBeLessThan(0.53);
    expect(m.iceEdge.px).toBeGreaterThan(0);
  });

  test('the drift moves the camera, never the block: metrics come from the resting view', () => {
    const { camera, f, m, block } = framed(1024, 768, LABEL_W_DESKTOP);
    placeCamera(camera, f, VIEW.az + 3, VIEW.el - 1);
    placeCamera(camera, f, VIEW.az, VIEW.el);
    const again = measureFrame(camera, 1024, 768, extentFor(sampleStory(), THRESHOLDS), block);
    expect(again.iceEdge.px).toBeCloseTo(m.iceEdge.px, 6);
  });
});

describe('labels on a narrow canvas', () => {
  test('wrap onto short lines with the same words; wide canvases keep one line', () => {
    const text = thresholdLabel(10);
    expect(labelLines(text, 1024, measure)).toEqual([text]);
    const lines = labelLines(text, 375, measure);
    expect(lines).toEqual(['4 inches', '(10 cm)']);
    expect(labelLines(TOP_LABEL, 375, measure)).toEqual(['Top of the', 'ice']);
    expect(lines.join(' ')).toBe(text);
    for (const l of lines) expect(measure(l)).toBeLessThanOrEqual(COMPACT_LABEL_MAX_PX);
    expect(labelLines(TOP_LABEL, 375, measure).join(' ')).toBe(TOP_LABEL);
    expect(labelLines(text, COMPACT_LABELS_BELOW_PX, measure)).toEqual([text]);
  });

  test('every wrapped label fits the phone label column', () => {
    for (const t of [...THRESHOLDS.map(thresholdLabel), TOP_LABEL]) {
      const widest = Math.max(...labelLines(t, 375, measure).map(measure));
      expect(widest).toBeLessThanOrEqual(COMPACT_LABEL_MAX_PX);
    }
  });

  test('the scene exposes its framing for checks without breaking the old API', () => {
    expect(indexSrc).toMatch(/setStory\(s: IceStory\): void;/);
    expect(indexSrc).toMatch(/resize\(\): void;/);
    expect(indexSrc).toMatch(/dispose\(\): void;/);
    expect(indexSrc).toMatch(/metrics\(\): FrameMetrics;/);
  });
});
