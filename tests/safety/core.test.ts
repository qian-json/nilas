// Safety core: the review that runs after the ice model and can only make the answer more cautious.
import { describe, expect, test } from 'vitest';
import { growIce, THRESHOLDS_CM, verdictFor } from '../../src/core/ice';
import { clearEquivalentCm, moreCautious, reviewStory, verdictOnDay, VERDICT_RANK } from '../../src/core/safety';
import type { Band, DayWeather, IceDay, IceStory, Verdict } from '../../src/core/types';

const WALK = THRESHOLDS_CM.walk;

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function day(date: string, low: number, opts: Partial<IceDay> = {}): IceDay {
  const ice: Band = { low, mid: low + 3, high: low + 6 };
  return { date, frozen: ice.high > 0, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: false, ...opts };
}

/**
 * A story of these days. With `history` (the default) two rows go 40 and 39 days
 * before the first: open water, then 1 cm of ice. The ice then formed weeks
 * before today, so the early-ice rule (tests/safety/season.test.ts) stays out of these tests.
 */
function story(given: IceDay[], today: string, history = true): IceStory {
  const first = given[0]?.date;
  const days = history && first
    ? [day(addDays(first, -40), 0, { ice: { low: 0, mid: 0, high: 0 }, frozen: false }), day(addDays(first, -39), 1), ...given]
    : given;
  const t = [...days].reverse().find((d) => d.date <= today) ?? null;
  return {
    freezeUp: { early: days[0]?.date ?? null, likely: days[0]?.date ?? null, late: days[0]?.date ?? null },
    days,
    today: t,
    verdict: verdictFor(t ? t.ice : null),
  };
}

/** The rule before the safety track: low end of total ice against 10 cm. */
function oldRule(b: Band | null): Verdict {
  if (b === null) return 'not-yet';
  if (b.high <= 0) return 'open-water';
  return b.low < WALK ? 'not-yet' : 'maybe-drill';
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function season(n: number, tempAt: (i: number) => number, snowAt: (i: number) => number = () => 0): DayWeather[] {
  return Array.from({ length: n }, (_, i) => {
    const t = tempAt(i);
    return {
      date: addDays('2026-11-01', i),
      tMean: t, tMin: t - 4, tMax: t + 4,
      snowfallCm: snowAt(i), snowDepthCm: null,
      source: 'archive' as const,
    };
  });
}

const lake = { depthClass: 'small' as const, areaKm2: 1, center: { lat: 46.5, lon: -94.5 } };

describe('white ice counts half', () => {
  test('clear-ice equivalent is clear plus half the white', () => {
    expect(clearEquivalentCm(12, 6)).toBe(9);
    expect(clearEquivalentCm(12, 0)).toBe(12);
    // White ice can never be more than the ice it is part of.
    expect(clearEquivalentCm(8, 20)).toBe(4);
    expect(clearEquivalentCm(10, -3)).toBe(10);
  });

  test('12 cm of which 6 cm is white gives not yet', () => {
    expect(verdictFor({ low: 12, mid: 15, high: 20 }, 6)).toBe('not-yet');
    expect(verdictFor({ low: 12, mid: 15, high: 20 }, 4)).toBe('maybe-drill');
  });

  test('the review holds back a maybe that stands on white ice', () => {
    const days = [day('2027-01-09', 12, { whiteIceCm: 6 }), day('2027-01-10', 12, { whiteIceCm: 6 })];
    const s = reviewStory(story(days, '2027-01-10'), '2027-01-10');
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack).toEqual({ reason: 'white-ice', lowCm: 9 });
  });

  test('the white ice of the run that gives the low end counts when it is larger', () => {
    const days = [
      day('2027-01-09', 14, { whiteIceCm: 1, whiteIceLowCm: 9 }),
      day('2027-01-10', 14, { whiteIceCm: 1, whiteIceLowCm: 9 }),
    ];
    const s = reviewStory(story(days, '2027-01-10'), '2027-01-10');
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('white-ice');
  });

  test('a maybe with white ice in it says that the white ice counted half', () => {
    const days = [day('2027-01-09', 16, { whiteIceCm: 4 }), day('2027-01-10', 16, { whiteIceCm: 4 })];
    const s = reviewStory(story(days, '2027-01-10'), '2027-01-10');
    expect(s.verdict).toBe('maybe-drill');
    expect(s.heldBack).toBeNull();
    expect(s.cautions).toContain('white-ice-counted');
  });
});

describe('the answer is for the start of today', () => {
  test('a band that crosses 10 cm only on today\'s row gives not yet', () => {
    const days = [day('2027-01-09', 8.5), day('2027-01-10', 10.4), day('2027-01-11', 12, { forecast: true })];
    const s = reviewStory(story(days, '2027-01-10'), '2027-01-10');
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack).toEqual({ reason: 'grows-today', lowCm: 8.5 });
  });

  test('a band over 10 cm at both ends of today stays maybe', () => {
    const days = [day('2027-01-09', 11), day('2027-01-10', 12)];
    const s = reviewStory(story(days, '2027-01-10'), '2027-01-10');
    expect(s.verdict).toBe('maybe-drill');
    expect(s.heldBack).toBeNull();
  });

  test('ice that thins during today counts at its thinnest', () => {
    const days = [day('2027-03-09', 14, { whiteIceCm: 0 }), day('2027-03-10', 11, { whiteIceCm: 3 })];
    const s = reviewStory(story(days, '2027-03-10'), '2027-03-10');
    // End of today: 11 - 1.5 = 9.5 cm clear-ice equivalent.
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack).toEqual({ reason: 'white-ice', lowCm: 9.5 });
  });

  test('with no row before today the start of today has no known ice', () => {
    const s = reviewStory(story([day('2027-01-10', 15)], '2027-01-10', false), '2027-01-10');
    expect(s.verdict).toBe('not-yet');
    expect(s.heldBack?.reason).toBe('grows-today');
  });

  test('growIce gives not yet on the day the low end first reaches 10 cm', () => {
    // Slow growth at -2 °C, so the low end reaches 10 cm more than 7 days after it forms.
    const w = season(80, (i) => (i < 5 ? 2 : -2));
    const all = growIce(w, lake, w[w.length - 1]!.date);
    const i = all.days.findIndex((d) => d.ice.low >= WALK);
    expect(i).toBeGreaterThan(0);
    expect(all.days[i - 1]!.ice.low).toBeLessThan(WALK);

    const crossing = growIce(w, lake, all.days[i]!.date);
    expect(crossing.verdict).toBe('not-yet');
    expect(crossing.heldBack?.reason).toBe('grows-today');

    const next = growIce(w, lake, all.days[i + 1]!.date);
    expect(next.verdict).toBe('maybe-drill');
    expect(next.heldBack).toBeNull();
  });
});

describe('the review never raises an answer', () => {
  test('verdictFor is never above the old rule', () => {
    const r = rng(7);
    for (let k = 0; k < 5000; k++) {
      const a = r() * 30 - 2, b = r() * 30 - 2, c = r() * 30 - 2;
      const [low, mid, high] = [a, b, c].sort((x, y) => x - y);
      const band = { low: low!, mid: mid!, high: high! };
      const white = r() < 0.3 ? 0 : r() * 20;
      expect(VERDICT_RANK[verdictFor(band, white)]).toBeLessThanOrEqual(VERDICT_RANK[oldRule(band)]);
    }
    expect(verdictFor(null)).toBe('not-yet');
  });

  test('moreCautious picks the lower answer', () => {
    expect(moreCautious('maybe-drill', 'not-yet')).toBe('not-yet');
    expect(moreCautious('open-water', 'maybe-drill')).toBe('open-water');
    expect(moreCautious('open-water', 'not-yet')).toBe('not-yet');
  });

  test('on random snowy seasons no maybe rests on under 10 cm at the start of the day', () => {
    let maybes = 0;
    let whiteHolds = 0;
    let todayHolds = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed);
      const temps = Array.from({ length: 150 }, (_, i) => 6 - 20 * Math.sin((Math.PI * i) / 150) + (r() - 0.5) * 14);
      const snows = Array.from({ length: 150 }, () => (r() < 0.2 ? r() * 25 : 0));
      const w = season(150, (i) => temps[i]!, (i) => snows[i]!);
      const full = growIce(w, lake, w[w.length - 1]!.date);
      for (let i = 1; i < full.days.length; i++) {
        const today = full.days[i]!.date;
        const s = verdictOnDay(full, today);
        const prev = full.days[i - 1]!, cur = full.days[i]!;
        const old = oldRule(cur.ice);
        expect(VERDICT_RANK[s.verdict]).toBeLessThanOrEqual(VERDICT_RANK[old]);
        if (s.heldBack?.reason === 'white-ice') whiteHolds++;
        if (s.heldBack?.reason === 'grows-today') todayHolds++;
        if (s.verdict !== 'maybe-drill') continue;
        maybes++;
        const whiteOf = (d: IceDay) => Math.max(d.whiteIceCm, d.whiteIceLowCm ?? 0);
        const start = Math.min(clearEquivalentCm(prev.ice.low, whiteOf(prev)), clearEquivalentCm(cur.ice.low, whiteOf(cur)));
        expect(start).toBeGreaterThanOrEqual(WALK);
      }
    }
    // The test means something only if every branch ran.
    expect(maybes).toBeGreaterThan(0);
    expect(whiteHolds).toBeGreaterThan(0);
    expect(todayHolds).toBeGreaterThan(0);
  });

  test('open water and not yet pass through unchanged', () => {
    const open = reviewStory(story([day('2026-11-20', 0, { ice: { low: 0, mid: 0, high: 0 }, frozen: false })], '2026-11-20'), '2026-11-20');
    expect(open.verdict).toBe('open-water');
    expect(open.heldBack).toBeNull();
    const thin = reviewStory(story([day('2026-12-01', 3), day('2026-12-02', 5)], '2026-12-02'), '2026-12-02');
    expect(thin.verdict).toBe('not-yet');
    expect(thin.heldBack).toBeNull();
  });

  test('a day the ice melts out keeps open water and adds the melts-today caution', () => {
    const open = { low: 0, mid: 0, high: 0 };
    const s = reviewStory(story([day('2027-03-30', 2), day('2027-03-31', 0, { ice: open, frozen: false })], '2027-03-31'), '2027-03-31');
    expect(s.verdict).toBe('open-water');
    expect(s.cautions).toEqual(['ice-on-open-water', 'melts-today']);
    // Only the high end had ice at the start of today: the caution still applies.
    const trace = reviewStory(story([day('2027-03-30', 0, { ice: { low: 0, mid: 0, high: 1 } }), day('2027-03-31', 0, { ice: open, frozen: false })], '2027-03-31'), '2027-03-31');
    expect(trace.cautions).toEqual(['ice-on-open-water', 'melts-today']);
    // Open water at both ends of today: only the stay-off caution every open-water answer gets.
    const still = reviewStory(story([day('2027-04-01', 0, { ice: open, frozen: false }), day('2027-04-02', 0, { ice: open, frozen: false })], '2027-04-02'), '2027-04-02');
    expect(still.cautions).toEqual(['ice-on-open-water']);
  });

  test('the review finds today again in the days it is given', () => {
    // A later step (a learned correction) may replace the days without updating story.today.
    const days = [day('2027-01-09', 12), day('2027-01-10', 12)];
    const s = story(days, '2027-01-10');
    const replaced = { ...s, days: [day('2027-01-09', 7), day('2027-01-10', 12)] };
    const out = reviewStory(replaced, '2027-01-10');
    expect(out.today?.ice.low).toBe(12);
    expect(out.verdict).toBe('not-yet');
    expect(out.heldBack?.lowCm).toBe(7);
  });

  test('growIce stories carry the review fields', () => {
    const w = season(30, () => 3);
    const s = growIce(w, lake, w[w.length - 1]!.date);
    expect(s.cautions).toEqual(['ice-on-open-water']);
    expect(s.heldBack).toBeNull();
    expect(s.verdict).toBe('open-water');
  });
});

test('a story with no day for today gives not yet and no review fields', () => {
  const s = reviewStory(story([day('2027-01-12', 15)], '2027-01-10', false), '2027-01-10');
  expect(s.verdict).toBe('not-yet');
  expect(s.today).toBeNull();
  expect(s.heldBack).toBeUndefined();
  expect(s.cautions).toBeUndefined();
});
