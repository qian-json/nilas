// Why Nilas never froze lakes that agencies reported frozen: the parts of the
// diagnosis that need no network, and the report section. The CLI that
// gathers the numbers is never-froze-report.ts.
//   - coolingFacts replays the cooling sum the season run keeps (the app's own
//     coolingStep) and gives its value on the reported day, its peak and the
//     thresholds of the lake's size class.
//   - withStationAir puts a weather station's daily mean air temperature into
//     the weather the model reads, in place of the grid cell's.
//   - smallerClass names the next smaller size class, for a run with its thresholds.
// The two runs are diagnostic only; the app never uses them.
import { coolingStep } from '../../src/core/ice/model';
import type { FreezeUpParams } from '../../src/core/ice/params';
import type { DayWeather, DepthClass, IceStory } from '../../src/core/types';
import { ANSWER, day, listWords } from './report';
import { daysBetween } from './score';
import type { RowResult } from './check';
import type { ResultFile } from './run';
import type { IceOnScore } from './score';
import type { StationRef, StationTemp } from './stations';

/** What the agency reported, as the start of a sentence. */
export function reportedText(event: string | undefined, sourceName: string): string {
  if (event === 'whole-view-frozen') return 'the SYKE observer reported the whole view frozen (flag 29)';
  if (event === 'freeze-up') return 'SMHI recorded the freeze-up date';
  if (event === 'freeze-over') return `the ${sourceName} reported the lake frozen`;
  return `${sourceName} reported ice`;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface SumAt {
  sum: number;
  date: string;
}

export interface CoolingFacts {
  thresholds: FreezeUpParams['coolingDegreeDays'];
  /** The cooling sum at the end of the reported day, °C·days. */
  onObserved: number;
  /** The highest cooling sum on or before the reported day, and the first day it was reached. */
  peakToObserved: SumAt;
  /** The highest cooling sum on or before `until`, and the first day it was reached. */
  peakToUntil: SumAt;
  /** Days with a mean below 0 °C from `from` to the reported day. */
  coldDays: number;
  /** Days with a mean from `from` to the reported day. */
  days: number;
  /** Mean of the daily means from `from` to the reported day, °C. */
  meanC: number | null;
}

export interface TempDay {
  date: string;
  tMean: number | null;
}

/**
 * The cooling sum the season run keeps, replayed day by day with the app's own
 * coolingStep from the first day of `days` (sorted by date). `from` starts the
 * mean and the count of cold days; `until` ends the second peak.
 */
export function coolingFacts(days: TempDay[], fp: FreezeUpParams, observed: string, from: string, until: string): CoolingFacts {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let sum = 0;
  let onObserved = 0;
  let toObs: SumAt = { sum: 0, date: sorted[0]?.date ?? from };
  let toUntil: SumAt = { ...toObs };
  let cold = 0;
  let n = 0;
  let total = 0;
  for (const d of sorted) {
    if (d.date > until) break;
    sum = coolingStep(sum, d.tMean, fp);
    if (d.date <= observed) {
      if (sum > toObs.sum) toObs = { sum, date: d.date };
      if (d.date === observed) onObserved = sum;
      if (d.date >= from && d.tMean !== null) {
        n++;
        total += d.tMean;
        if (d.tMean < 0) cold++;
      }
    }
    if (sum > toUntil.sum) toUntil = { sum, date: d.date };
  }
  const r = (s: SumAt): SumAt => ({ sum: round1(s.sum), date: s.date });
  return {
    thresholds: { ...fp.coolingDegreeDays },
    onObserved: round1(onObserved),
    peakToObserved: r(toObs),
    peakToUntil: r(toUntil),
    coldDays: cold,
    days: n,
    meanC: n ? round1(total / n) : null,
  };
}

/** The daily mean the model reads: tMean, or the min/max midpoint if tMean is missing (as cleanDay does). */
export function modelMean(w: DayWeather): number | null {
  if (Number.isFinite(w.tMean)) return w.tMean;
  if (Number.isFinite(w.tMin) && Number.isFinite(w.tMax)) return (w.tMin + w.tMax) / 2;
  return null;
}

/**
 * The weather with the station's daily mean in place of the cell's mean on
 * every day the station has one; other fields are left as they are. tMin and
 * tMax are moved by the same amount, so the row stays consistent.
 */
export function withStationAir(weather: DayWeather[], station: readonly StationTemp[]): DayWeather[] {
  const by = new Map(station.map((s) => [s.date, s.meanC]));
  return weather.map((w) => {
    const st = by.get(w.date);
    const cell = modelMean(w);
    if (st === undefined || cell === null) return w;
    const shift = st - cell;
    return { ...w, tMean: st, tMin: w.tMin + shift, tMax: w.tMax + shift };
  });
}

export const SMALLER: Record<DepthClass, DepthClass | null> = { large: 'small', small: 'pond', pond: null };

export interface AirCompare {
  /** Days from `from` to the reported day on which both the cell and the station have a mean. */
  days: number;
  /** Days in that span the station has no value for. */
  missing: number;
  cellMeanC: number;
  stationMeanC: number;
  /** Mean of (cell - station) over those days, °C. Positive: the cell is warmer. */
  cellMinusStationC: number;
  /** The same over the 7 days that end on the reported day. Null if fewer than 4 of them have both. */
  last7CellMinusStationC: number | null;
}

/** The cell's daily mean against the station's, from `from` to the reported day. */
export function compareAir(weather: DayWeather[], station: readonly StationTemp[], from: string, observed: string): AirCompare | null {
  const by = new Map(station.map((s) => [s.date, s.meanC]));
  let n = 0;
  let missing = 0;
  let cell = 0;
  let st = 0;
  const last7: number[] = [];
  for (const w of weather) {
    if (w.date < from || w.date > observed) continue;
    const c = modelMean(w);
    const s = by.get(w.date);
    if (s === undefined) {
      missing++;
      continue;
    }
    if (c === null) continue;
    n++;
    cell += c;
    st += s;
    if (daysBetween(w.date, observed) < 7) last7.push(c - s);
  }
  if (n === 0) return null;
  return {
    days: n,
    missing,
    cellMeanC: round1(cell / n),
    stationMeanC: round1(st / n),
    cellMinusStationC: round1((cell - st) / n),
    last7CellMinusStationC: last7.length >= 4 ? round1(last7.reduce((a, b) => a + b, 0) / last7.length) : null,
  };
}

export interface NeverFrozeFacts {
  lakeId: string;
  name: string;
  region: string;
  areaKm2: number;
  depthClass: DepthClass;
  observed: string;
  /** What the agency reported, as the start of a sentence, and its link. */
  observedText: string;
  sourceUrl: string;
  /** The window the app showed on the run date. All null for these lakes. */
  freezeUp: IceStory['freezeUp'];
  /** The Open-Meteo cell that answered the archive request, and its distance from the lake's point. */
  cell: { lat: number; lon: number; elevationM: number | null; km: number } | null;
  cooling: CoolingFacts;
  station: {
    ref: StationRef;
    km: number;
    url: string;
    air: AirCompare;
    /** The cooling sum with the station's air (cell values on days the station lacks). */
    cooling: CoolingFacts;
    /** Freeze-up window of the app's own model run on the station's air. */
    freezeUp: IceStory['freezeUp'];
  } | null;
  /** The app's model with the thresholds of the next smaller size class, on the cell's air. Null for a pond. */
  smaller: { depthClass: DepthClass; thresholds: FreezeUpParams['coolingDegreeDays']; freezeUp: IceStory['freezeUp'] } | null;
}

export type Cause = 'both' | 'cell-warmer' | 'threshold' | 'neither';

/**
 * The likely cause, read only from the numbers. "Freezes" means the early track
 * freezes by the end of the weather (run date plus the forecast nights).
 *   both: the station's air freezes it, and so does the next smaller class's threshold on the cell's air.
 *   cell-warmer: only the station's air freezes it.
 *   threshold: only the next smaller class's threshold freezes it.
 *   neither: neither change freezes the lake.
 * Without a station, only the threshold test is made.
 */
export function causeOf(f: NeverFrozeFacts): Cause {
  const air = Boolean(f.station?.freezeUp.early);
  const th = Boolean(f.smaller?.freezeUp.early);
  return air && th ? 'both' : air ? 'cell-warmer' : th ? 'threshold' : 'neither';
}

const CAUSE_WORDS: Record<Cause, string> = {
  both: 'the station air and the next smaller class each freeze it',
  'cell-warmer': 'the grid cell is warmer than the station',
  threshold: 'the lake froze with less cooling than its size class needs',
  neither: 'not explained by the air or the size class',
};

const deg = (n: number) => `${n > 0 ? '+' : ''}${round1(n)} °C`;
const cdd = (n: number) => `${round1(n)} °C·days`;

/** "froze on 12 Dec 2026 (3 days after the reported day)" or "did not freeze by <until>". */
function freezeWords(early: string | null, observed: string, until: string): string {
  if (!early) return `the early track does not freeze by ${day(until)}`;
  const d = daysBetween(observed, early);
  const rel = d === 0 ? 'the reported day' : d > 0 ? `${plural(d, 'day')} after the reported day` : `${plural(-d, 'day')} before the reported day`;
  return `the early track freezes on ${day(early)}, ${rel}`;
}

export interface NeverFrozeSection {
  runDate: string;
  /** The weather's last day the runs read (run date plus the forecast nights). */
  until: string;
  modelNote: string;
  /** The span the air is compared over starts here. */
  from: string;
  lakes: NeverFrozeFacts[];
  /** Scored rows that report ice, and how many of them Nilas showed as open water that day (from the result file). */
  openOnFrozen: { rowsWithIce: number; shownOpen: number; lakeSitesOpenOnRunDate: number };
  heading?: string;
}

/** The report section: one table and one paragraph per lake, every cause line computed from the numbers. */
export function renderNeverFroze(s: NeverFrozeSection): string {
  const L: string[] = [];
  L.push(`## ${s.heading ?? 'Open water on a lake reported frozen'}`);
  L.push('');
  L.push(
    `On ${day(s.runDate)} Nilas answered open water for ${plural(s.openOnFrozen.lakeSitesOpenOnRunDate, 'lake site')} that agencies had reported frozen. ` +
      `For a person who wants to walk on the ice this answer errs on the side of less ice. For a person who can see ice from the shore it reads as wrong. ` +
      `This report counts it as its own class: of ${plural(s.openOnFrozen.rowsWithIce, 'scored observation')} that report ice, Nilas showed open water on ${s.openOnFrozen.shownOpen} on the day of the report.`,
  );
  L.push('');
  L.push(`${s.modelNote}`);
  L.push('');
  L.push(
    `The season run freezes a lake when its cooling sum reaches the threshold of the lake's size class on a day with a mean below 0 °C. ` +
      `The cooling sum adds 1 °C·day for each degree a day's mean is below 0 °C and takes 1 °C·day off for each degree above. ` +
      `The early track uses the lowest threshold, so a lake with no early date never reached it. ` +
      `The table gives the sum on the reported day, its peak by ${day(s.until)} and the three thresholds (early, middle, late). ` +
      `The air columns compare the Open-Meteo grid cell Nilas read with the nearest agency weather station that has daily means, from ${day(s.from)} to the reported day.`,
  );
  L.push('');
  L.push(
    `| Lake | Area, size class | Reported frozen | Cooling sum that day | Peak by ${day(s.until)} | Thresholds | Cell mean | Station (distance) | Station mean | Cell minus station | Station air: early track | Next smaller class: early track | Probable cause |`,
  );
  L.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const f of s.lakes) {
    const st = f.station;
    L.push(
      `| ${[
        f.name,
        `${round1(f.areaKm2)} km², ${f.depthClass}`,
        `[${day(f.observed)}](${f.sourceUrl})`,
        cdd(f.cooling.onObserved),
        `${cdd(f.cooling.peakToUntil.sum)} (${day(f.cooling.peakToUntil.date)})`,
        `${f.cooling.thresholds.early}, ${f.cooling.thresholds.likely}, ${f.cooling.thresholds.late}`,
        f.cooling.meanC === null ? 'no data' : `${f.cooling.meanC} °C`,
        st ? `[${st.ref.agency} ${st.ref.name}](${st.url}) (${round1(st.km)} km)` : 'none found',
        st ? `${st.air.stationMeanC} °C` : '',
        st ? deg(st.air.cellMinusStationC) : '',
        st ? (st.freezeUp.early ? day(st.freezeUp.early) : `none by ${day(s.until)}`) : '',
        f.smaller ? `${f.smaller.depthClass}: ${f.smaller.freezeUp.early ? day(f.smaller.freezeUp.early) : `none by ${day(s.until)}`}` : 'no smaller class',
        CAUSE_WORDS[causeOf(f)],
      ]
        .map((x) => x.replace(/\|/g, '\\|'))
        .join(' | ')} |`,
    );
  }
  L.push('');
  for (const f of s.lakes) {
    const c = f.cooling;
    const st = f.station;
    const parts: string[] = [];
    parts.push(
      `${f.name} (${round1(f.areaKm2)} km², size class ${f.depthClass}): ${f.observedText} on ${day(f.observed)}. ` +
        `On the cell's air the cooling sum was ${cdd(c.onObserved)} that day and peaked at ${cdd(c.peakToUntil.sum)} on ${day(c.peakToUntil.date)}, ` +
        `${c.peakToUntil.sum >= c.thresholds.early ? 'at or above' : `${cdd(c.thresholds.early - c.peakToUntil.sum)} short of`} the ${cdd(c.thresholds.early)} the early track needs. ` +
        `From ${day(s.from)} to the reported day the cell had ${plural(c.coldDays, 'day')} below 0 °C out of ${c.days} and a mean of ${c.meanC} °C.`,
    );
    if (f.cell)
      parts.push(
        `The Open-Meteo cell that answered is at ${f.cell.lat.toFixed(3)}, ${f.cell.lon.toFixed(3)}, ${round1(f.cell.km)} km from the point${f.cell.elevationM === null ? '' : `, at ${f.cell.elevationM} m`}.`,
      );
    if (st) {
      const a = st.air;
      parts.push(
        `${st.ref.agency} station ${st.ref.name} (${st.ref.id}, ${round1(st.km)} km away${st.ref.elevationM === null ? '' : `, ${round1(st.ref.elevationM)} m`}) had a mean of ${a.stationMeanC} °C over ${plural(a.days, 'day')}` +
          `${a.missing ? ` (${plural(a.missing, 'day')} missing)` : ''}; the cell was ${deg(a.cellMinusStationC)} against it` +
          `${a.last7CellMinusStationC === null ? '' : `, and ${deg(a.last7CellMinusStationC)} over the 7 days to the reported day`}. ` +
          `On the station's air the cooling sum was ${cdd(st.cooling.onObserved)} on the reported day and peaked at ${cdd(st.cooling.peakToUntil.sum)}; ${freezeWords(st.freezeUp.early, f.observed, s.until)}.`,
      );
    } else parts.push('No agency weather station with daily means was found near this lake.');
    if (f.smaller)
      parts.push(
        `With the ${f.smaller.depthClass} class thresholds (${f.smaller.thresholds.early}, ${f.smaller.thresholds.likely}, ${f.smaller.thresholds.late} °C·days) on the cell's air, ${freezeWords(f.smaller.freezeUp.early, f.observed, s.until)}.`,
      );
    parts.push(`Probable cause: ${CAUSE_WORDS[causeOf(f)]}.`);
    L.push(`- ${parts.join(' ')}`);
  }
  L.push('');
  const by = (c: Cause) => s.lakes.filter((f) => causeOf(f) === c);
  const names = (fs: NeverFrozeFacts[]) => (fs.length ? ` (${listWords(fs.map((f) => f.name))})` : '');
  const warm = s.lakes.filter((f) => f.station && f.station.air.cellMinusStationC > 0);
  const lines: string[] = [];
  lines.push(
    `Of the ${plural(s.lakes.length, 'lake')}, only the next smaller size class freezes ${by('threshold').length}${names(by('threshold'))}; ` +
      `only the station's air freezes ${by('cell-warmer').length}${names(by('cell-warmer'))}; ` +
      `either change freezes ${by('both').length}${names(by('both'))}; ` +
      `and ${plural(by('neither').length, 'lake stays', 'lakes stay')} open with either change${names(by('neither'))}.`,
  );
  const withSt = s.lakes.filter((f) => f.station);
  if (withSt.length)
    lines.push(
      `The cell was warmer than the station at ${warm.length} of ${withSt.length} lakes; the mean difference from ${day(s.from)} to the reported day ranges from ${deg(Math.min(...withSt.map((f) => f.station!.air.cellMinusStationC)))} to ${deg(Math.max(...withSt.map((f) => f.station!.air.cellMinusStationC)))}.`,
    );
  for (const cls of ['pond', 'small', 'large'] as DepthClass[]) {
    const fs = s.lakes.filter((f) => f.depthClass === cls);
    if (!fs.length) continue;
    const on = fs.map((f) => f.cooling.onObserved);
    const under = fs.filter((f) => f.cooling.onObserved < f.cooling.thresholds.early).length;
    lines.push(
      `On the reported day the cooling sum on the cell's air was ${on.length === 1 ? cdd(on[0]) : `between ${cdd(Math.min(...on))} and ${cdd(Math.max(...on))}`} at the ${plural(fs.length, `${cls} lake`)}, ` +
        `under the early threshold of ${cdd(fs[0].cooling.thresholds.early)} at ${under} of ${fs.length}.`,
    );
  }
  const short = s.lakes.map((f) => f.cooling.thresholds.early - f.cooling.peakToUntil.sum);
  lines.push(
    `By ${day(s.until)} the peak cooling sum on the cell's air was ${cdd(Math.min(...short))} to ${cdd(Math.max(...short))} short of the early threshold.`,
  );
  L.push(lines.join(' '));
  return `${L.join('\n')}\n`;
}


/**
 * The same lakes on another model's result (for example a trial merge), every
 * line computed from that result: the window each lake gets, whether the
 * reported day is inside it, the answer on the run date, and the class count.
 */
export function renderOtherModel(other: Pick<ResultFile, 'rows' | 'lakes' | 'runDate'>, lakeIds: string[], label: string, oof: { rowsWithIce: number; shownOpen: number }): string {
  const L: string[] = [];
  const rowOf = (id: string): RowResult | undefined =>
    other.rows.find((r) => r.lakeId === id && r.status === 'scored' && r.score?.check === 'ice-on');
  const froze = lakeIds.filter((id) => (rowOf(id)?.score as IceOnScore | undefined)?.early);
  const hits = lakeIds.filter((id) => rowOf(id)?.score?.outcome === 'hit');
  const stillOpen = lakeIds.filter((id) => other.lakes.find((l) => l.lakeId === id)?.verdictOnRunDate === 'open-water');
  const name = (id: string) => other.lakes.find((l) => l.lakeId === id)?.name ?? id;
  L.push(
    `On ${label}, run on the same saved weather, the early track freezes ${froze.length} of these ${plural(lakeIds.length, 'lake')}; ` +
      `the reported day is inside the window at ${hits.length}; and Nilas still answers open water on ${day(other.runDate)} at ${stillOpen.length}${stillOpen.length ? ` (${listWords(stillOpen.map(name))})` : ''}. ` +
      `Over the whole check, that model shows open water on the day of the report on ${oof.shownOpen} of ${plural(oof.rowsWithIce, 'scored observation')} that report ice.`,
  );
  L.push('');
  L.push('| Lake | Reported frozen | Early | Middle | Late | Result | Answer on the run date |');
  L.push('|---|---|---|---|---|---|---|');
  for (const id of lakeIds) {
    const r = rowOf(id);
    const s = r?.score as IceOnScore | undefined;
    const l = other.lakes.find((x) => x.lakeId === id);
    const d = (x: string | null | undefined) => (x ? day(x) : 'none');
    const res = !s ? 'not scored' : s.outcome === 'hit' ? (s.lateEdgeOpen ? 'hit, no late date yet' : 'hit') : s.early === null ? 'miss: never froze' : `miss: ${plural(s.daysOutside ?? 0, 'day')} ${s.direction === 'cautious' ? 'before the early date' : 'after the late date'}`;
    L.push(`| ${name(id)} | ${r ? day(r.date) : ''} | ${d(s?.early)} | ${d(s?.likely)} | ${d(s?.late)} | ${res} | ${l?.verdictOnRunDate ? ANSWER[l.verdictOnRunDate] : ''} |`);
  }
  return `${L.join('\n')}\n`;
}
