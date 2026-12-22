// Point -> lake -> weather -> ice story. Modules are passed in so tests can fake them.
import type { DayWeather, IceStory, Lake, LatLon } from '../../core/types';
import { loadSnapshot, type Snapshot } from '../../data';
import { demoLakeFor } from './demo';
import { addDays, dayLabelWithYear } from './format';
import { SAY } from './words';

export interface StoryDeps {
  /** opts.osmId: the OSM id of a lake picked from search results, as in LakeAtOptions (src/core/lake). */
  lakeAt(p: LatLon, signal?: AbortSignal, opts?: { osmId?: string }): Promise<Lake | null>;
  seasonStart(at: LatLon, today: string): string;
  fetchWeather(at: LatLon, from: string, to: string, signal?: AbortSignal): Promise<DayWeather[]>;
  growIce(weather: DayWeather[], lake: Pick<Lake, 'depthClass' | 'areaKm2' | 'center'>, today: string): IceStory;
  /**
   * The saved copy of a demo lake (src/data/), found by the demo point or by the lake's id.
   * Used only when the live lookup or weather fails. Defaults to savedDemoCopy.
   */
  savedCopy?(at: LatLon, lakeId: string | null): Promise<Snapshot | null>;
}

export type Step = 'lake' | 'weather' | 'ice';

/** Days of forecast asked for after today, so the scrubber can look ahead. */
export const FORECAST_DAYS = 7;

export class NoLakeError extends Error {
  constructor() {
    super('No lake at this point');
    this.name = 'NoLakeError';
  }
}

const isPoint = (p: LatLon | null | undefined): p is LatLon =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;

/**
 * The weather comes from the point the person chose (a tap, a search result, their location).
 * A large lake spans more than one climate, and its centroid can be far from that point, or on an island.
 * The lake's center stands in only when there is no usable point.
 */
export function weatherPoint(at: LatLon | null | undefined, lake: Pick<Lake, 'center'>): LatLon {
  return isPoint(at) ? at : lake.center;
}

/** The saved copy for a demo lake at this point or with this id; null for any other lake. */
export function savedDemoCopy(at: LatLon, lakeId: string | null): Promise<Snapshot | null> {
  const demo = demoLakeFor(at, lakeId);
  return demo ? loadSnapshot(demo.name) : Promise.resolve(null);
}

/**
 * The line shown with an estimate made from a saved copy of the weather: the day the copy was
 * saved and the day the estimate is for (the saved day, or today if the clock is behind it).
 */
export function savedNote(savedOn: string, estimateFor: string = savedOn): string {
  return SAY.savedWeather(dayLabelWithYear(savedOn), dayLabelWithYear(estimateFor));
}

export interface LakeStory {
  lake: Lake;
  story: IceStory;
  /** The date the estimate is for: today, or the day the saved weather was fetched. */
  today: string;
  /** Set only when the weather came from a saved copy: the day it was saved and the line to show. */
  saved?: { on: string; note: string };
}

const aborted = (e: unknown, signal?: AbortSignal) => !!signal?.aborted || classifyError(e) === 'aborted';

export async function loadLakeStory(
  at: LatLon,
  today: string,
  deps: StoryDeps,
  opts: {
    signal?: AbortSignal;
    onStep?: (s: Step) => void;
    /** OSM id of a lake picked from search results. Pass it only with that result's own centre as `at`. */
    osmId?: string;
  } = {},
): Promise<LakeStory> {
  const { signal, onStep, osmId } = opts;
  const savedCopy = deps.savedCopy ?? savedDemoCopy;
  onStep?.('lake');
  let lake: Lake | null = null;
  let lookupError: unknown = null;
  try {
    lake = osmId ? await deps.lakeAt(at, signal, { osmId }) : await deps.lakeAt(at, signal);
  } catch (e) {
    if (aborted(e, signal)) throw e;
    lookupError = e;
  }
  signal?.throwIfAborted();
  if (!lake) {
    // A demo point is known to be on its lake: the saved outline stands in when the lookup fails.
    const copy = await savedCopy(at, null);
    signal?.throwIfAborted();
    if (!copy) {
      if (lookupError) throw lookupError;
      throw new NoLakeError();
    }
    lake = copy.lake;
  }
  onStep?.('weather');
  const wx = weatherPoint(at, lake);
  const from = deps.seasonStart(wx, today);
  let weather: DayWeather[];
  try {
    // Through today plus the forecast nights: the scrubber runs past today.
    weather = await deps.fetchWeather(wx, from, addDays(today, FORECAST_DAYS), signal);
  } catch (e) {
    if (aborted(e, signal)) throw e;
    const copy = await savedCopy(at, lake.id);
    signal?.throwIfAborted();
    if (!copy) throw e;
    // The estimate is for the day the copy was saved. Later rows in the copy are that day's forecast.
    const asOf = copy.savedOn < today ? copy.savedOn : today;
    onStep?.('ice');
    const story = deps.growIce(copy.weather, lake, asOf);
    return { lake, story, today: asOf, saved: { on: copy.savedOn, note: savedNote(copy.savedOn, asOf) } };
  }
  signal?.throwIfAborted();
  onStep?.('ice');
  const story = deps.growIce(weather, lake, today);
  return { lake, story, today };
}

/** Indexes into story.days that the night scrubber covers. */
export interface NightWindow {
  /** First night shown: the first night with ice, or the season start if no ice has formed by today. */
  first: number;
  /** Today, or the last observed night if today is missing. */
  today: number;
  /** Last night shown: the last forecast night. */
  last: number;
}

export function nightWindow(story: IceStory): NightWindow | null {
  const { days } = story;
  if (days.length === 0) return null;
  const last = days.length - 1;
  let today = story.today ? days.findIndex((d) => d.date === story.today!.date) : -1;
  if (today < 0) {
    for (let i = last; i >= 0; i--) {
      if (!days[i].forecast) {
        today = i;
        break;
      }
    }
  }
  if (today < 0) today = 0;
  const firstIce = days.findIndex((d) => d.frozen);
  const first = firstIce >= 0 && firstIce <= today ? firstIce : 0;
  return { first, today, last };
}

/**
 * Why a load stopped. 'river': the lookup worked and found moving water, not a lake
 * (OtherWaterError in src/core/lake/water.ts). 'timeout': a service did not answer in time
 * (LakeError or WeatherError with kind 'timeout'). 'sea': the lookup worked and found salt or
 * tidal water (OtherWaterError with kind 'sea'), where Nilas gives no estimate.
 */
export type Failure = 'aborted' | 'no-lake' | 'river' | 'sea' | 'offline' | 'busy' | 'timeout' | 'failed';

export function classifyError(e: unknown): Failure {
  if (e instanceof NoLakeError) return 'no-lake';
  const err = e as { name?: unknown; kind?: unknown } | null;
  if (err?.name === 'AbortError' || err?.kind === 'aborted') return 'aborted';
  if (isSeaWater(e)) return 'sea';
  if (isOtherWater(e)) return 'river';
  if (err?.kind === 'offline' || e instanceof TypeError) return 'offline';
  if (err?.kind === 'rate-limited') return 'busy';
  if (err?.kind === 'timeout') return 'timeout';
  return 'failed';
}

/** The moving water an OtherWaterError carries: its name (null if unnamed), its OpenStreetMap type, and whether a lake is ruled out. */
export interface RiverHit { name: string | null; type: string; sure: boolean }

/** An OtherWaterError on moving water, checked by shape so this file does not import the lake lookup. The sea is not moving water. */
export function isOtherWater(e: unknown): e is { water: { name: string | null; type: string; sure?: boolean } } {
  const err = e as { name?: unknown; kind?: unknown; water?: { type?: unknown } } | null;
  return err?.name === 'OtherWaterError' && err.kind !== 'sea' && typeof err.water?.type === 'string';
}

/** The salt or tidal water behind a 'sea' failure: its name, null if unnamed (open sea). */
export interface SeaHit { name: string | null }

/** An OtherWaterError with kind 'sea' (salt or tidal water), checked by shape. */
export function isSeaWater(e: unknown): boolean {
  const err = e as { name?: unknown; kind?: unknown } | null;
  return err?.name === 'OtherWaterError' && err.kind === 'sea';
}

/** The water behind a 'sea' failure; null for any other error. */
export function seaOf(e: unknown): SeaHit | null {
  if (!isSeaWater(e)) return null;
  const name = (e as { water?: { name?: unknown } }).water?.name;
  return { name: typeof name === 'string' && name.trim() ? name.trim() : null };
}

/** The river behind a 'river' failure; null for any other error. sure is false only when the lookup said so. */
export function riverOf(e: unknown): RiverHit | null {
  if (!isOtherWater(e)) return null;
  const { name, type, sure } = e.water;
  return { name: typeof name === 'string' ? name : null, type, sure: sure !== false };
}
