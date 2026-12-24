// The move from one picture to the next: when the page takes over from the hand, and how it gets there.
import { describe, expect, test } from 'vitest';
import { nextRest, RESTS } from '../../src/app/ice/camera';
import { pull, wheelSense } from '../../src/app/ui/settle';

/** A swipe on a trackpad: the finger speeds up and slows, then momentum fades for most of a second. */
const swipe = (peak: number) => [2, 8, peak * 0.6, peak, peak * 0.95, ...Array.from({ length: 50 }, (_, i) => peak * 0.9 ** (i + 1))].map((d) => Math.max(1, Math.round(d)));

describe('what the hand does', () => {
  test('a swipe drives the page first, and the page takes over as soon as it fades', () => {
    const sense = wheelSense();
    const seen = swipe(60).map((d, i) => sense(i * 16, d).push);
    expect(seen.slice(0, 5)).toEqual(['drive', 'drive', 'drive', 'drive', 'drive']);
    // Within four events of the top speed: under 70 ms, and long before the momentum ends.
    expect(seen.indexOf('fade')).toBeLessThanOrEqual(8);
  });

  test('the momentum of one swipe is one scroll, and a second swipe during it is another', () => {
    const sense = wheelSense();
    const first = swipe(60).slice(0, 30);
    const ids = first.map((d, i) => sense(i * 16, d).scroll);
    const taken = ids[8];
    expect(ids.slice(8).every((n) => n === taken)).toBe(true);
    const again = swipe(60).slice(2, 6).map((d, i) => sense((30 + i) * 16, d).scroll);
    expect(again.at(-1)).toBeGreaterThan(taken!);
    expect(sense(36 * 16, -5).scroll).toBeGreaterThan(again.at(-1)!);
  });

  test('one click of a mouse wheel is enough, and a finger at rest is not', () => {
    const sense = wheelSense();
    expect(sense(0, 100).push).toBe('click');
    expect(sense(400, -120).push).toBe('click');
    expect([1, 1, 1, 0.5, 0.5, 0.5].map((d, i) => sense(1000 + i * 16, d).push)).not.toContain('fade');
  });
});

describe('the way to the next picture', () => {
  test('it arrives, never swings past, and is most of the way there in under a second', () => {
    for (const v0 of [0, 1.5, 0.0046 * 990]) {
      let [off, v, t, at90] = [-990, v0, 0, 0];
      while (Math.abs(off) > 0.5 && t < 5000) {
        [off, v] = pull(off, v, 16);
        t += 16;
        expect(off).toBeLessThanOrEqual(1e-6);
        if (!at90 && off > -99) at90 = t;
      }
      expect(at90).toBeLessThan(950);
      expect(t).toBeLessThan(2600);
    }
  });

  test('it keeps the speed of the hand: the first step is no slower than the last scroll', () => {
    const [off] = pull(-600, 2, 16);
    expect(600 + off).toBeGreaterThan(0.9 * 2 * 16);
  });

  test('each scroll goes one picture on or back, and the winter scrolls freely', () => {
    const [top, ask, cut, winter] = RESTS;
    expect([top, ask, cut].map((r) => nextRest(r, 1))).toEqual([ask, cut, winter]);
    expect([ask, cut, winter].map((r) => nextRest(r, -1))).toEqual([top, ask, cut]);
    expect(nextRest(winter, 1)).toBeNull();
    expect(nextRest(top, -1)).toBeNull();
    expect(nextRest((winter + 1) / 2, -1)).toBeNull();
    expect(nextRest(1.4, 1)).toBeNull();
  });
});
