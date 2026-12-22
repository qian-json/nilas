// Shapes for the backtest: what goes in (measurements), what comes out (scores).
import type { Band, DayWeather, DepthClass, IceStory, LatLon, Verdict } from '../../src/core/types';

/** The lake a measurement was taken on, as much as the model needs. */
export interface LakeRef {
  id: string;
  name: string | null;
  center: LatLon;
  depthClass: DepthClass;
  areaKm2: number;
  /** Mean depth in metres from a lake survey. Absent when no source gives it. */
  meanDepthM?: number;
  /** Where meanDepthM came from, with a URL or the source's own field name. */
  depthSource?: string;
  /** Grouping label for reports, such as "Finland" or "Minnesota". */
  region?: string;
  /** Where the coordinates and area came from, and what was guessed. */
  note?: string;
}

/** A measured total ice thickness on one day. */
export interface ThicknessRecord {
  lake: LakeRef;
  date: string; // YYYY-MM-DD
  iceCm: number;
  source: string;
  /** Snow on the ice at the hole, cm, where the source records it (ECCC Ice Thickness Program). */
  snowCm?: number;
}

/** An observed ice-on (freeze-up) date. */
export interface IceOnRecord {
  lake: LakeRef;
  iceOn: string; // YYYY-MM-DD
  source: string;
  /**
   * "lasting": the date the ice cover stayed for the winter (SYKE flag 30), scored apart from
   * the ordinary ice-on dates. Absent: the source's own ice-on or first freeze-up date.
   */
  kind?: 'lasting';
}

/** A row an adapter could not turn into a record, and why. */
export interface Skipped {
  source: string;
  line: number | null;
  reason: string;
}

export interface RecordSet {
  thickness: ThicknessRecord[];
  iceOn: IceOnRecord[];
  skipped: Skipped[];
}

/** Anything that can produce measurements: a CSV file, an API, a hand-written list. */
export interface RecordAdapter {
  readonly name: string;
  load(): Promise<RecordSet>;
}

/** Daily weather for a point and an inclusive date range. */
export interface WeatherSource {
  get(at: LatLon, from: string, to: string): Promise<DayWeather[]>;
}

/**
 * One season of the model. `lake` is the record's whole LakeRef (id included), with the
 * surveyed depth removed unless the backtest runs in "survey" mode (see modelLake).
 */
export type GrowFn = (weather: DayWeather[], lake: LakeRef, today: string) => IceStory;

/** Where the measurement fell against the predicted band. Below the low edge is the dangerous side. */
export type BandPosition = 'below' | 'inside' | 'above' | 'no-data';

export interface ThicknessResult {
  record: ThicknessRecord;
  band: Band | null;
  /** Predicted middle minus measured, cm. Positive means the model ran thick. */
  errorCm: number | null;
  position: BandPosition;
  /** What the app would have said that day, judged from the band's low edge. */
  verdict: Verdict | null;
}

export interface IceOnResult {
  record: IceOnRecord;
  early: string | null;
  likely: string | null;
  late: string | null;
  /** Predicted likely minus observed, days. Negative means the model froze too soon. */
  errorDays: number | null;
  /** Observed date falls between the early and late predictions. */
  inWindow: boolean;
  /** The season could not be run, so there is nothing to score. */
  noData: boolean;
}

/** A lake-season the harness could not run, usually a weather fetch that failed. */
export interface RunFailure {
  lakeId: string;
  season: string;
  reason: string;
  records: number;
}

export interface ThicknessSummary {
  n: number;
  scored: number;
  biasCm: number | null;
  maeCm: number | null;
  rmseCm: number | null;
  /** Share of scored measurements below the band's low edge. */
  belowShare: number | null;
  insideShare: number | null;
  aboveShare: number | null;
  /** Days the app would say "maybe: drill" while the measured ice was under the walking threshold. */
  verdictMisses: number;
}

export interface IceOnSummary {
  n: number;
  /** Seasons that ran and where the model froze at all. */
  predicted: number;
  biasDays: number | null;
  maeDays: number | null;
  /** Share of seasons that ran with the observed date inside the early-late window. */
  inWindowShare: number | null;
  /** Share of predicted seasons where the model froze before the observed date. */
  earlyShare: number | null;
}

export interface LakeSummary {
  lakeId: string;
  name: string | null;
  thickness: ThicknessSummary;
  iceOn: IceOnSummary;
}

export interface BacktestResult {
  thickness: ThicknessResult[];
  iceOn: IceOnResult[];
  skipped: Skipped[];
  failures: RunFailure[];
  summary: { thickness: ThicknessSummary; iceOn: IceOnSummary };
  byLake: LakeSummary[];
  runs: number;
}
