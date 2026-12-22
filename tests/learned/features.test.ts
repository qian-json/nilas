import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import {
  ICE_ON_FEATURES,
  THICKNESS_FEATURES,
  featuresOn,
  iceOnFeatures,
  seasonFeatures,
  toVector,
} from '../../src/core/ice/learned/features';
import type { DayWeather, Lake } from '../../src/core/types';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const START = '2026-11-01';
const POND: Pick<Lake, 'depthClass' | 'areaKm2' | 'center'> = {
  depthClass: 'pond',
  areaKm2: 0.05,
  center: { lat: 46.5, lon: -94.6 },
};

/**
 * Fixture season, by day index from 1 November:
 * 0-9 at +2 °C, 10-29 at -10 °C (2 cm of snow a day on 20-24), 30-32 at +3 °C,
 * 33-37 at -5 °C. Snow depth is reported once, 7 cm on day 25.
 */
function fixture(): DayWeather[] {
  const out: DayWeather[] = [];
  for (let i = 0; i < 38; i++) {
    const t = i < 10 ? 2 : i < 30 ? -10 : i < 33 ? 3 : -5;
    out.push({
      date: addDays(START, i),
      tMean: t,
      tMin: t - 4,
      tMax: t + 4,
      snowfallCm: i >= 20 && i <= 24 ? 2 : 0,
      snowDepthCm: i === 25 ? 7 : null,
      source: 'archive',
    });
  }
  return out;
}

describe('seasonFeatures', () => {
  const weather = fixture();
  const story = growIce(weather, POND, addDays(START, 37));
  const rows = seasonFeatures(weather, POND, story);

  test('one row per story day, with every named feature finite', () => {
    expect(rows).toHaveLength(story.days.length);
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual([...THICKNESS_FEATURES].sort());
      for (const name of THICKNESS_FEATURES) expect(Number.isFinite(r[name])).toBe(true);
    }
  });

  test('the fixture freezes on the first cold day', () => {
    // A pond needs 6 °C·days of cooling for the likely track; the first -10 °C day gives 10.
    expect(story.freezeUp.likely).toBe('2026-11-11');
    expect(story.freezeUp.early).toBe('2026-11-11');
  });

  test('lake inputs', () => {
    expect(rows[0].absLat).toBe(46.5);
    expect(rows[0].log10AreaKm2).toBe(-1.3);
    expect(rows[0].sizeClass).toBe(0);
    expect(rows[0].dayOfSeason).toBe(61); // 1 September to 1 November
  });

  test('before freeze-up: no days since freeze-up and no sums since it', () => {
    const r = rows[9];
    expect(r.daysSinceFreezeUp).toBe(-1);
    expect(r.daysSinceFirstIce).toBe(-1);
    expect(r.fddSeason).toBe(0);
    expect(r.fddSinceFreezeUp).toBe(0);
    expect(r.thawDays7).toBe(7);
    expect(r.thawDays14).toBe(10);
    expect(r.tdd7).toBe(14);
    expect(r.snowDepthCm).toBe(-1);
    expect(r.physMid).toBe(0);
  });

  test('end of the cold spell (30 November)', () => {
    const r = rows[29];
    expect(r.dayOfSeason).toBe(90);
    expect(r.daysSinceFreezeUp).toBe(19);
    expect(r.fddSeason).toBe(200);
    expect(r.fddSinceFreezeUp).toBe(200);
    expect(r.tddSinceFreezeUp).toBe(0);
    expect(r.snowfallSeasonCm).toBe(10);
    expect(r.snowfallSinceFreezeUpCm).toBe(10);
    expect(r.snowfall14dCm).toBe(10);
    expect(r.snowDepthCm).toBe(7);
    expect(r.thawDays7).toBe(0);
    expect(r.thawDays14).toBe(0);
  });

  test('after three thaw days (3 December)', () => {
    const r = rows[32];
    expect(r.thawDays7).toBe(3);
    expect(r.thawDays14).toBe(3);
    expect(r.tdd7).toBe(9);
    expect(r.tddSinceFreezeUp).toBe(9);
    expect(r.fddSinceFreezeUp).toBe(200);
    // Days 19-32: all five snow days are inside the last 14.
    expect(r.snowfall14dCm).toBe(10);
  });

  test('the physics band is copied from the story', () => {
    rows.forEach((r, i) => {
      const d = story.days[i];
      expect([r.physLow, r.physMid, r.physHigh]).toEqual([d.ice.low, d.ice.mid, d.ice.high]);
      expect(r.physWhiteCm).toBe(d.whiteIceCm);
      expect(r.physSnowOnTopCm).toBe(d.snowOnTopCm);
    });
    expect(rows[29].physMid).toBeGreaterThan(0);
  });

  test('a day never depends on later weather', () => {
    const cut = 20;
    const short = weather.slice(0, cut + 1);
    const shortRows = seasonFeatures(short, POND, growIce(short, POND, short[cut].date));
    for (let i = 0; i <= cut; i++) expect(shortRows[i]).toEqual(rows[i]);
  });

  test('unsorted weather gives the same rows', () => {
    const shuffled = [...weather].reverse();
    expect(seasonFeatures(shuffled, POND, growIce(shuffled, POND, addDays(START, 37)))).toEqual(rows);
  });

  test('a missing mean temperature falls back to (min + max) / 2', () => {
    const w = fixture();
    w[15] = { ...w[15], tMean: Number.NaN };
    const r = seasonFeatures(w, POND, growIce(w, POND, addDays(START, 37)));
    expect(r[15].fddSeason).toBe(rows[15].fddSeason);
  });

  test('featuresOn picks one day and returns null for a day outside the story', () => {
    expect(featuresOn(weather, POND, story, '2026-11-30')).toEqual(rows[29]);
    expect(featuresOn(weather, POND, story, '2027-03-01')).toBeNull();
  });

  test('a story from other weather is refused', () => {
    expect(() => seasonFeatures(weather.slice(0, 10), POND, story)).toThrow();
  });

  test('toVector follows the exported column order', () => {
    const v = toVector(THICKNESS_FEATURES, rows[29]);
    expect(v).toHaveLength(THICKNESS_FEATURES.length);
    expect(v[THICKNESS_FEATURES.indexOf('fddSeason')]).toBe(200);
  });
});

describe('iceOnFeatures', () => {
  const weather = fixture();
  const story = growIce(weather, POND, addDays(START, 37));

  test('uses the weather up to the likely date only', () => {
    const f = iceOnFeatures(weather, POND, story)!;
    expect(Object.keys(f).sort()).toEqual([...ICE_ON_FEATURES].sort());
    expect(f.likelyDay).toBe(71); // 1 September to 11 November
    expect(f.earlyDay).toBe(71);
    expect(f.fddAtLikely).toBe(10);
    expect(f.meanT7BeforeLikely).toBe(2);
    expect(f.meanT30BeforeLikely).toBe(2); // only 10 days exist before it
    expect(f.snowfallBeforeLikelyCm).toBe(0);
  });

  test('equals the features of the weather cut at the likely date', () => {
    // The low track freezes after the likely date here, so lateDay is from later weather
    // unless it is held back.
    const f = iceOnFeatures(weather, POND, story)!;
    const likely = story.freezeUp.likely!;
    const late = story.freezeUp.late;
    const cut = weather.filter((d) => d.date <= likely);
    const cutStory = growIce(cut, POND, likely);
    expect(cutStory.freezeUp.likely).toBe(likely);
    expect(iceOnFeatures(cut, POND, cutStory)).toEqual(f);
    if (late !== null && late > likely) expect(f.lateDay).toBe(-1);
  });

  test('a late date after the likely date is not a feature', () => {
    const later: typeof story = { ...story, freezeUp: { ...story.freezeUp, late: addDays(story.freezeUp.likely!, 9) } };
    expect(iceOnFeatures(weather, POND, later)!.lateDay).toBe(-1);
    const same: typeof story = { ...story, freezeUp: { ...story.freezeUp, late: story.freezeUp.likely } };
    expect(iceOnFeatures(weather, POND, same)!.lateDay).toBe(71);
  });

  test('null when the physics model never freezes', () => {
    const warm = fixture().map((d) => ({ ...d, tMean: 5, tMin: 1, tMax: 9 }));
    expect(iceOnFeatures(warm, POND, growIce(warm, POND, warm[warm.length - 1].date))).toBeNull();
  });
});
