// Inputs for the learned correction. The training scripts and the browser both call
// these functions, so the model is trained on exactly the numbers the app computes.
// Every input is something the app already knows: the lake's place and size, the
// daily weather since the season started, and the physics model's own story.
// Each day's values use only that day and the days before it.

import type { DayWeather, IceStory, Lake } from '../../types';
import { seasonStart } from '../../weather';

type LakeInput = Pick<Lake, 'depthClass' | 'areaKm2' | 'center'>;

/** Column order of a thickness feature row. The exported weights refer to these names. */
export const THICKNESS_FEATURES = [
  'absLat', // degrees from the equator
  'log10AreaKm2', // lake area, log10 km², held between -3 and 4
  'sizeClass', // 0 pond, 1 small, 2 large
  'dayOfSeason', // days since the season start (1 September in the north)
  'daysSinceFirstIce', // days since the early (high) track froze, -1 if it has not
  'daysSinceFreezeUp', // days since the likely (middle) track froze, -1 if it has not
  'fddSeason', // freezing degree-days since the season start, °C·days
  'fddSinceFreezeUp', // freezing degree-days since the likely freeze-up, °C·days
  'tddSinceFreezeUp', // thawing degree-days since the likely freeze-up, °C·days
  'snowfallSeasonCm', // snowfall since the season start, cm
  'snowfallSinceFreezeUpCm', // snowfall since the likely freeze-up, cm
  'snowfall14dCm', // snowfall over the last 14 days, cm
  'snowDepthCm', // last reported snow depth on the ground, cm, -1 if none reported
  'thawDays7', // days above 0 °C in the last 7 days
  'thawDays14', // days above 0 °C in the last 14 days
  'tdd7', // thawing degree-days over the last 7 days, °C·days
  'physLow', // physics band, cm
  'physMid',
  'physHigh',
  'physWhiteCm', // physics white ice, middle track, cm
  'physSnowOnTopCm', // physics snow on the ice, middle track, cm
] as const;

export type ThicknessFeatureName = (typeof THICKNESS_FEATURES)[number];
export type ThicknessFeatures = Record<ThicknessFeatureName, number>;

/** Column order of a freeze-up feature row. */
export const ICE_ON_FEATURES = [
  'absLat',
  'log10AreaKm2',
  'sizeClass',
  'earlyDay', // day of season of the physics early freeze-up, -1 if none by the likely date
  'likelyDay', // day of season of the physics likely freeze-up
  'lateDay', // day of season of the physics late freeze-up, -1 if none by the likely date
  'fddAtLikely', // freezing degree-days from the season start to the likely date, °C·days
  'meanT30BeforeLikely', // mean daily temperature over the 30 days before the likely date, °C
  'meanT7BeforeLikely', // the same over 7 days, °C
  'snowfallBeforeLikelyCm', // snowfall from the season start to the likely date, cm
] as const;

export type IceOnFeatureName = (typeof ICE_ON_FEATURES)[number];
export type IceOnFeatures = Record<IceOnFeatureName, number>;

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

const SIZE_CLASS = { pond: 0, small: 1, large: 2 } as const;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Daily mean temperature with the same fallback the physics model uses: (min + max) / 2. */
export function meanTemp(w: DayWeather): number | null {
  if (finite(w.tMean)) return w.tMean;
  if (finite(w.tMin) && finite(w.tMax)) return (w.tMin + w.tMax) / 2;
  return null;
}

const snowfall = (w: DayWeather): number => (finite(w.snowfallCm) && w.snowfallCm > 0 ? w.snowfallCm : 0);

const r2 = (n: number) => Math.round(n * 100) / 100;

function lakeBase(lake: LakeInput) {
  const area = finite(lake.areaKm2) && lake.areaKm2 > 0 ? lake.areaKm2 : 0.001;
  return {
    absLat: r2(Math.abs(lake.center.lat)),
    log10AreaKm2: r2(Math.min(4, Math.max(-3, Math.log10(area)))),
    sizeClass: SIZE_CLASS[lake.depthClass],
  };
}

/** Weather sorted by date, the order growIce steps through it. */
function sortedWeather(weather: DayWeather[]): DayWeather[] {
  return [...weather].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * One feature row per day of the story, in story order (growIce emits one day per
 * weather row, sorted by date). `story` must come from growIce on the same weather.
 */
export function seasonFeatures(weather: DayWeather[], lake: LakeInput, story: IceStory): ThicknessFeatures[] {
  const days = sortedWeather(weather);
  if (days.length !== story.days.length) {
    throw new Error(`weather has ${days.length} days but the story has ${story.days.length}`);
  }
  const base = lakeBase(lake);
  const { early, likely } = story.freezeUp;
  const out: ThicknessFeatures[] = [];

  let fddSeason = 0;
  let fddSince = 0;
  let tddSince = 0;
  let snowSeason = 0;
  let snowSince = 0;
  let snowDepth = -1;
  const temps: (number | null)[] = [];
  const snows: number[] = [];

  for (let i = 0; i < days.length; i++) {
    const w = days[i];
    const s = story.days[i];
    if (s.date !== w.date) throw new Error(`story day ${s.date} does not match weather day ${w.date}`);
    const t = meanTemp(w);
    const sf = snowfall(w);
    temps.push(t);
    snows.push(sf);
    if (finite(w.snowDepthCm) && w.snowDepthCm >= 0) snowDepth = w.snowDepthCm;

    // A freeze-up date counts only once it has happened, so later days never leak in.
    const frozeEarly = early !== null && early <= w.date;
    const frozeLikely = likely !== null && likely <= w.date;

    if (t !== null && t < 0) fddSeason -= t;
    snowSeason += sf;
    if (frozeLikely) {
      if (t !== null && t < 0) fddSince -= t;
      if (t !== null && t > 0) tddSince += t;
      snowSince += sf;
    }

    let thaw7 = 0;
    let thaw14 = 0;
    let tdd7 = 0;
    let snow14 = 0;
    for (let k = Math.max(0, i - 13); k <= i; k++) {
      const tk = temps[k];
      const recent7 = k > i - 7;
      if (tk !== null && tk > 0) {
        thaw14++;
        if (recent7) {
          thaw7++;
          tdd7 += tk;
        }
      }
      snow14 += snows[k];
    }

    out.push({
      ...base,
      dayOfSeason: daysBetween(seasonStart(lake.center, w.date), w.date),
      daysSinceFirstIce: frozeEarly ? daysBetween(early!, w.date) : -1,
      daysSinceFreezeUp: frozeLikely ? daysBetween(likely!, w.date) : -1,
      fddSeason: r2(fddSeason),
      fddSinceFreezeUp: r2(fddSince),
      tddSinceFreezeUp: r2(tddSince),
      snowfallSeasonCm: r2(snowSeason),
      snowfallSinceFreezeUpCm: r2(snowSince),
      snowfall14dCm: r2(snow14),
      snowDepthCm: r2(snowDepth),
      thawDays7: thaw7,
      thawDays14: thaw14,
      tdd7: r2(tdd7),
      physLow: s.ice.low,
      physMid: s.ice.mid,
      physHigh: s.ice.high,
      physWhiteCm: s.whiteIceCm,
      physSnowOnTopCm: s.snowOnTopCm,
    });
  }
  return out;
}

/** Features for one date, or null if the story has no such day. */
export function featuresOn(
  weather: DayWeather[],
  lake: LakeInput,
  story: IceStory,
  date: string,
): ThicknessFeatures | null {
  const i = story.days.findIndex((d) => d.date === date);
  if (i < 0) return null;
  return seasonFeatures(weather, lake, story)[i];
}

/**
 * Freeze-up features, or null when the physics model has no likely freeze-up.
 * They use the weather up to the likely date only. The early and late dates count only
 * if they fall on or before the likely date: a late date after it comes from later
 * weather, which the app does not have on the likely date.
 */
export function iceOnFeatures(weather: DayWeather[], lake: LakeInput, story: IceStory): IceOnFeatures | null {
  const { early, likely, late } = story.freezeUp;
  if (likely === null) return null;
  const days = sortedWeather(weather);
  if (days.length === 0) return null;
  const start = seasonStart(lake.center, likely);
  const dayOf = (d: string | null) => (d === null || d > likely ? -1 : daysBetween(start, d));

  let fdd = 0;
  let snow = 0;
  const before: number[] = [];
  for (const w of days) {
    if (w.date > likely) break;
    const t = meanTemp(w);
    if (t !== null && t < 0) fdd -= t;
    snow += snowfall(w);
    if (w.date < likely && t !== null) before.push(t);
  }
  const meanLast = (n: number) => {
    const xs = before.slice(-n);
    return xs.length ? r2(xs.reduce((a, b) => a + b, 0) / xs.length) : 0;
  };

  return {
    ...lakeBase(lake),
    earlyDay: dayOf(early),
    likelyDay: dayOf(likely),
    lateDay: dayOf(late),
    fddAtLikely: r2(fdd),
    meanT30BeforeLikely: meanLast(30),
    meanT7BeforeLikely: meanLast(7),
    snowfallBeforeLikelyCm: r2(snow),
  };
}

/** A feature record as an array in the exported column order. */
export function toVector<N extends string>(names: readonly N[], f: Record<N, number>): number[] {
  return names.map((n) => f[n]);
}
