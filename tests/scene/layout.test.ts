import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { THRESHOLDS_CM } from '../../src/core/ice';
import {
  depthY,
  dodgeLabels,
  easeOutCubic,
  extentFor,
  growMs,
  growthAt,
  growthLayers,
  growthSeconds,
  growthStartIndex,
  iceBottomY,
  sampleAt,
  sampleDay,
  spansFor,
  startDayIndex,
  minimumLabel,
  edgeLabels,
  highInches,
  LAYER_LABELS,
  labelPx,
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

describe('scale: everything is measured down from the top of the ice', () => {
  test('a line sits at its depth below the top surface', () => {
    expect(depthY(10)).toBe(-10);
    expect(depthY(0)).toBe(-0);
  });

  test('the middle of a 3 to 7 inch estimate lies past the 4 inch line', () => {
    // 3 to 7 in is about 7.6 to 17.8 cm. The solid ice ends at the low estimate (range.test.ts).
    const d: IceDay = { date: 'x', frozen: true, ice: { low: 7.6, mid: 12.7, high: 17.8 }, whiteIceCm: 3, snowOnTopCm: 6, forecast: false };
    const s = sampleDay(d);
    expect(iceBottomY(s)).toBeCloseTo(-12.7);
    expect(iceBottomY(s)).toBeLessThan(depthY(THRESHOLDS_CM.walk));
  });

  test('ice spans run from the top surface down to the underside, at the same scale as the lines', () => {
    const s = sampleAt(grow, 3);
    const spans = spansFor(growthLayers(grow), s).sort((a, b) => b.top - a.top);
    expect(spans[0].top).toBeCloseTo(0);
    expect(spans[spans.length - 1].bottom).toBeCloseTo(iceBottomY(s));
    expect(iceBottomY(s)).toBeCloseTo(-7);
  });

  test('snow is separate and sits above the ice', () => {
    const s = sampleDay(day('x', 7, 1, 3));
    expect(s.snow).toBe(3);
    expect(s.clear + s.white).toBe(7);
  });
});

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

  test('a thaw trims the rings, and the ice that grows back belongs to the nights it grew on', () => {
    const s = story([day('a', 5), day('b', 3), day('c', 4), day('d', 6)]);
    expect(growthLayers(s).map((l) => [l.day, l.from, l.to, l.showFrom, l.showUntil])).toEqual([
      [0, 0, 5, 0, 2],
      [0, 0, 3, 2, Infinity],
      [2, 3, 4, 2, Infinity],
      [3, 4, 6, 3, Infinity],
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

describe('extent', () => {
  test('the block holds the snow, the deepest guess, every reference line and water below', () => {
    const e = extentFor(grow, [10, 13, 15, 20]);
    expect(e.snowTop).toBe(5);
    expect(e.deepest).toBe(20);
    expect(e.waterBottom).toBeLessThan(-20);
    const deep = extentFor(story([day('a', 40)]), [10, 20]);
    expect(deep.deepest).toBeCloseTo(52);
    expect(deep.waterBottom).toBeLessThan(-52);
  });
});

describe('labels', () => {
  test('the red line says who set the minimum, then the depth in inches and cm', () => {
    expect(minimumLabel(THRESHOLDS_CM.walk)).toEqual(['DNR minimum', '4 in (10 cm)']);
  });

  test('low and high name their figures, rounded outward, and never cross the 4 inch line', () => {
    expect(edgeLabels(0, 16.6)).toEqual({ low: 'Low 0 in', high: 'High 7 in' });
    expect(edgeLabels(26, 45.5)).toEqual({ low: 'Low 10 in', high: 'High 18 in' });
    // 9.9 cm is under the line and 10 cm is on it.
    expect(edgeLabels(9.9, 12).low).toBe('Low 3 in');
    expect(edgeLabels(10, 12).low).toBe('Low 4 in');
  });

  test('a high end under the 10 cm minimum never reads as 4 inches', () => {
    // Frame Lake, 13 November: 9 cm is above the red line in the block.
    expect(highInches(9)).toBe('3.6');
    for (let cm = 7.7; cm < THRESHOLDS_CM.walk; cm += 0.05) expect(Number(highInches(cm)), String(cm)).toBeLessThan(4);
    expect(highInches(THRESHOLDS_CM.walk)).toBe('4');
    expect(highInches(7.6)).toBe('3');
    expect(highInches(17)).toBe('7');
  });

  test('the layers and the level the depths start from have names', () => {
    expect(LAYER_LABELS).toEqual({ snow: 'Snow', zero: '0 in', white: 'White ice' });
  });

  test('labels are never under 14 px', () => {
    for (const w of [320, 375, 583, 882, 1440]) expect(labelPx(w)).toBeGreaterThanOrEqual(14);
  });

  test('labels of different heights keep half of each between their centres', () => {
    const ys = dodgeLabels([100, 101, 102], [20, 40, 20]);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(30);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(30);
  });

  test('dodging keeps order, removes overlaps and moves labels that do not collide', () => {
    expect(dodgeLabels([10, 50, 90], 16)).toEqual([10, 50, 90]);
    const ys = dodgeLabels([100, 104, 106, 200], 16);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(16);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(16);
    expect(ys[3]).toBe(200);
  });

  test('dodging keeps labels inside the bounds and works in any input order', () => {
    const ys = dodgeLabels([295, 290, 5], 20, 0, 300);
    expect(Math.max(...ys)).toBeLessThanOrEqual(290);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
    expect(ys[1]).toBeLessThan(ys[0]);
    expect(ys[0] - ys[1]).toBeGreaterThanOrEqual(20);
  });
});

describe('the growth replay', () => {
  test('starts on the open-water night before freeze-up and opens on today', () => {
    expect(growthStartIndex(grow)).toBe(0);
    expect(growthStartIndex(story([day('a', 0), day('b', 0), day('c', 1)]))).toBe(1);
    expect(growthStartIndex(story([day('a', 3)]))).toBe(0);
    expect(growthStartIndex(story([day('a', 0)]))).toBe(0);
    expect(startDayIndex(story(grow.days, '2025-12-03'))).toBe(2);
    expect(startDayIndex(grow)).toBe(3);
    expect(startDayIndex(story([]))).toBe(0);
  });

  test('lasts about 3 seconds for a full season, never longer', () => {
    expect(growMs(0)).toBe(0);
    expect(growMs(40)).toBe(3000);
    expect(growMs(400)).toBe(3000);
    expect(growMs(3)).toBeGreaterThanOrEqual(1200);
    expect(growthSeconds(grow)).toBeCloseTo(growMs(3) / 1000);
    expect(growthSeconds(story([day('a', 4)]))).toBe(0);
  });

  test('steps night by night and stops exactly on the target', () => {
    const from = 2;
    const to = 32;
    const ms = growMs(to - from);
    expect(growthAt(0, from, to, ms)).toBe(from);
    expect(growthAt(ms, from, to, ms)).toBe(to);
    expect(growthAt(ms * 5, from, to, ms)).toBe(to);
    let prev = from;
    for (let t = 0; t <= ms; t += 7) {
      const x = growthAt(t, from, to, ms);
      expect(x).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(x).toBeLessThanOrEqual(to);
      prev = x;
    }
    // Halfway through the time, about halfway through the nights.
    expect(growthAt(ms / 2, from, to, ms)).toBeGreaterThan(from + 13);
    expect(growthAt(ms / 2, from, to, ms)).toBeLessThan(from + 17);
  });

  test('each night settles, then holds until the next one', () => {
    const ms = 3000;
    const slot = ms / 4; // 4 nights, 750 ms each
    expect(growthAt(slot * 0.5, 0, 4, ms)).toBeCloseTo(1); // settled after 180 ms, holding
    expect(growthAt(slot * 1.1, 0, 4, ms)).toBeGreaterThan(1);
    expect(growthAt(slot * 1.1, 0, 4, ms)).toBeLessThan(2);
  });
});

describe('motion', () => {
  test('easing starts at 0, ends at 1 and clamps', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5);
    expect(easeOutCubic(2)).toBe(1);
    expect(easeOutCubic(-1)).toBe(0);
  });

  test('scrub tweens are short and longer jumps take a little longer', () => {
    expect(tweenSeconds(3, 3)).toBe(0);
    expect(tweenSeconds(0, 1)).toBeLessThan(tweenSeconds(0, 20));
    expect(tweenSeconds(0, 1000)).toBeLessThanOrEqual(0.4);
  });
});
