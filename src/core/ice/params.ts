// Every number the ice model uses, in one place so it can be tuned.
// These are rough estimates, not survey values. Units: cm, °C, days.

import type { DepthClass } from '../types';

/**
 * Thickness of new clear ice at which an activity is commonly said to be
 * possible. Source: state DNR "general guidelines for new clear ice"
 * (Minnesota DNR: 4 in on foot, 5-7 in snowmobile, 8-12 in car).
 * The app never calls any of these safe; it only says "maybe: drill and measure".
 */
export const THRESHOLDS_CM = { walk: 10, group: 13, snowmobile: 15, car: 20 } as const;

export interface FreezeUpParams {
  /** Air temperature below which a day counts as cooling the lake. */
  baseC: number;
  /** Cooling (°C·days below base) needed for ice-on: early, likely, late. */
  coolingDegreeDays: { early: number; likely: number; late: number };
  /** On a day above base, the cooling sum loses warmBack × (tMean − base). */
  warmBack: number;
  /** Share of snowfall that stays on the ice (wind blows snow off big lakes). */
  snowRetention: number;
}

/**
 * Freeze-up by accumulated cooling. Placeholder heuristics, tuned only so that
 * ponds freeze after a few cold nights and large lakes need weeks.
 * Rough check: Lake Mendota (WI, ~40 km²) freezes around Dec 20 on average,
 * after roughly 60-100 °C·days below 0 in December (UW Center for Limnology
 * ice records; NOAA Madison normals).
 */
export const FREEZE_UP: Record<DepthClass, FreezeUpParams> = {
  pond: { baseC: 0, coolingDegreeDays: { early: 3, likely: 6, late: 12 }, warmBack: 1, snowRetention: 0.9 },
  small: { baseC: 0, coolingDegreeDays: { early: 15, likely: 30, late: 55 }, warmBack: 1, snowRetention: 0.75 },
  large: { baseC: 0, coolingDegreeDays: { early: 45, likely: 80, late: 140 }, warmBack: 1, snowRetention: 0.6 },
};

export interface TrackParams {
  /** Stefan coefficient a in h = a·sqrt(FDD), cm per sqrt(°C·day). */
  stefanA: number;
  /**
   * Thermal conductivity of ice over that of snow: 1 cm of snow insulates
   * like this many cm of ice. Ice ~2.2 W/m·K; snow 0.1-0.4 W/m·K
   * (Sturm et al. 1997, J. Glaciology 43:26) gives roughly 5-20.
   */
  snowInsulation: number;
  /** Ice lost per °C·day above freezing once the snow is gone, cm. */
  iceMeltCm: number;
}

/**
 * Three runs make the band. "low" is the cautious one: late freeze-up,
 * slow growth, strong snow insulation, fast melt. "high" is the opposite.
 * Stefan coefficients: Ashton (1986) River and Lake Ice Engineering and
 * USACE EM 1110-2-1612 list a ≈ 2.7 for a windy lake with no snow and
 * 1.7-2.4 for an average lake with snow (cm, °C·days).
 * Melt rates: guesses within the 0.3-1 cm/°C·day reported for lake ice decay
 * (Bilello 1980, CRREL Report 80-6).
 */
export const TRACKS: { low: TrackParams; mid: TrackParams; high: TrackParams } = {
  low: { stefanA: 1.9, snowInsulation: 12, iceMeltCm: 0.8 },
  mid: { stefanA: 2.3, snowInsulation: 8, iceMeltCm: 0.5 },
  high: { stefanA: 2.7, snowInsulation: 5, iceMeltCm: 0.3 },
};

export const ICE = {
  /** Freshwater freezing point. */
  freezingPointC: 0,
  /** Skim of ice on the day of ice-on. */
  initialIceCm: 1,
  /** Below this the ice is treated as gone. */
  minIceCm: 0.5,
  /** Densities in kg/m³: water, ice, settled snow on lake ice (200-350 typical). */
  waterDensity: 1000,
  iceDensity: 917,
  snowDensity: 250,
  /** Fresh snow depth shrinks to about this share once settled (~100 → ~200-250 kg/m³). */
  snowSettle: 0.5,
  /**
   * Snow depth melted per °C·day above freezing. Degree-day factors of
   * 3-5 mm water equivalent (Hock 2003, J. Hydrology 282:104) at 250 kg/m³.
   */
  snowMeltCm: 1.5,
} as const;

/**
 * Snow ice: when snow weighs the ice below the waterline, water floods the
 * bottom of the snow, which turns to slush and then white ice as it freezes.
 * Leppäranta (1983), "A growth model for black ice, snow ice and snow
 * thickness in subarctic basins", Nordic Hydrology 14:59.
 * Share of the latent heat of an equal layer of water that freezing slush
 * takes. Physics says about 1 − ρsnow/ρice (0.73) because only the pore water
 * freezes; we use 1, the cautious end, so heavy snow never grows ice faster
 * than bare cold would.
 */
export const SLUSH_HEAT_SHARE = 1;

/** Mean depth in metres: a shallow, a typical and a deep lake of one area class. */
export interface DepthRange {
  shallow: number;
  typical: number;
  deep: number;
}

/**
 * Mean depth by area class, for a lake with no surveyed depth (the app knows the area
 * from OpenStreetMap, almost never the depth). The 10th, 50th and 90th percentile of
 * mean depth among surveyed lakes of the class: 52 lakes of the SYKE lake register
 * (Finland), 135 of the NSIDC LIAG lake table (mostly North America and Europe) and
 * 6 of MN DNR LakeFinder. Left out: the backtest's held-out lakes (split seed 279) by
 * their own id and, under any source, every row within 0.05 degrees of a held-out lake
 * (or with the same name within 0.5 degrees), 14 LIAG rows; and 28 LIAG rows that repeat
 * a SYKE register lake, so each lake counts once.
 * Counts: pond 12, small 66, large 126. Fewer than 3 surveyed lakes are under 0.1 km², so the pond
 * row uses every lake under 1 km²; real ponds are likely shallower than it says.
 * Reproduce: npx vite-node scripts/backtest/depth-classes.ts
 */
export const DEPTH_BY_CLASS: Record<DepthClass, DepthRange> = {
  pond: { shallow: 3.4, typical: 7.2, deep: 17 },
  small: { shallow: 3, typical: 5.7, deep: 19.3 },
  large: { shallow: 2.9, typical: 7, deep: 24.1 },
};

/** The ICE numbers as plain numbers, so a tuning run can swap them. */
export type IceConstants = { readonly [K in keyof typeof ICE]: number };

/** Every number one season run reads. The app uses MODEL; the backtest may pass another. */
export interface ModelParams {
  freezeUp: Record<DepthClass, FreezeUpParams>;
  tracks: { low: TrackParams; mid: TrackParams; high: TrackParams };
  ice: IceConstants;
  slushHeatShare: number;
  /** Depth range used when a lake has no surveyed mean depth. */
  depth: Record<DepthClass, DepthRange>;
}

export const MODEL: ModelParams = {
  freezeUp: FREEZE_UP,
  tracks: TRACKS,
  ice: ICE,
  slushHeatShare: SLUSH_HEAT_SHARE,
  depth: DEPTH_BY_CLASS,
};
