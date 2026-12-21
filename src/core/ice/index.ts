// Ice estimate for one lake over one season. Pure functions, no DOM.

import type { Band, DayWeather, IceDay, IceStory, Lake, Verdict } from '../types';
import { coolingStep, iceCm, newTrack, trackStep, type DayInput, type TrackState } from './model';
import { FREEZE_UP, THRESHOLDS_CM, TRACKS } from './params';

export { THRESHOLDS_CM } from './params';
export { FREEZE_UP, TRACKS, ICE } from './params';

type LakeInput = Pick<Lake, 'depthClass' | 'areaKm2' | 'center'>;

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

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

function clean(w: DayWeather): DayInput {
  let tMean: number | null = null;
  if (finite(w.tMean)) tMean = w.tMean;
  else if (finite(w.tMin) && finite(w.tMax)) tMean = (w.tMin + w.tMax) / 2;
  return {
    tMean,
    snowfallCm: finite(w.snowfallCm) && w.snowfallCm > 0 ? w.snowfallCm : 0,
    snowDepthCm: finite(w.snowDepthCm) ? w.snowDepthCm : null,
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Runs the season day by day. Each day depends only on that day and the ones
 * before it, so forecast days can never change an earlier day.
 * A day is a forecast only if its date is after `today`. The weather source
 * does not decide it: Open-Meteo's archive ends yesterday, so today's row comes
 * from the forecast API. The story's `today` is the row dated `today`, or the
 * last row before it if that date is missing.
 */
export function growIce(weather: DayWeather[], lake: LakeInput, today: string): IceStory {
  const fp = FREEZE_UP[lake.depthClass];
  const th = fp.coolingDegreeDays;
  const sorted = [...weather].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let cooling = 0;
  let low: TrackState = newTrack();
  let mid: TrackState = newTrack();
  let high: TrackState = newTrack();
  const days: IceDay[] = [];

  for (const w of sorted) {
    const input = clean(w);
    cooling = coolingStep(cooling, input.tMean, fp);
    low = trackStep(low, w.date, input, cooling, th.late, fp, TRACKS.low);
    mid = trackStep(mid, w.date, input, cooling, th.likely, fp, TRACKS.mid);
    high = trackStep(high, w.date, input, cooling, th.early, fp, TRACKS.high);

    const [a, b, c] = [iceCm(low), iceCm(mid), iceCm(high)].map(round1).sort((x, y) => x - y);
    const ice: Band = { low: a, mid: b, high: c };
    days.push({
      date: w.date,
      frozen: ice.high > 0,
      ice,
      whiteIceCm: round1(Math.min(mid.whiteCm, ice.mid)),
      snowOnTopCm: round1(mid.snowCm),
      forecast: w.date > today,
    });
  }

  let todayDay: IceDay | null = null;
  for (const d of days) {
    if (d.date <= today) todayDay = d;
  }

  return {
    freezeUp: { early: high.iceOn, likely: mid.iceOn, late: low.iceOn },
    days,
    today: todayDay,
    verdict: verdictFor(todayDay ? todayDay.ice : null),
  };
}
