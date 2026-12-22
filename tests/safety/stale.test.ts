// Stale and filled weather near today. Case 15 in notes/safety-cases.md.
// A weather feed that ends before today gives an old day's ice as today's; a day
// the weather module filled (or a day missing from the weather) hides any snow,
// rain or thaw on it.
import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import { gapNearToday, reviewStory, staleDays, verdictOnDay } from '../../src/core/safety';
import { HELD_BACK_WORDS, CAUTION_WORDS, answerSentences } from '../../src/app/ui/words';
import type { Band, DayWeather, IceDay, IceStory, Lake } from '../../src/core/types';

const TODAY = '2027-01-20';

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Thick, steady, growing ice from 41 days before today; `lastBack` is how many days before today the rows end. */
function thickStory(lastBack = 0, edit: (d: IceDay, back: number) => Partial<IceDay> = () => ({})): IceStory {
  const days: IceDay[] = [];
  days.push({ date: addDays(TODAY, -41), frozen: false, ice: { low: 0, mid: 0, high: 0 }, whiteIceCm: 0, snowOnTopCm: 0, forecast: false });
  for (let back = 40; back >= lastBack; back--) {
    const low = 30 - back * 0.25;
    const ice: Band = { low, mid: low + 8, high: low + 16 };
    const d: IceDay = { date: addDays(TODAY, -back), frozen: true, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: back < 0 };
    days.push({ ...d, ...edit(d, back) });
  }
  const last = days[days.length - 1]!;
  return { freezeUp: { early: days[1]!.date, likely: days[1]!.date, late: days[1]!.date }, days, today: last, verdict: 'maybe-drill' };
}

/** Cold dry weather from 41 days before today to `lastBack` days before today; `edit` changes one day. */
function coldWeather(lastBack = 0, edit: (back: number) => Partial<DayWeather> = () => ({})): DayWeather[] {
  const out: DayWeather[] = [];
  for (let back = 41; back >= lastBack; back--) {
    const w: DayWeather = {
      date: addDays(TODAY, -back),
      tMean: -12,
      tMin: -16,
      tMax: -8,
      snowfallCm: 0,
      snowDepthCm: 5,
      source: back <= 0 ? 'forecast' : 'archive',
    };
    out.push({ ...w, ...edit(back) });
  }
  return out;
}

const lake = (cls: Lake['depthClass'] = 'small'): Pick<Lake, 'depthClass' | 'areaKm2' | 'center'> => ({
  depthClass: cls,
  areaKm2: 2,
  center: { lat: 46, lon: -94 },
});

describe('stale weather: the row for the answer is older than today', () => {
  test('control: rows through today give maybe with no reason', () => {
    const r = reviewStory(thickStory(), TODAY, coldWeather());
    expect(r.verdict).toBe('maybe-drill');
    expect(r.heldBack).toBeNull();
    expect(r.cautions).toEqual([]);
  });

  test('a story whose last row is 3 days before today gives not yet, reason stale-weather', () => {
    const r = reviewStory(thickStory(3), TODAY, coldWeather(3));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('stale-weather');
    expect(r.heldBack?.weatherEndsOn).toBe(addDays(TODAY, -3));
    expect(r.heldBack?.daysBehind).toBe(3);
    // Nothing is known about the start of today.
    expect(r.heldBack?.lowCm).toBe(0);
    // The old row stays the story's today, so the screen can show which night the numbers are for.
    expect(r.today?.date).toBe(addDays(TODAY, -3));
  });

  test('a last row 1 day before today is stale too', () => {
    const r = reviewStory(thickStory(1), TODAY, coldWeather(1));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('stale-weather');
    expect(r.heldBack?.daysBehind).toBe(1);
  });

  test('rows after today but none dated today: stale (the answer would be yesterday\'s)', () => {
    const s = thickStory(-5);
    s.days = s.days.filter((d) => d.date !== TODAY);
    const w = coldWeather(-5).filter((x) => x.date !== TODAY);
    const r = reviewStory(s, TODAY, w);
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('stale-weather');
    expect(r.heldBack?.weatherEndsOn).toBe(addDays(TODAY, -1));
  });

  test('an old row with open water gives not yet, not open water', () => {
    const r = reviewStory(thickStory(4, () => ({ frozen: false, ice: { low: 0, mid: 0, high: 0 } })), TODAY, coldWeather(4));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('stale-weather');
  });

  test('an old row with thin ice (not yet already) still names the reason', () => {
    const r = reviewStory(thickStory(2, () => ({ ice: { low: 2, mid: 4, high: 6 } })), TODAY, coldWeather(2));
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('stale-weather');
  });

  test('a water-body reason outranks stale weather', () => {
    const salty = { ring: [], salt: 'salt' as const, waterTag: 'natural=water', name: 'Great Salt Lake' };
    const r = reviewStory(thickStory(3), TODAY, coldWeather(3), salty);
    expect(r.heldBack?.reason).toBe('salt-water');
  });

  test('staleDays counts whole days from the row to today', () => {
    expect(staleDays('2027-01-17', TODAY)).toBe(3);
    expect(staleDays(TODAY, TODAY)).toBe(0);
    expect(staleDays('2026-12-31', '2027-01-01')).toBe(1);
  });

  test('growIce on weather that ends 3 days before today gives not yet, reason stale-weather', () => {
    const r = growIce(coldWeather(3), lake(), TODAY);
    expect(r.verdict).toBe('not-yet');
    expect(r.heldBack?.reason).toBe('stale-weather');
    expect(r.today?.date).toBe(addDays(TODAY, -3));
  });

  test('growIce on the same weather through today is not held back for staleness', () => {
    const r = growIce(coldWeather(-3), lake(), TODAY);
    expect(r.heldBack?.reason).not.toBe('stale-weather');
  });

  test('the replay (verdictOnDay on a date with a row) is not stale', () => {
    const s = thickStory(-3);
    const r = verdictOnDay(s, TODAY, coldWeather(-3));
    expect(r.heldBack?.reason).not.toBe('stale-weather');
  });
});

describe('the stale-weather answer on screen', () => {
  const stale = (back: number) => reviewStory(thickStory(back), TODAY, coldWeather(back));

  test('says the date the weather ends and how many days old it is, with no amount for today', () => {
    const out = answerSentences(stale(3), '7 to 11 inches (18 to 28 cm)');
    const text = out.join(' ');
    expect(out[0]).toMatch(/^Nilas has no weather for this lake for today, so it has no estimate of the ice today\. Do not walk on this ice\. /);
    expect(text).toContain('The last day of weather that Nilas has is 17 January 2027, 3 days before today.');
    expect(text).not.toContain('inches (18 to 28 cm)');
    expect(text).not.toMatch(/under 4 inches|below 4 inches/);
  });

  test('1 day old says "1 day"', () => {
    expect(answerSentences(stale(1), 'x').join(' ')).toContain('The last day of weather that Nilas has is 19 January 2027, 1 day before today.');
  });

  test('with no date on the reason the sentence still stands, with no date', () => {
    const s = stale(3);
    const out = answerSentences({ ...s, heldBack: { reason: 'stale-weather', lowCm: 0 } }, 'x');
    expect(out[0]).toBe(HELD_BACK_WORDS['stale-weather']);
    expect(out[0]).toMatch(/Do not walk on this ice\./);
  });
});

describe('filled or missing weather today or yesterday: a caution', () => {
  test('a filled day yesterday adds the caution filled-weather and keeps the answer', () => {
    const r = reviewStory(thickStory(), TODAY, coldWeather(0, (b) => (b === 1 ? { filled: true } : {})));
    expect(r.verdict).toBe('maybe-drill');
    expect(r.cautions).toContain('filled-weather');
  });

  test('a filled day today adds the caution', () => {
    const r = reviewStory(thickStory(), TODAY, coldWeather(0, (b) => (b === 0 ? { filled: true } : {})));
    expect(r.cautions).toContain('filled-weather');
  });

  test('a filled day 2 days before today does not', () => {
    const r = reviewStory(thickStory(), TODAY, coldWeather(0, (b) => (b === 2 ? { filled: true } : {})));
    expect(r.cautions).not.toContain('filled-weather');
  });

  test('a day missing from the weather yesterday adds the caution', () => {
    const w = coldWeather().filter((x) => x.date !== addDays(TODAY, -1));
    const r = reviewStory(thickStory(), TODAY, w);
    expect(r.cautions).toContain('filled-weather');
  });

  test('no weather given: no caution (nothing to judge)', () => {
    expect(reviewStory(thickStory(), TODAY).cautions).not.toContain('filled-weather');
  });

  test('a season that starts today has no gap before it', () => {
    expect(gapNearToday(coldWeather(0).filter((x) => x.date === TODAY), TODAY)).toBe(false);
  });

  test('the caution goes on not-yet and open-water answers too', () => {
    const thin = reviewStory(thickStory(0, () => ({ ice: { low: 2, mid: 4, high: 6 } })), TODAY, coldWeather(0, (b) => (b === 1 ? { filled: true } : {})));
    expect(thin.verdict).toBe('not-yet');
    expect(thin.cautions).toContain('filled-weather');
    const open = reviewStory(thickStory(0, () => ({ frozen: false, ice: { low: 0, mid: 0, high: 0 } })), TODAY, coldWeather(0, (b) => (b === 0 ? { filled: true } : {})));
    expect(open.verdict).toBe('open-water');
    expect(open.cautions).toContain('filled-weather');
  });

  test('a stale answer does not add the caution as well (it already says the weather is missing)', () => {
    const r = reviewStory(thickStory(3), TODAY, coldWeather(3));
    expect(r.cautions).not.toContain('filled-weather');
  });

  test('growIce passes the flag through: a filled day yesterday gives the caution', () => {
    const r = growIce(coldWeather(-3, (b) => (b === 1 ? { filled: true } : {})), lake(), TODAY);
    expect(r.cautions).toContain('filled-weather');
  });

  test('the caution sentence says which days, names Open-Meteo and what does not show', () => {
    const s = CAUTION_WORDS['filled-weather'];
    expect(s).toMatch(/Open-Meteo has no weather for this lake for today or the day before\./);
    expect(s).toMatch(/Snow, rain or a thaw on that day does not show in this estimate\./);
    const r = reviewStory(thickStory(), TODAY, coldWeather(0, (b) => (b === 1 ? { filled: true } : {})));
    expect(answerSentences(r, 'x')).toContain(s);
  });
});
