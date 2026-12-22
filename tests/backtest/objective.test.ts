import { describe, expect, test } from 'vitest';
import { compareObjectives, formatObjective, objective, OBJECTIVE, type Score } from '../../scripts/backtest/score';
import type { IceOnStats, ThicknessStats } from '../../scripts/backtest/stats';

// Made-up scores throughout.
function th(n: number, below: number, o: Partial<ThicknessStats> = {}): ThicknessStats {
  return {
    n,
    biasCm: -5,
    meanAbsCm: 10,
    medianAbsCm: 8,
    p90AbsCm: 20,
    medianErrCm: -4,
    belowShare: n ? below / n : null,
    insideShare: null,
    aboveShare: null,
    below,
    meanWidthCm: 20,
    thin: 10,
    thinButMaybe: 2,
    ...o,
  };
}

function on(o: Partial<IceOnStats> = {}): IceOnStats {
  return {
    n: 50,
    ran: 50,
    predicted: 48,
    noFreeze: 2,
    biasDays: 3,
    meanAbsDays: 10,
    medianAbsDays: 8,
    p90AbsDays: 20,
    medianDays: 2,
    earlyShare: null,
    lateShare: null,
    sameDayShare: null,
    inWindowShare: null,
    within7Share: null,
    ...o,
  };
}

function score(o: { all?: ThicknessStats; months?: Record<string, ThicknessStats>; iceOn?: IceOnStats } = {}): Score {
  return {
    thickness: o.all ?? th(400, 8),
    iceOn: o.iceOn ?? on(),
    iceOnLasting: on({ n: 0 }),
    thicknessByMonth: o.months ?? { '11': th(40, 1), '12': th(100, 2), '01': th(120, 3) },
    thicknessByRegion: {},
    thicknessByClass: {},
    iceOnByRegion: {},
    iceOnByClass: {},
    thicknessByDepth: {},
    iceOnByDepth: {},
    lakes: 10,
    runs: 40,
    failures: 0,
  };
}

describe('objective', () => {
  test('the reference against itself: feasible, loss 1', () => {
    const ref = score();
    const o = objective(ref, ref);
    expect(o.feasible).toBe(true);
    expect(o.violations).toEqual([]);
    expect(o.infeasibility).toBe(0);
    expect(o.loss).toBeCloseTo(1, 10);
  });

  test('loss is the mean of the three ratios to the reference', () => {
    const ref = score();
    const s = score({ all: th(400, 8, { meanAbsCm: 8, meanWidthCm: 15 }), iceOn: on({ meanAbsDays: 7 }) });
    const o = objective(s, ref);
    expect(o.feasible).toBe(true);
    expect(o.loss).toBeCloseTo((0.7 + 0.8 + 0.75) / 3, 10);
  });

  test('coverage under 95% overall is a violation, and a narrower band does not buy it back', () => {
    const ref = score();
    const s = score({ all: th(400, 24, { meanWidthCm: 5 }) }); // 94% at or below
    const o = objective(s, ref);
    expect(o.feasible).toBe(false);
    expect(o.loss).toBeLessThan(1);
    expect(o.violations).toHaveLength(1);
    expect(o.violations[0]).toMatchObject({ rule: 'low edge, all', limit: OBJECTIVE.minAtOrBelow, n: 400 });
    expect(o.violations[0].value).toBeCloseTo(0.94, 10);
    expect(o.violations[0].excess).toBeCloseTo(1, 10);
    // An infeasible set ranks below a feasible one with a worse loss.
    const worse = objective(score({ all: th(400, 8, { meanWidthCm: 40 }) }), ref);
    expect(worse.feasible).toBe(true);
    expect(compareObjectives(worse, o)).toBeLessThan(0);
  });

  test('each of Nov, Dec and Jan is checked on its own when it has at least 30 readings', () => {
    const ref = score();
    const s = score({ months: { '11': th(40, 3), '12': th(100, 2), '01': th(120, 3) } }); // Nov 92.5%
    const o = objective(s, ref);
    expect(o.feasible).toBe(false);
    expect(o.violations.map((v) => v.rule)).toEqual(['low edge, month 11']);
    expect(formatObjective(o)).toContain('low edge, month 11 92.5% under 95%');
  });

  test('exactly 95% passes; a month under 30 readings is not checked and is named', () => {
    const ref = score();
    const s = score({ all: th(400, 20), months: { '11': th(29, 10), '12': th(100, 5), '01': th(120, 6) } });
    const o = objective(s, ref);
    expect(o.feasible).toBe(true);
    expect(o.unchecked).toEqual(['11']);
    expect(formatObjective(o)).toContain('not checked: 11');
  });

  test('a missing month is not checked; October and February are never constraints', () => {
    const ref = score();
    const s = score({ months: { '10': th(50, 25), '12': th(100, 2), '01': th(120, 3), '02': th(200, 100) } });
    const o = objective(s, ref);
    expect(o.feasible).toBe(true);
    expect(o.unchecked).toEqual(['11']);
  });

  test('more "maybe" days under 10 cm than the reference is a violation; equal is fine', () => {
    const ref = score();
    expect(objective(score({ all: th(400, 8, { thinButMaybe: 2 }) }), ref).feasible).toBe(true);
    const o = objective(score({ all: th(400, 8, { thinButMaybe: 5 }) }), ref);
    expect(o.feasible).toBe(false);
    expect(o.violations[0]).toMatchObject({ rule: 'maybe under 10 cm', value: 5, limit: 2, excess: 3 });
    expect(formatObjective(o)).toContain('maybe under 10 cm 5 over 2');
  });

  test('more never-froze seasons than the reference is a violation, so dropping seasons cannot lower ice-on error', () => {
    const ref = score();
    const o = objective(score({ iceOn: on({ noFreeze: 6, meanAbsDays: 4 }) }), ref);
    expect(o.feasible).toBe(false);
    expect(o.violations[0]).toMatchObject({ rule: 'never froze', value: 6, limit: 2, excess: 4 });
  });

  test('infeasible sets rank by how far past the limits, then loss', () => {
    const ref = score();
    const a = objective(score({ all: th(400, 24) }), ref); // 1 point under
    const b = objective(score({ all: th(400, 32) }), ref); // 3 points under
    expect(compareObjectives(a, b)).toBeLessThan(0);
    const c = objective(score({ all: th(400, 24, { meanWidthCm: 10 }) }), ref);
    expect(compareObjectives(c, a)).toBeLessThan(0);
  });

  test('a term with no reference value is left out of the loss', () => {
    const ref = score({ iceOn: on({ meanAbsDays: null }) });
    const o = objective(score(), ref);
    expect(o.loss).toBeCloseTo(1, 10);
    const none = objective(score({ all: th(0, 0, { meanAbsCm: null, meanWidthCm: null }), iceOn: on({ meanAbsDays: null }) }), ref);
    expect(Number.isNaN(none.loss)).toBe(true);
    expect(formatObjective(none)).toContain('loss -');
  });

  test('no "safe" in the text', () => {
    const o = objective(score({ all: th(400, 40, { thinButMaybe: 9 }) }), score());
    expect(formatObjective(o)).not.toMatch(/\bsafe/i);
  });
});
