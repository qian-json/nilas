// Point -> lake -> weather -> ice story. Modules are passed in so tests can fake them.
import type { DayWeather, IceStory, Lake, LatLon } from '../../core/types';
import { addDays } from './format';

export interface StoryDeps {
  lakeAt(p: LatLon, signal?: AbortSignal): Promise<Lake | null>;
  seasonStart(at: LatLon, today: string): string;
  fetchWeather(at: LatLon, from: string, to: string, signal?: AbortSignal): Promise<DayWeather[]>;
  growIce(weather: DayWeather[], lake: Pick<Lake, 'depthClass' | 'areaKm2' | 'center'>, today: string): IceStory;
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

export async function loadLakeStory(
  at: LatLon,
  today: string,
  deps: StoryDeps,
  opts: { signal?: AbortSignal; onStep?: (s: Step) => void } = {},
): Promise<{ lake: Lake; story: IceStory }> {
  const { signal, onStep } = opts;
  onStep?.('lake');
  const lake = await deps.lakeAt(at, signal);
  signal?.throwIfAborted();
  if (!lake) throw new NoLakeError();
  onStep?.('weather');
  const from = deps.seasonStart(lake.center, today);
  // Through today plus the forecast nights: the scrubber runs past today.
  const weather = await deps.fetchWeather(lake.center, from, addDays(today, FORECAST_DAYS), signal);
  signal?.throwIfAborted();
  onStep?.('ice');
  const story = deps.growIce(weather, lake, today);
  return { lake, story };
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

export type Failure = 'aborted' | 'no-lake' | 'offline' | 'busy' | 'failed';

export function classifyError(e: unknown): Failure {
  if (e instanceof NoLakeError) return 'no-lake';
  const err = e as { name?: unknown; kind?: unknown } | null;
  if (err?.name === 'AbortError' || err?.kind === 'aborted') return 'aborted';
  if (err?.kind === 'offline' || e instanceof TypeError) return 'offline';
  if (err?.kind === 'rate-limited') return 'busy';
  return 'failed';
}
