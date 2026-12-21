import type { DepthClass } from '../types';

/** Surface area stands in for depth: bigger lakes hold heat longer. */
export const POND_MAX_KM2 = 0.1;
export const SMALL_MAX_KM2 = 10;

export function depthClassFor(areaKm2: number): DepthClass {
  if (!(areaKm2 >= POND_MAX_KM2)) return 'pond';
  if (areaKm2 < SMALL_MAX_KM2) return 'small';
  return 'large';
}
