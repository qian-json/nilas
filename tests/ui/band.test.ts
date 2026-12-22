// Low, middle and high in inches and cm, and the answers of the demo lakes.
import { describe, expect, test } from 'vitest';
import { bandParts } from '../../src/app/ui/format';
import { DEMO_LAKES } from '../../src/app/ui/demo';
import { answerFor } from '../../src/app/ui/answer';
import { VERDICT_SHORT } from '../../src/app/ui/words';
import { growIce } from '../../src/core/ice';
import { loadSnapshot } from '../../src/data';

describe('bandParts', () => {
  test('low rounds down, high rounds up, middle to the nearest, in both units', () => {
    expect(bandParts({ low: 8.2, mid: 11.6, high: 12.9 })).toEqual({
      low: { inches: 3, cm: 8 },
      mid: { inches: 5, cm: 12 },
      high: { inches: 6, cm: 13 },
    });
  });

  test('a low end under 10 cm reads under 4 in', () => {
    // 9.9 cm is 3.90 in.
    const t = bandParts({ low: 9.9, mid: 14, high: 19 });
    expect(t?.low).toEqual({ inches: 3, cm: 9 });
    expect(t?.mid).toEqual({ inches: 6, cm: 14 });
    expect(t?.high).toEqual({ inches: 8, cm: 19 });
  });

  test('a low end of 10 cm or more stays at 4 in, the same side of the line as the verdict', () => {
    // 10.05 cm is 3.96 in, which would round down to 3.
    expect(bandParts({ low: 10.05, mid: 10.1, high: 12 })?.low).toEqual({ inches: 4, cm: 10 });
    expect(bandParts({ low: 10.05, mid: 10.1, high: 12 })?.mid).toEqual({ inches: 4, cm: 10 });
  });

  test('no ice: null', () => {
    expect(bandParts({ low: 0, mid: 0, high: 0 })).toBeNull();
    expect(bandParts({ low: 0, mid: 0.1, high: 0.3 })).toBeNull();
    expect(bandParts({ low: Number.NaN, mid: Number.NaN, high: Number.NaN })).toBeNull();
  });

  test('thin ice: zero at the low end, one inch at the top', () => {
    expect(bandParts({ low: -1, mid: 0.4, high: 1.2 })).toEqual({
      low: { inches: 0, cm: 0 },
      mid: { inches: 0, cm: 0 },
      high: { inches: 1, cm: 2 },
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

// The saved copies of the demo lakes: each gives an answer sentence and a band that agree.
for (const d of DEMO_LAKES) {
  test(`saved copy of ${d.name}: the answer and the band agree`, async () => {
    const s = (await loadSnapshot(d.name))!;
    const story = growIce(s.weather, s.lake, s.savedOn);
    const a = answerFor(story, s.savedOn, s.savedOn, 'saved');
    expect([a.headline, a.sub]).toContain(VERDICT_SHORT[story.verdict]);
    const band = story.today?.ice ?? null;
    const t = band && story.today?.frozen ? bandParts(band) : null;
    if (story.verdict === 'maybe-drill') {
      // "Drill a hole and measure the ice" only when the low end reaches 4 inches.
      expect(t).not.toBeNull();
      expect(bandParts(band!)!.low.inches).toBeGreaterThanOrEqual(4);
    }
  });
}
