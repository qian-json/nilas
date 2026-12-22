// Early ice and decaying ice: the two measured ways the first model said "maybe" over ice under 10 cm.
// Cases and sources: notes/safety-cases.md, cases 3 and 4.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { NEW_ICE_DAYS, THAW_WINDOW_DAYS, reviewStory, seasonReason, verdictOnDay } from '../../src/core/safety';
import type { Band, DayWeather, IceDay, IceStory, Lake } from '../../src/core/types';

const WALK = THRESHOLDS_CM.walk;

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function row(date: string, low: number, opts: Partial<IceDay> = {}): IceDay {
  const ice: Band = low <= 0 ? { low: 0, mid: 0, high: 0 } : { low, mid: low + 3, high: low + 6 };
  return { date, frozen: ice.high > 0, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: false, ...opts };
}

/** Rows from `from`, one per day, with these low ends. */
function rows(from: string, lows: number[]): IceDay[] {
  return lows.map((low, i) => row(addDays(from, i), low));
}

function storyOf(days: IceDay[], firstFreeze: string | null = null): IceStory {
  return {
    freezeUp: { early: firstFreeze, likely: firstFreeze, late: firstFreeze },
    days,
    today: days[days.length - 1] ?? null,
    verdict: 'maybe-drill',
  };
}

function wx(date: string, tMean: number, tMax = tMean + 3): DayWeather {
  return { date, tMean, tMin: tMean - 3, tMax, snowfallCm: 0, snowDepthCm: 0, source: 'archive' };
}

function season(start: string, temps: number[]): DayWeather[] {
  return temps.map((t, i) => ({ ...wx(addDays(start, i), t), tMin: t - 4, tMax: t + 4, snowDepthCm: null }));
}

const north = { depthClass: 'small' as const, areaKm2: 1, center: { lat: 46.5, lon: -94.5 } };
const south = { depthClass: 'small' as const, areaKm2: 1, center: { lat: -45.0, lon: 170.5 } };

// Open water for 10 days, then hard frost: the low end passes 10 cm a few days after it forms.
const fastFreeze = [...Array(10).fill(3), ...Array(40).fill(-20)] as number[];
// Thick ice by early spring, then thaw days of +3 °C.
const springThaw = [...Array(5).fill(3), ...Array(80).fill(-12), ...Array(20).fill(3)] as number[];
// Ice that melts out in a warm spell and freezes again.
const meltAndRefreeze = [...Array(5).fill(3), ...Array(15).fill(-15), ...Array(25).fill(8), ...Array(25).fill(-20)] as number[];

describe(`early ice: ${NEW_ICE_DAYS} days or fewer since the low end froze gives not yet`, () => {
  test('the window is 7 days and the thaw window is 7 days (my call, notes/safety-cases.md)', () => {
    expect(NEW_ICE_DAYS).toBe(7);
    expect(THAW_WINDOW_DAYS).toBe(7);
  });

  test('ice of 11 cm or more holds back from the day after it forms to the 7th day, then gives maybe', () => {
    const days = [row('2026-12-01', 0), ...rows('2026-12-02', [11, 12, 13, 14, 15, 16, 17, 18, 19, 20])];
    // 2 Dec is the day the low end forms. Day k after it:
    for (let k = 1; k <= 7; k++) {
      const today = addDays('2026-12-02', k);
      const s = reviewStory(storyOf(days), today);
      expect(s.verdict, today).toBe('not-yet');
      expect(s.heldBack?.reason, today).toBe('new-ice');
      expect(s.heldBack?.lowCm, today).toBeGreaterThanOrEqual(WALK);
    }
    const s8 = reviewStory(storyOf(days), addDays('2026-12-02', 8));
    expect(s8.verdict).toBe('maybe-drill');
    expect(s8.heldBack).toBeNull();
  });

  test('the freeze date comes from the days, not from the first ice-on of the season', () => {
    // The season's first ice-on was in November; the ice melted out on 10 December and formed again on 11 December.
    const days = [
      ...rows('2026-11-20', [5, 9, 12, 15, 18, 20]),
      row('2026-12-10', 0),
      ...rows('2026-12-11', [11, 13, 15, 17]),
    ];
    const s = reviewStory(storyOf(days, '2026-11-20'), '2026-12-14');
    expect(s.freezeUp.late).toBe('2026-11-20');
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('new-ice');
  });

  test('a story whose first row already has ice counts from that row', () => {
    const s = reviewStory(storyOf(rows('2027-01-05', [20, 21, 22, 23])), '2027-01-08');
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('new-ice');
  });

  test('growIce: every day within 7 days of the low end forming gives not yet, the 8th day gives maybe', () => {
    const w = season('2026-11-01', fastFreeze);
    const full = growIce(w, north, w[w.length - 1]!.date);
    const formed = full.days.findIndex((d) => d.ice.low > 0);
    expect(formed).toBeGreaterThan(0);
    // The low end passes 10 cm inside the window, so the rule is what holds it back.
    expect(full.days[formed + 3]!.ice.low).toBeGreaterThanOrEqual(WALK);
    for (let k = 0; k <= 7; k++) {
      const s = growIce(w, north, full.days[formed + k]!.date);
      expect(s.verdict, full.days[formed + k]!.date).toBe('not-yet');
    }
    expect(growIce(w, north, full.days[formed + 8]!.date).verdict).toBe('maybe-drill');
  });

  test('growIce: ice that melts out and forms again counts from the second freeze', () => {
    const w = season('2026-11-01', meltAndRefreeze);
    const full = growIce(w, north, w[w.length - 1]!.date);
    const firstOn = full.freezeUp.late!;
    let refrozen = -1;
    for (let i = 1; i < full.days.length; i++) if (full.days[i - 1]!.ice.low <= 0 && full.days[i]!.ice.low > 0) refrozen = i;
    expect(full.days[refrozen]!.date > addDays(firstOn, 30)).toBe(true);
    expect(full.days[refrozen + 4]!.ice.low).toBeGreaterThanOrEqual(WALK);
    let heldByRule = 0;
    for (let k = 0; k <= 7; k++) {
      const s = growIce(w, north, full.days[refrozen + k]!.date);
      expect(s.verdict).toBe('not-yet');
      // Where the low end is over 10 cm at the start of the day, the early-ice rule is what holds it back.
      if (Math.min(full.days[refrozen + k - 1]!.ice.low, full.days[refrozen + k]!.ice.low) >= WALK) {
        expect(s.heldBack?.reason).toBe('new-ice');
        heldByRule++;
      }
    }
    expect(heldByRule).toBeGreaterThanOrEqual(3);
    expect(growIce(w, north, full.days[refrozen + 8]!.date).verdict).toBe('maybe-drill');
  });
});

describe('decaying ice: ice below its season peak with a thaw in the last 7 days gives not yet', () => {
  // Ice formed on 1 January, peaked at 40 cm on 20 February.
  const build = (tail: number[]) => {
    const up = Array.from({ length: 51 }, (_, i) => Math.min(40, 1 + i));
    return [row('2026-12-31', 0), ...rows('2027-01-01', [...up, ...tail])];
  };

  test('the low end falling over the last 3 days gives not yet, reason decaying-ice', () => {
    const days = build([40, 40, 38, 35, 31]);
    const today = days[days.length - 1]!.date;
    const s = reviewStory(storyOf(days), today);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('decaying-ice');
    expect(s.heldBack?.lowCm).toBe(31);
  });

  test('ice that fell 8 or more days ago and has not thawed since gives maybe', () => {
    const days = build([38, 35, 31, 31, 31, 31, 31, 31, 31, 31]);
    const today = days[days.length - 1]!.date;
    expect(reviewStory(storyOf(days), today).verdict).toBe('maybe-drill');
  });

  test('a day above 0 °C in the weather counts as a thaw even when the band did not fall that day', () => {
    const days = build([38, 35, 31, 31, 31, 31, 31, 31, 31, 31]);
    const today = days[days.length - 1]!.date;
    const weather = days.map((d) => wx(d.date, -6));
    weather[weather.length - 3] = wx(weather[weather.length - 3]!.date, 0.5);
    const s = reviewStory(storyOf(days), today, weather);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('decaying-ice');
    // The same day 7 days back is outside the window.
    const old = days.map((d) => wx(d.date, -6));
    old[old.length - 1 - THAW_WINDOW_DAYS] = wx(old[old.length - 1 - THAW_WINDOW_DAYS]!.date, 2);
    expect(reviewStory(storyOf(days), today, old).verdict).toBe('maybe-drill');
  });

  test('a thaw day while the ice is at its peak gives maybe', () => {
    const days = build([40, 40, 40]);
    const today = days[days.length - 1]!.date;
    const weather = days.map((d) => wx(d.date, -6));
    weather[weather.length - 2] = wx(weather[weather.length - 2]!.date, 1);
    expect(reviewStory(storyOf(days), today, weather).verdict).toBe('maybe-drill');
  });

  test('ice that grows during today, after a thaw day that did not thin it, gives maybe', () => {
    // The peak the start of today is compared with comes from the days before today.
    // Today's end (from the forecast) is not a peak the ice has thinned from.
    const days = build([40, 40, 41]);
    const today = days[days.length - 1]!.date;
    const weather = days.map((d) => wx(d.date, -6));
    weather[weather.length - 3] = wx(weather[weather.length - 3]!.date, 1);
    const s = reviewStory(storyOf(days), today, weather);
    expect(s.verdict).toBe('maybe-drill');
    expect(s.heldBack).toBeNull();
    expect(seasonReason(days, days.length - 1, today, weather)).toBeNull();
  });

  test('ice that thins during today after a thaw day gives not yet, reason decaying-ice', () => {
    const days = build([40, 40, 39]);
    const today = days[days.length - 1]!.date;
    const weather = days.map((d) => wx(d.date, -6));
    weather[weather.length - 3] = wx(weather[weather.length - 3]!.date, 1);
    const s = reviewStory(storyOf(days), today, weather);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack).toEqual({ reason: 'decaying-ice', lowCm: 39 });
  });

  test('growIce: the first day the low end falls in a spring thaw gives not yet, and so does every day after', () => {
    const w = season('2027-01-01', springThaw);
    const full = growIce(w, north, w[w.length - 1]!.date);
    const peakAt = full.days.findIndex((d, i) => i > 0 && d.ice.low < full.days[i - 1]!.ice.low);
    expect(peakAt).toBeGreaterThan(80);
    for (let i = peakAt; i < full.days.length; i++) {
      const s = growIce(w, north, full.days[i]!.date);
      expect(s.verdict, full.days[i]!.date).not.toBe('maybe-drill');
    }
    const first = growIce(w, north, full.days[peakAt]!.date);
    expect(full.days[peakAt]!.ice.low).toBeGreaterThanOrEqual(WALK + 10);
    expect(first.heldBack?.reason).toBe('decaying-ice');
  });
});

describe('southern hemisphere: the same weather six months later gives the same answers', () => {
  const shift = (w: DayWeather[], days: number) => w.map((d) => ({ ...d, date: addDays(d.date, days) }));
  const answers = (w: DayWeather[], lake: Pick<Lake, 'depthClass' | 'areaKm2' | 'center'>) => {
    const full = growIce(w, lake, w[w.length - 1]!.date);
    return full.days.map((d) => {
      const s = verdictOnDay(full, d.date, w);
      return `${s.verdict}:${s.heldBack?.reason ?? ''}`;
    });
  };

  test('early ice in May in the south gives the same answers as early ice in November in the north', () => {
    const n = season('2026-11-01', fastFreeze);
    const s = shift(n, 181); // 1 May 2027
    expect(s[0]!.date).toBe('2027-05-01');
    const a = answers(n, north);
    expect(answers(s, south)).toEqual(a);
    expect(a.filter((x) => x === 'not-yet:new-ice').length).toBeGreaterThan(0);
  });

  test('a spring thaw in October in the south gives the same answers as one in April in the north', () => {
    const n = season('2027-01-01', springThaw);
    const s = shift(n, 181); // 1 July 2027
    expect(s[s.length - 1]!.date.slice(5, 7)).toBe('10');
    const a = answers(n, north);
    expect(answers(s, south)).toEqual(a);
    expect(a.filter((x) => x === 'not-yet:decaying-ice').length).toBeGreaterThan(0);
  });
});

describe('the four baseline readings where the first model said maybe over ice under 10 cm', () => {
  const dir = new URL('./fixtures/', import.meta.url);
  const fixtures = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { lake: Lake; date: string; measuredCm: number; weather: DayWeather[] });

  test('all four fixtures are present', () => {
    expect(fixtures.map((f) => `${f.lake.name} ${f.date}`).sort()).toEqual([
      'Kevojärvi 2015-05-10',
      'Kevojärvi 2017-05-31',
      'Kyyvesi 2023-12-09',
      'Ounasjärvi 2015-11-30',
    ]);
  });

  test.each([
    ['Kyyvesi', '2023-12-09', 'new-ice'],
    // Decaying ice, and the air stayed above 0 °C all of 9 May: the thaw sentence comes first
    // (src/core/safety/review.ts). The test below checks the decaying-ice rule on its own.
    ['Kevojärvi', '2015-05-10', 'thaw'],
    ['Kevojärvi', '2017-05-31', 'white-ice'],
  ])('%s %s gives not yet (%s)', (name, date, reason) => {
    const f = fixtures.find((x) => x.lake.name === name && x.date === date)!;
    expect(f.measuredCm).toBeLessThan(WALK);
    const s = growIce(f.weather, f.lake, f.date);
    // The first rule said maybe on this day.
    expect(s.today!.ice.low).toBeGreaterThanOrEqual(WALK);
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe(reason);
  });

  test('Kevojärvi 2015-05-10: the decaying-ice rule on its own also holds it back', () => {
    const f = fixtures.find((x) => x.lake.name === 'Kevojärvi' && x.date === '2015-05-10')!;
    const s = growIce(f.weather, f.lake, f.date);
    const i = s.days.findIndex((d) => d.date === f.date);
    expect(seasonReason(s.days, i, f.date, f.weather)).toBe('decaying-ice');
  });

  // The low end froze on 20 November, 10 days before; the ice had not thinned. Neither rule
  // here applies, and a 10-day window would catch it (notes/safety-cases.md, case 3).
  test.todo('Ounasjärvi 2015-11-30 (0 cm measured) gives not yet');
});
