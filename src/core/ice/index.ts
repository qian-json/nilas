// Ice estimate for one lake over one season. Pure functions, no DOM.

import type { DayWeather, IceStory, Lake } from '../types';
import { runSeason } from './model';
import { MODEL, type ModelParams } from './params';
import { reviewForLake, verdictFor } from '../safety';

export { THRESHOLDS_CM } from './params';
export { FREEZE_UP, TRACKS, ICE, MODEL, type ModelParams } from './params';

type LakeInput = Pick<Lake, 'depthClass' | 'areaKm2' | 'center' | 'meanDepthM'>;

// ---- Verdict section (safety track). The rule lives in src/core/safety. ----
export { verdictFor } from '../safety';
// ---- End of verdict section. ----

/**
 * Runs the season day by day (see runSeason in ./model) and answers from
 * today's band. `params` is for the backtest; the app always uses MODEL.
 */
export function growIce(weather: DayWeather[], lake: LakeInput, today: string, params: ModelParams = MODEL): IceStory {
  const season = runSeason(weather, lake, today, params);
  const story: IceStory = { ...season, verdict: verdictFor(season.today ? season.today.ice : null) };

  // A learned correction of the bands, if any, goes here, before the review.
  // ---- Verdict section (safety track): the safety review stays the last step. ----
  // It reads the lake for the water-body gate; a lake with no outline is run once per size class.
  return reviewForLake(story, today, weather, lake, (l) => growIce(weather, l, today, params));
}
