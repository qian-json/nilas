// "Lakes you opened", and the lakes a person saved: each with the estimate it had, kept in this browser only.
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
export const SAVED_KEY = 'nilas.saved';
/** The saved lakes have no smaller limit than what a person can look through. */
export const SAVED_MAX = 30;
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

function load(store: Store | null, key: string, max: number): RecentLake[] {
  try {
    const list: unknown = JSON.parse(store?.getItem(key) ?? '[]');
    return Array.isArray(list) ? list.filter(isRecent).slice(0, max) : [];
  } catch {
    return [];
  }
}

/** The stored lakes, newest first. Anything unreadable is dropped. */
export const loadRecent = (store: Store | null = browserStore()): RecentLake[] => load(store, RECENT_KEY, RECENT_MAX);
/** The saved lakes, the last one saved first. */
export const loadSaved = (store: Store | null = browserStore()): RecentLake[] => load(store, SAVED_KEY, SAVED_MAX);

/** Two entries for one lake. */
export const sameLake = (a: Pick<RecentLake, 'name' | 'at'>, b: Pick<RecentLake, 'name' | 'at'>): boolean =>
  a.name === b.name && Math.abs(a.at.lat - b.at.lat) < SAME_DEG && Math.abs(a.at.lon - b.at.lon) < SAME_DEG;

/** Puts a lake first and drops its older entry. A place that is not known this time is taken from that entry. */
export function addRecent(list: readonly RecentLake[], lake: RecentLake): RecentLake[] {
  const same = (e: RecentLake) => sameLake(e, lake);
  const place = lake.place ?? list.find(same)?.place;
  return [place ? { ...lake, place } : lake, ...list.filter((e) => !same(e))].slice(0, RECENT_MAX);
}

function write(store: Store | null, key: string, list: readonly RecentLake[]): void {
  try {
    store?.setItem(key, JSON.stringify(list));
  } catch {
    // Storage is full or blocked: the list stays as it was.
  }
}

/** Puts an opened lake first in "Lakes you opened". A saved lake gets the new estimate in its place. */
export function rememberLake(lake: RecentLake, store: Store | null = browserStore()): void {
  write(store, RECENT_KEY, addRecent(loadRecent(store), lake));
  const saved = loadSaved(store);
  if (saved.some((e) => sameLake(e, lake))) write(store, SAVED_KEY, saved.map((e) => (sameLake(e, lake) ? addRecent([e], lake)[0]! : e)));
}

export const isSaved = (lake: Pick<RecentLake, 'name' | 'at'>, store: Store | null = browserStore()): boolean => loadSaved(store).some((e) => sameLake(e, lake));

/** Saves the lake, or takes it off the list. Returns whether it is saved now, as the browser kept it. */
export function toggleSaved(lake: RecentLake, store: Store | null = browserStore()): boolean {
  const list = loadSaved(store);
  const on = list.some((e) => sameLake(e, lake));
  write(store, SAVED_KEY, on ? list.filter((e) => !sameLake(e, lake)) : [lake, ...list].slice(0, SAVED_MAX));
  return isSaved(lake, store);
}
