import type { LatLon } from '../../core/types';

export interface DemoLake { name: string; where: string; at: LatLon }

// Points on open water, not shore, so lakeAt finds the lake. Each point was
// checked with the real lookup (scripts/rough-run.ts) on 2026-12-21.
// On that day the three lakes gave the three verdicts: Mendota open water,
// Bemidji not yet, Frame Lake maybe (drill and measure). See notes/rough-run.md.
export const DEMO_LAKES: readonly DemoLake[] = [
  { name: 'Lake Mendota', where: 'WI', at: { lat: 43.105, lon: -89.42 } },
  { name: 'Lake Bemidji', where: 'MN', at: { lat: 47.49, lon: -94.865 } },
  { name: 'Frame Lake', where: 'NT', at: { lat: 62.4574, lon: -114.3895 } },
];
