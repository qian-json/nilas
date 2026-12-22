// Mean depth by area class, from lake surveys. No side effects here; depth-classes.ts prints it.
// The app knows a lake's area from OpenStreetMap but almost never its depth, so the model needs
// a plausible depth range for each area class. These functions derive that range from lakes
// whose surveys give both area and mean depth.
import { depthClassFor } from '../../src/core/lake/depth';
import type { DepthClass } from '../../src/core/types';

export interface DepthRow {
  /** "syke", "liag" or "mndnr". */
  source: string;
  /** The source's own lake key (SYKE register number, LIAG lake code, DNR lake id). */
  key: string;
  areaKm2: number;
  meanDepthM: number;
}

/**
 * Fewer than a handful of surveyed lakes in the sources are under 0.1 km² (the pond class).
 * The pond range is therefore taken from every surveyed lake under this area.
 */
export const POND_PROXY_MAX_KM2 = 1;

/** Quantiles read as shallow, typical and deep. */
export const DEPTH_QUANTILES = { shallow: 0.1, typical: 0.5, deep: 0.9 } as const;

/** Linear-interpolated quantile of a non-empty list. */
export function quantile(xs: number[], p: number): number {
  if (xs.length === 0) throw new Error('quantile of an empty list');
  const s = [...xs].sort((a, b) => a - b);
  const i = (s.length - 1) * p;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}

export interface ClassDepth {
  shallow: number;
  typical: number;
  deep: number;
  /** Lakes the range came from. */
  n: number;
}

/** Rows that can be used: area and mean depth both above 0 and finite. */
export function usableRows(rows: DepthRow[]): DepthRow[] {
  const ok = (x: number) => Number.isFinite(x) && x > 0;
  return rows.filter((r) => ok(r.areaKm2) && ok(r.meanDepthM));
}

/** One lake once: the first row for each source and key. */
export function uniqueRows(rows: DepthRow[]): DepthRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = `${r.source}:${r.key}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Shallow, typical and deep mean depth for each area class, in metres, rounded to 0.1 m:
 * the 10th, 50th and 90th percentile of the surveyed lakes of that class. Ponds use every
 * lake under POND_PROXY_MAX_KM2 (see there).
 */
export function classDepths(rows: DepthRow[]): Record<DepthClass, ClassDepth> {
  const use = uniqueRows(usableRows(rows));
  const range = (xs: number[]): ClassDepth => ({
    shallow: round1(quantile(xs, DEPTH_QUANTILES.shallow)),
    typical: round1(quantile(xs, DEPTH_QUANTILES.typical)),
    deep: round1(quantile(xs, DEPTH_QUANTILES.deep)),
    n: xs.length,
  });
  const of = (keep: (r: DepthRow) => boolean) => use.filter(keep).map((r) => r.meanDepthM);
  return {
    pond: range(of((r) => r.areaKm2 < POND_PROXY_MAX_KM2)),
    small: range(of((r) => depthClassFor(r.areaKm2) === 'small')),
    large: range(of((r) => depthClassFor(r.areaKm2) === 'large')),
  };
}
