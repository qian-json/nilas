// Runs the app's own lake story for every observed lake and scores it against
// this winter's observations. The story comes from loadLakeStory, the function
// the app calls after a tap or a search, with the observed lake handed in as the
// lake lookup's answer and no saved demo copy to fall back on. Weather comes from
// whatever WeatherSource is passed in (the live runner uses the app's weather client).
import { FORECAST_DAYS, loadLakeStory } from '../../src/app/ui/flow';
import { THRESHOLDS_CM, growIce } from '../../src/core/ice';
import type { Band, CautionId, DayWeather, HeldBackReason, IceStory, Lake, Verdict } from '../../src/core/types';
import { seasonStart } from '../../src/core/weather';
import type { LakeRef, WeatherSource } from '../backtest/types';
import { addDays, type Observation, type ObservationFile } from './observations';
import {
  scoreIceOn,
  scoreOpen,
  scoreThickness,
  scoreVerdict,
  summarize,
  type Score,
  type Summary,
  type VerdictScore,
} from './score';

/**
 * scored: counted in the summary.
 * reported: in the window and from a usable lake, but not the row that is scored (a later or a second kind of freeze-up date).
 * unscored: outside the window, or the observations file marks it unscored.
 * error: the model could not be run for this row; the reason says why.
 */
export type RowStatus = 'scored' | 'reported' | 'unscored' | 'error';

export interface ModelOnDay {
  band: Band;
  verdict: Verdict;
  /** True if the row for this day came from the forecast API (the archive did not have it yet). */
  forecastWeather: boolean;
  /** Why the safety review lowered "drill and measure" to "not yet" that day. Absent when it did not, or on a model without the review. */
  heldBack?: HeldBackReason;
  /** Extra warnings the safety review attached that day. Absent when there are none. */
  cautions?: CautionId[];
}

export interface RowResult {
  id: string;
  lakeId: string;
  lakeName: string | null;
  region: string;
  kind: Observation['kind'];
  date: string;
  event?: Observation['event'];
  measuredCm?: number;
  sourceName: string;
  sourceUrl: string;
  status: RowStatus;
  reason?: string;
  /** The app's band and answer for the observation's date. Absent for unscored and error rows. */
  onDay?: ModelOnDay;
  score?: Score;
  verdictScore?: VerdictScore;
}

export interface LakeResult {
  lakeId: string;
  name: string | null;
  region: string;
  point: { lat: number; lon: number };
  depthClass: LakeRef['depthClass'];
  areaKm2: number;
  /** The freeze-up window the app shows on the run date. */
  freezeUp?: IceStory['freezeUp'];
  /** The app's answer on the run date. */
  verdictOnRunDate?: Verdict;
  weather?: { from: string; to: string; days: number; forecastDays: number };
  error?: string;
}

export interface CheckResult {
  runDate: string;
  window: ObservationFile['window'];
  observationsRetrieved: string;
  walkCm: number;
  summary: Summary;
  counts: { rows: number; scored: number; reported: number; unscored: number; error: number; lakesRun: number; lakesFailed: number };
  lakes: LakeResult[];
  rows: RowResult[];
}

export interface CheckOptions {
  /** The day the app is run as of, YYYY-MM-DD. Observations after it are not scored. */
  runDate: string;
  weather: WeatherSource;
  onLake?: (done: number, total: number, lake: LakeRef) => void;
}

const isIceOnScored = (o: Observation) =>
  o.kind === 'ice-on' && (o.event === 'whole-view-frozen' || o.event === 'freeze-over' || o.event === 'freeze-up');

/**
 * Which rows are scored, before any model run.
 * Ice-on: the first whole-view-frozen (SYKE flag 29), freeze-over or SMHI
 * freeze-up date of the season at a site is scored, because the model's window is for the first
 * freeze-up. Later freeze-up dates and permanently-frozen dates (flag 30) are reported.
 */
export function planRows(file: ObservationFile, runDate: string): Map<string, { status: RowStatus; reason?: string }> {
  const out = new Map<string, { status: RowStatus; reason?: string }>();
  const firstFreeze = new Map<string, string>();
  for (const o of file.observations) {
    if (!isIceOnScored(o)) continue;
    const prev = firstFreeze.get(o.lake.id);
    if (!prev || o.date < prev) firstFreeze.set(o.lake.id, o.date);
  }
  for (const o of file.observations) {
    if (o.unscored) out.set(o.id, { status: 'unscored', reason: o.unscored });
    else if (!o.inWindow) out.set(o.id, { status: 'unscored', reason: `outside the window ${file.window.from} to ${file.window.to}` });
    else if (o.date > runDate) out.set(o.id, { status: 'unscored', reason: `after the run date ${runDate}` });
    else if (o.kind === 'ice-on' && !isIceOnScored(o))
      out.set(o.id, { status: 'reported', reason: 'permanently-frozen date; the scored ice-on date is the whole-view-frozen date' });
    else if (o.kind === 'ice-on' && firstFreeze.get(o.lake.id) !== o.date)
      out.set(o.id, {
        status: 'reported',
        reason: `a later freeze-up at this site; the first was ${firstFreeze.get(o.lake.id)} and the model's window is for the first`,
      });
    else out.set(o.id, { status: 'scored' });
  }
  return out;
}

function asLake(ref: LakeRef): Lake {
  return { id: ref.id, name: ref.name, center: ref.center, ring: [], areaKm2: ref.areaKm2, depthClass: ref.depthClass };
}

/** The app's story for one observed lake as of `today`, and the weather it was grown from. */
export async function appStory(ref: LakeRef, today: string, weather: WeatherSource): Promise<{ story: IceStory; weather: DayWeather[] }> {
  const seen: { days: DayWeather[] | null } = { days: null };
  const lake = asLake(ref);
  const res = await loadLakeStory(ref.center, today, {
    lakeAt: async () => lake,
    seasonStart,
    fetchWeather: async (at, from, to) => {
      seen.days = await weather.get(at, from, to);
      return seen.days;
    },
    growIce,
    // A saved demo copy would hide a failed fetch behind old weather.
    savedCopy: async () => null,
  });
  if (!seen.days) throw new Error('the story was made without fetching weather');
  return { story: res.story, weather: seen.days };
}

/**
 * The app's answer for a past day: the story grown with the weather the app
 * would have had that day (through the day plus the forecast nights).
 */
export function storyOnDay(weather: DayWeather[], ref: LakeRef, date: string): IceStory {
  const last = addDays(date, FORECAST_DAYS);
  return growIce(
    weather.filter((d) => d.date <= last),
    asLake(ref),
    date,
  );
}

const regionOf = (ref: LakeRef) => ref.region ?? 'unknown';

export async function runLiveCheck(file: ObservationFile, opts: CheckOptions): Promise<CheckResult> {
  const plan = planRows(file, opts.runDate);
  const walkCm = THRESHOLDS_CM.walk;

  const byLake = new Map<string, Observation[]>();
  for (const o of file.observations) {
    const list = byLake.get(o.lake.id) ?? [];
    list.push(o);
    byLake.set(o.lake.id, list);
  }
  const toRun = [...byLake.values()].filter((obs) => obs.some((o) => plan.get(o.id)!.status !== 'unscored'));

  const lakes: LakeResult[] = [];
  const rows: RowResult[] = [];
  let done = 0;
  for (const obs of byLake.values()) {
    const ref = obs[0].lake;
    const base = (o: Observation): RowResult => ({
      id: o.id,
      lakeId: ref.id,
      lakeName: ref.name,
      region: regionOf(ref),
      kind: o.kind,
      date: o.date,
      ...(o.event ? { event: o.event } : {}),
      ...(o.kind === 'thickness' ? { measuredCm: o.iceCm } : {}),
      sourceName: o.sourceName,
      sourceUrl: o.sourceUrl,
      ...plan.get(o.id)!,
    });
    if (!toRun.includes(obs)) {
      rows.push(...obs.map(base));
      continue;
    }
    opts.onLake?.(done++, toRun.length, ref);
    const lake: LakeResult = {
      lakeId: ref.id,
      name: ref.name,
      region: regionOf(ref),
      point: ref.center,
      depthClass: ref.depthClass,
      areaKm2: ref.areaKm2,
    };
    lakes.push(lake);

    let story: IceStory;
    let weather: DayWeather[];
    try {
      ({ story, weather } = await appStory(ref, opts.runDate, opts.weather));
    } catch (e) {
      lake.error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      for (const o of obs) {
        const r = base(o);
        rows.push(r.status === 'unscored' ? r : { ...r, status: 'error', reason: `model not run: ${lake.error}` });
      }
      continue;
    }
    lake.freezeUp = story.freezeUp;
    lake.verdictOnRunDate = story.verdict;
    lake.weather = {
      from: weather[0].date,
      to: weather[weather.length - 1].date,
      days: weather.length,
      forecastDays: weather.filter((d) => d.date > opts.runDate).length,
    };

    for (const o of obs) {
      const r = base(o);
      if (r.status === 'unscored') {
        rows.push(r);
        continue;
      }
      const day = storyOnDay(weather, ref, o.date);
      if (!day.today || day.today.date !== o.date) {
        rows.push({ ...r, status: 'error', reason: `no weather row for ${o.date}` });
        continue;
      }
      const row = weather.find((d) => d.date === o.date)!;
      r.onDay = {
        band: day.today.ice,
        verdict: day.verdict,
        forecastWeather: row.source === 'forecast',
        ...(day.heldBack ? { heldBack: day.heldBack.reason } : {}),
        ...(day.cautions?.length ? { cautions: [...day.cautions] } : {}),
      };
      if (r.status === 'scored') {
        if (o.kind === 'ice-on') r.score = scoreIceOn(o.date, story.freezeUp);
        else if (o.kind === 'open') {
          r.score = scoreOpen(o.date, day.today.ice);
          r.verdictScore = scoreVerdict(o.date, day.verdict, 'open', walkCm);
        } else {
          r.score = scoreThickness(o.date, o.iceCm!, day.today.ice);
          r.verdictScore = scoreVerdict(o.date, day.verdict, o.iceCm!, walkCm);
        }
      }
      rows.push(r);
    }
  }

  const scored = rows.filter((r) => r.status === 'scored');
  const summary = summarize(
    scored.map((r) => r.score!),
    scored.flatMap((r) => (r.verdictScore ? [r.verdictScore] : [])),
  );
  const n = (s: RowStatus) => rows.filter((r) => r.status === s).length;
  return {
    runDate: opts.runDate,
    window: file.window,
    observationsRetrieved: file.retrieved,
    walkCm,
    summary,
    counts: {
      rows: rows.length,
      scored: n('scored'),
      reported: n('reported'),
      unscored: n('unscored'),
      error: n('error'),
      lakesRun: lakes.length,
      lakesFailed: lakes.filter((l) => l.error).length,
    },
    lakes,
    rows,
  };
}

/** The parts of a result that must match between a live run and its offline replay. */
export function scoresOf(r: CheckResult): string {
  return JSON.stringify({ summary: r.summary, counts: r.counts, lakes: r.lakes, rows: r.rows });
}
