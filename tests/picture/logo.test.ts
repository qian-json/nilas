// The logo: the first two letters end above the 4 inch line and the last three pass it, at any depth.
import { describe, expect, test } from 'vitest';
import { lineAt, placeLetters } from '../../src/app/ice/letters';
import { LINE, LOGO_WIDE, logoLoops, logoSvg, MARK, markSvg, STEPS } from '../../src/logo';

describe('the logo', () => {
  test('N and I end above the line; L, A and S pass it, each deeper than the one before', () => {
    expect(STEPS.map((s) => s > LINE)).toEqual([false, false, true, true, true]);
    expect([...STEPS].sort((a, b) => a - b)).toEqual([...STEPS]);
  });

  test('every letter hangs from the top of the ice and stays inside the logo', () => {
    for (const deep of [160, 230, 500]) {
      const loops = logoLoops(deep);
      expect(loops).toHaveLength(6); // five letters and the hole in the A
      for (const l of loops) for (const [x, y] of l) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(LOGO_WIDE);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(deep);
      }
      expect(Math.max(...loops.flat().map(([, y]) => y))).toBe(deep);
      // The shader has room for this many edges.
      expect(loops.flat().length).toBeLessThanOrEqual(64);
    }
  });

  test('the mark has one leg on each side of the line', () => {
    const [a, b] = MARK.line;
    const ends = MARK.loop.map(([, y]) => y).filter((y) => y > 60);
    expect(Math.min(...ends)).toBeLessThan(a);
    expect(Math.max(...ends)).toBeGreaterThan(b);
    expect(markSvg({ ground: 'red', ice: 'white', line: 'blue' })).toMatch(/^<svg xmlns/);
    expect(logoSvg()).toContain('aria-hidden="true"');
  });

  test('the letters leave room for the words under them in every window', () => {
    for (const [w, h] of [[360, 640], [390, 844], [820, 1180], [1024, 768], [1366, 700], [1440, 900], [1920, 1080], [2560, 1300]] as const) {
      const p = placeLetters(w, h);
      const end = p.y + p.deep * p.scale;
      expect(p.x + LOGO_WIDE * p.scale, `${w}x${h}`).toBeLessThanOrEqual(w);
      expect(end / h, `${w}x${h}`).toBeLessThan(w >= 1024 ? 0.82 : 0.55);
      expect(lineAt(p)).toBeLessThan(end);
    }
  });
});
