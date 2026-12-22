import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { blockFor, FIT_SPARE, fitCamera, VIEW } from '../../src/app/scene/frame';
import {
  COMPACT_LABEL_MAX_PX,
  COMPACT_LABELS_BELOW_PX,
  depthLabelShown,
  depthLinesShown,
  depthY,
  dodgeLabels,
  type IceSample,
} from '../../src/app/scene/layout';

const THRESHOLDS = [10, 13, 15, 20];
const indexSrc = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');
const sample = (low: number, mid: number, high: number): IceSample => ({ clear: mid, white: 0, snow: 0, low, high });

describe('depth lines on open water', () => {
  test('hidden when the estimate has no ice at all', () => {
    expect(depthLinesShown(sample(0, 0, 0))).toBe(false);
  });
  test('shown when only the high estimate has ice (Lake Bemidji, 22 Dec: 0 / 0 / 15.7 cm)', () => {
    expect(depthLinesShown(sample(0, 0, 15.7))).toBe(true);
  });
  test('shown when there is ice to the low estimate', () => {
    expect(depthLinesShown(sample(8, 12, 16))).toBe(true);
  });
  test('wrapped labels are set at 1.2 and dodged by their text height', () => {
    expect(indexSrc).toMatch(/LABEL_PX \* \(mainLines\.length > 1 \? 1\.2 : 1\.35\)/);
    expect(indexSrc).toMatch(/l\.hPx - 2 \* LABEL_PAD_PX/);
  });
  test('the renderer hides the lines and their labels from depthLinesShown', () => {
    expect(indexSrc).toMatch(/depthLinesShown\(s\)/);
    expect(indexSrc).toMatch(/stroke\.visible = l\.outline\.visible = linesShown/);
  });
});

describe('depth labels on a phone', () => {
  test('wide canvases label every line', () => {
    for (const cm of THRESHOLDS) expect(depthLabelShown(cm, 1024)).toBe(true);
    for (const cm of THRESHOLDS) expect(depthLabelShown(cm, COMPACT_LABELS_BELOW_PX)).toBe(true);
  });
  test('narrow canvases label the 4 and 8 inch lines only', () => {
    expect(THRESHOLDS.filter((cm) => depthLabelShown(cm, 375))).toEqual([10, 20]);
  });

  // Each label must sit on its own line: the overlap-avoidance may move a
  // label only a few px. Two-line labels at 12 px set at 1.2 are about 29 px of text
  // (index.ts dodges by the text height; the 3 px padding round it may overlap).
  const LABEL_H = Math.ceil(2 * 12 * 1.2);
  const LABEL_W_PHONE = COMPACT_LABEL_MAX_PX + 6 + 10 + 14;
  for (const [w, h, deepest, snowTop] of [
    [375, 340, 20.3, 0],
    [375, 340, 46, 10],
    [375, 812, 46, 10],
    [320, 300, 30, 5],
  ] as const) {
    test(`${w}x${h}, deepest ${deepest} cm: each shown label stays within 4 px of its line`, () => {
      const camera = new PerspectiveCamera();
      const extent = { snowTop, deepest, waterBottom: depthY(deepest + 8) };
      const block = blockFor(extent);
      fitCamera(camera, { w, h, labelW: LABEL_W_PHONE, pad: 14, extent, block, view: VIEW, spare: FIT_SPARE });
      const shown = [0, ...THRESHOLDS.filter((cm) => depthLabelShown(cm, w))];
      const ys = shown.map((cm) => {
        const v = new Vector3(-block.w / 2 - block.ext, depthY(cm), block.d / 2).project(camera);
        return ((1 - v.y) / 2) * h;
      });
      const placed = dodgeLabels(ys, LABEL_H, 4, h - 4);
      ys.forEach((y, i) => expect(Math.abs(placed[i] - y)).toBeLessThanOrEqual(4));
    });
  }
});
