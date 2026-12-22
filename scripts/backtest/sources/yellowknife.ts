// Yellowknife evidence: the ECCC Ice Thickness Program station YZF (Back Bay, Great Slave
// Lake) set beside the Yellowknife airport climate record, so a winter's ice on a given day
// can be compared with earlier winters and with the cold that grew it.
// Pure functions; yellowknife-report.ts gathers the files and prints the tables.
import { addDays, freezingDegreeDays, type ClimateDay } from './eccc-climate';
import type { ItpRow } from './eccc-itp';

export interface Reading {
  date: string;
  iceCm: number;
  snowCm: number | null;
}

export interface OnDay {
  iceCm: number;
  snowCm: number | null;
  /** The readings used: one date when a reading falls on the day, else the two around it. */
  from: string[];
}

const dayNo = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

/**
 * Thickness and snow on `date`: the reading of that day, or a straight line between the
 * last reading before and the first after, when both are at most `maxGapDays` away.
 * Snow is interpolated only when both readings have it.
 */
export function onDay(readings: readonly Reading[], date: string, maxGapDays = 7): OnDay | null {
  const sorted = [...readings].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const same = sorted.filter((r) => r.date === date);
  if (same.length > 0) {
    const r = same[0];
    return { iceCm: r.iceCm, snowCm: r.snowCm, from: [r.date] };
  }
  const before = [...sorted].reverse().find((r) => r.date < date);
  const after = sorted.find((r) => r.date > date);
  if (!before || !after) return null;
  const t = dayNo(date);
  const t0 = dayNo(before.date);
  const t1 = dayNo(after.date);
  if (t - t0 > maxGapDays || t1 - t > maxGapDays) return null;
  const w = (t - t0) / (t1 - t0);
  const lerp = (a: number, b: number) => Math.round((a + (b - a) * w) * 10) / 10;
  return {
    iceCm: lerp(before.iceCm, after.iceCm),
    snowCm: before.snowCm !== null && after.snowCm !== null ? lerp(before.snowCm, after.snowCm) : null,
    from: [before.date, after.date],
  };
}

export interface Spread {
  n: number;
  min: number;
  p25: number;
  median: number;
  p75: number;
  max: number;
}

/** Quartiles by straight-line interpolation between ranked values (R type 7). */
export function spread(values: readonly number[]): Spread | null {
  if (values.length === 0) return null;
  const v = [...values].sort((a, b) => a - b);
  const q = (p: number) => {
    const h = (v.length - 1) * p;
    const lo = Math.floor(h);
    const hi = Math.ceil(h);
    return Math.round((v[lo] + (v[hi] - v[lo]) * (h - lo)) * 10) / 10;
  };
  return { n: v.length, min: v[0], p25: q(0.25), median: q(0.5), p75: q(0.75), max: v[v.length - 1] };
}

/** Share of values at or below x, as a whole percent. */
export function rankPercent(values: readonly number[], x: number): number {
  if (values.length === 0) return NaN;
  return Math.round((100 * values.filter((v) => v <= x).length) / values.length);
}

/**
 * Growth coefficient of ice between two days, cm per sqrt(°C·day): the a in
 * h2² - h1² = a²·FDD. With snow on the ice this is lower than the bare-ice Stefan a.
 * Null when the ice did not grow or no degree-days fell.
 */
export function growthCoefficient(h1Cm: number, h2Cm: number, fdd: number): number | null {
  if (fdd <= 0 || h2Cm <= h1Cm) return null;
  return Math.round(Math.sqrt((h2Cm * h2Cm - h1Cm * h1Cm) / fdd) * 100) / 100;
}

/** "11-22" for 22 Nov; season start year y gives the date in that season. */
export function seasonDate(seasonStart: number, monthDay: string): string {
  const month = +monthDay.slice(0, 2);
  return `${month >= 9 ? seasonStart : seasonStart + 1}-${monthDay}`;
}

export interface SeasonRow {
  season: number;
  /** First reading of the season (ECCC began reading once the ice carried a person). */
  firstReading: string;
  firstIceCm: number;
  /** Ice and snow on the ice by day (month-day key), null when no reading is near. */
  on: Record<string, OnDay | null>;
  /** Freezing degree-days at the airport station from 1 Oct, and from 1 Nov, to the last day asked. */
  fddFromOct: number | null;
  fddFromNov: number | null;
  /** Snow on the ground at the airport station on the last day asked. */
  stationSnowCm: number | null;
  /** Growth coefficient from the first to the last day asked, airport degree-days. */
  growthA: number | null;
}

export interface SeasonOptions {
  /** Month-day keys, earliest first, for example ['11-22', '11-29', '12-07']. */
  days: readonly string[];
  maxGapDays?: number;
  /** At most this many days without a mean temperature in a degree-day sum, else null. */
  maxMissing?: number;
}

/** One row per season of one ITP station, with the airport climate beside it. */
export function seasonRows(
  rows: readonly ItpRow[],
  station: string,
  climate: ReadonlyMap<string, ClimateDay>,
  opts: SeasonOptions,
): SeasonRow[] {
  const bySeason = new Map<number, Reading[]>();
  for (const r of rows) {
    if (r.station !== station || r.iceCm === null) continue;
    const s = +r.date.slice(5, 7) >= 9 ? +r.date.slice(0, 4) : +r.date.slice(0, 4) - 1;
    const list = bySeason.get(s) ?? [];
    list.push({ date: r.date, iceCm: r.iceCm, snowCm: r.snowCm });
    bySeason.set(s, list);
  }
  const maxMissing = opts.maxMissing ?? 3;
  const meanOf = (d: string) => climate.get(d)?.meanC;
  const last = opts.days[opts.days.length - 1];
  const first = opts.days[0];
  const out: SeasonRow[] = [];
  for (const season of [...bySeason.keys()].sort((a, b) => a - b)) {
    const readings = bySeason.get(season)!.sort((a, b) => (a.date < b.date ? -1 : 1));
    const on: Record<string, OnDay | null> = {};
    for (const md of opts.days) on[md] = onDay(readings, seasonDate(season, md), opts.maxGapDays ?? 7);
    const end = seasonDate(season, last);
    const fdd = (from: string) => {
      const r = freezingDegreeDays(meanOf, from, end);
      return r.missing > maxMissing ? null : r.sum;
    };
    const hasClimate = climate.has(end);
    const firstOn = on[first];
    const lastOn = on[last];
    let growthA: number | null = null;
    if (firstOn && lastOn && hasClimate) {
      const g = freezingDegreeDays(meanOf, addDays(seasonDate(season, first), 1), end);
      if (g.missing <= maxMissing) growthA = growthCoefficient(firstOn.iceCm, lastOn.iceCm, g.sum);
    }
    out.push({
      season,
      firstReading: readings[0].date,
      firstIceCm: readings[0].iceCm,
      on,
      fddFromOct: hasClimate ? fdd(`${season}-10-01`) : null,
      fddFromNov: hasClimate ? fdd(`${season}-11-01`) : null,
      stationSnowCm: climate.get(end)?.snowOnGroundCm ?? null,
      growthA,
    });
  }
  return out;
}

export interface DailyPair {
  date: string;
  stationMeanC: number | null;
  modelMeanC: number | null;
  stationSnowCm: number | null;
  modelSnowCm: number | null;
  stationSnowfallCm: number | null;
  modelSnowfallCm: number | null;
}

export interface WeatherComparison {
  from: string;
  to: string;
  fddStation: number;
  fddModel: number;
  /** Days where either side has no mean temperature. */
  missing: number;
  /** Mean of model minus station daily mean temperature over days with both, °C. */
  meanDiffC: number;
  /** Largest absolute daily difference in mean temperature, °C, and its day. */
  maxAbsDiffC: number;
  maxAbsDiffDate: string;
  snowfallStationCm: number;
  snowfallModelCm: number;
}

/** Degree-days and temperature and snowfall differences between station and model over [from, to]. */
export function compareWeather(pairs: readonly DailyPair[], from: string, to: string): WeatherComparison {
  let fs = 0;
  let fm = 0;
  let missing = 0;
  let diffSum = 0;
  let n = 0;
  let maxAbs = 0;
  let maxDate = from;
  let sfS = 0;
  let sfM = 0;
  const byDate = new Map(pairs.map((p) => [p.date, p]));
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const p = byDate.get(d);
    sfS += p?.stationSnowfallCm ?? 0;
    sfM += p?.modelSnowfallCm ?? 0;
    if (!p || p.stationMeanC === null || p.modelMeanC === null) {
      missing++;
      continue;
    }
    if (p.stationMeanC < 0) fs -= p.stationMeanC;
    if (p.modelMeanC < 0) fm -= p.modelMeanC;
    const diff = p.modelMeanC - p.stationMeanC;
    diffSum += diff;
    n++;
    if (Math.abs(diff) > maxAbs) {
      maxAbs = Math.abs(diff);
      maxDate = d;
    }
  }
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    from,
    to,
    fddStation: r1(fs),
    fddModel: r1(fm),
    missing,
    meanDiffC: n ? r1(diffSum / n) : NaN,
    maxAbsDiffC: r1(maxAbs),
    maxAbsDiffDate: maxDate,
    snowfallStationCm: r1(sfS),
    snowfallModelCm: r1(sfM),
  };
}
