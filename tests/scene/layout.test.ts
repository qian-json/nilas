import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import {
  easeInOutCubic,
  frameFor,
  growthLayers,
  sampleAt,
  sampleDay,
  spansFor,
  startDayIndex,
  thresholdLabel,
  tweenSeconds,
} from '../../src/app/scene/layout';

function day(date: string, mid: number, white = 0, snow = 0, forecast = false): IceDay {
  return {
    date,
    frozen: mid > 0,
    ice: { low: mid * 0.7, mid, high: mid * 1.3 },
    whiteIceCm: white,
    snowOnTopCm: snow,
    forecast,
  };
}

function story(days: IceDay[], today: string | null = null): IceStory {
  return {
    freezeUp: { early: null, likely: null, late: null },
    days,
    today: days.find((d) => d.date === today) ?? null,
    verdict: 'not-yet',
  };
}

const grow = story([
  day('2025-12-01', 0),
  day('2025-12-02', 2),
  day('2025-12-03', 4),
  day('2025-12-04', 7, 1, 3),
  day('2025-12-05', 9, 2, 5, true),
]);

describe('growth layers', () => {
  test('one layer per night that grows, stacked without gaps', () => {
    const clear = growthLayers(grow).filter((l) => l.kind === 'clear');
    expect(clear.map((l) => [l.from, l.to])).toEqual([
      [0, 2],
      [2, 4],
      [4, 6],
      [6, 7],
    ]);
    const white = growthLayers(grow).filter((l) => l.kind === 'white');
    expect(white.map((l) => [l.from, l.to, l.forecast])).toEqual([
      [0, 1, false],
      [1, 2, true],
    ]);
  });

  test('a thaw adds nothing, and regrowth only adds what is new', () => {
    const s = story([day('a', 5), day('b', 3), day('c', 4), day('d', 6)]);
    const clear = growthLayers(s);
    expect(clear.map((l) => [l.day, l.from, l.to])).toEqual([
      [0, 0, 5],
      [3, 5, 6],
    ]);
  });
});

describe('sampling', () => {
  test('open water is all zero', () => {
    expect(sampleDay(day('x', 0))).toEqual({ clear: 0, white: 0, snow: 0, low: 0, high: 0 });
    expect(sampleDay(undefined).clear).toBe(0);
  });

  test('white ice never exceeds the total', () => {
    const s = sampleDay(day('x', 3, 5));
    expect(s.white).toBe(3);
    expect(s.clear).toBe(0);
  });

  test('fractional days interpolate and ends clamp', () => {
    expect(sampleAt(grow, 1.5).clear).toBeCloseTo(3);
    expect(sampleAt(grow, -4).clear).toBe(0);
    expect(sampleAt(grow, 99).clear).toBeCloseTo(7);
    expect(sampleAt(story([]), 3).clear).toBe(0);
  });
});

describe('spans', () => {
  test('fill the ice from the top down with no gaps', () => {
    const layers = growthLayers(grow);
    for (const t of [0, 1, 2.3, 3, 3.6, 4]) {
      const s = sampleAt(grow, t);
      const spans = spansFor(layers, s).sort((a, b) => b.top - a.top);
      const total = s.clear + s.white;
      if (total === 0) {
        expect(spans).toEqual([]);
        continue;
      }
      expect(spans[0].top).toBeCloseTo(0);
      expect(spans[spans.length - 1].bottom).toBeCloseTo(-total);
      for (let i = 1; i < spans.length; i++) expect(spans[i].top).toBeCloseTo(spans[i - 1].bottom);
      for (const sp of spans) expect(sp.top).toBeGreaterThan(sp.bottom);
    }
  });

  test('white ice sits above clear ice', () => {
    const spans = spansFor(growthLayers(grow), sampleAt(grow, 3));
    const lowestWhite = Math.min(...spans.filter((s) => s.kind === 'white').map((s) => s.bottom));
    const highestClear = Math.max(...spans.filter((s) => s.kind === 'clear').map((s) => s.top));
    expect(lowestWhite).toBeCloseTo(-1);
    expect(highestClear).toBeCloseTo(-1);
  });

  test('visible layers of each kind come first, so instance slots stay a prefix', () => {
    const layers = growthLayers(grow);
    const spans = spansFor(layers, sampleAt(grow, 2));
    const clearIdx = layers.map((l, i) => (l.kind === 'clear' ? i : -1)).filter((i) => i >= 0);
    const shown = spans.filter((s) => s.kind === 'clear').map((s) => s.layer);
    expect(shown).toEqual(clearIdx.slice(0, shown.length));
  });
});

describe('frame and labels', () => {
  test('the view holds the deepest guess, every reference line and the snow', () => {
    const f = frameFor(grow, [10, 13, 15, 20]);
    expect(f.bottom).toBeLessThan(-20);
    expect(f.top).toBeGreaterThan(5);
    const deep = frameFor(story([day('a', 40)]), [10, 20]);
    expect(deep.bottom).toBeLessThan(-40 * 1.3);
  });

  test('labels give whole inches and cm', () => {
    expect(thresholdLabel('walk', 10)).toBe('walk  4 in · 10 cm');
    expect(thresholdLabel('group', 13)).toContain('5 in');
    expect(thresholdLabel('snowmobile', 15)).toContain('6 in');
    expect(thresholdLabel('car', 20)).toContain('8 in · 20 cm');
  });

  test('opens on today, else the last observed day', () => {
    expect(startDayIndex(story(grow.days, '2025-12-03'))).toBe(2);
    expect(startDayIndex(grow)).toBe(3);
    expect(startDayIndex(story([]))).toBe(0);
  });
});

describe('motion', () => {
  test('easing starts at 0, ends at 1 and clamps', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(2)).toBe(1);
  });

  test('longer jumps take longer, within limits', () => {
    expect(tweenSeconds(3, 3)).toBe(0);
    expect(tweenSeconds(0, 1)).toBeLessThan(tweenSeconds(0, 30));
    expect(tweenSeconds(0, 1000)).toBeLessThanOrEqual(1.8);
  });
});
