// The band readout: low, middle and high in inches and cm, and the words around it.
import { describe, expect, test } from 'vitest';
import { bandAriaText, bandParts, bandText } from '../../src/app/ui/format';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import { estimateState, shortAnswer } from '../../src/app/ui/screenState';
import { BAND_WORDS, VERDICT_SHORT, WORDS } from '../../src/app/ui/words';
import { growIce } from '../../src/core/ice';
import { loadSnapshot } from '../../src/data';

describe('bandText', () => {
  test('low rounds down, high rounds up, middle to the nearest, in both units', () => {
    expect(bandText({ low: 8.2, mid: 11.6, high: 12.9 })).toEqual({
      low: { inches: '3 in', cm: '8 cm' },
      mid: { inches: '5 in', cm: '12 cm' },
      high: { inches: '6 in', cm: '13 cm' },
    });
  });

  test('a low end under 10 cm reads under 4 in', () => {
    // 9.9 cm is 3.90 in.
    const t = bandText({ low: 9.9, mid: 14, high: 19 });
    expect(t?.low).toEqual({ inches: '3 in', cm: '9 cm' });
    expect(t?.mid).toEqual({ inches: '6 in', cm: '14 cm' });
    expect(t?.high).toEqual({ inches: '8 in', cm: '19 cm' });
  });

  test('a low end of 10 cm or more stays at 4 in, the same side of the line as the verdict', () => {
    // 10.05 cm is 3.96 in, which would round down to 3.
    expect(bandText({ low: 10.05, mid: 10.1, high: 12 })?.low).toEqual({ inches: '4 in', cm: '10 cm' });
    expect(bandText({ low: 10.05, mid: 10.1, high: 12 })?.mid).toEqual({ inches: '4 in', cm: '10 cm' });
  });

  test('no ice: null, and the readout says "No ice"', () => {
    expect(bandText({ low: 0, mid: 0, high: 0 })).toBeNull();
    expect(bandText({ low: 0, mid: 0.1, high: 0.3 })).toBeNull();
    expect(bandText({ low: Number.NaN, mid: Number.NaN, high: Number.NaN })).toBeNull();
    expect(bandAriaText({ low: 0, mid: 0, high: 0 })).toBe(WORDS.noIce);
  });

  test('thin ice: zero at the low end, one inch at the top', () => {
    expect(bandText({ low: -1, mid: 0.4, high: 1.2 })).toEqual({
      low: { inches: '0 in', cm: '0 cm' },
      mid: { inches: '0 in', cm: '0 cm' },
      high: { inches: '1 in', cm: '2 cm' },
    });
  });

  test('the middle never falls outside the rounded ends, and a missing middle sits halfway', () => {
    for (const b of [
      { low: 10.0, mid: 10.0, high: 10.2 },
      { low: 5, mid: 30, high: 12 },
      { low: 5, mid: -2, high: 12 },
    ]) {
      const p = bandParts(b)!;
      expect(p.mid.inches).toBeGreaterThanOrEqual(p.low.inches);
      expect(p.mid.inches).toBeLessThanOrEqual(p.high.inches);
      expect(p.mid.cm).toBeGreaterThanOrEqual(p.low.cm);
      expect(p.mid.cm).toBeLessThanOrEqual(p.high.cm);
    }
    expect(bandParts({ low: 10, mid: Number.NaN, high: 20 })?.mid).toEqual({ inches: 6, cm: 15 });
  });
});

describe('band words', () => {
  test('screen readers hear one sentence per number, with units written out', () => {
    expect(bandAriaText({ low: 2.6, mid: 7.7, high: 12.9 })).toBe(
      'The low estimate is 1 inch (2 cm). The middle estimate is 3 inches (8 cm). The high estimate is 6 inches (13 cm).',
    );
  });

  test('the label says it is an estimate and which day', () => {
    expect(BAND_WORDS.label('today', '22 December')).toBe('Estimated ice thickness on 22 December');
    expect(BAND_WORDS.label('past', '14 December')).toBe('Estimated ice thickness on 14 December');
    expect(BAND_WORDS.label('forecast', '28 December')).toBe('Estimated ice thickness on 28 December, from the forecast');
  });

  test('no new string says safe, and none uses a dash or an arrow', () => {
    const strings = [
      BAND_WORDS.low, BAND_WORDS.mid, BAND_WORDS.high,
      BAND_WORDS.label('today', '1 January'), BAND_WORDS.label('past', '1 January'), BAND_WORDS.label('forecast', '1 January'),
      bandAriaText({ low: 12, mid: 15, high: 20 }),
      ...Object.values(VERDICT_SHORT),
    ];
    for (const s of strings) {
      expect(s.toLowerCase()).not.toContain('safe');
      expect(s).not.toMatch(/[\u2013\u2014\u2192]|->/);
    }
  });
});

// The saved copies of the demo lakes: each gives an answer sentence and a band that agree.
for (const d of DEMO_LAKES) {
  test(`saved copy of ${d.name}: the answer and the band agree`, async () => {
    const s = (await loadSnapshot(d.name))!;
    const story = growIce(s.weather, s.lake, s.savedOn);
    const state = estimateState(story, 'saved');
    expect(Object.values(VERDICT_SHORT)).toContain(shortAnswer(state.name));
    const band = story.today?.ice ?? null;
    const t = band && story.today?.frozen ? bandText(band) : null;
    if (story.verdict === 'maybe-drill') {
      // "Drill a hole and measure the ice" only when the low end reaches 4 inches.
      expect(t).not.toBeNull();
      expect(bandParts(band!)!.low.inches).toBeGreaterThanOrEqual(4);
    }
    if (t) expect(bandAriaText(band!)).toMatch(/^The low estimate is \d+ inch(es)? \(\d+ cm\)\./);
  });
}
