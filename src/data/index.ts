// The saved demo lakes. Each file loads on its own only when asked for,
// so none of them is in the first download.
import { decodeSnapshot, type Snapshot, type SnapshotFile } from './snapshot';

export { decodeSnapshot, encodeSnapshot, MAX_RING_POINTS, type Snapshot, type SnapshotFile } from './snapshot';

/** File name (without .json) for a demo lake's name: "Lake Mendota" -> "lake-mendota". */
export function snapshotSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const FILES: Record<string, () => Promise<{ default: unknown }>> = {
  'lake-mendota': () => import('./lake-mendota.json'),
  'lake-bemidji': () => import('./lake-bemidji.json'),
  'frame-lake': () => import('./frame-lake.json'),
};

export const SNAPSHOT_SLUGS: readonly string[] = Object.keys(FILES);

const loaded = new Map<string, Promise<Snapshot | null>>();

/** The saved copy for a demo lake, or null if there is none or it cannot be read. */
export function loadSnapshot(name: string): Promise<Snapshot | null> {
  const slug = snapshotSlug(name);
  const file = FILES[slug];
  if (!file) return Promise.resolve(null);
  let p = loaded.get(slug);
  if (!p) {
    p = file()
      .then((m) => decodeSnapshot(m.default as SnapshotFile))
      .catch((e: unknown) => {
        console.warn(e);
        loaded.delete(slug);
        return null;
      });
    loaded.set(slug, p);
  }
  return p;
}
