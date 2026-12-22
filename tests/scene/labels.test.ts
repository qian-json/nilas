import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { blockFor, fitCamera, VIEW } from '../../src/app/scene/frame';
import { depthLinesShown, depthY, dodgeLabels, labelPx, RANGE_KEY, type IceSample } from '../../src/app/scene/layout';
import { labelShifts } from '../../src/app/ui/flatCut';

const indexSrc = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');
const sample = (low: number, mid: number, high: number): IceSample => ({ clear: mid, white: 0, snow: 0, low, high });

describe('the red line on open water', () => {
  test('hidden when the estimate has no ice at all', () => {
    expect(depthLinesShown(sample(0, 0, 0))).toBe(false);
  });
  test('shown when only the high estimate has ice (Lake Bemidji, 22 Dec: 0 / 0 / 15.7 cm)', () => {
    expect(depthLinesShown(sample(0, 0, 15.7))).toBe(true);
  });
  test('shown when there is ice to the low estimate', () => {
    expect(depthLinesShown(sample(8, 12, 16))).toBe(true);
  });
});

describe('the three labels never touch and never leave the canvas', () => {
  const PAD = 20;
  for (const [w, h] of [[375, 300], [320, 300], [768, 300], [583, 336], [882, 444]]) {
    for (const deepest of [12, 28, 50, 90]) {
      test(`${w} x ${h}, a season ${deepest} cm deep, every low and high on it`, () => {
        const labelW = 130;
        const extent = { snowTop: 6, deepest, waterBottom: depthY(deepest + 7) };
        const block = blockFor(extent, (w - labelW - PAD) / (h - 2 * PAD));
        const camera = new PerspectiveCamera();
        fitCamera(camera, { w, h, labelW, pad: PAD, extent, block, view: VIEW });
        const y = (cm: number) => ((1 - new Vector3(-block.w / 2, depthY(cm), block.d / 2).project(camera).y) / 2) * h;
        const line = Math.round(labelPx(w) * 1.25);
        const heights = [line + 3, 2 * line + 3, line + 3]; // low, the minimum (two lines), high
        for (let low = 0; low <= deepest; low += 2) {
          for (let high = low + 1; high <= deepest; high += 3) {
            const at = [y(low), y(10), y(high)];
            const ys = dodgeLabels(at, heights, 4, h - 4);
            const boxes = ys.map((c, i) => [c - heights[i] / 2, c + heights[i] / 2]).sort((a, b) => a[0] - b[0]);
            expect(boxes[0][0]).toBeGreaterThanOrEqual(4 - 1e-6);
            expect(boxes[2][1]).toBeLessThanOrEqual(h - 4 + 1e-6);
            for (let i = 1; i < 3; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1] - 1e-6);
          }
        }
      });
    }
  }

  for (const [w, h] of [[375, 220], [320, 220], [768, 300], [583, 336], [882, 444]]) {
    test(`${w} x ${h}, with the snow, the 0 mark and the white ice named too`, () => {
      const line = Math.round(labelPx(w) * 1.25);
      const heights = [line, line, line, 2 * line, line, line]; // snow, 0, white ice, the minimum, low, high
      // Every label wants the same place: the worst case.
      const ys = dodgeLabels(heights.map((_, i) => h / 3 + i * 0.1), heights, 4, h - 4);
      const boxes = ys.map((c, i) => [c - heights[i] / 2, c + heights[i] / 2]);
      expect(boxes[0][0]).toBeGreaterThanOrEqual(4 - 1e-6);
      expect(boxes[5][1]).toBeLessThanOrEqual(h - 4 + 1e-6);
      for (let i = 1; i < 6; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1] - 1e-6);
    });
  }

  test('the scene dodges by the height of each label and gives them one right edge', () => {
    expect(indexSrc).toMatch(/on\.map\(\(l\) => l\.hPx - LABEL_PAD_PX\)/);
    expect(indexSrc).toMatch(/const right = Math\.min\(\.\.\.anchors\.map\(\(a\) => a\.x\)\) - LEADER_PX/);
  });
});

describe('the flat cut, for browsers without WebGL', () => {
  test('labels that would touch move apart; labels with room stay on their lines', () => {
    expect(labelShifts([0, 0.4, 0.9], [1, 2, 1], 300)).toEqual([0, 0, 0]);
    const by = labelShifts([0.38, 0.4, 0.42], [1, 2, 1], 300);
    expect(by[0]).toBeLessThanOrEqual(0);
    expect(by[2]).toBeGreaterThan(0);
  });
});

test('the key says what the part between the two labels is', () => {
  expect(RANGE_KEY).toMatch(/from Low to High\.$/);
  expect(RANGE_KEY).not.toMatch(/safe|solid/i);
});
