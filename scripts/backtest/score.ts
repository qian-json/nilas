// Scores one set of model numbers against a record set, in process. No side effects here.
// Used by tune.ts; later tuning loops call scoreParams many times with the same weather.
import { growIce, MODEL, THRESHOLDS_CM, type ModelParams } from '../../src/core/ice';
import type { DayWeather } from '../../src/core/types';
import { runBacktest, type DepthMode } from './harness';
import { groupBy, iceOnStats, scoredReadings, thicknessStats, type IceOnStats, type ThicknessStats } from './stats';
import type { BacktestResult, LakeRef, RecordSet, WeatherSource } from './types';

// ---- parameter overrides ----

/** Deep copy of plain data (numbers, strings, arrays, objects). */
function copy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * A copy of `base` with every number in `over` put in place. `over` mirrors the
 * shape of ModelParams; a key of "*" stands for every key at that level. An
 * unknown key or a value that is not a finite number is an error, so a typo
 * never scores the old numbers under a new name.
 */
export function applyOverrides(base: ModelParams, over: unknown): ModelParams {
  const out = copy(base);
  merge(out as unknown as Record<string, unknown>, over, 'params');
  return out;
}

function merge(target: Record<string, unknown>, over: unknown, path: string): void {
  if (!isObject(over)) throw new Error(`${path}: expected an object of overrides`);
  for (const [k, v] of Object.entries(over)) {
    const keys = k === '*' ? Object.keys(target) : [k];
    for (const key of keys) {
      if (!(key in target)) throw new Error(`${path}.${key}: no such parameter`);
      const cur = target[key];
      if (typeof cur === 'number') {
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${path}.${key}: expected a number`);
        target[key] = v;
      } else if (isObject(cur)) {
        merge(cur, v, `${path}.${key}`);
      } else {
        throw new Error(`${path}.${key}: cannot be overridden`);
      }
    }
  }
}

/** "tracks.mid.stefanA=2.5" as a nested override object. */
export function parseSet(text: string): Record<string, unknown> {
  const eq = text.indexOf('=');
  if (eq <= 0) throw new Error(`--set ${text}: expected path=number`);
  const path = text.slice(0, eq).split('.');
  const value = Number(text.slice(eq + 1));
  if (path.some((p) => p === '') || !Number.isFinite(value)) throw new Error(`--set ${text}: expected path=number`);
  let node: Record<string, unknown> = {};
  const root = node;
  path.forEach((p, i) => {
    if (i === path.length - 1) node[p] = value;
    else node = node[p] = {} as Record<string, unknown>;
  });
  return root;
}

/** Folds several override objects into one; later ones win. */
export function combineOverrides(list: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fold = (t: Record<string, unknown>, o: unknown) => {
    if (!isObject(o)) throw new Error('expected an object of overrides');
    for (const [k, v] of Object.entries(o)) {
      if (isObject(v)) fold((t[k] = isObject(t[k]) ? t[k] : {}) as Record<string, unknown>, v);
      else t[k] = v;
    }
  };
  for (const o of list) fold(out, o);
  return out;
}

// ---- weather ----

/** Keeps every season it has read in memory, so repeated scoring reads the disk once. */
export function memoWeather(inner: WeatherSource): WeatherSource {
  const seen = new Map<string, Promise<DayWeather[]>>();
  return {
    get(at, from, to) {
      const k = `${at.lat},${at.lon}|${from}|${to}`;
      let p = seen.get(k);
      if (!p) {
        p = inner.get(at, from, to);
        seen.set(k, p);
        p.catch(() => seen.delete(k));
      }
      return p;
    },
  };
}

// ---- groups ----

/** Finland, North America, or the rest of Europe; by the lake's region and point. */
export function regionGroup(lake: Pick<LakeRef, 'region' | 'center'>): string {
  if (lake.region === 'Finland') return 'Finland';
  if (lake.center.lon < -30) return 'North America';
  return 'Europe outside Finland';
}

/** "surveyed depth" when the lake's source gives a mean depth, else "area class only". */
export function depthGroup(lake: Pick<LakeRef, 'meanDepthM'>): string {
  return lake.meanDepthM !== undefined ? 'surveyed depth' : 'area class only';
}

/** Months the target is checked in on its own, as two-digit month numbers. */
export const EARLY_MONTHS = ['10', '11', '12', '01'] as const;

// ---- score ----

export interface Score {
  thickness: ThicknessStats;
  iceOn: IceOnStats;
  /** Lasting-ice dates (SYKE flag 30), scored against the same "likely" date. Not part of iceOn. */
  iceOnLasting: IceOnStats;
  /** Thickness by calendar month, keyed "01".."12". */
  thicknessByMonth: Record<string, ThicknessStats>;
  thicknessByRegion: Record<string, ThicknessStats>;
  thicknessByClass: Record<string, ThicknessStats>;
  iceOnByRegion: Record<string, IceOnStats>;
  iceOnByClass: Record<string, IceOnStats>;
  /** Keyed by depthGroup: lakes with a surveyed mean depth and lakes without. */
  thicknessByDepth: Record<string, ThicknessStats>;
  iceOnByDepth: Record<string, IceOnStats>;
  lakes: number;
  runs: number;
  failures: number;
}

export function scoreResult(result: BacktestResult, walkCm: number = THRESHOLDS_CM.walk): Score {
  const t = scoredReadings(result.thickness);
  const ran = result.iceOn.filter((r) => r.record.kind !== 'lasting');
  const lasting = result.iceOn.filter((r) => r.record.kind === 'lasting');
  const rec = <T, S>(m: Map<string, T[]>, f: (xs: T[]) => S): Record<string, S> =>
    Object.fromEntries([...m].map(([k, v]) => [k, f(v)]));
  const th = (xs: typeof t) => thicknessStats(xs, walkCm);
  const lakes = new Set([...result.thickness.map((x) => x.record.lake.id), ...result.iceOn.map((x) => x.record.lake.id)]);
  return {
    thickness: th(t),
    iceOn: iceOnStats(ran),
    iceOnLasting: iceOnStats(lasting),
    thicknessByMonth: rec(groupBy(t, (r) => r.record.date.slice(5, 7)), th),
    thicknessByRegion: rec(groupBy(t, (r) => regionGroup(r.record.lake)), th),
    thicknessByClass: rec(groupBy(t, (r) => r.record.lake.depthClass), th),
    iceOnByRegion: rec(groupBy(ran, (r) => regionGroup(r.record.lake)), iceOnStats),
    iceOnByClass: rec(groupBy(ran, (r) => r.record.lake.depthClass), iceOnStats),
    thicknessByDepth: rec(groupBy(t, (r) => depthGroup(r.record.lake)), th),
    iceOnByDepth: rec(groupBy(ran, (r) => depthGroup(r.record.lake)), iceOnStats),
    lakes: lakes.size,
    runs: result.runs,
    failures: result.failures.length,
  };
}

/**
 * Runs the app's growIce with `params` over every lake-season in `records` and scores it.
 * `depth` defaults to "area-only": surveyed depths are hidden from the model, as the app has none.
 */
export async function scoreParams(
  records: RecordSet,
  weather: WeatherSource,
  today: string,
  params: ModelParams = MODEL,
  depth: DepthMode = 'area-only',
): Promise<{ score: Score; result: BacktestResult }> {
  const result = await runBacktest(records, {
    weather,
    today,
    depth,
    grow: (w, lake, to) => growIce(w, lake, to, params),
  });
  return { score: scoreResult(result), result };
}

// ---- text ----

const f1 = (n: number | null, unit = '') => (n === null ? '-' : `${n.toFixed(1)}${unit}`);
const sgn = (n: number | null, unit = '') => (n === null ? '-' : `${n > 0 ? '+' : ''}${n.toFixed(1)}${unit}`);
const pct = (n: number | null) => (n === null ? '-' : `${(n * 100).toFixed(1)}%`);
const atOrBelow = (s: ThicknessStats) => (s.belowShare === null ? null : 1 - s.belowShare);
const MONTH = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const thLine = (label: string, s: ThicknessStats) =>
  `${label.padEnd(32)} n ${String(s.n).padStart(5)}  low edge at or below ${pct(atOrBelow(s)).padStart(6)}  bias ${sgn(s.biasCm, ' cm').padStart(9)}  mean abs ${f1(s.meanAbsCm, ' cm').padStart(8)}  width ${f1(s.meanWidthCm, ' cm').padStart(8)}  "maybe" under 10 cm ${s.thinButMaybe}`;
const onLine = (label: string, s: IceOnStats) =>
  `${label.padEnd(32)} n ${String(s.n).padStart(5)}  froze ${String(s.predicted).padStart(4)}  never froze ${String(s.noFreeze).padStart(3)}  mean abs ${f1(s.meanAbsDays, ' d').padStart(7)}  bias ${sgn(s.biasDays, ' d').padStart(8)}  in window ${pct(s.inWindowShare).padStart(6)}`;

/** Plain-text summary of a score, one line per group. */
export function formatScore(title: string, s: Score): string {
  const out = [`== ${title}: ${s.lakes} lakes, ${s.runs} lake-seasons, ${s.failures} failed`];
  out.push('Thickness (every reading with a band, 0 cm included)');
  out.push(thLine('  all', s.thickness));
  for (const m of EARLY_MONTHS) if (s.thicknessByMonth[m]) out.push(thLine(`  month ${MONTH[Number(m)]}`, s.thicknessByMonth[m]));
  for (const [k, v] of Object.entries(s.thicknessByRegion)) out.push(thLine(`  region ${k}`, v));
  for (const [k, v] of Object.entries(s.thicknessByClass)) out.push(thLine(`  class ${k}`, v));
  for (const [k, v] of Object.entries(s.thicknessByDepth ?? {})) out.push(thLine(`  ${k}`, v));
  out.push('Ice-on (model likely minus observed)');
  out.push(onLine('  all', s.iceOn));
  for (const [k, v] of Object.entries(s.iceOnByRegion)) out.push(onLine(`  region ${k}`, v));
  for (const [k, v] of Object.entries(s.iceOnByClass)) out.push(onLine(`  class ${k}`, v));
  for (const [k, v] of Object.entries(s.iceOnByDepth ?? {})) out.push(onLine(`  ${k}`, v));
  if (s.iceOnLasting.n) out.push(onLine('  lasting ice (SYKE flag 30)', s.iceOnLasting));
  return out.join('\n');
}
