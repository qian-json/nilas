import { describe, expect, test } from 'vitest';
import { validBand, withBands } from '../../src/core/ice/learned/apply';
import type { IceDay, IceStory } from '../../src/core/types';

function day(date: string, low: number, mid: number, high: number): IceDay {
  return { date, frozen: high > 0, ice: { low, mid, high }, whiteIceCm: 2, whiteIceLowCm: 1, snowOnTopCm: 3, forecast: false };
}

function story(): IceStory {
  const days = [day('2020-11-01', 0, 0, 0), day('2020-11-02', 0, 1, 3), day('2020-11-03', 2, 4, 6)];
  return { freezeUp: { early: '2020-11-02', likely: '2020-11-02', late: '2020-11-03' }, days, today: days[2]!, verdict: 'not-yet' };
}

describe('withBands', () => {
  test('replaces the band of days with physics ice and keeps everything else', () => {
    const s = story();
    const out = withBands(s, () => ({ low: 1, mid: 5, high: 9 }));
    expect(out.days[0]).toBe(s.days[0]); // no physics ice: no ice is created
    expect(out.days[1]!.ice).toEqual({ low: 1, mid: 5, high: 9 });
    expect(out.days[2]).toMatchObject({ ice: { low: 1, mid: 5, high: 9 }, whiteIceCm: 2, whiteIceLowCm: 1, snowOnTopCm: 3 });
    expect(out.today).toBe(out.days[2]);
    expect(out.verdict).toBe('not-yet');
    expect(s.days[2]!.ice).toEqual({ low: 2, mid: 4, high: 6 }); // input unchanged
  });

  test('a missing or broken band keeps the physics band', () => {
    const s = story();
    const bands = [null, { low: 5, mid: 4, high: 9 }, { low: -1, mid: 4, high: 9 }, { low: 0, mid: Number.NaN, high: 9 }];
    for (const b of bands) {
      const out = withBands(s, () => b);
      expect(out).toBe(s);
    }
    expect(validBand({ low: 0, mid: 0, high: 0 })).toBe(true);
    expect(validBand(undefined)).toBe(false);
  });

  test('only the days given a band change', () => {
    const s = story();
    const out = withBands(s, (d) => (d.date === '2020-11-02' ? { low: 0, mid: 2, high: 4 } : null));
    expect(out.days[1]!.ice).toEqual({ low: 0, mid: 2, high: 4 });
    expect(out.days[2]).toBe(s.days[2]);
    expect(out.today).toBe(out.days[2]);
  });

  test('a story with no today keeps none', () => {
    const s = { ...story(), today: null };
    expect(withBands(s, () => ({ low: 1, mid: 2, high: 3 })).today).toBeNull();
  });
});
