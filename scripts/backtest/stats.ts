// Error statistics for the baseline report: medians, percentiles and group splits.
import type { IceOnResult, ThicknessResult } from './types';

/** Linear-interpolated quantile, q in [0, 1]. Null for an empty list. */
export function quantile(xs: number[], q: number): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const share = (k: number, n: number) => (n ? k / n : null);

export interface IceOnStats {
  n: number;
  /** Seasons that ran. */
  ran: number;
  /** Seasons where the middle track froze at all. */
  predicted: number;
  /** Seasons where the observed lake froze but the middle track never did. */
  noFreeze: number;
  biasDays: number | null;
  meanAbsDays: number | null;
  medianAbsDays: number | null;
  p90AbsDays: number | null;
  medianDays: number | null;
  earlyShare: number | null;
  lateShare: number | null;
  sameDayShare: number | null;
  inWindowShare: number | null;
  within7Share: number | null;
}

export function iceOnStats(rs: IceOnResult[]): IceOnStats {
  const ran = rs.filter((r) => !r.noData);
  const pred = ran.filter((r) => r.errorDays !== null);
  const e = pred.map((r) => r.errorDays!);
  const a = e.map(Math.abs);
  return {
    n: rs.length,
    ran: ran.length,
    predicted: pred.length,
    noFreeze: ran.length - pred.length,
    biasDays: mean(e),
    meanAbsDays: mean(a),
    medianAbsDays: quantile(a, 0.5),
    p90AbsDays: quantile(a, 0.9),
    medianDays: quantile(e, 0.5),
    earlyShare: share(e.filter((x) => x < 0).length, e.length),
    lateShare: share(e.filter((x) => x > 0).length, e.length),
    sameDayShare: share(e.filter((x) => x === 0).length, e.length),
    inWindowShare: share(ran.filter((r) => r.inWindow).length, ran.length),
    within7Share: share(a.filter((x) => x <= 7).length, e.length),
  };
}

export interface ThicknessStats {
  /** Scored readings, 0 cm (open water at the hole) included. */
  n: number;
  biasCm: number | null;
  meanAbsCm: number | null;
  medianAbsCm: number | null;
  p90AbsCm: number | null;
  medianErrCm: number | null;
  /** Below the band's low edge: the side that overstates the ice. */
  belowShare: number | null;
  insideShare: number | null;
  aboveShare: number | null;
  below: number;
  /** Mean of the band's high minus low edge. */
  meanWidthCm: number | null;
  /** Readings under the walking threshold, 0 cm included. */
  thin: number;
  /** Of those, how many days the app would have said "maybe, drill and measure". */
  thinButMaybe: number;
}

/**
 * Readings that got a band, 0 cm included. This is the one thickness metric:
 * a 0 cm reading under a low edge above 0 is a miss on the dangerous side, so
 * leaving those out would flatter the band. The harness summary counts the same set.
 */
export const scoredReadings = (rs: ThicknessResult[]) => rs.filter((r) => r.band !== null && r.errorCm !== null);

export function thicknessStats(rs: ThicknessResult[], walkCm: number): ThicknessStats {
  const s = scoredReadings(rs);
  const e = s.map((r) => r.errorCm!);
  const a = e.map(Math.abs);
  const count = (p: ThicknessResult['position']) => s.filter((r) => r.position === p).length;
  const thin = s.filter((r) => r.record.iceCm < walkCm);
  return {
    n: s.length,
    biasCm: mean(e),
    meanAbsCm: mean(a),
    medianAbsCm: quantile(a, 0.5),
    p90AbsCm: quantile(a, 0.9),
    medianErrCm: quantile(e, 0.5),
    belowShare: share(count('below'), s.length),
    insideShare: share(count('inside'), s.length),
    aboveShare: share(count('above'), s.length),
    below: count('below'),
    meanWidthCm: mean(s.map((r) => r.band!.high - r.band!.low)),
    thin: thin.length,
    thinButMaybe: thin.filter((r) => r.verdict === 'maybe-drill').length,
  };
}

export interface OpenWaterStats {
  /** Readings of 0 cm that got a band. */
  n: number;
  /** The band's low edge was above 0: even the cautious track had ice. */
  lowAboveZero: number;
  /** The app would have said "maybe, drill and measure". */
  maybe: number;
}

export function openWaterStats(rs: ThicknessResult[]): OpenWaterStats {
  const z = rs.filter((r) => r.band !== null && r.record.iceCm === 0);
  return {
    n: z.length,
    lowAboveZero: z.filter((r) => r.band!.low > 0).length,
    maybe: z.filter((r) => r.verdict === 'maybe-drill').length,
  };
}

export function groupBy<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = m.get(k);
    if (list) list.push(x);
    else m.set(k, [x]);
  }
  return new Map([...m].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));
}
