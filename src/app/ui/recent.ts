// "Lakes you opened": up to five lakes with the estimate they had, kept in this browser only.
// The place stored is the one in the share link (the lake, or the point tapped on it), never the
// person's own location.
import type { LatLon, Verdict } from '../../core/types';

export interface RecentLake {
  name: string;
  /** Where the lake is, "Itasca, Minnesota", when the search or the list of example lakes said so. */
  place?: string;
  at: LatLon;
  /** The day the estimate was for, YYYY-MM-DD. */
  date: string;
  verdict: Verdict;
  /** The range in cm, or null with no ice or no estimate. */
  low: number | null;
  high: number | null;
}

export const RECENT_KEY = 'nilas.recent';
export const RECENT_MAX = 5;
/** Two entries closer than this, in degrees, with the same name are the same lake. */
const SAME_DEG = 0.2;

/** The part of localStorage this file uses. */
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // blocked by the browser's privacy settings
  }
}

const VERDICTS: readonly string[] = ['open-water', 'not-yet', 'maybe-drill'] satisfies Verdict[];
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

function isRecent(x: unknown): x is RecentLake {
  const e = x as Partial<RecentLake> | null;
  return !!e && typeof e.name === 'string' && (e.place === undefined || typeof e.place === 'string') && !!e.at && num(e.at.lat) && num(e.at.lon) &&
    typeof e.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && VERDICTS.includes(e.verdict as string) &&
    (e.low === null || num(e.low)) && (e.high === null || num(e.high));
}

/** The stored lakes, newest first. Anything unreadable is dropped. */
export function loadRecent(store: Store | null = browserStore()): RecentLake[] {
  try {
    const list: unknown = JSON.parse(store?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter(isRecent).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** Puts a lake first and drops its older entry. A place that is not known this time is taken from that entry. */
export function addRecent(list: readonly RecentLake[], lake: RecentLake): RecentLake[] {
  const same = (e: RecentLake) =>
    e.name === lake.name && Math.abs(e.at.lat - lake.at.lat) < SAME_DEG && Math.abs(e.at.lon - lake.at.lon) < SAME_DEG;
  const place = lake.place ?? list.find(same)?.place;
  return [place ? { ...lake, place } : lake, ...list.filter((e) => !same(e))].slice(0, RECENT_MAX);
}

export function rememberLake(lake: RecentLake, store: Store | null = browserStore()): void {
  try {
    store?.setItem(RECENT_KEY, JSON.stringify(addRecent(loadRecent(store), lake)));
  } catch {
    // Storage is full or blocked: the list stays as it was.
  }
}
