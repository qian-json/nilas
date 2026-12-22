import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import { blockFor, blockTop, DEPTH_SHARE, fitCamera, measureFrame, VIEW, WIDTH_SHARE } from '../../src/app/scene/frame';
import { depthY, extentFor, labelPx, WATER_BELOW_CM } from '../../src/app/scene/layout';
import { sampleStory } from '../../dev/scene.sample';

const MINIMUM = THRESHOLDS_CM.walk;
const indexSrc = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');

/** A saved demo lake's season, grown by the model as the app grows it on the day the copy was saved. */
function savedLake(file: string): IceStory {
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/data/${file}.json`, import.meta.url)), 'utf8')) as SnapshotFile;
  const s = decodeSnapshot(raw);
  return growIce(s.weather, s.lake, s.savedOn);
}
const day = (date: string, mid: number, snow = 0): IceDay => ({ date, frozen: mid > 0, ice: { low: mid * 0.7, mid, high: mid * 1.3 }, whiteIceCm: 0, snowOnTopCm: snow, forecast: false });
const story = (days: IceDay[]): IceStory => ({ freezeUp: { early: null, likely: null, late: null }, days, today: null, verdict: 'not-yet' });

const PAD = 20;
/** The label column as index.ts makes it: 16 px, the widest label ("DNR minimum", under 7 px a letter at 14 px bold) and a 12 px leader. */
const labelCol = (w: number) => 16 + Math.ceil(11 * 0.5 * labelPx(w) * 1.15) + 6 + 12;

/** The block's canvas in the app: phone, large phone, tablet, a 1024 px and a 1440 px window. */
const SIZES: [number, number][] = [[375, 300], [390, 300], [768, 300], [583, 336], [882, 444], [320, 300]];
const SEASONS: [string, IceStory][] = [
  ['lake-bemidji', savedLake('lake-bemidji')],
  ['frame-lake', savedLake('frame-lake')],
  ['sample', sampleStory()],
  ['thin', story([day('a', 4)])],
  ['deep, with deep snow', story([day('a', 60, 25)])],
];

/** Frames a story as the scene does. */
function framed(w: number, h: number, s: IceStory) {
  const extent = extentFor(s, [MINIMUM]);
  const labelW = labelCol(w);
  const block = blockFor(extent, (w - labelW - PAD) / (h - 2 * PAD));
  const camera = new PerspectiveCamera(VIEW.fov, w / h, 10, 4000);
  fitCamera(camera, { w, h, labelW, pad: PAD, extent, block, view: VIEW });
  return { camera, extent, block, labelW, m: measureFrame(camera, w, h, extent, block) };
}

describe('the block fills its area', () => {
  for (const [name, s] of SEASONS) {
    for (const [w, h] of SIZES) {
      test(`${name} at ${w} x ${h}: inside the canvas, clear of the labels, and as large as fits`, () => {
        const { m, labelW } = framed(w, h, s);
        expect(m.blockX.from).toBeGreaterThanOrEqual(labelW - 1);
        expect(m.blockX.to).toBeLessThanOrEqual(w - PAD + 1);
        expect(m.blockY.from).toBeGreaterThanOrEqual(PAD - 1);
        expect(m.blockY.to).toBeLessThanOrEqual(h - PAD + 1);
        // It touches the room it has on one axis and takes most of the other.
        const across = m.blockX.px / (w - labelW - PAD);
        const down = m.blockY.px / (h - 2 * PAD);
        expect(Math.max(across, down)).toBeGreaterThan(0.93);
        expect(down).toBeGreaterThan(w < 375 ? 0.7 : 0.75);
        // The cut faces are the picture; the top face is a minor part.
        expect(m.topFaceShare).toBeLessThan(0.3);
      });
    }
  }

  test('the width follows the room, between the two limits; the vertical scale does not', () => {
    const e = extentFor(savedLake('frame-lake'), [MINIMUM]);
    const height = blockTop(e) - e.waterBottom;
    expect(blockFor(e, 0.5).w).toBeCloseTo(WIDTH_SHARE.min * height);
    expect(blockFor(e, 4).w).toBeCloseTo(WIDTH_SHARE.max * height);
    expect(blockFor(e, 1.5).w).toBeGreaterThan(blockFor(e, 1.1).w);
    for (const a of [0.5, 1, 2, 9]) expect(blockFor(e, a).d).toBeCloseTo(DEPTH_SHARE * height);
  });

  test('water under the deepest estimate is a short band, not the bulk of the block', () => {
    expect(WATER_BELOW_CM).toBeLessThanOrEqual(10);
    const e = extentFor(sampleStory(), [MINIMUM]);
    expect(e.waterBottom).toBeCloseTo(depthY(e.deepest + WATER_BELOW_CM));
  });

  test('the scene sizes the block for the canvas before it frames the camera', () => {
    expect(indexSrc).toMatch(/setBlock\(blockFor\(extent, [^\n]*\n\s*framing = fitCamera\(/);
    expect(indexSrc).toMatch(/measureFrame\(camera, w, h, extent, block\)/);
  });
});

describe('true scale: the red line and the estimate sit at their cm below the top of the ice', () => {
  test('the line and the labels are placed at depthY(cm), with no vertical stretch', () => {
    expect(indexSrc).toMatch(/stroke\.position\.y = outline\.position\.y = depthY\(minimum\)/);
    expect(indexSrc).toMatch(/l\.anchor\.set\(-HW - out, depthY\(l\.cm\), HD\)/);
    expect(indexSrc).not.toMatch(/scene\.scale|camera\.scale/);
  });

  test('cm for cm, the front corner shows depth at one scale: 10 cm is half of 20 cm on screen', () => {
    const { camera, block } = framed(882, 444, sampleStory());
    const corner = (y: number) => new Vector3(block.w / 2, y, block.d / 2).project(camera).y;
    const share = (corner(0) - corner(depthY(10))) / (corner(0) - corner(depthY(20)));
    // Perspective changes the scale by a few percent over 20 cm at this distance.
    expect(share).toBeGreaterThan(0.48);
    expect(share).toBeLessThan(0.54);
  });
});

describe('one line on the block', () => {
  test('the 4 inch minimum, and no other threshold', () => {
    expect(indexSrc).toMatch(/const minimum = THRESHOLDS_CM\.walk;/);
    expect(indexSrc.match(/THRESHOLDS_CM\.\w+/g)).toEqual(['THRESHOLDS_CM.walk']);
    expect(MINIMUM).toBe(10);
  });
});
