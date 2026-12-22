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
  source: 'archive' | 'forecast';
}

export type DepthClass = 'pond' | 'small' | 'large';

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

export interface IceStory {
  freezeUp: { early: string | null; likely: string | null; late: string | null };
  days: IceDay[];
  today: IceDay | null;
  verdict: Verdict;
}
