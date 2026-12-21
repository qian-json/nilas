import type { LatLon } from '../../core/types';

export interface DemoLake { name: string; where: string; at: LatLon }

// Points on open water, not shore, so lakeAt finds the lake.
export const DEMO_LAKES: readonly DemoLake[] = [
  { name: 'Lake Mendota', where: 'WI', at: { lat: 43.105, lon: -89.42 } },
  { name: 'Mille Lacs', where: 'MN', at: { lat: 46.24, lon: -93.65 } },
  { name: 'Lake Champlain', where: 'VT', at: { lat: 44.53, lon: -73.34 } },
];
