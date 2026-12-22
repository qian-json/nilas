// The slush options the replay measures, so Jason can choose between them with counts
// (notes/safety-cases.md, case 7 and "FOR JASON: slush"). Replay only: the app runs
// the current rule ('hold'). Each option changes only which days carry IceDay.slushCm
// before the review runs; the ice bands stay as the model made them.
import type { IceDay, IceStory, Verdict } from '../../src/core/types';

/**
 * - hold: model slush on the low or middle run at the start or end of today holds the answer back (the current rule).
 * - hold-5cm: the same, but only when the low or middle run holds 5 cm of slush or more on that day.
 * - caution: slush never holds the answer back; the replay counts the maybe answers that would carry a slush caution.
 */
export const SLUSH_OPTIONS = ['hold', 'hold-5cm', 'caution'] as const;
export type SlushOption = (typeof SLUSH_OPTIONS)[number];

/** The smallest slush, cm, that holds back an answer under 'hold-5cm'. */
export const SLUSH_HOLD_MIN_CM = 5;

const slushMax = (d: IceDay): number => {
  const s = d.slushCm;
  if (!s) return 0;
  const f = (n: number) => (Number.isFinite(n) ? n : 0);
  return Math.max(f(s.low), f(s.mid));
};

function withoutSlush(d: IceDay): IceDay {
  if (d.slushCm === undefined) return d;
  const { slushCm: _drop, ...rest } = d;
  return rest;
}

/** The story as the review would see it under `option`. A new story; the input is not changed. */
export function applySlushOption(story: IceStory, option: SlushOption): IceStory {
  if (option === 'hold') return story;
  const keep = option === 'hold-5cm' ? (d: IceDay) => slushMax(d) >= SLUSH_HOLD_MIN_CM : () => false;
  return { ...story, days: story.days.map((d) => (keep(d) ? d : withoutSlush(d))) };
}

/** One replayed answer beside the measured ice. */
export interface ReplayAnswer {
  measuredCm: number;
  verdict: Verdict;
  heldBack: string | null;
  /** True when the current rule ('hold') held this answer back for slush. */
  slushHeldNow: boolean;
}

export interface Tally {
  readings: number;
  maybe: number;
  maybeUnder10: number;
  maybe10Plus: number;
  /** Maybe answers that the current rule holds back for slush: under 'caution' or 'hold-5cm' they carry a slush caution. */
  maybeWithSlushCaution: number;
  maybeWithSlushCautionUnder10: number;
  notYet: number;
  openWater: number;
  held: number;
  held10Plus: number;
  heldUnder10: number;
  heldBy: Record<string, number>;
}

/** Counts for one option. `walkCm` is the walking line; measured ice under it counts as "under 10 cm". */
export function tallyAnswers(answers: readonly ReplayAnswer[], walkCm: number): Tally {
  const t: Tally = {
    readings: 0,
    maybe: 0,
    maybeUnder10: 0,
    maybe10Plus: 0,
    maybeWithSlushCaution: 0,
    maybeWithSlushCautionUnder10: 0,
    notYet: 0,
    openWater: 0,
    held: 0,
    held10Plus: 0,
    heldUnder10: 0,
    heldBy: {},
  };
  for (const a of answers) {
    const under = a.measuredCm < walkCm;
    t.readings++;
    if (a.verdict === 'maybe-drill') {
      t.maybe++;
      if (under) t.maybeUnder10++;
      else t.maybe10Plus++;
      if (a.slushHeldNow) {
        t.maybeWithSlushCaution++;
        if (under) t.maybeWithSlushCautionUnder10++;
      }
    } else if (a.verdict === 'not-yet') t.notYet++;
    else if (a.verdict === 'open-water') t.openWater++;
    if (a.heldBack) {
      t.held++;
      if (under) t.heldUnder10++;
      else t.held10Plus++;
      t.heldBy[a.heldBack] = (t.heldBy[a.heldBack] ?? 0) + 1;
    }
  }
  return t;
}

/**
 * The lake as the app sees it: no surveyed mean depth and no depth source. On 22 December
 * 2026 no lookup in the app fills Lake.meanDepthM, so a replay of the app's answer must not
 * give the model one (the backtest calls this its "area-only" mode, its default).
 */
export function appLake<T extends object>(lake: T): Omit<T, 'meanDepthM' | 'depthSource'> {
  const { meanDepthM: _depth, depthSource: _source, ...rest } = lake as T & { meanDepthM?: unknown; depthSource?: unknown };
  return rest;
}
