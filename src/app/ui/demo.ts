import type { LatLon } from '../../core/types';

export interface DemoLake {
  name: string;
  where: string;
  /** The place in words, for the home screen. */
  place: string;
  at: LatLon;
  /** The OpenStreetMap id the lookup returns for this lake, so a saved copy can stand in for it. */
  lakeId: string;
}

// Points on open water, not shore, so lakeAt finds the lake. Each point was
// checked with the real lookup (scripts/rough-run.ts) on 2026-12-21.
// On that day the three lakes gave the three verdicts: Mendota open water,
// Bemidji not yet, Frame Lake maybe (drill and measure). See notes/rough-run.md.
// A saved copy of each lake's outline and weather is in src/data/ (scripts/snapshot.ts).
export const DEMO_LAKES: readonly DemoLake[] = [
  { name: 'Lake Mendota', where: 'WI', place: 'Madison, Wisconsin', at: { lat: 43.105, lon: -89.42 }, lakeId: 'osm:relation/3361036' },
  { name: 'Lake Bemidji', where: 'MN', place: 'Bemidji, Minnesota', at: { lat: 47.49, lon: -94.865 }, lakeId: 'osm:way/57947531' },
  { name: 'Frame Lake', where: 'NT', place: 'Yellowknife, Northwest Territories', at: { lat: 62.4574, lon: -114.3895 }, lakeId: 'osm:relation/1475713' },
];

/** The order on the home screen: the lake with the most ice first. */
export const HOME_LAKES: readonly DemoLake[] = [...DEMO_LAKES].reverse();

/** Points closer than this, in degrees (about 10 m), count as the same demo point. */
const SAME_POINT_DEG = 1e-4;

/** The demo lake at this point, or with this lake id, if there is one. */
export function demoLakeFor(at: LatLon | null, lakeId?: string | null): DemoLake | null {
  for (const d of DEMO_LAKES) {
    if (lakeId && d.lakeId === lakeId) return d;
    if (at && Math.abs(d.at.lat - at.lat) < SAME_POINT_DEG && Math.abs(d.at.lon - at.lon) < SAME_POINT_DEG) return d;
  }
  return null;
}
