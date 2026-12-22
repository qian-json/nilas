// Each expected value below was worked out by hand from the rule in score.ts.
import { describe, expect, test } from 'vitest';
import {
  daysBetween,
  scoreIceOn,
  scoreOpen,
  scoreThickness,
  scoreVerdict,
  summarize,
} from '../../scripts/live-check/score';

const WINDOW = { early: '2026-12-10', likely: '2026-12-13', late: '2026-12-20' };

describe('daysBetween', () => {
  test('counts calendar days across a month end', () => {
    expect(daysBetween('2026-11-25', '2026-12-03')).toBe(8);
    expect(daysBetween('2026-12-03', '2026-11-25')).toBe(-8);
  });
});

describe('scoreIceOn', () => {
  test('inside the window is a hit; 15 Dec is 2 days after the likely 13 Dec', () => {
    expect(scoreIceOn('2026-12-15', WINDOW)).toEqual({
      check: 'ice-on',
      outcome: 'hit',
      observed: '2026-12-15',
      ...WINDOW,
      daysOutside: 0,
      daysFromLikely: 2,
      lateEdgeOpen: false,
    });
  });

  test('both edges count as inside', () => {
    expect(scoreIceOn('2026-12-10', WINDOW).outcome).toBe('hit');
    expect(scoreIceOn('2026-12-20', WINDOW).outcome).toBe('hit');
  });

  test('froze 2 days before the early date: cautious miss (the model is late)', () => {
    const s = scoreIceOn('2026-12-08', WINDOW);
    expect(s).toMatchObject({ outcome: 'miss', direction: 'cautious', daysOutside: 2, daysFromLikely: -5 });
  });

  test('froze 3 days after the late date: dangerous miss (the model is early)', () => {
    const s = scoreIceOn('2026-12-23', WINDOW);
    expect(s).toMatchObject({ outcome: 'miss', direction: 'dangerous', daysOutside: 3, daysFromLikely: 10 });
  });

  test('the model never froze the lake: cautious miss with no day count', () => {
    const s = scoreIceOn('2026-12-16', { early: null, likely: null, late: null });
    expect(s).toMatchObject({ outcome: 'miss', direction: 'cautious', daysOutside: null, daysFromLikely: null, lateEdgeOpen: true });
  });

  test('no late date yet: any day on or after the early date is a hit', () => {
    const s = scoreIceOn('2026-12-25', { early: '2026-12-10', likely: null, late: null });
    expect(s).toMatchObject({ outcome: 'hit', daysOutside: 0, lateEdgeOpen: true, daysFromLikely: null });
    expect(scoreIceOn('2026-12-09', { early: '2026-12-10', likely: null, late: null })).toMatchObject({
      outcome: 'miss',
      direction: 'cautious',
      daysOutside: 1,
    });
  });

  test('days outside count across a month end: 25 Nov against an early 3 Dec is 8 days', () => {
    expect(scoreIceOn('2026-11-25', { early: '2026-12-03', likely: '2026-12-06', late: '2026-12-12' }).daysOutside).toBe(8);
  });
});

describe('scoreOpen', () => {
  test('no ice in any estimate: hit', () => {
    expect(scoreOpen('2026-12-17', { low: 0, mid: 0, high: 0 })).toEqual({
      check: 'open',
      outcome: 'hit',
      observed: '2026-12-17',
      band: { low: 0, mid: 0, high: 0 },
      estimatesWithIce: 0,
    });
  });

  test('0.4 cm in the high estimate only: dangerous miss, 1 estimate with ice', () => {
    expect(scoreOpen('2026-12-17', { low: 0, mid: 0, high: 0.4 })).toMatchObject({
      outcome: 'miss',
      direction: 'dangerous',
      estimatesWithIce: 1,
    });
  });

  test('ice in all three estimates: dangerous miss, 3 estimates with ice', () => {
    expect(scoreOpen('2026-12-17', { low: 1.2, mid: 2.5, high: 4 })).toMatchObject({ outcome: 'miss', estimatesWithIce: 3 });
  });
});

describe('scoreThickness', () => {
  const band = { low: 8, mid: 11, high: 15 };

  test('12 cm in an 8 to 15 cm band: in, 4 cm above the low edge', () => {
    expect(scoreThickness('2026-12-12', 12, band)).toEqual({
      check: 'thickness',
      outcome: 'hit',
      observed: '2026-12-12',
      measuredCm: 12,
      band,
      place: 'in',
      measuredMinusLowCm: 4,
      vsLow: 'above',
    });
  });

  test('edges are inside: 8 cm is at the low edge, 15 cm is 7 cm above it', () => {
    expect(scoreThickness('2026-12-12', 8, band)).toMatchObject({ place: 'in', outcome: 'hit', measuredMinusLowCm: 0, vsLow: 'at' });
    expect(scoreThickness('2026-12-12', 15, band)).toMatchObject({ place: 'in', outcome: 'hit', measuredMinusLowCm: 7 });
  });

  test('5 cm under a low edge of 8 cm: dangerous miss, 3 cm below', () => {
    expect(scoreThickness('2026-12-12', 5, band)).toMatchObject({
      place: 'below-low',
      outcome: 'miss',
      direction: 'dangerous',
      measuredMinusLowCm: -3,
      vsLow: 'below',
    });
  });

  test('20 cm over a high edge of 15 cm: cautious miss, 12 cm above the low edge', () => {
    expect(scoreThickness('2026-12-12', 20, band)).toMatchObject({
      place: 'above-high',
      outcome: 'miss',
      direction: 'cautious',
      measuredMinusLowCm: 12,
      vsLow: 'above',
    });
  });

  test('0 cm (open water at the hole) against no ice: in; against a 0.3 cm low edge: dangerous', () => {
    expect(scoreThickness('2026-12-12', 0, { low: 0, mid: 0, high: 0 })).toMatchObject({ place: 'in', vsLow: 'at' });
    expect(scoreThickness('2026-12-12', 0, { low: 0.3, mid: 1, high: 2 })).toMatchObject({
      place: 'below-low',
      direction: 'dangerous',
      measuredMinusLowCm: -0.3,
    });
  });

  test('17 cm against a 13.7 cm low edge is 3.3 cm above it, to one decimal', () => {
    expect(scoreThickness('2026-12-12', 17, { low: 13.7, mid: 20.1, high: 26.4 }).measuredMinusLowCm).toBe(3.3);
  });
});

describe('scoreVerdict (walking threshold 10 cm)', () => {
  const v = (verdict: Parameters<typeof scoreVerdict>[1], m: number | 'open') => scoreVerdict('2026-12-12', verdict, m, 10);

  test('maybe for 7 cm of ice is dangerous; the measurement supports not yet', () => {
    expect(v('maybe-drill', 7)).toEqual({
      check: 'verdict',
      observed: '2026-12-12',
      verdict: 'maybe-drill',
      expected: 'not-yet',
      outcome: 'dangerous',
    });
  });

  test('maybe at 10 cm and at 12 cm matches', () => {
    expect(v('maybe-drill', 10).outcome).toBe('match');
    expect(v('maybe-drill', 12).outcome).toBe('match');
  });

  test('not yet or open water for 12 cm is cautious', () => {
    expect(v('not-yet', 12)).toMatchObject({ expected: 'maybe-drill', outcome: 'cautious' });
    expect(v('open-water', 12)).toMatchObject({ expected: 'maybe-drill', outcome: 'cautious' });
  });

  test('not yet for 9.9 cm matches; open water for 7 cm is the same advice', () => {
    expect(v('not-yet', 9.9).outcome).toBe('match');
    expect(v('open-water', 7)).toMatchObject({ expected: 'not-yet', outcome: 'same-advice' });
  });

  test('an open lake or 0 cm supports open water', () => {
    expect(v('open-water', 'open')).toMatchObject({ expected: 'open-water', outcome: 'match' });
    expect(v('not-yet', 'open')).toMatchObject({ expected: 'open-water', outcome: 'same-advice' });
    expect(v('not-yet', 0)).toMatchObject({ expected: 'open-water', outcome: 'same-advice' });
    expect(v('maybe-drill', 'open').outcome).toBe('dangerous');
    expect(v('maybe-drill', 0).outcome).toBe('dangerous');
  });
});

describe('summarize', () => {
  test('counts every hit and miss by check and direction', () => {
    const band = { low: 8, mid: 11, high: 15 };
    const s = summarize(
      [
        scoreIceOn('2026-12-15', WINDOW), // hit
        scoreIceOn('2026-12-08', WINDOW), // cautious miss
        scoreIceOn('2026-12-23', WINDOW), // dangerous miss
        scoreOpen('2026-12-17', { low: 0, mid: 0, high: 0 }), // hit
        scoreOpen('2026-12-17', { low: 0, mid: 0, high: 0.4 }), // dangerous miss
        scoreThickness('2026-12-12', 12, band), // in
        scoreThickness('2026-12-12', 5, band), // below low, dangerous
        scoreThickness('2026-12-12', 20, band), // above high, cautious
        scoreThickness('2026-12-12', 21, band), // above high, cautious
      ],
      [
        scoreVerdict('2026-12-12', 'maybe-drill', 12, 10), // match
        scoreVerdict('2026-12-12', 'maybe-drill', 5, 10), // dangerous
        scoreVerdict('2026-12-12', 'not-yet', 20, 10), // cautious
        scoreVerdict('2026-12-17', 'not-yet', 'open', 10), // same advice
      ],
    );
    expect(s).toEqual({
      iceOn: { scored: 3, hit: 1, miss: 2, dangerous: 1, cautious: 1 },
      open: { scored: 2, hit: 1, miss: 1, dangerous: 1, cautious: 0 },
      thickness: { scored: 4, hit: 1, miss: 3, dangerous: 1, cautious: 2, inBand: 1, belowLow: 1, aboveHigh: 2 },
      verdict: { scored: 4, match: 1, 'same-advice': 1, cautious: 1, dangerous: 1 },
    });
  });
});
