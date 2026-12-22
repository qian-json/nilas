// Ice estimate for one lake over one season. Pure functions, no DOM.

import type { Band, DayWeather, IceStory, Lake, Verdict } from '../types';
import { runSeason } from './model';
import { MODEL, THRESHOLDS_CM, type ModelParams } from './params';

export { THRESHOLDS_CM } from './params';
export { FREEZE_UP, TRACKS, ICE, MODEL, type ModelParams } from './params';

type LakeInput = Pick<Lake, 'depthClass' | 'areaKm2' | 'center' | 'meanDepthM'>;

/**
 * Verdict from the cautious (low) end of a band. Never "safe".
 * No ice anywhere in the band: open water. Low end under the walking
 * threshold: not yet. Otherwise: maybe, drill and measure.
 */
export function verdictFor(ice: Band | null): Verdict {
  if (ice === null) return 'not-yet';
  if (ice.high <= 0) return 'open-water';
  if (ice.low < THRESHOLDS_CM.walk) return 'not-yet';
  return 'maybe-drill';
}

/**
 * Runs the season day by day (see runSeason in ./model) and answers from
 * today's band. `params` is for the backtest; the app always uses MODEL.
 */
export function growIce(weather: DayWeather[], lake: LakeInput, today: string, params: ModelParams = MODEL): IceStory {
  const season = runSeason(weather, lake, today, params);
  return { ...season, verdict: verdictFor(season.today ? season.today.ice : null) };
}
