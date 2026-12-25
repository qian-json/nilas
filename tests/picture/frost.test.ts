// The ice that grows while a lake loads (src/app/ice/frost.ts).
import { describe, expect, test } from 'vitest';
import { createFrost } from '../../src/app/ice/frost';

/** The same numbers each time. */
function numbers(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

describe('frost', () => {
  test.each([[560, 300], [390, 280], [320, 240]])('covers a panel of %i by %i px in a few seconds and stays in it', (w, h) => {
    const f = createFrost(w, h, numbers(7));
    let [ms, half] = [0, 0];
    let [lowest, most] = [0, 0];
    while (f.covered() < 1 && ms < 12_000) {
      const pieces = f.grow(16, 1);
      for (const p of pieces) expect(p.x1 >= 0 && p.x1 < w && p.y1 >= 0 && p.y1 < h).toBe(true);
      expect(f.covered()).toBeGreaterThanOrEqual(lowest);
      lowest = f.covered();
      most = Math.max(most, pieces.length);
      ms += 16;
      if (!half && lowest >= 0.5) half = ms;
    }
    expect(f.covered()).toBe(1);
    expect(half).toBeGreaterThan(250);
    expect(ms).toBeLessThan(8000);
    expect(most).toBeLessThan(1500);
  });
});
