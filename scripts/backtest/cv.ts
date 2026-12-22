// Lake-grouped cross-validation inside the tuning set. No side effects here.
//
// Model structure (which terms the model has, which parameters are free) is chosen by
// this, never by held-out lakes. Each fold holds whole split groups (basins of one lake
// and lakes of one weather cell stay together, as in split.ts), so a fold's lakes never
// share weather with the lakes the fit saw.
import type { ModelParams } from '../../src/core/ice';
import { objective, scoreResult, type Objective } from './score';
import { hashUnit, splitKey } from './split';
import type { BacktestResult, RecordSet } from './types';

/** What crossValidate needs from one backtest run. */
export type FoldRun = Pick<BacktestResult, 'thickness' | 'iceOn' | 'runs' | 'failures'>;

/** Seed of the fold order. Independent of SPLIT_SEED; folds use only tuning lakes. */
export const CV_SEED = 7;

/**
 * Fold of each split key, 0..k-1. Groups are placed largest first (thickness readings plus
 * ice-on dates), each into the fold with the fewest records so far, ties by fold number.
 * Groups of equal size go in order of a seeded hash of the key. Deterministic.
 */
export function foldsOf(records: Pick<RecordSet, 'thickness' | 'iceOn'>, k: number, seed: number = CV_SEED): Map<string, number> {
  if (!Number.isInteger(k) || k < 2) throw new Error(`cross-validation needs at least 2 folds, got ${k}`);
  const size = new Map<string, number>();
  for (const r of records.thickness) size.set(splitKey(r.lake.id), (size.get(splitKey(r.lake.id)) ?? 0) + 1);
  for (const r of records.iceOn) size.set(splitKey(r.lake.id), (size.get(splitKey(r.lake.id)) ?? 0) + 1);
  if (size.size < k) throw new Error(`cross-validation needs at least ${k} lake groups, got ${size.size}`);
  const keys = [...size.keys()].sort((a, b) => size.get(b)! - size.get(a)! || hashUnit(a, seed) - hashUnit(b, seed) || (a < b ? -1 : 1));
  const load = new Array<number>(k).fill(0);
  const out = new Map<string, number>();
  for (const key of keys) {
    let best = 0;
    for (let f = 1; f < k; f++) if (load[f] < load[best]) best = f;
    out.set(key, best);
    load[best] += size.get(key)!;
  }
  return out;
}

/** The records of one fold ("test") or of every other fold ("train"). */
export function foldRecords(records: RecordSet, folds: Map<string, number>, fold: number, part: 'train' | 'test'): RecordSet {
  const keep = (id: string) => (folds.get(splitKey(id)) === fold) === (part === 'test');
  return {
    thickness: records.thickness.filter((r) => keep(r.lake.id)),
    iceOn: records.iceOn.filter((r) => keep(r.lake.id)),
    skipped: records.skipped,
  };
}

export interface FoldResult {
  fold: number;
  lakes: number;
  objective: Objective;
}

export interface CvResult {
  folds: FoldResult[];
  /** Folds whose left-out lakes meet every constraint on their own (small n, so noisy). */
  feasibleFolds: number;
  /** Mean loss over the folds. */
  meanLoss: number;
  /**
   * The objective of every left-out prediction pooled into one score: each record is
   * predicted by a fit that never saw its lake. This is the number that chooses structure;
   * per-fold months often hold too few readings to test the 95% limit.
   */
  pooled: Objective;
}

const pool = (runs: FoldRun[]): FoldRun => ({
  thickness: runs.flatMap((r) => r.thickness),
  iceOn: runs.flatMap((r) => r.iceOn),
  failures: runs.flatMap((r) => r.failures),
  runs: runs.reduce((a, r) => a + r.runs, 0),
});

/**
 * For each fold: fit on the other folds, run the fit and the reference on the left-out
 * fold, and take the objective there and pooled over all folds. `fit` returns the
 * parameters a structure chooses from its training records (for a fixed set, return it).
 */
export async function crossValidate(
  records: RecordSet,
  k: number,
  fit: (train: RecordSet) => Promise<ModelParams> | ModelParams,
  runOn: (records: RecordSet, params: ModelParams) => Promise<FoldRun>,
  reference: ModelParams,
  seed: number = CV_SEED,
): Promise<CvResult> {
  const folds = foldsOf(records, k, seed);
  const out: FoldResult[] = [];
  const fitted: FoldRun[] = [];
  const refs: FoldRun[] = [];
  for (let f = 0; f < k; f++) {
    const test = foldRecords(records, folds, f, 'test');
    const params = await fit(foldRecords(records, folds, f, 'train'));
    const run = await runOn(test, params);
    const ref = await runOn(test, reference);
    fitted.push(run);
    refs.push(ref);
    const s = scoreResult(run);
    out.push({ fold: f, lakes: s.lakes, objective: objective(s, scoreResult(ref)) });
  }
  return {
    folds: out,
    feasibleFolds: out.filter((r) => r.objective.feasible).length,
    meanLoss: out.reduce((a, r) => a + r.objective.loss, 0) / out.length,
    pooled: objective(scoreResult(pool(fitted)), scoreResult(pool(refs))),
  };
}
