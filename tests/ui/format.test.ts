import { describe, expect, test } from 'vitest';
import { addDays, dayLabel, defaultDayIndex, freezeText, rangeText, todayISO, zoomForArea } from '../../src/app/ui/format';
import { SAMPLE_STORY, SAMPLE_TODAY } from '../../src/app/ui/sample';
import type { IceDay, IceStory } from '../../src/core/types';

describe('rangeText', () => {
  test('widens outward in both units', () => {
    expect(rangeText({ low: 8.2, mid: 10, high: 12.9 })).toEqual({ inches: '3–6 in', cm: '8–13 cm' });
  });
  test('no ice below half a centimetre', () => {
    expect(rangeText({ low: 0, mid: 0, high: 0.2 })).toBeNull();
    expect(rangeText({ low: 0, mid: 0, high: Number.NaN })).toBeNull();
  });
  test('thin ice never reads as zero inches at the top', () => {
    expect(rangeText({ low: 0, mid: 1, high: 1.5 })).toEqual({ inches: '0–1 in', cm: '0–2 cm' });
  });
  test('equal ends collapse', () => {
    expect(rangeText({ low: 10, mid: 10, high: 10 })?.cm).toBe('10 cm');
  });
});

test('dayLabel ignores the viewer time zone', () => {
  expect(dayLabel('2026-01-03')).toBe('Jan 3');
  expect(dayLabel('nonsense')).toBe('nonsense');
});

test('dates', () => {
  expect(addDays('2025-12-30', 3)).toBe('2026-01-02');
  expect(addDays('2026-03-10', -1)).toBe('2026-03-09');
  expect(todayISO(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});

test('zoom shrinks as lakes grow and stays in bounds', () => {
  expect(zoomForArea(0.01)).toBe(16);
  expect(zoomForArea(40)).toBeGreaterThan(zoomForArea(1100));
  expect(zoomForArea(1e9)).toBe(7);
  expect(zoomForArea(0)).toBe(14);
});

describe('story helpers', () => {
  const day = (date: string, forecast: boolean): IceDay => ({
    date, frozen: false, ice: { low: 0, mid: 0, high: 0 }, whiteIceCm: 0, snowOnTopCm: 0, forecast,
  });
  const base: IceStory = {
    freezeUp: { early: null, likely: null, late: null },
    days: [day('2026-01-01', false), day('2026-01-02', false), day('2026-01-03', true)],
    today: null,
    verdict: 'open-water',
  };

  test('defaultDayIndex prefers today, then the last observed day', () => {
    expect(defaultDayIndex({ ...base, today: base.days[0] })).toBe(0);
    expect(defaultDayIndex(base)).toBe(1);
    expect(defaultDayIndex({ ...base, days: [] })).toBe(-1);
    expect(defaultDayIndex(SAMPLE_STORY)).toBe(SAMPLE_STORY.days.findIndex((d) => d.date === SAMPLE_TODAY));
  });

  test('freezeText', () => {
    expect(freezeText(base, '2026-01-02')).toBe('Not frozen yet');
    const s = { ...base, freezeUp: { early: null, likely: '2025-12-08', late: null } };
    expect(freezeText(s, '2026-01-02')).toBe('Froze ~Dec 8');
    expect(freezeText(s, '2025-12-01')).toBe('Freezes ~Dec 8');
  });
});
