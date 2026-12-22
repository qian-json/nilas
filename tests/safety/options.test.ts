// The slush options the replay measures for Jason's decision (notes/safety-cases.md, case 7, S-TUNED).
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { SLUSH_OPTIONS, appLake, applySlushOption, tallyAnswers, type ReplayAnswer } from '../../scripts/safety/options';

const day = (date: string, slush?: { low: number; mid: number }): IceDay =>
  ({
    date,
    ice: { low: 20, mid: 25, high: 30 },
    whiteIceCm: 0,
    snowCm: 0,
    ...(slush ? { slushCm: slush } : {}),
  }) as unknown as IceDay;

const story = (days: IceDay[]): IceStory => ({ days, today: days[days.length - 1]!, verdict: 'maybe-drill' }) as unknown as IceStory;

describe('applySlushOption', () => {
  const s = story([day('2024-01-01', { low: 0, mid: 3 }), day('2024-01-02', { low: 6, mid: 2 }), day('2024-01-03')]);

  test('hold keeps every slush figure', () => {
    expect(applySlushOption(s, 'hold')).toBe(s);
  });

  test('caution removes slush from every day, so the slush rule cannot fire', () => {
    const out = applySlushOption(s, 'caution');
    expect(out.days.every((d) => d.slushCm === undefined)).toBe(true);
    expect(out.days.map((d) => d.ice)).toEqual(s.days.map((d) => d.ice));
  });

  test('hold-5cm keeps slush only on days where the low or middle run holds 5 cm or more', () => {
    const out = applySlushOption(s, 'hold-5cm');
    expect(out.days[0]!.slushCm).toBeUndefined();
    expect(out.days[1]!.slushCm).toEqual({ low: 6, mid: 2 });
    expect(out.days[2]!.slushCm).toBeUndefined();
  });

  test('the input story is not changed', () => {
    applySlushOption(s, 'caution');
    expect(s.days[0]!.slushCm).toEqual({ low: 0, mid: 3 });
  });

  test('three options, the current rule first', () => {
    expect(SLUSH_OPTIONS[0]).toBe('hold');
    expect(SLUSH_OPTIONS).toHaveLength(3);
  });
});

describe('tallyAnswers', () => {
  const a = (measuredCm: number, verdict: IceStory['verdict'], reason?: string, slushHeldNow = false): ReplayAnswer => ({
    measuredCm,
    verdict,
    heldBack: reason ?? null,
    slushHeldNow,
  });

  test('counts maybe answers, maybe under 10 cm, holds by reason and holds on 10 cm or more', () => {
    const t = tallyAnswers(
      [a(5, 'maybe-drill'), a(12, 'maybe-drill'), a(15, 'not-yet', 'slush'), a(8, 'not-yet', 'slush'), a(20, 'not-yet', 'thaw'), a(0, 'open-water'), a(3, 'not-yet')],
      10,
    );
    expect(t).toMatchObject({
      readings: 7,
      maybe: 2,
      maybeUnder10: 1,
      maybe10Plus: 1,
      held: 3,
      held10Plus: 2,
      heldUnder10: 1,
      heldBy: { slush: 2, thaw: 1 },
    });
  });

  test('a maybe whose current answer was held back for slush counts as a maybe with the slush caution', () => {
    const t = tallyAnswers([a(15, 'maybe-drill', undefined, true), a(9, 'maybe-drill', undefined, true), a(12, 'maybe-drill')], 10);
    expect(t.maybeWithSlushCaution).toBe(2);
    expect(t.maybeWithSlushCautionUnder10).toBe(1);
  });

  test('the walking line is compared as "under", so 10.0 cm is not under 10 cm', () => {
    expect(tallyAnswers([a(10, 'maybe-drill')], 10).maybeUnder10).toBe(0);
  });
});

describe('appLake', () => {
  test('drops the surveyed depth and its source, as the app has neither, and keeps the rest', () => {
    const lake = { id: 'syke:1', name: 'Kyyvesi', areaKm2: 130, depthClass: 'large', meanDepthM: 4.2, depthSource: 'SYKE' };
    const out = appLake(lake);
    expect(out).toEqual({ id: 'syke:1', name: 'Kyyvesi', areaKm2: 130, depthClass: 'large' });
    expect(lake.meanDepthM).toBe(4.2);
  });
});
