// Shared shapes. Each module owns its own folder; they meet only here.

export interface LatLon { lat: number; lon: number }

/** One day of weather at the lake. Temperatures in °C, snow in cm. */
export interface DayWeather {
  date: string; // YYYY-MM-DD, local to the lake
  tMean: number;
  tMin: number;
  tMax: number;
  snowfallCm: number;
  snowDepthCm: number | null;
  /** Rain in mm (Open-Meteo rain_sum). Optional: the safety review's rain rule applies only when it is present. */
  rainMm?: number;
  source: 'archive' | 'forecast';
  /**
   * True on a day that neither Open-Meteo source had, which the weather module
   * filled (straight-line temperatures between the days on each side). Snow, rain
   * and a thaw on that day are not known. Optional: absent means a measured or
   * forecast day. The safety review adds the caution 'filled-weather' when today
   * or yesterday is filled.
   */
  filled?: boolean;
}

export type DepthClass = 'pond' | 'small' | 'large';

/**
 * What the lake lookup knows about salt water at a water body, from its
 * OpenStreetMap tags (saltTags in src/core/lake/water.ts) and, for a bay, the
 * ground height at the point.
 * salt: salt=yes. tidal: tidal=yes. ocean: ocean=yes, sea=yes or water=sea.
 * fresh: salt=no, tidal=no, a still-water water=* value, an ele=* above sea
 * level, or a bay whose ground height the lookup measured above sea level.
 * low: an ele=* at sea level or below (evidence for a bay, not for a lake).
 */
export type SaltClass = 'salt' | 'tidal' | 'ocean' | 'fresh' | 'low';

export interface Lake {
  id: string; // e.g. "osm:way/123"
  name: string | null;
  center: LatLon;
  /** Outer ring, closed or open. May be empty if only a point is known. */
  ring: LatLon[];
  areaKm2: number;
  depthClass: DepthClass;
  /**
   * Mean depth in metres, where a lake survey gives it. Absent: the model uses
   * the depth range of the area class (DEPTH_BY_CLASS in src/core/ice/params.ts).
   */
  meanDepthM?: number;
  /**
   * The OpenStreetMap tag that made this a water body, as key=value (Nominatim's
   * category=type): "water=lake", "natural=bay", "natural=strait", "waterway=river".
   * Optional: absent when the lookup did not record it. The safety review
   * (src/core/safety/water.ts) refuses flowing water and unproven bays by it.
   */
  waterTag?: string;
  /** What the lookup knows about salt water here; null when nothing says either way. Optional, as waterTag. */
  salt?: SaltClass | null;
}

/** A thickness range in cm: low is the cautious end. */
export interface Band { low: number; mid: number; high: number }

export interface IceDay {
  date: string;
  frozen: boolean;
  /** Total ice, clear plus white, as a range. */
  ice: Band;
  /** Of which white (snow) ice, middle estimate. */
  whiteIceCm: number;
  /**
   * White ice in the run that gives the low end, cm. The safety review counts
   * the larger of this and whiteIceCm against the low end. Optional: days made
   * without it fall back to whiteIceCm.
   */
  whiteIceLowCm?: number;
  snowOnTopCm: number;
  /**
   * Slush (flooded snow that has not frozen yet) at the end of the day, cm, in
   * the low run and the middle run (by run, not sorted like ice). Optional: the
   * safety review's slush rule applies only to days that carry it.
   */
  slushCm?: { low: number; mid: number };
  forecast: boolean;
}

/** The only answers the app may give. It never says "safe". */
export type Verdict = 'open-water' | 'not-yet' | 'maybe-drill';

/**
 * Why the safety review (src/core/safety) turned a "maybe" into "not yet".
 * white-ice: white ice counted at half the strength of clear ice leaves the low end under 10 cm.
 * grows-today: the low end is under 10 cm at the start of today and reaches it only from today's growth.
 * new-ice: the low end froze, or froze again after melting out, 7 days ago or less.
 * decaying-ice: the ice has thinned from its peak and thawed on at least one of the last 7 days.
 * thaw: the day's lowest air temperature was above 0 °C today or yesterday.
 * rain: 1 mm or more of rain fell today or yesterday.
 * slush: the model holds slush (flooded snow not yet frozen) at the start or end of today.
 * heavy-snow: 15 cm or more of new snow fell over today and yesterday.
 * Water-body reasons (src/core/safety/water.ts): the lake model does not apply, at any thickness.
 * salt-water: the tags (or the name) say salt, tidal or sea water.
 * sea-bay: a bay, gulf, strait, fjord or sea that the lookup did not show to be fresh water.
 * flowing-water: a river, canal or stream, by its tag (or its name when there is no tag).
 * stale-weather: the weather has no row for today, so the last row is an older day's ice, at any thickness.
 */
export type HeldBackReason =
  | 'white-ice'
  | 'grows-today'
  | 'new-ice'
  | 'decaying-ice'
  | 'thaw'
  | 'rain'
  | 'slush'
  | 'heavy-snow'
  | 'salt-water'
  | 'sea-bay'
  | 'flowing-water'
  | 'stale-weather';

export interface HeldBack {
  reason: HeldBackReason;
  /** The low end the review judged: clear-ice equivalent at the start of today, cm. */
  lowCm: number;
  /** stale-weather only: the date of the last row of weather before today. */
  weatherEndsOn?: string;
  /** stale-weather only: whole days from weatherEndsOn to today. */
  daysBehind?: number;
}

/**
 * Extra sentences the safety review attaches to an answer. Each id has one sentence in words.ts.
 * white-ice-counted: a "maybe" with white ice in its low end; the white ice counted at half.
 * cold-drop: the daily mean air temperature fell 10 °C or more from one day to the next, into today or yesterday.
 * melts-today: open water at the end of today, with ice in the band at the end of the row before.
 * no-outline: the lake has no outline, so its size is not known; the answer is the size class with the most cautious answer.
 * filled-weather: the weather for today or yesterday is filled (DayWeather.filled) or missing.
 * ice-on-open-water: every open-water answer; stay off any ice on the lake (shore ice, skim ice). Always first.
 */
export type CautionId = 'white-ice-counted' | 'cold-drop' | 'melts-today' | 'no-outline' | 'filled-weather' | 'ice-on-open-water';

export interface IceStory {
  freezeUp: { early: string | null; likely: string | null; late: string | null };
  days: IceDay[];
  today: IceDay | null;
  verdict: Verdict;
  /**
   * Set by the safety review. Null when it did not lower the answer. Absent when there was no day for
   * today to review, except a water-body reason, which is set with or without a day.
   */
  heldBack?: HeldBack | null;
  /** Set by the safety review, in the order to show them. Absent when there was no day for today to review. */
  cautions?: CautionId[];
}
