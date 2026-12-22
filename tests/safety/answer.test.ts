// answerSentences: every sentence of today's answer the screen shows, with the
// safety review's held-back reason and cautions. The screen calls it once.
import { describe, expect, test } from 'vitest';
import { iceAmountText } from '../../src/app/ui/format';
import { CAUTION_WORDS, HELD_BACK_WORDS, SAFETY_SAY, SAY, answerSentences } from '../../src/app/ui/words';
import { reviewStory } from '../../src/core/safety';
import type { Band, CautionId, DayWeather, HeldBack, IceDay, IceStory, Verdict } from '../../src/core/types';

const AMOUNT = SAY.iceAmount(4, 10, 12, 24);
// The not-yet sentence for total ice. False on a held-back answer, whose low end reaches 4 inches.
// (The white-ice and grows-today reasons say "the low end ... is under 4 inches" for counted or
// start-of-today ice, which is true, so the check names the not-yet sentence itself.)
// The grows-today reason says "The low end of this estimate is below 4 inches (10 cm) at the start
// of today.", which is true, so the pattern ends at the not-yet sentence's full stop.
const UNDER_4 = /The low end of this estimate(, [^,]+,)? is (under|below) (4 inches|the 4-inch) \(10 cm\)( minimum)?\./;

function story(verdict: Verdict, heldBack?: HeldBack | null, cautions?: CautionId[]): IceStory {
  const ice: Band = verdict === 'open-water' ? { low: 0, mid: 0, high: 0 } : { low: 12, mid: 18, high: 24 };
  const today: IceDay = { date: '2027-01-20', frozen: verdict !== 'open-water', ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: true };
  const s: IceStory = { freezeUp: { early: null, likely: null, late: null }, days: [today], today, verdict };
  if (heldBack !== undefined) s.heldBack = heldBack;
  if (cautions !== undefined) s.cautions = cautions;
  return s;
}

describe('answerSentences', () => {
  test('a held-back answer (thaw, low end 12 cm) gives the held-back sentence and never says under 4 inches', () => {
    const out = answerSentences(story('not-yet', { reason: 'thaw', lowCm: 12 }, []), AMOUNT);
    const text = out.join(' ');
    expect(text).not.toMatch(UNDER_4);
    expect(text).not.toMatch(/under 4 inches/);
    expect(text).toContain(HELD_BACK_WORDS.thaw);
    expect(out[0]).toBe(SAFETY_SAY.verdictHeldBack(AMOUNT, 'thaw'));
    expect(out).toHaveLength(1);
  });

  test('every held-back reason gives its own sentence and no "under 4 inches"', () => {
    for (const reason of Object.keys(HELD_BACK_WORDS) as HeldBack['reason'][]) {
      const text = answerSentences(story('not-yet', { reason, lowCm: 12 }), AMOUNT).join(' ');
      // copy 43f598d spells out DNR at its first mention, inside the reason when the reason names a
      // DNR; the water-body and stale-weather answers show the reason as written.
      const why = HELD_BACK_WORDS[reason];
      expect([why, why.replace('DNR', 'DNR (Department of Natural Resources)')].some((w) => text.includes(w)), reason).toBe(true);
      expect(text, reason).not.toMatch(UNDER_4);
      expect(text, reason).toMatch(/Do not walk on this ice\./);
    }
  });

  test('without a held-back reason each verdict gives the sentence verdictText gives', () => {
    expect(answerSentences(story('maybe-drill', null, []), AMOUNT)).toEqual([SAY.verdictMaybe(AMOUNT)]);
    expect(answerSentences(story('not-yet', null, []), AMOUNT)).toEqual([SAY.verdictNotYet(AMOUNT)]);
    // Open water always adds the stay-off sentence (case 19, tests/safety/openwater.test.ts).
    expect(answerSentences(story('open-water', null, []), null)).toEqual([SAY.verdictOpenWater, CAUTION_WORDS['ice-on-open-water']]);
  });

  test('stories from before the review (no heldBack, no cautions fields) still work', () => {
    expect(answerSentences(story('maybe-drill'), AMOUNT)).toEqual([SAY.verdictMaybe(AMOUNT)]);
    expect(answerSentences(story('not-yet'), AMOUNT)).toEqual([SAY.verdictNotYet(AMOUNT)]);
  });

  test('no amount for today gives the no-data sentence, held back or not, and keeps the cautions', () => {
    expect(answerSentences(story('not-yet'), null)).toEqual([SAY.verdictNoData]);
    expect(answerSentences(story('maybe-drill'), null)).toEqual([SAY.verdictNoData]);
    expect(answerSentences(story('not-yet', { reason: 'thaw', lowCm: 12 }, ['cold-drop']), null)).toEqual([
      SAY.verdictNoData,
      CAUTION_WORDS['cold-drop'],
    ]);
  });

  test('cautions follow the answer, one sentence each, in the order the review gave them', () => {
    expect(answerSentences(story('maybe-drill', null, ['white-ice-counted', 'cold-drop']), AMOUNT)).toEqual([
      SAY.verdictMaybe(AMOUNT),
      CAUTION_WORDS['white-ice-counted'],
      CAUTION_WORDS['cold-drop'],
    ]);
    expect(answerSentences(story('not-yet', { reason: 'new-ice', lowCm: 11 }, ['cold-drop']), AMOUNT)).toEqual([
      SAFETY_SAY.verdictHeldBack(AMOUNT, 'new-ice'),
      CAUTION_WORDS['cold-drop'],
    ]);
  });

  test('open water shows its caution too (the last ice melts during today)', () => {
    const out = answerSentences(story('open-water', null, ['melts-today']), null);
    expect(out).toEqual([SAY.verdictOpenWater, CAUTION_WORDS['ice-on-open-water'], CAUTION_WORDS['melts-today']]);
    expect(out.join(' ')).toMatch(/Do not walk on any ice that is left\./);
  });

  test('a caution id with no sentence is left out, not shown as "undefined"', () => {
    const out = answerSentences(story('maybe-drill', null, ['no-such-caution' as CautionId]), AMOUNT);
    expect(out).toEqual([SAY.verdictMaybe(AMOUNT)]);
  });

  test('no sentence calls ice safe or says it will hold', () => {
    const all = [
      ...answerSentences(story('maybe-drill', null, ['white-ice-counted', 'cold-drop']), AMOUNT),
      ...answerSentences(story('not-yet', { reason: 'slush', lowCm: 15 }, ['cold-drop']), AMOUNT),
      ...answerSentences(story('open-water', null, ['melts-today']), null),
    ];
    for (const s of all) expect(s.toLowerCase(), s).not.toMatch(/safe|will hold|strong enough|guarantee/);
  });
});

describe('answerSentences on a reviewed story, as the screen builds it', () => {
  const TODAY = '2027-01-20';
  const addDays = (date: string, n: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  test('thick ice with a whole day above freezing today: held back as thaw, no "under 4 inches" on screen', () => {
    const days: IceDay[] = [{ date: addDays(TODAY, -41), frozen: false, ice: { low: 0, mid: 0, high: 0 }, whiteIceCm: 0, snowOnTopCm: 0, forecast: false }];
    for (let back = 40; back >= 0; back--) {
      const low = 30 - back * 0.25;
      days.push({ date: addDays(TODAY, -back), frozen: true, ice: { low, mid: low + 8, high: low + 16 }, whiteIceCm: 0, snowOnTopCm: 0, forecast: back === 0 });
    }
    const weather: DayWeather[] = [];
    for (let back = 41; back >= 0; back--) {
      weather.push({
        date: addDays(TODAY, -back),
        tMean: back === 0 ? 3 : -12,
        tMin: back === 0 ? 1 : -16,
        tMax: back === 0 ? 5 : -8,
        snowfallCm: 0,
        snowDepthCm: 5,
        source: back === 0 ? 'forecast' : 'archive',
      });
    }
    const input: IceStory = { freezeUp: { early: days[1]!.date, likely: days[1]!.date, late: days[1]!.date }, days, today: days[days.length - 1]!, verdict: 'maybe-drill' };
    const reviewed = reviewStory(input, TODAY, weather);
    expect(reviewed.verdict).toBe('not-yet');
    expect(reviewed.heldBack?.reason).toBe('thaw');

    // The one line the screen runs.
    const out = answerSentences(reviewed, reviewed.today ? iceAmountText(reviewed.today.ice) : null);
    expect(out[0]).toMatch(/^Nilas estimates \d+ to \d+ inches \(\d+ to \d+ cm\) of ice on this lake today\. Do not walk on this ice\./);
    expect(out.join(' ')).toContain(HELD_BACK_WORDS.thaw);
    expect(out.join(' ')).not.toMatch(UNDER_4);
    expect(out.join(' ')).not.toMatch(/under 4 inches/);
  });
});
