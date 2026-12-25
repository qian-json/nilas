// The break in the thin ice and the light of the winter: both follow the scroll and the saved days.
import { describe, expect, test } from 'vitest';
import { BEATS, BREAK_S, breakClock, brokenAt, crackAt, lowSunAt, noonSun, RESTS, type ReplayDay } from '../../src/app/ice/camera';

const day = (date: string): ReplayDay => ({ date, tMean: -10, snowOnTopCm: 0, ice: { low: 0, mid: 0, high: 0 } });

describe('the thin ice breaks', () => {
  test('the ice is whole before the number meets it and gone when the winter starts', () => {
    expect([RESTS[2], RESTS[3], RESTS[4]].map(brokenAt)).toEqual([0, 1, 0]);
  });
  test('the crack only grows, and it is still at the end', () => {
    let last = 0;
    for (let s = 0; s <= BREAK_S; s += 0.05) { expect(crackAt(s)).toBeGreaterThanOrEqual(last); last = crackAt(s); }
    expect(crackAt(0)).toBe(0);
    expect(crackAt(5)).toBeCloseTo(1);
  });
  test('it starts with the number, and from the winter the ice is broken already', () => {
    expect(breakClock(3, BEATS.fall[0], 0.1)).toBe(0);
    expect(breakClock(0, RESTS[3], 0.1)).toBeCloseTo(0.1);
    expect(breakClock(0, RESTS[3] + 0.01, 0.1)).toBe(BREAK_S);
    expect(breakClock(BREAK_S, RESTS[3], 0.1)).toBe(BREAK_S);
  });
});

test('the sun over Frame Lake is 4 degrees high on 21 December, and the light only gets lower on the way there', () => {
  expect((Math.asin(noonSun('2026-12-21', 62.45)) * 180) / Math.PI).toBeCloseTo(4.1, 1);
  const days = ['2026-11-02', '2026-11-20', '2026-12-10', '2026-12-21'].map((d) => day(d));
  const low = [0, 1, 2, 3].map((i) => lowSunAt(BEATS.days[0] + (i / 3) * (1 - BEATS.days[0]), days, 62.45));
  expect(low[0]).toBeLessThan(0.05);
  expect([...low].sort((a, b) => a - b)).toEqual(low);
  expect(low[3]).toBeGreaterThan(0.95);
});
