import { describe, expect, test } from 'vitest';
import { growIce, THRESHOLDS_CM, verdictFor, TRACKS, FREEZE_UP } from '../../src/core/ice';
import { coolingStep, newTrack, snowItCanCarry, stefanGain, trackStep } from '../../src/core/ice/model';
import type { DayWeather, DepthClass, IceStory } from '../../src/core/types';

const START = '2026-11-01';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

interface Seg { days: number; t: number; snow?: number; source?: DayWeather['source'] }

function season(segs: Seg[], start = START): DayWeather[] {
  const out: DayWeather[] = [];
  let i = 0;
  for (const s of segs) {
    for (let k = 0; k < s.days; k++) {
      out.push({
        date: addDays(start, i++),
        tMean: s.t,
        tMin: s.t - 4,
        tMax: s.t + 4,
        snowfallCm: s.snow ?? 0,
        snowDepthCm: null,
        source: s.source ?? 'archive',
      });
    }
  }
  return out;
}

const lake = (depthClass: DepthClass) => ({ depthClass, areaKm2: 1, center: { lat: 43.1, lon: -89.4 } });

function run(w: DayWeather[], cls: DepthClass = 'small', today?: string): IceStory {
  return growIce(w, lake(cls), today ?? w[w.length - 1]!.date);
}

/** Small seeded generator so the random-weather test is repeatable. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomSeason(seed: number, n = 150): DayWeather[] {
  const r = rng(seed);
  const out: DayWeather[] = [];
  for (let i = 0; i < n; i++) {
    // Seasonal swing: mild in November, coldest mid-January, warming in March.
    const base = 6 - 18 * Math.sin((Math.PI * i) / n);
    const t = base + (r() - 0.5) * 16;
    out.push({
      date: addDays(START, i),
      tMean: t,
      tMin: t - 5,
      tMax: t + 5,
      snowfallCm: t < 0 && r() < 0.25 ? r() * 12 : 0,
      snowDepthCm: null,
      source: 'archive',
    });
  }
  return out;
}

describe('freeze-up', () => {
  test('a warm season stays open', () => {
    const story = run(season([{ days: 120, t: 6 }]), 'pond');
    expect(story.freezeUp).toEqual({ early: null, likely: null, late: null });
    expect(story.days.every((d) => !d.frozen && d.ice.high === 0)).toBe(true);
    expect(story.verdict).toBe('open-water');
  });

  test('days just above freezing never freeze even a pond', () => {
    const story = run(season([{ days: 90, t: 0.5, snow: 2 }]), 'pond');
    expect(story.days.some((d) => d.frozen)).toBe(false);
  });

  test('a cold snap freezes a pond before a large lake', () => {
    const w = season([{ days: 20, t: 4 }, { days: 40, t: -6 }]);
    const pond = run(w, 'pond');
    const big = run(w, 'large');
    expect(pond.freezeUp.likely).not.toBeNull();
    expect(big.freezeUp.likely).not.toBeNull();
    expect(pond.freezeUp.likely! < big.freezeUp.likely!).toBe(true);
    // A pond is frozen within a few cold nights.
    expect(pond.freezeUp.likely! <= addDays(START, 22)).toBe(true);
  });

  test('a short cold snap freezes a pond but not a large lake', () => {
    const w = season([{ days: 20, t: 4 }, { days: 5, t: -6 }]);
    expect(run(w, 'pond').freezeUp.likely).not.toBeNull();
    expect(run(w, 'large').freezeUp).toEqual({ early: null, likely: null, late: null });
  });

  test('ponds freeze before small lakes before large lakes', () => {
    const w = randomSeason(7);
    const dates = (['pond', 'small', 'large'] as const).map((c) => run(w, c).freezeUp.likely ?? '9999');
    expect(dates[0]! <= dates[1]!).toBe(true);
    expect(dates[1]! <= dates[2]!).toBe(true);
  });

  test('freeze-up dates are ordered early <= likely <= late', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const cls of ['pond', 'small', 'large'] as const) {
        const f = run(randomSeason(seed), cls).freezeUp;
        if (f.likely) expect(f.early! <= f.likely).toBe(true);
        if (f.late) expect(f.likely! <= f.late).toBe(true);
      }
    }
  });

  test('a warm spell undoes cooling before ice-on', () => {
    const fp = FREEZE_UP.large;
    let s = 0;
    for (let i = 0; i < 5; i++) s = coolingStep(s, -5, fp);
    expect(s).toBe(25);
    s = coolingStep(s, 10, fp);
    expect(s).toBe(15);
    s = coolingStep(s, 30, fp);
    expect(s).toBe(0);
    expect(coolingStep(s, null, fp)).toBe(0);
  });
});

describe('growth', () => {
  test('with no snow, growth follows Stefan\'s law', () => {
    const w = season([{ days: 60, t: -10 }]);
    const story = run(w, 'pond');
    const onIdx = story.days.findIndex((d) => d.date === story.freezeUp.likely);
    const fdd = 10 * (story.days.length - onIdx);
    const expected = Math.sqrt(1 + TRACKS.mid.stefanA ** 2 * fdd);
    expect(story.days.at(-1)!.ice.mid).toBeCloseTo(expected, 0);
  });

  test('daily steps add up to the closed form (h + r·hs)² = h0² + a²·FDD', () => {
    let h = 0;
    for (let i = 0; i < 30; i++) h += stefanGain(h, 0, 8, TRACKS.mid);
    expect(h).toBeCloseTo(TRACKS.mid.stefanA * Math.sqrt(240), 6);
  });

  test('colder weather grows more ice', () => {
    const mild = run(season([{ days: 60, t: -4 }])).days.at(-1)!.ice.mid;
    const cold = run(season([{ days: 60, t: -15 }])).days.at(-1)!.ice.mid;
    expect(cold).toBeGreaterThan(mild);
  });

  test('more snow means less ice', () => {
    for (const cls of ['pond', 'small', 'large'] as const) {
      const at = (snow: number) => run(season([{ days: 10, t: 2 }, { days: 70, t: -10, snow }]), cls).days.at(-1)!.ice;
      const [none, light, some, lots] = [0, 0.25, 0.5, 1].map(at);
      for (const k of ['low', 'mid', 'high'] as const) {
        expect(light![k]).toBeLessThan(none![k]);
        expect(some![k]).toBeLessThan(light![k]);
        expect(lots![k]).toBeLessThan(some![k]);
      }
    }
  });

  test('past the point where snow floods the ice, more snow never adds ice', () => {
    for (const cls of ['pond', 'small', 'large'] as const) {
      const at = (snow: number) => run(season([{ days: 10, t: 2 }, { days: 70, t: -10, snow }]), cls).days.at(-1)!.ice;
      const totals = [1, 1.5, 2, 3, 5, 10].map(at);
      for (let i = 1; i < totals.length; i++) {
        for (const k of ['low', 'mid', 'high'] as const) expect(totals[i]![k]).toBeLessThanOrEqual(totals[i - 1]![k]);
      }
    }
  });

  test('snow is insulation: same ice under deeper snow grows slower', () => {
    expect(stefanGain(10, 5, 10, TRACKS.mid)).toBeLessThan(stefanGain(10, 0, 10, TRACKS.mid));
    expect(stefanGain(10, 0, 0, TRACKS.mid)).toBe(0);
  });

  test('heavy snow on thin ice floods it and makes white ice', () => {
    const story = run(season([{ days: 10, t: 2 }, { days: 6, t: -8 }, { days: 1, t: -3, snow: 30 }, { days: 20, t: -8 }]), 'pond');
    const last = story.days.at(-1)!;
    expect(last.whiteIceCm).toBeGreaterThan(0);
    expect(last.whiteIceCm).toBeLessThanOrEqual(last.ice.mid);
  });

  test('the ice floats: snow left on top never exceeds what it can carry', () => {
    const fp = FREEZE_UP.pond;
    let s = { ...newTrack(), iced: true, clearCm: 8 };
    s = trackStep(s, '2026-12-01', { tMean: -2, snowfallCm: 60, snowDepthCm: null }, 99, 0, fp, TRACKS.mid);
    expect(s.slushCm).toBeGreaterThan(0);
    expect(s.snowCm).toBeLessThanOrEqual(snowItCanCarry(s.clearCm + s.whiteCm) + 1e-9);
  });

  test('reported ground snow caps the snow on the ice', () => {
    const fp = FREEZE_UP.pond;
    const s0 = { ...newTrack(), iced: true, clearCm: 30, snowCm: 10 };
    const s = trackStep(s0, '2026-12-01', { tMean: -2, snowfallCm: 0, snowDepthCm: 3 }, 99, 0, fp, TRACKS.mid);
    expect(s.snowCm).toBeLessThanOrEqual(3);
  });
});

describe('thaw', () => {
  test('a thaw reduces ice', () => {
    const w = season([{ days: 10, t: 2 }, { days: 40, t: -10 }, { days: 10, t: 6 }]);
    const story = run(w, 'small');
    const before = story.days[49]!.ice;
    const after = story.days.at(-1)!.ice;
    for (const k of ['low', 'mid', 'high'] as const) expect(after[k]).toBeLessThan(before[k]);
  });

  test('snow on top delays melt', () => {
    const bare = run(season([{ days: 40, t: -10 }, { days: 4, t: 3 }]), 'pond').days.at(-1)!.ice.mid;
    const peak = run(season([{ days: 40, t: -10 }]), 'pond').days.at(-1)!.ice.mid;
    const snowy = (() => {
      const w = season([{ days: 39, t: -10 }, { days: 1, t: -10, snow: 10 }, { days: 4, t: 3 }]);
      const s = run(w, 'pond').days;
      return { before: s[39]!.ice.mid, after: s.at(-1)!.ice.mid };
    })();
    expect(peak - bare).toBeGreaterThan(snowy.before - snowy.after);
  });

  test('a long warm spell melts the ice out and the lake can refreeze', () => {
    const w = season([{ days: 30, t: -6 }, { days: 30, t: 8 }, { days: 30, t: -8 }]);
    const story = run(w, 'pond');
    expect(story.days[59]!.frozen).toBe(false);
    expect(story.days.at(-1)!.frozen).toBe(true);
    expect(story.freezeUp.likely).toBe(START);
  });
});

describe('band', () => {
  test('low <= mid <= high every day, across random seasons and lake sizes', () => {
    for (let seed = 1; seed <= 20; seed++) {
      for (const cls of ['pond', 'small', 'large'] as const) {
        for (const d of run(randomSeason(seed), cls).days) {
          expect(d.ice.low).toBeLessThanOrEqual(d.ice.mid);
          expect(d.ice.mid).toBeLessThanOrEqual(d.ice.high);
          expect(d.ice.low).toBeGreaterThanOrEqual(0);
          expect(Number.isFinite(d.ice.high)).toBe(true);
          expect(d.frozen).toBe(d.ice.high > 0);
          expect(d.snowOnTopCm).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  test('the band has width once frozen', () => {
    const d = run(season([{ days: 60, t: -8 }]), 'small').days.at(-1)!;
    expect(d.ice.high - d.ice.low).toBeGreaterThan(2);
  });
});

describe('verdict', () => {
  test('verdictFor uses the low end and never says safe', () => {
    expect(verdictFor(null)).toBe('not-yet');
    expect(verdictFor({ low: 0, mid: 0, high: 0 })).toBe('open-water');
    expect(verdictFor({ low: 0, mid: 3, high: 6 })).toBe('not-yet');
    expect(verdictFor({ low: THRESHOLDS_CM.walk - 0.1, mid: 30, high: 40 })).toBe('not-yet');
    expect(verdictFor({ low: THRESHOLDS_CM.walk, mid: 12, high: 14 })).toBe('maybe-drill');
  });

  test('thresholds are the agreed values', () => {
    expect(THRESHOLDS_CM).toEqual({ walk: 10, group: 13, snowmobile: 15, car: 20 });
  });

  test('fresh ice is not yet, a long cold winter is maybe-drill', () => {
    expect(run(season([{ days: 10, t: 2 }, { days: 4, t: -5 }]), 'pond').verdict).toBe('not-yet');
    expect(run(season([{ days: 10, t: 2 }, { days: 60, t: -12 }]), 'pond').verdict).toBe('maybe-drill');
  });

  test('forecast days are marked and never decide today', () => {
    const w = season([
      { days: 30, t: 5 },
      { days: 30, t: -25, source: 'forecast' },
    ]);
    const today = w[29]!.date;
    const story = growIce(w, lake('pond'), today);
    expect(story.today?.date).toBe(today);
    expect(story.verdict).toBe('open-water');
    expect(story.days.slice(30).every((d) => d.forecast)).toBe(true);
    expect(story.days.slice(0, 30).every((d) => !d.forecast)).toBe(true);
    // The forecast still shows ice coming.
    expect(story.days.at(-1)!.frozen).toBe(true);
    expect(story.freezeUp.likely).not.toBeNull();
  });
});

describe('today', () => {
  // Open-Meteo's archive ends yesterday, so the row for today, and every row
  // after it, comes from the forecast API.
  const live = (archiveDays: number, todayT: number, aheadDays = 7, aheadT = todayT) =>
    season([
      { days: archiveDays, t: -10 },
      { days: 1, t: todayT, source: 'forecast' },
      { days: aheadDays, t: aheadT, source: 'forecast' },
    ]);

  test("today's row from the forecast API is today, not a forecast", () => {
    const w = live(40, -10);
    const today = w[40]!.date;
    const story = growIce(w, lake('pond'), today);
    expect(story.today?.date).toBe(today);
    expect(story.today).toEqual(story.days[40]);
    expect(story.days[40]!.forecast).toBe(false);
    expect(story.verdict).toBe(verdictFor(story.days[40]!.ice));
  });

  test('only days after today are forecasts, whatever their source', () => {
    const w = live(40, -10);
    const today = w[40]!.date;
    const story = growIce(w, lake('pond'), today);
    for (const d of story.days) expect(d.forecast).toBe(d.date > today);
  });

  test("today's band is today's weather, not yesterday's", () => {
    // Open water up to yesterday, then a cold enough today to freeze a pond.
    const w = season([
      { days: 30, t: 3 },
      { days: 1, t: -20, source: 'forecast' },
      { days: 5, t: 10, source: 'forecast' },
    ]);
    const today = w[30]!.date;
    const story = growIce(w, lake('pond'), today);
    expect(story.days[29]!.frozen).toBe(false);
    expect(story.days[30]!.frozen).toBe(true);
    expect(story.today?.date).toBe(today);
    expect(story.today!.frozen).toBe(true);
    expect(story.verdict).not.toBe('open-water');
  });

  test('a missing row for today falls back to the last row before it', () => {
    const w = live(40, -10).filter((_, i) => i !== 40);
    const today = addDays(START, 40);
    const story = growIce(w, lake('pond'), today);
    expect(story.today?.date).toBe(addDays(START, 39));
    expect(story.days.find((d) => d.date === addDays(START, 39))!.forecast).toBe(false);
    expect(story.days.find((d) => d.date === addDays(START, 41))!.forecast).toBe(true);
  });

  test('a forecast-sourced row before today still counts as observed', () => {
    // The archive can lag a few days, so the forecast API fills the gap.
    const w = season([
      { days: 30, t: -10 },
      { days: 3, t: -10, source: 'forecast' },
      { days: 4, t: -10, source: 'forecast' },
    ]);
    const today = w[32]!.date;
    const story = growIce(w, lake('pond'), today);
    expect(story.today?.date).toBe(today);
    expect(story.days.slice(0, 33).every((d) => !d.forecast)).toBe(true);
    expect(story.days.slice(33).every((d) => d.forecast)).toBe(true);
  });

  test('weather that starts after today gives no today and only forecasts', () => {
    const w = live(0, -10);
    const story = growIce(w, lake('pond'), addDays(START, -1));
    expect(story.today).toBeNull();
    expect(story.verdict).toBe('not-yet');
    expect(story.days.every((d) => d.forecast)).toBe(true);
  });

  test("days after today never change today's band", () => {
    const today = addDays(START, 40);
    const a = growIce(live(40, -10, 7, -30), lake('small'), today);
    const b = growIce(live(40, -10, 7, 15), lake('small'), today);
    expect(b.today).toEqual(a.today);
    expect(b.verdict).toBe(a.verdict);
  });

  test('archive days after today are still treated as forecast', () => {
    const w = season([{ days: 10, t: 5 }, { days: 30, t: -20 }]);
    const story = growIce(w, lake('pond'), w[9]!.date);
    expect(story.days[10]!.forecast).toBe(true);
    expect(story.verdict).toBe('open-water');
  });

  test('the verdict for today ignores later days', () => {
    const base = season([{ days: 10, t: 2 }, { days: 30, t: -10 }]);
    const today = base[39]!.date;
    const withThaw = [...base, ...season([{ days: 10, t: 15, source: 'forecast' }], addDays(today, 1))];
    const a = growIce(base, lake('small'), today);
    const b = growIce(withThaw, lake('small'), today);
    expect(b.today).toEqual(a.today);
    expect(b.verdict).toBe(a.verdict);
  });
});

describe('inputs', () => {
  test('empty weather gives an empty story', () => {
    const story = growIce([], lake('pond'), '2026-12-21');
    expect(story).toEqual({
      freezeUp: { early: null, likely: null, late: null },
      days: [],
      today: null,
      verdict: 'not-yet',
    });
  });

  test('unsorted input is sorted and not changed', () => {
    const w = season([{ days: 5, t: 2 }, { days: 20, t: -10 }]);
    const shuffled = [...w].reverse();
    const copy = JSON.parse(JSON.stringify(shuffled));
    const a = run(w, 'pond');
    const b = growIce(shuffled, lake('pond'), w.at(-1)!.date);
    expect(b).toEqual(a);
    expect(shuffled).toEqual(copy);
  });

  test('missing temperatures are skipped or filled from min and max', () => {
    const w = season([{ days: 5, t: 2 }, { days: 20, t: -10 }]);
    w[10] = { ...w[10]!, tMean: Number.NaN };
    w[11] = { ...w[11]!, tMean: Number.NaN, tMin: Number.NaN };
    w[12] = { ...w[12]!, snowfallCm: Number.NaN, snowDepthCm: Number.NaN };
    const story = run(w, 'pond');
    for (const d of story.days) expect(Number.isFinite(d.ice.mid)).toBe(true);
    expect(story.days.at(-1)!.frozen).toBe(true);
  });
});
