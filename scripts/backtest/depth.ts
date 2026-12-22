// Mean depth by area class, from lake surveys. No side effects here; depth-classes.ts prints it.
// The app knows a lake's area from OpenStreetMap but almost never its depth, so the model needs
// a plausible depth range for each area class. These functions derive that range from lakes
// whose surveys give both area and mean depth.
import { depthClassFor } from '../../src/core/lake/depth';
import type { DepthClass, LatLon } from '../../src/core/types';

export interface DepthRow {
  /** "syke", "liag" or "mndnr". */
  source: string;
  /** The source's own lake key (SYKE register number, LIAG lake code, DNR lake id). */
  key: string;
  areaKm2: number;
  meanDepthM: number;
  /** The lake centre (LIAG: the observation site) as the source gives it, when it gives one. */
  center?: LatLon;
  /** The lake name as the source writes it, when it gives one. */
  name?: string | null;
}

/**
 * Two lake centres closer than this in both latitude and longitude, degrees, are taken as the
 * same lake when the depth table is built. About 5.5 km north to south.
 */
export const SAME_LAKE_DEG = 0.05;

/** Two lakes whose names start with the same word are the same lake only within this, degrees. */
export const SAME_NAME_DEG = 0.5;

/** A place to compare a depth row against: a centre and, when known, a name. */
export interface LakeSpot {
  center: LatLon;
  name?: string | null;
}

const near = (a: LatLon, b: LatLon, deg: number) => Math.abs(a.lat - b.lat) < deg && Math.abs(a.lon - b.lon) < deg;

/**
 * The first word of a lake name that names the lake, upper case, without accents: "Näsijärvi
 * (N60 95.40)x1" and "LAKE NASIJARVI (3568)" both give "NASIJARVI". Null under 4 letters.
 */
export function nameWord(name: string | null | undefined): string | null {
  if (!name) return null;
  const words = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w && w !== 'LAKE' && w !== 'L');
  const w = words[0];
  return w && w.length >= 4 ? w : null;
}

/**
 * True when a row and a spot are taken as the same lake: centres within SAME_LAKE_DEG, or the
 * same first name word (see nameWord) with centres within SAME_NAME_DEG.
 */
export function sameLake(r: DepthRow, s: LakeSpot): boolean {
  if (!r.center) return false;
  if (near(r.center, s.center, SAME_LAKE_DEG)) return true;
  const a = nameWord(r.name);
  return a !== null && a === nameWord(s.name) && near(r.center, s.center, SAME_NAME_DEG);
}

/**
 * Splits rows into those kept and those that are the same lake (see sameLake) as any spot.
 * Rows without a centre are kept. Used to leave the backtest's held-out lakes out of the depth
 * table whatever source and code they come under.
 */
export function dropNear(rows: DepthRow[], spots: LakeSpot[]): { kept: DepthRow[]; dropped: DepthRow[] } {
  const kept: DepthRow[] = [];
  const dropped: DepthRow[] = [];
  for (const r of rows) (spots.some((s) => sameLake(r, s)) ? dropped : kept).push(r);
  return { kept, dropped };
}

/**
 * Rows of source `from` that are the same lake (see sameLake) as a row of another source, with
 * areas within a factor of 2. Removing them makes a lake surveyed by two sources count once.
 */
export function duplicatesOf(rows: DepthRow[], from: string): DepthRow[] {
  const others = rows.filter((r) => r.source !== from && r.center);
  const areaClose = (a: DepthRow, b: DepthRow) => a.areaKm2 <= 2 * b.areaKm2 && b.areaKm2 <= 2 * a.areaKm2;
  return rows.filter(
    (r) => r.source === from && r.center !== undefined && others.some((o) => areaClose(r, o) && sameLake(r, { center: o.center!, name: o.name })),
  );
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
