// The saved demo lakes. Each file loads on its own only when asked for,
// so none of them is in the first download.
import { pointInRing } from '../core/lake/geo';
import type { Lake, LatLon } from '../core/types';
import { decodeSnapshot, type Snapshot, type SnapshotFile } from './snapshot';

export { decodeSnapshot, encodeSnapshot, MAX_RING_POINTS, type Snapshot, type SnapshotFile } from './snapshot';

/** File name (without .json) for a demo lake's name: "Lake Mendota" -> "lake-mendota". */
export function snapshotSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** The loader of each saved file. Tests may swap one out. */
export const SNAPSHOT_FILES: Record<string, () => Promise<{ default: unknown }>> = {
  'lake-mendota': () => import('./lake-mendota.json'),
  'lake-bemidji': () => import('./lake-bemidji.json'),
  'frame-lake': () => import('./frame-lake.json'),
};

export const SNAPSHOT_SLUGS: readonly string[] = Object.keys(SNAPSHOT_FILES);

const loaded = new Map<string, Promise<Snapshot | null>>();

/**
 * Longest wait (ms) for a saved file. The files come from this site, 4 to 7 KB
 * each; on a hung network the request may never end, and lakeAt, the weather
 * client and the lake screen all wait on it. After this long the file counts
 * as missing (null), and the next call asks again.
 */
export const savedWait = { ms: 4000 };

/** The saved copy for a demo lake, or null if there is none, it cannot be read, or it takes longer than savedWait.ms. */
export function loadSnapshot(name: string): Promise<Snapshot | null> {
  const slug = snapshotSlug(name);
  const file = SNAPSHOT_FILES[slug];
  if (!file) return Promise.resolve(null);
  let p = loaded.get(slug);
  if (!p) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The saved file ${slug} did not load within ${savedWait.ms} ms`)), savedWait.ms);
    });
    p = Promise.race([file(), late])
      .then((m) => decodeSnapshot(m.default as SnapshotFile))
      .catch((e: unknown) => {
        console.warn(e);
        loaded.delete(slug);
        return null;
      })
      .finally(() => clearTimeout(timer));
    loaded.set(slug, p);
  }
  return p;
}

/**
 * The OpenStreetMap id and the outline's bounding box of each saved lake, so
 * a point can be matched to a saved copy without loading its file.
 * Bounds are [south, west, north, east] in degrees. tests/lake/saved.test.ts
 * checks this table against the files; scripts/snapshot.ts prints a new row
 * when a refreshed outline changes it.
 */
export const SAVED_LAKES: Readonly<Record<string, { id: string; bounds: readonly [number, number, number, number] }>> = {
  'lake-mendota': { id: 'osm:relation/3361036', bounds: [43.07698, -89.48383, 43.1521, -89.36713] },
  'lake-bemidji': { id: 'osm:way/57947531', bounds: [47.46414, -94.87887, 47.54241, -94.81665] },
  'frame-lake': { id: 'osm:relation/1475713', bounds: [62.44578, -114.40115, 62.46217, -114.37726] },
};

const inBounds = (p: LatLon, [s, w, n, e]: readonly [number, number, number, number]) =>
  p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;

/** Slugs of the saved lakes whose bounding box holds `p`. No file is loaded. */
export function savedSlugsNear(p: LatLon): string[] {
  return Object.keys(SAVED_LAKES).filter((slug) => inBounds(p, SAVED_LAKES[slug].bounds));
}

/**
 * The saved copy whose outline holds `p`; with `osmId`, the saved copy of the
 * lake with that OpenStreetMap id. null for any other point or id. Loads at most the files whose
 * bounding box holds the point (or the one file with that id), from this
 * site, with no request to another service.
 */
export async function savedCopyAt(p: LatLon, osmId?: string | null): Promise<Snapshot | null> {
  if (osmId) {
    // A lake picked by id is that lake, wherever its point is.
    const slug = Object.keys(SAVED_LAKES).find((k) => SAVED_LAKES[k].id === osmId);
    return slug ? loadSnapshot(slug) : null;
  }
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return null;
  for (const slug of savedSlugsNear(p)) {
    const copy = await loadSnapshot(slug);
    if (copy && pointInRing(p, copy.lake.ring)) return copy;
  }
  return null;
}

/** The saved outline of the demo lake that holds `p` (see savedCopyAt), as a fresh object. */
export async function savedLakeAt(p: LatLon, osmId?: string | null): Promise<Lake | null> {
  const copy = await savedCopyAt(p, osmId);
  if (!copy) return null;
  const l = copy.lake;
  return { ...l, center: { ...l.center }, ring: l.ring.map((q) => ({ ...q })) };
}
