// Scoring rules for the live check: one observed fact against one model answer.
// Pure functions. A miss is "dangerous" when the model is too thick or too early
// (it would tell a person there is more ice than there is) and "cautious" when it
// is too thin or too late.
import type { Band, IceStory, Verdict } from '../../src/core/types';

export type Direction = 'dangerous' | 'cautious';
export type Outcome = 'hit' | 'miss';

const DAY_MS = 86_400_000;
/** Whole days from a to b (b - a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface IceOnScore {
  check: 'ice-on';
  outcome: Outcome;
  /** Set on a miss: the lake froze after the model's late date (dangerous) or before its early date, or the model never froze it (cautious). */
  direction?: Direction;
  observed: string;
  early: string | null;
  likely: string | null;
  late: string | null;
  /** On a miss, whole days between the observed date and the nearest edge of the window; null when the model never froze the lake. 0 on a hit. */
  daysOutside: number | null;
  /** Observed date minus the model's likely date, days; null when there is no likely date. */
  daysFromLikely: number | null;
  /** True when the model's late track had not frozen by the end of the weather, so the window has no late edge. */
  lateEdgeOpen: boolean;
}

/**
 * Ice-on inside the early-to-late window. The window comes from the story the app
 * shows on the run date (weather through the run date plus the forecast nights).
 *   early null: the model never froze the lake, so it is a cautious miss.
 *   observed < early: the model froze it too late, a cautious miss.
 *   late set and observed > late: even the late track froze before the lake did, a dangerous miss.
 *   otherwise a hit. A null late date leaves the window open at the late end.
 */
export function scoreIceOn(observed: string, freezeUp: IceStory['freezeUp']): IceOnScore {
  const { early, likely, late } = freezeUp;
  const base = {
    check: 'ice-on' as const,
    observed,
    early,
    likely,
    late,
    daysFromLikely: likely ? daysBetween(likely, observed) : null,
    lateEdgeOpen: late === null,
  };
  if (early === null) return { ...base, outcome: 'miss', direction: 'cautious', daysOutside: null };
  if (observed < early) return { ...base, outcome: 'miss', direction: 'cautious', daysOutside: daysBetween(observed, early) };
  if (late !== null && observed > late) {
    return { ...base, outcome: 'miss', direction: 'dangerous', daysOutside: daysBetween(late, observed) };
  }
  return { ...base, outcome: 'hit', daysOutside: 0 };
}

export interface OpenScore {
  check: 'open';
  outcome: Outcome;
  direction?: Direction;
  observed: string;
  band: Band;
  /** How many of the three estimates (low, middle, high) show ice that day: 0 to 3. */
  estimatesWithIce: number;
}

/**
 * The lake was reported open on this day. The model agrees only if no estimate
 * shows ice that day (band.high <= 0, which is what makes the app say open water).
 * Any ice in the band is a dangerous miss.
 */
export function scoreOpen(observed: string, band: Band): OpenScore {
  const estimatesWithIce = [band.low, band.mid, band.high].filter((x) => x > 0).length;
  const base = { check: 'open' as const, observed, band, estimatesWithIce };
  return band.high > 0 ? { ...base, outcome: 'miss', direction: 'dangerous' } : { ...base, outcome: 'hit' };
}

export type BandPlace = 'in' | 'below-low' | 'above-high';

export interface ThicknessScore {
  check: 'thickness';
  outcome: Outcome;
  direction?: Direction;
  observed: string;
  measuredCm: number;
  band: Band;
  /** in: low <= measured <= high, edges included. */
  place: BandPlace;
  /** Measured minus the low edge, cm (one decimal). Negative: the lake had less ice than the low edge. */
  measuredMinusLowCm: number;
  /** Where the measurement sits against the low edge, which the answer is read from. */
  vsLow: 'above' | 'at' | 'below';
}

/** Measured total ice against the band for that day. Below the low edge is dangerous, above the high edge cautious. */
export function scoreThickness(observed: string, measuredCm: number, band: Band): ThicknessScore {
  const diff = round1(measuredCm - band.low);
  const place: BandPlace = measuredCm < band.low ? 'below-low' : measuredCm > band.high ? 'above-high' : 'in';
  const base = {
    check: 'thickness' as const,
    observed,
    measuredCm,
    band,
    place,
    measuredMinusLowCm: diff,
    vsLow: diff > 0 ? ('above' as const) : diff < 0 ? ('below' as const) : ('at' as const),
  };
  if (place === 'below-low') return { ...base, outcome: 'miss', direction: 'dangerous' };
  if (place === 'above-high') return { ...base, outcome: 'miss', direction: 'cautious' };
  return { ...base, outcome: 'hit' };
}

/** same-advice: open water and not yet swapped; both tell a person not to go out. */
export type VerdictOutcome = 'match' | 'same-advice' | 'cautious' | 'dangerous';

export interface VerdictScore {
  check: 'verdict';
  observed: string;
  verdict: Verdict;
  /** The answer the measurement supports: open water for 0 cm or an open lake, not yet under the walking threshold, maybe at or over it. */
  expected: Verdict;
  outcome: VerdictOutcome;
}

/**
 * The app's answer on the day against what was measured. The answer the
 * measurement supports is open water for an open lake or 0 cm, not yet for ice
 * under `walkCm`, maybe at or over it.
 *   "maybe" when the measurement supports less: dangerous.
 *   "not yet" or "open water" when the measurement supports more: cautious.
 *   "not yet" for "open water", or the other way round: same advice, since
 *   both tell a person not to go out. Counted on its own, not as a match.
 */
export function scoreVerdict(observed: string, verdict: Verdict, measuredCm: number | 'open', walkCm: number): VerdictScore {
  const expected: Verdict =
    measuredCm === 'open' || measuredCm <= 0 ? 'open-water' : measuredCm < walkCm ? 'not-yet' : 'maybe-drill';
  const base = { check: 'verdict' as const, observed, verdict, expected };
  if (verdict === expected) return { ...base, outcome: 'match' };
  if (verdict === 'maybe-drill') return { ...base, outcome: 'dangerous' };
  if (expected === 'maybe-drill') return { ...base, outcome: 'cautious' };
  return { ...base, outcome: 'same-advice' };
}

export type Score = IceOnScore | OpenScore | ThicknessScore;

export interface CheckCounts {
  scored: number;
  hit: number;
  miss: number;
  dangerous: number;
  cautious: number;
}

export interface Summary {
  iceOn: CheckCounts;
  open: CheckCounts;
  thickness: CheckCounts & { inBand: number; belowLow: number; aboveHigh: number };
  verdict: { scored: number; match: number; 'same-advice': number; cautious: number; dangerous: number };
}

const zero = (): CheckCounts => ({ scored: 0, hit: 0, miss: 0, dangerous: 0, cautious: 0 });

/** Plain counts. Every miss is counted; nothing is rounded. */
export function summarize(scores: Score[], verdicts: VerdictScore[]): Summary {
  const s: Summary = {
    iceOn: zero(),
    open: zero(),
    thickness: { ...zero(), inBand: 0, belowLow: 0, aboveHigh: 0 },
    verdict: { scored: 0, match: 0, 'same-advice': 0, cautious: 0, dangerous: 0 },
  };
  for (const x of scores) {
    const c = x.check === 'ice-on' ? s.iceOn : x.check === 'open' ? s.open : s.thickness;
    c.scored++;
    c[x.outcome]++;
    if (x.direction) c[x.direction]++;
    if (x.check === 'thickness') {
      if (x.place === 'in') s.thickness.inBand++;
      else if (x.place === 'below-low') s.thickness.belowLow++;
      else s.thickness.aboveHigh++;
    }
  }
  for (const v of verdicts) {
    s.verdict.scored++;
    s.verdict[v.outcome]++;
  }
  return s;
}
