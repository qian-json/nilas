// Case 19: open water. Shore ice or skim ice beside a "no ice today" answer must not read as
// permission, so every open-water answer tells the person to stay off any ice they can see.
import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import { reviewStory } from '../../src/core/safety';
import { CAUTION_WORDS, SAY, answerSentences } from '../../src/app/ui/words';
import type { Band, CautionId, DayWeather, IceDay, IceStory, Lake } from '../../src/core/types';

const TODAY = '2026-11-20';
const OPEN: Band = { low: 0, mid: 0, high: 0 };
const STAY_OFF = /^Do not walk on any ice you can see on this lake\./;

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function day(date: string, ice: Band): IceDay {
  return { date, frozen: ice.high > 0, ice, whiteIceCm: 0, snowOnTopCm: 0, forecast: date === TODAY };
}

function story(bands: Band[], today = TODAY): IceStory {
  const days = bands.map((b, i) => day(addDays(today, i - bands.length + 1), b));
  const t = days[days.length - 1]!;
  return { freezeUp: { early: null, likely: null, late: null }, days, today: t, verdict: t.ice.high > 0 ? 'not-yet' : 'open-water' };
}

function weather(n: number, edit: (back: number) => Partial<DayWeather> = () => ({})): DayWeather[] {
  return Array.from({ length: n }, (_, i) => {
    const back = n - 1 - i;
    return { date: addDays(TODAY, -back), tMean: 6, tMin: 2, tMax: 10, snowfallCm: 0, snowDepthCm: 0, source: back === 0 ? 'forecast' : 'archive', ...edit(back) } as DayWeather;
  });
}

// Copy's Flesch-Kincaid formula (tests/ui/words.test.ts on overnight/copy), so this test fails
// here, before the merge, on a sentence that copy's guard would fail after it.
const ONE_SYLLABLE = new Set(['nilas', 'minnesota', 'dnr', 'openstreetmap', 'open-meteo']);
function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[.,:;!?()"']/g, '');
  if (/^\d/.test(w) || ONE_SYLLABLE.has(w)) return 1;
  if (/^[A-Z]{2,}$/.test(word)) return word.length;
  const letters = w.replace(/[^a-z]/g, '');
  if (letters.length <= 3) return 1;
  const core = letters.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (core.match(/[aeiouy]{1,2}/g) ?? []).length);
}
function gradeLevel(sentence: string): number {
  const words = sentence.match(/[A-Za-z0-9][A-Za-z0-9.'-]*/g) ?? [];
  const syl = words.reduce((a, w) => a + syllables(w.replace(/\.$/, '')), 0);
  return 0.39 * words.length + (11.8 * syl) / words.length - 15.59;
}
const sentencesOf = (text: string) => (text.match(/(?:[^.!?]|\.(?=\d))+(?:[.!?]|$)/g) ?? []).map((s) => s.trim()).filter(Boolean);

describe('the review adds the stay-off caution to every open-water answer', () => {
  test('open water at both ends of today: the caution, and nothing else', () => {
    const s = reviewStory(story([OPEN, OPEN]), TODAY);
    expect(s.verdict).toBe('open-water');
    expect(s.cautions).toEqual(['ice-on-open-water']);
  });

  test('open water with no row before today', () => {
    const s = reviewStory(story([OPEN]), TODAY);
    expect(s.verdict).toBe('open-water');
    expect(s.cautions).toEqual(['ice-on-open-water']);
  });

  test('the day the last ice melts: the caution comes first, then melts-today', () => {
    const s = reviewStory(story([{ low: 2, mid: 4, high: 6 }, OPEN]), TODAY);
    expect(s.verdict).toBe('open-water');
    expect(s.cautions).toEqual(['ice-on-open-water', 'melts-today']);
  });

  test('a filled day of weather on open water: the caution comes first, then filled-weather', () => {
    const w = weather(10, (back) => (back === 0 ? { filled: true } : {}));
    const s = reviewStory(story([OPEN, OPEN]), TODAY, w);
    expect(s.verdict).toBe('open-water');
    expect(s.cautions?.[0]).toBe('ice-on-open-water');
    expect(s.cautions).toContain('filled-weather');
  });

  test('every band with no ice at the end of today gets it, whatever came before', () => {
    let seed = 7;
    const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let k = 0; k < 300; k++) {
      const prevHigh = r() < 0.5 ? 0 : r() * 20;
      const prev: Band = { low: 0, mid: prevHigh / 2, high: prevHigh };
      const s = reviewStory({ ...story([prev, OPEN]), verdict: r() < 0.5 ? 'maybe-drill' : 'open-water' }, TODAY);
      expect(s.verdict).toBe('open-water');
      expect(s.cautions?.[0]).toBe('ice-on-open-water');
      expect(s.cautions?.filter((c) => c === 'ice-on-open-water')).toHaveLength(1);
    }
  });

  test('not on an answer with ice in the band', () => {
    const thin = reviewStory(story([{ low: 1, mid: 2, high: 3 }, { low: 1, mid: 2, high: 3 }]), TODAY);
    expect(thin.verdict).toBe('not-yet');
    expect(thin.cautions).not.toContain('ice-on-open-water');
  });

  test('not on an old open-water row (stale: not yet) or on salt water (not yet)', () => {
    const stale = reviewStory(story([OPEN, OPEN], '2026-11-17'), TODAY);
    expect(stale.verdict).toBe('not-yet');
    expect(stale.cautions).not.toContain('ice-on-open-water');
    const sea = reviewStory(story([OPEN, OPEN]), TODAY, undefined, { name: 'Chesapeake Bay', waterTag: 'natural=bay', salt: 'tidal' });
    expect(sea.verdict).toBe('not-yet');
    expect(sea.cautions).not.toContain('ice-on-open-water');
  });

  test('growIce on a warm autumn gives open water with the caution', () => {
    const lake: Pick<Lake, 'depthClass' | 'areaKm2' | 'center'> = { depthClass: 'small', areaKm2: 2, center: { lat: 46.5, lon: -94.3 } };
    const s = growIce(weather(40), lake, TODAY);
    expect(s.verdict).toBe('open-water');
    expect(s.cautions?.[0]).toBe('ice-on-open-water');
  });
});

describe('answerSentences puts the stay-off sentence right after the open-water sentence', () => {
  const open = (cautions?: CautionId[]): Pick<IceStory, 'verdict' | 'heldBack' | 'cautions'> =>
    cautions === undefined ? { verdict: 'open-water', heldBack: null } : { verdict: 'open-water', heldBack: null, cautions };

  test('a reviewed open-water story', () => {
    const s = reviewStory(story([OPEN, OPEN]), TODAY);
    expect(answerSentences(s, null)).toEqual([SAY.verdictOpenWater, CAUTION_WORDS['ice-on-open-water']]);
  });

  test('melts-today included: open water, stay off, then melts-today', () => {
    const s = reviewStory(story([{ low: 2, mid: 4, high: 6 }, OPEN]), TODAY);
    expect(answerSentences(s, null)).toEqual([SAY.verdictOpenWater, CAUTION_WORDS['ice-on-open-water'], CAUTION_WORDS['melts-today']]);
  });

  test('second even when the caution list has it later, and shown once', () => {
    expect(answerSentences(open(['melts-today', 'ice-on-open-water']), null)).toEqual([
      SAY.verdictOpenWater,
      CAUTION_WORDS['ice-on-open-water'],
      CAUTION_WORDS['melts-today'],
    ]);
  });

  test('an open-water story that skipped the review still gets it (the more cautious side)', () => {
    expect(answerSentences(open(), null)).toEqual([SAY.verdictOpenWater, CAUTION_WORDS['ice-on-open-water']]);
    expect(answerSentences(open([]), null)).toEqual([SAY.verdictOpenWater, CAUTION_WORDS['ice-on-open-water']]);
  });

  test('not on other answers', () => {
    const amount = SAY.iceAmount(4, 10, 12, 24);
    expect(answerSentences({ verdict: 'maybe-drill', heldBack: null, cautions: [] }, amount).join(' ')).not.toContain(CAUTION_WORDS['ice-on-open-water']);
    expect(answerSentences({ verdict: 'not-yet', heldBack: null, cautions: [] }, amount).join(' ')).not.toContain(CAUTION_WORDS['ice-on-open-water']);
    expect(answerSentences({ verdict: 'not-yet', heldBack: { reason: 'stale-weather', lowCm: 0 }, cautions: [] }, null).join(' ')).not.toContain(
      CAUTION_WORDS['ice-on-open-water'],
    );
  });
});

describe('the stay-off sentence', () => {
  const s = () => CAUTION_WORDS['ice-on-open-water'];

  test('gives the action first and names its source beside the 4 inches', () => {
    expect(s()).toMatch(STAY_OFF);
    expect(s()).toMatch(/Minnesota DNR says that ice near shore can be weaker than ice farther out\./);
    expect(s()).toMatch(/4 inches \(10 cm\)/);
  });

  test('every sentence reads at grade 7 or lower and says nothing the ice will hold', () => {
    const parts = sentencesOf(s());
    expect(parts.length).toBeGreaterThanOrEqual(2);
    for (const p of parts) expect(gradeLevel(p), p).toBeLessThanOrEqual(7);
    expect(s().toLowerCase()).not.toMatch(/safe|solid|good to go|trust|guarantee|will hold|strong enough/);
    expect(s()).not.toMatch(/[—–→←…~]|\b[A-Z]{4,}\b/);
    for (const w of s().toLowerCase().match(/[a-z]+/g) ?? []) expect(w).not.toMatch(/^[a-z]{2,}ly$/);
  });
});
