// Thaw, rain, slush, heavy new snow and a sharp cold drop over the last 2 days.
// Cases and sources: notes/safety-cases.md, cases 5 to 9.
import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import {
  COLD_DROP_C,
  HEAVY_SNOW_CM,
  RAIN_MM,
  RECENT_DAYS,
  coldDrop,
  recentReason,
  reviewStory,
  verdictOnDay,
} from '../../src/core/safety';
import type { Band, DayWeather, IceDay, IceStory } from '../../src/core/types';

const TODAY = '2027-01-20';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 40 days of thick, steady ice ending today: every other rule gives maybe. */
function thickStory(edit: (d: IceDay, back: number) => Partial<IceDay> = () => ({})): IceStory {
  const days: IceDay[] = [];
  days.push({ date: addDays(TODAY, -41), frozen: false, ice: { low: 0, mid: 0, high: 0 }, whiteIceCm: 0, snowOnTopCm: 0, forecast: false });
  for (let back = 40; back >= 0; back--) {
    const low = 30 - back * 0.25; // grows every day: no decay, no thaw
    const ice: Band = { low, mid: low + 8, high: low + 16 };
    const d: IceDay = { date: addDays(TODAY, -back), frozen: true, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: false };
    days.push({ ...d, ...edit(d, back) });
  }
  return { freezeUp: { early: days[1]!.date, likely: days[1]!.date, late: days[1]!.date }, days, today: days[days.length - 1]!, verdict: 'maybe-drill' };
}

/** Cold dry weather for the same 42 days; `edit` changes the day `back` days before today. */
function coldWeather(edit: (back: number) => Partial<DayWeather> = () => ({})): DayWeather[] {
  const out: DayWeather[] = [];
  for (let back = 41; back >= 0; back--) {
    const w: DayWeather = {
      date: addDays(TODAY, -back),
      tMean: -12,
      tMin: -16,
      tMax: -8,
      snowfallCm: 0,
      snowDepthCm: 5,
      source: back === 0 ? 'forecast' : 'archive',
    };
    out.push({ ...w, ...edit(back) });
  }
  return out;
}

const review = (s: IceStory, w: DayWeather[]) => reviewStory(s, TODAY, w);

describe('control: thick steady ice in cold dry weather', () => {
  test('gives maybe with no reason and no caution', () => {
    const r = review(thickStory(), coldWeather());
    expect(r.verdict).toBe('maybe-drill');
    expect(r.heldBack).toBeNull();
    expect(r.cautions).toEqual([]);
  });
});

describe('thaw: the air stayed above 0 °C for a whole day, today or yesterday', () => {
  test('the window is today and yesterday (my call, notes/safety-cases.md)', () => {
    expect(RECENT_DAYS).toBe(2);
  });

  test('a day minimum above 0 °C today (from the forecast) gives not yet, reason thaw', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 0 ? { tMin: 0.5, tMean: 3, tMax: 6 } : {})));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('thaw');
  });

  test('a day minimum above 0 °C yesterday gives not yet, reason thaw', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 1 ? { tMin: 1, tMean: 4, tMax: 7 } : {})));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('thaw');
  });

  // The decaying-ice rule (season.ts) also reads days with a mean above 0 °C, so these
  // checks call recentReason itself: they test the thaw rule's own window and line.
  const thawOf = (w: DayWeather[]) => {
    const s = thickStory();
    return recentReason(s.days, s.days.length - 1, TODAY, w);
  };

  test('the same day 2 days ago is outside the thaw window (the decaying-ice rule covers older thaws)', () => {
    expect(thawOf(coldWeather((b) => (b === 2 ? { tMin: 1, tMean: 4, tMax: 7 } : {})))).toBeNull();
  });

  test('a minimum of exactly 0 °C, or a warm afternoon with a frozen night, is not a whole day above freezing', () => {
    expect(thawOf(coldWeather((b) => (b === 0 ? { tMin: 0, tMean: 2, tMax: 5 } : {})))).toBeNull();
    expect(thawOf(coldWeather((b) => (b === 0 ? { tMin: -3, tMean: 1, tMax: 5 } : {})))).toBeNull();
  });

  test('a whole day above freezing on ice that has not thinned (snow took the heat) gives thaw, not decaying-ice', () => {
    expect(thawOf(coldWeather((b) => (b === 1 ? { tMin: 0.2, tMean: 1, tMax: 2 } : {})))).toBe('thaw');
  });

  test('ice under the line keeps its thickness reason', () => {
    const s = thickStory((_d, back) => (back <= 1 ? { ice: { low: 5, mid: 9, high: 14 } } : {}));
    const r = review(s, coldWeather((b) => (b === 0 ? { tMin: 2 } : {})));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack ?? null).toBeNull();
  });
});

describe('rain: 1 mm or more today or yesterday, when the weather carries rain', () => {
  test('the rain line is 1 mm (a wet day by the ETCCDI definition)', () => {
    expect(RAIN_MM).toBe(1);
  });

  test('1 mm of rain yesterday gives not yet, reason rain', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 1 ? { rainMm: 1 } : { rainMm: 0 })));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('rain');
  });

  test('rain in today\'s forecast gives not yet, reason rain', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 0 ? { rainMm: 6.2 } : {})));
    expect(r.heldBack?.reason).toBe('rain');
  });

  test('0.9 mm, rain 2 days ago, or weather with no rain field gives maybe', () => {
    expect(review(thickStory(), coldWeather((b) => (b === 0 ? { rainMm: 0.9 } : {}))).verdict).toBe('maybe-drill');
    expect(review(thickStory(), coldWeather((b) => (b === 2 ? { rainMm: 12 } : {}))).verdict).toBe('maybe-drill');
    expect(review(thickStory(), coldWeather()).verdict).toBe('maybe-drill');
  });

  test('a thaw and rain together name the thaw', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 0 ? { tMin: 1, rainMm: 5 } : {})));
    expect(r.heldBack?.reason).toBe('thaw');
  });
});

describe('slush: the model holds flooded snow that has not frozen, on the low or middle run', () => {
  test('slush on the low run today gives not yet, reason slush', () => {
    const r = review(thickStory((_d, b) => (b === 0 ? { slushCm: { low: 1.2, mid: 0 } } : { slushCm: { low: 0, mid: 0 } })), coldWeather());
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('slush');
  });

  test('slush on the middle run today gives not yet, reason slush', () => {
    const r = review(thickStory((_d, b) => (b === 0 ? { slushCm: { low: 0, mid: 0.3 } } : {})), coldWeather());
    expect(r.heldBack?.reason).toBe('slush');
  });

  test('slush at the end of yesterday (the start of today) gives not yet even when it froze during today', () => {
    const r = review(thickStory((_d, b) => (b === 1 ? { slushCm: { low: 2, mid: 1 } } : { slushCm: { low: 0, mid: 0 } })), coldWeather());
    expect(r.heldBack?.reason).toBe('slush');
  });

  test('no slush, or slush that froze before yesterday ended, gives maybe', () => {
    expect(review(thickStory((_d) => ({ slushCm: { low: 0, mid: 0 } })), coldWeather()).verdict).toBe('maybe-drill');
    expect(review(thickStory((_d, b) => (b === 2 ? { slushCm: { low: 3, mid: 3 } } : {})), coldWeather()).verdict).toBe('maybe-drill');
  });

  // The season loop fills IceDay.slushCm once the accuracy track adds it to runSeason
  // (asked in its inbox, 22 Dec). Until then growIce days carry no slush and this test is skipped.
  const start = '2026-11-01';
  // 60 days of -10 °C on a small lake, then 3 days of 25 cm of snow a day at -1 °C: more than 42 cm of ice can float.
  const floodWx: DayWeather[] = Array.from({ length: 70 }, (_, i) => {
    const date = addDays(start, i);
    const snowy = i >= 60 && i < 63;
    const t = i < 5 ? 4 : snowy ? -1 : -10;
    return { date, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: snowy ? 25 : 0, snowDepthCm: null, source: 'archive' as const };
  });
  const floodToday = addDays(start, 62);
  const flooded = growIce(floodWx, { depthClass: 'small', areaKm2: 1, center: { lat: 46.5, lon: -94.5 } }, floodToday);
  const plumbed = flooded.days.some((d) => d.slushCm !== undefined);

  test.skipIf(!plumbed)('growIce: heavy snow on thick ice floods it, and the review names the slush', () => {
    const row = flooded.days.find((d) => d.date === floodToday)!;
    expect(Math.max(row.slushCm!.low, row.slushCm!.mid)).toBeGreaterThan(0);
    expect(flooded.verdict).toBe('not-yet');
    expect(flooded.heldBack?.reason).toBe('slush');
  });
});

describe(`heavy new snow: ${HEAVY_SNOW_CM} cm or more over today and yesterday`, () => {
  test('the line is 15 cm (6 in), the NWS heavy snow amount for 24 hours', () => {
    expect(HEAVY_SNOW_CM).toBe(15);
  });

  test('15 cm today (from the forecast) gives not yet, reason heavy-snow', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 0 ? { snowfallCm: 15 } : {})));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('heavy-snow');
  });

  test('8 cm yesterday and 7 cm today (one storm over midnight) gives not yet', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 0 ? { snowfallCm: 7 } : b === 1 ? { snowfallCm: 8 } : {})));
    expect(r.heldBack?.reason).toBe('heavy-snow');
  });

  test('14.9 cm, or 20 cm 2 days ago, gives maybe', () => {
    expect(review(thickStory(), coldWeather((b) => (b === 0 ? { snowfallCm: 14.9 } : {}))).verdict).toBe('maybe-drill');
    expect(review(thickStory(), coldWeather((b) => (b === 2 ? { snowfallCm: 20 } : {}))).verdict).toBe('maybe-drill');
  });

  test('slush and heavy snow together name the slush', () => {
    const r = review(thickStory((_d, b) => (b === 0 ? { slushCm: { low: 1, mid: 0 } } : {})), coldWeather((b) => (b === 0 ? { snowfallCm: 30 } : {})));
    expect(r.heldBack?.reason).toBe('slush');
  });
});

describe(`sharp cold drop: the daily mean falls ${COLD_DROP_C} °C or more from one day to the next`, () => {
  test('the drop is 10 °C (18 °F) (my call, notes/safety-cases.md)', () => {
    expect(COLD_DROP_C).toBe(10);
  });

  test('a drop of 10 °C into today adds the cold-drop caution and keeps maybe', () => {
    const r = review(thickStory(), coldWeather((b) => (b === 1 ? { tMean: -2, tMin: -5, tMax: -1 } : b === 0 ? { tMean: -12 } : {})));
    expect(r.verdict).toBe('maybe-drill');
    expect(r.cautions).toContain('cold-drop');
  });

  test('a drop into yesterday adds it too (brittle for 24 hours or more)', () => {
    const w = coldWeather((b) => (b === 2 ? { tMean: -1, tMin: -3, tMax: -0.5 } : b === 1 ? { tMean: -15 } : {}));
    expect(coldDrop(w, TODAY)).toBe(true);
    expect(review(thickStory(), w).cautions).toContain('cold-drop');
  });

  test('a drop of 9.9 °C, or one into the day 2 days ago, adds nothing', () => {
    expect(coldDrop(coldWeather((b) => (b === 1 ? { tMean: -2.1 } : {})), TODAY)).toBe(false);
    expect(coldDrop(coldWeather((b) => (b === 3 ? { tMean: 0 } : {})), TODAY)).toBe(false);
    expect(review(thickStory(), coldWeather((b) => (b === 1 ? { tMean: -2.1 } : {}))).cautions).toEqual([]);
  });

  test('a missing day does not count as a drop', () => {
    const w = coldWeather((b) => (b === 1 ? { tMean: Number.NaN } : {}));
    expect(coldDrop(w, TODAY)).toBe(false);
  });

  test('the caution also goes on a not-yet answer with ice, and not on open water', () => {
    const drop = coldWeather((b) => (b === 1 ? { tMean: 0 } : {}));
    const thin = thickStory((_d, b) => (b <= 1 ? { ice: { low: 4, mid: 8, high: 12 } } : {}));
    expect(review(thin, drop).cautions).toContain('cold-drop');
    const open = thickStory((_d, b) => (b <= 1 ? { ice: { low: 0, mid: 0, high: 0 }, frozen: false } : {}));
    expect(review(open, drop).cautions ?? []).not.toContain('cold-drop');
  });
});

describe('recentReason', () => {
  test('returns null with no weather and no slush', () => {
    const s = thickStory();
    expect(recentReason(s.days, s.days.length - 1, TODAY)).toBeNull();
  });

  test('reads dates, not row positions: a gap in the weather does not shift today', () => {
    const w = coldWeather((b) => (b === 3 ? { tMin: 2 } : {})).filter((x) => x.date !== addDays(TODAY, -1));
    const s = thickStory();
    expect(recentReason(s.days, s.days.length - 1, TODAY, w)).toBeNull();
  });
});

describe('the recent-weather rules never raise an answer', () => {
  test('a not-yet story stays not yet with every rule firing', () => {
    const s = { ...thickStory((_d, b) => (b === 0 ? { slushCm: { low: 1, mid: 1 } } : {})), verdict: 'not-yet' as const };
    const w = coldWeather((b) => (b === 0 ? { tMin: 3, rainMm: 4, snowfallCm: 20 } : {}));
    expect(review(s, w).verdict).toBe('not-yet');
    expect(verdictOnDay(s, TODAY, w).verdict).toBe('not-yet');
  });
});
