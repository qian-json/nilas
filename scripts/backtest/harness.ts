// Runs the ice model over each lake-season that has measurements and scores it.
import { THRESHOLDS_CM, growIce } from '../../src/core/ice';
import type { Band, Verdict } from '../../src/core/types';
import { seasonStart } from '../../src/core/weather';
import type {
  BacktestResult,
  BandPosition,
  GrowFn,
  IceOnRecord,
  IceOnResult,
  IceOnSummary,
  LakeRef,
  LakeSummary,
  RecordSet,
  RunFailure,
  ThicknessRecord,
  ThicknessResult,
  ThicknessSummary,
  WeatherSource,
} from './types';

const DAY_MS = 86_400_000;
export const addDays = (d: string, n: number): string =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/**
 * What the model is told about depth. "area-only" (the default): never, as in the app, which
 * knows only the area. "survey": the lake's surveyed mean depth where the source gives one;
 * numbers from this mode describe information the app does not have.
 */
export type DepthMode = 'survey' | 'area-only';

/**
 * The lake as the model sees it: the whole LakeRef (id, name, region and note included, so a
 * GrowFn can key its runs by lake), with the surveyed mean depth and its source removed in
 * "area-only" mode.
 */
export function modelLake(lake: LakeRef, depth: DepthMode = 'area-only'): LakeRef {
  if (depth === 'survey') return lake;
  const { meanDepthM: _depth, depthSource: _source, ...rest } = lake;
  return rest;
}

export interface BacktestOptions {
  weather: WeatherSource;
  /** Defaults to "area-only", as in the app. */
  depth?: DepthMode;
  /** Defaults to the app's growIce. */
  grow?: GrowFn;
  /** Last day weather may be asked for is the day before this. Defaults to the real today. */
  today?: string;
  /** Days of weather kept after an observed ice-on, so a late prediction still shows. */
  iceOnTailDays?: number;
  /** Walking threshold for the verdict check. Defaults to the app's. */
  walkCm?: number;
  onRun?: (done: number, total: number, label: string) => void;
}

export interface Run {
  key: string;
  lake: LakeRef;
  season: string;
  thickness: ThicknessRecord[];
  iceOn: IceOnRecord[];
}

const lakeKey = (l: LakeRef) => `${l.id}@${l.center.lat.toFixed(3)},${l.center.lon.toFixed(3)}/${l.depthClass}`;

/** Groups records into one run per lake and ice season, so each season's weather is fetched once. */
export function planRuns(records: Pick<RecordSet, 'thickness' | 'iceOn'>): Run[] {
  const runs = new Map<string, Run>();
  const runFor = (lake: LakeRef, date: string): Run => {
    const season = seasonStart(lake.center, date);
    const key = `${lakeKey(lake)}#${season}`;
    let r = runs.get(key);
    if (!r) {
      r = { key, lake, season, thickness: [], iceOn: [] };
      runs.set(key, r);
    }
    return r;
  };
  for (const t of records.thickness) runFor(t.lake, t.date).thickness.push(t);
  for (const o of records.iceOn) runFor(o.lake, o.iceOn).iceOn.push(o);
  return [...runs.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The last day of weather a run asks for: its last reading or its last ice-on date plus
 * `tailDays`, cut at the end of the season and at `lastDay`. Before the season start
 * when the season has not begun.
 */
export function runEnd(run: Pick<Run, 'season' | 'thickness' | 'iceOn'>, lastDay: string, tailDays = 60): string {
  const ends = [...run.thickness.map((t) => t.date), ...run.iceOn.map((o) => addDays(o.iceOn, tailDays))];
  let to = ends.reduce((a, b) => (a > b ? a : b));
  const seasonEnd = addDays(run.season, 364);
  if (to > seasonEnd) to = seasonEnd;
  if (to > lastDay) to = lastDay;
  return to;
}

/** The weather each run will ask for, in run order: point, first day, last day. */
export function weatherPlan(
  records: Pick<RecordSet, 'thickness' | 'iceOn'>,
  today: string,
  tailDays = 60,
): { key: string; lake: LakeRef; at: LakeRef['center']; from: string; to: string }[] {
  const lastDay = addDays(today, -1);
  return planRuns(records)
    .map((run) => ({ key: run.key, lake: run.lake, at: run.lake.center, from: run.season, to: runEnd(run, lastDay, tailDays) }))
    .filter((p) => p.to >= p.from);
}

export function positionOf(measured: number, band: Band): BandPosition {
  if (measured < band.low) return 'below';
  if (measured > band.high) return 'above';
  return 'inside';
}

/** The app's verdict rule, restated from its documented contract. */
export function verdictOf(band: Band, walkCm: number): Verdict {
  if (band.high <= 0) return 'open-water';
  if (band.low < walkCm) return 'not-yet';
  return 'maybe-drill';
}

export async function runBacktest(records: RecordSet, opts: BacktestOptions): Promise<BacktestResult> {
  const grow = opts.grow ?? growIce;
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const lastDay = addDays(today, -1);
  const tail = opts.iceOnTailDays ?? 60;
  const walk = opts.walkCm ?? THRESHOLDS_CM.walk;

  const runs = planRuns(records);
  const thickness: ThicknessResult[] = [];
  const iceOn: IceOnResult[] = [];
  const failures: RunFailure[] = [];

  const failRun = (run: Run, reason: string) => {
    failures.push({ lakeId: run.lake.id, season: run.season, reason, records: run.thickness.length + run.iceOn.length });
    for (const record of run.thickness) thickness.push({ record, band: null, errorCm: null, position: 'no-data', verdict: null });
    for (const record of run.iceOn) {
      iceOn.push({ record, early: null, likely: null, late: null, errorDays: null, inWindow: false, noData: true });
    }
  };

  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    opts.onRun?.(i, runs.length, `${run.lake.name ?? run.lake.id} ${run.season}`);
    const to = runEnd(run, lastDay, tail);
    if (to < run.season) {
      failRun(run, 'season has not started yet');
      continue;
    }

    let story;
    try {
      const weather = await opts.weather.get(run.lake.center, run.season, to);
      story = grow(weather, modelLake(run.lake, opts.depth), to);
    } catch (e) {
      failRun(run, e instanceof Error ? `${e.message}${detailOf(e)}` : String(e));
      continue;
    }

    const byDate = new Map(story.days.map((d) => [d.date, d]));
    for (const record of run.thickness) {
      const day = byDate.get(record.date);
      if (!day) {
        thickness.push({ record, band: null, errorCm: null, position: 'no-data', verdict: null });
        continue;
      }
      thickness.push({
        record,
        band: day.ice,
        errorCm: round1(day.ice.mid - record.iceCm),
        position: positionOf(record.iceCm, day.ice),
        verdict: verdictOf(day.ice, walk),
      });
    }

    const { early, likely, late } = story.freezeUp;
    for (const record of run.iceOn) {
      const obs = record.iceOn;
      const inWindow = early !== null && early <= obs && (late === null || obs <= late);
      iceOn.push({
        record,
        early,
        likely,
        late,
        errorDays: likely === null ? null : daysBetween(obs, likely),
        inWindow,
        noData: false,
      });
    }
  }
  opts.onRun?.(runs.length, runs.length, 'done');

  const lakes = new Map<string, { lakeId: string; name: string | null; t: ThicknessResult[]; o: IceOnResult[] }>();
  const lakeOf = (l: LakeRef) => {
    let s = lakes.get(l.id);
    if (!s) {
      s = { lakeId: l.id, name: l.name, t: [], o: [] };
      lakes.set(l.id, s);
    }
    return s;
  };
  for (const t of thickness) lakeOf(t.record.lake).t.push(t);
  // Lasting-ice dates (kind "lasting") are a second definition of ice-on; the summaries leave them out.
  const firstIce = iceOn.filter((o) => o.record.kind !== 'lasting');
  for (const o of firstIce) lakeOf(o.record.lake).o.push(o);
  const byLake: LakeSummary[] = [...lakes.values()]
    .map(({ lakeId, name, t, o }) => ({ lakeId, name, thickness: summarizeThickness(t, walk), iceOn: summarizeIceOn(o) }))
    .sort((a, b) => (a.lakeId < b.lakeId ? -1 : a.lakeId > b.lakeId ? 1 : 0));

  return {
    thickness,
    iceOn,
    skipped: records.skipped,
    failures,
    summary: { thickness: summarizeThickness(thickness, walk), iceOn: summarizeIceOn(firstIce) },
    byLake,
    runs: runs.length,
  };
}

function detailOf(e: Error): string {
  const d = (e as { detail?: unknown }).detail;
  return typeof d === 'string' && d ? ` (${d})` : '';
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const share = (k: number, n: number) => (n ? k / n : null);

export function summarizeThickness(results: ThicknessResult[], walkCm: number): ThicknessSummary {
  const scored = results.filter((r) => r.band !== null && r.errorCm !== null);
  const errs = scored.map((r) => r.errorCm!);
  const count = (p: BandPosition) => scored.filter((r) => r.position === p).length;
  const mse = mean(errs.map((e) => e * e));
  return {
    n: results.length,
    scored: scored.length,
    biasCm: mean(errs),
    maeCm: mean(errs.map(Math.abs)),
    rmseCm: mse === null ? null : Math.sqrt(mse),
    belowShare: share(count('below'), scored.length),
    insideShare: share(count('inside'), scored.length),
    aboveShare: share(count('above'), scored.length),
    verdictMisses: scored.filter((r) => r.verdict === 'maybe-drill' && r.record.iceCm < walkCm).length,
  };
}

export function summarizeIceOn(results: IceOnResult[]): IceOnSummary {
  const ran = results.filter((r) => !r.noData);
  const predicted = ran.filter((r) => r.errorDays !== null);
  const errs = predicted.map((r) => r.errorDays!);
  return {
    n: results.length,
    predicted: predicted.length,
    biasDays: mean(errs),
    maeDays: mean(errs.map(Math.abs)),
    inWindowShare: share(ran.filter((r) => r.inWindow).length, ran.length),
    earlyShare: share(errs.filter((e) => e < 0).length, predicted.length),
  };
}
