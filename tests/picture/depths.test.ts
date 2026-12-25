// The numbers behind the cut through the ice: the ice of a day, the names of the depths, the growth.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import {
  clampDay, dodgeLabels, easeOutCubic, edgeLabels, growMs, growthAt, growthStartIndex, highInches, iceTotal, LAYER_LABELS,
  minimumLabel, RANGE_KEY, RANGE_LABEL, rangeLabelDepth, sampleAt, sampleDay, startDayIndex, tweenSeconds,
} from '../../src/app/ice/depths';
import { labelShifts } from '../../src/app/ui/flatCut';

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

  test('in the flat cut, labels that would touch move apart and labels with room stay on their lines', () => {
    expect(labelShifts([0, 0.4, 0.9], [1, 2, 1], 300)).toEqual([0, 0, 0]);
    const by = labelShifts([0.38, 0.4, 0.42], [1, 2, 1], 300);
    expect(by[0]).toBeLessThanOrEqual(0);
    expect(by[2]).toBeGreaterThan(0);
  });
});

describe('the words on the range', () => {
  const at = (low: number, high: number, need = 3) => rangeLabelDepth(high > low ? { top: -low, bottom: -high } : null, THRESHOLDS_CM.walk, need);

  test('they say that the ice can end there, and claim nothing about its strength', () => {
    expect(RANGE_LABEL).toBe('The ice can end here');
    expect(RANGE_KEY).toMatch(/can end anywhere in the striped part\.$/);
    expect(RANGE_KEY).not.toMatch(/safe|solid/i);
  });

  test('they sit in the middle of the range, off the red line', () => {
    expect(at(26, 46)).toBeCloseTo(36);
    // The red line at 10 cm crosses 0 to 17 cm: the words go in the wider part, above it.
    expect(at(0, 17)).toBeCloseTo(5);
    expect(at(0, 30)).toBeCloseTo(20);
  });

  test('a range too thin for the words, or no range, has none', () => {
    expect(at(26, 28)).toBeNull();
    expect(at(0, 0)).toBeNull();
  });
});

describe('the growth', () => {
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

/** The saved copies of the example lakes (src/data), grown by the model as the app does. */
function savedLake(file: string): IceStory {
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/data/${file}.json`, import.meta.url)), 'utf8')) as SnapshotFile;
  const s = decodeSnapshot(raw);
  return growIce(s.weather, s.lake, s.savedOn);
}

describe('the growth on the saved example lakes', () => {
  test('Lake Bemidji, where only the high estimate has ice, still grows from freeze-up', () => {
    const s = savedLake('lake-bemidji');
    const today = startDayIndex(s);
    // The middle estimate has no ice up to today; the high estimate does.
    expect(s.days.slice(0, today + 1).every((d) => iceTotal(sampleDay(d)) === 0)).toBe(true);
    expect(sampleDay(s.days[today]).high).toBeGreaterThan(10);
    const from = growthStartIndex(s);
    expect(from).toBeLessThan(today);
    expect(sampleDay(s.days[from]).high).toBe(0);
    expect(sampleDay(s.days[from + 1]).high).toBeGreaterThan(0);
  });

  test('a story with no ice has nothing to grow, so the picture is still', () => {
    const s = savedLake('lake-mendota');
    expect(growthStartIndex(s)).toBeGreaterThanOrEqual(startDayIndex(s));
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

describe('the day of a setDay call', () => {
  const st = story([day('a', 0), day('b', 2), day('c', 4)]);

  test('steps land on a day, clamped to the story', () => {
    expect(clampDay(st, 1.4)).toBe(1);
    expect(clampDay(st, 1.6)).toBe(2);
    expect(clampDay(st, -3)).toBe(0);
    expect(clampDay(st, 99)).toBe(2);
    expect(clampDay(st, Number.NaN)).toBe(0);
    expect(clampDay(story([]), 4)).toBe(0);
  });

  test('dragging may land between days, clamped to the story', () => {
    expect(clampDay(st, 1.4, true)).toBeCloseTo(1.4);
    expect(clampDay(st, 99, true)).toBe(2);
    expect(clampDay(st, -1, true)).toBe(0);
  });
});
