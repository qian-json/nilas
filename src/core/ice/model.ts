// One day at a time: lake cooling, ice-on, growth, snow, white ice, melt.

import type { Band, DayWeather, IceDay, IceStory, Lake } from '../types';
import { MODEL, type DepthRange, type FreezeUpParams, type IceConstants, type ModelParams, type TrackParams } from './params';

/** Physical constants one track step reads. Defaults to the app's. */
export interface Physics {
  ice: IceConstants;
  slushHeatShare: number;
}
const PHYSICS: Physics = { ice: MODEL.ice, slushHeatShare: MODEL.slushHeatShare };

/** The day's inputs after cleaning. */
export interface DayInput {
  tMean: number | null;
  snowfallCm: number;
  snowDepthCm: number | null;
}

export interface TrackState {
  iced: boolean;
  clearCm: number;
  whiteCm: number;
  slushCm: number;
  snowCm: number;
  /** First ice-on date this season. */
  iceOn: string | null;
}

export function newTrack(): TrackState {
  return { iced: false, clearCm: 0, whiteCm: 0, slushCm: 0, snowCm: 0, iceOn: null };
}

export function iceCm(s: TrackState): number {
  return s.clearCm + s.whiteCm;
}

/** Next value of the cooling sum (°C·days below base), held between 0 and cap. */
export function coolingStep(sum: number, tMean: number | null, fp: FreezeUpParams): number {
  if (tMean === null) return sum;
  const d = fp.baseC - tMean;
  const next = d >= 0 ? sum + d : sum + d * fp.warmBack;
  return Math.min(Math.max(next, 0), fp.coolingDegreeDays.late);
}

/** Stefan growth for one day under snow: (h + r·hs)² grows by a²·FDD. */
export function stefanGain(iceCmNow: number, snowCm: number, fdd: number, tp: TrackParams): number {
  if (fdd <= 0) return 0;
  const resist = iceCmNow + tp.snowInsulation * snowCm;
  return Math.sqrt(resist * resist + tp.stefanA * tp.stefanA * fdd) - resist;
}

/** Snow depth the ice can float before it floods. */
export function snowItCanCarry(iceCmNow: number, ice: IceConstants = PHYSICS.ice): number {
  return (iceCmNow * (ice.waterDensity - ice.iceDensity)) / ice.snowDensity;
}

/** Advances one track by a day. Returns a new state; the input is not changed. */
export function trackStep(
  prev: TrackState,
  date: string,
  day: DayInput,
  cooling: number,
  threshold: number,
  fp: FreezeUpParams,
  tp: TrackParams,
  phys: Physics = PHYSICS,
): TrackState {
  const ICE = phys.ice;
  const s: TrackState = { ...prev };
  const t = day.tMean;
  if (t === null) return s;

  if (!s.iced) {
    if (cooling < threshold || t >= ICE.freezingPointC) return s;
    s.iced = true;
    s.clearCm = ICE.initialIceCm;
    if (s.iceOn === null) s.iceOn = date;
  }

  // Snow lands on the ice; some blows away, the rest settles.
  if (t <= ICE.freezingPointC) s.snowCm += day.snowfallCm * fp.snowRetention * ICE.snowSettle;
  if (day.snowDepthCm !== null && day.snowDepthCm >= 0) s.snowCm = Math.min(s.snowCm, day.snowDepthCm);

  if (t > ICE.freezingPointC) {
    // Warm day: snow melts first, then white ice, then clear ice.
    const warm = t - ICE.freezingPointC;
    const snowMelt = warm * ICE.snowMeltCm;
    if (snowMelt <= s.snowCm) {
      s.snowCm -= snowMelt;
    } else {
      const leftShare = (snowMelt - s.snowCm) / snowMelt;
      s.snowCm = 0;
      let melt = warm * leftShare * tp.iceMeltCm;
      const fromWhite = Math.min(melt, s.whiteCm);
      s.whiteCm -= fromWhite;
      melt -= fromWhite;
      s.clearCm = Math.max(0, s.clearCm - melt);
    }
  }

  // Too much snow pushes the ice under: the bottom of the snow turns to slush.
  const excess = s.snowCm - snowItCanCarry(iceCm(s), ICE);
  if (excess > 0) {
    s.snowCm -= excess;
    s.slushCm += excess;
  }

  if (t < ICE.freezingPointC) {
    // Cold day: the heat that leaves freezes slush first, then grows ice below.
    let gain = stefanGain(iceCm(s), s.snowCm, ICE.freezingPointC - t, tp);
    if (s.slushCm > 0) {
      const frozen = Math.min(s.slushCm, gain / phys.slushHeatShare);
      s.slushCm -= frozen;
      s.whiteCm += frozen;
      gain -= frozen * phys.slushHeatShare;
    }
    s.clearCm += gain;
  }

  if (iceCm(s) < ICE.minIceCm) {
    return { ...newTrack(), iceOn: s.iceOn };
  }
  return s;
}

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/** One weather row as the model reads it: a missing mean falls back to the min/max midpoint. */
export function cleanDay(w: DayWeather): DayInput {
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
 * White ice of the run whose total is the band's low end. When several runs round to the
 * low end, the one with the most white ice, so the safety review discounts the most.
 */
export function whiteOfLowEnd(runs: TrackState[], lowCm: number): number {
  let white = 0;
  for (const s of runs) if (round1(iceCm(s)) === lowCm) white = Math.max(white, s.whiteCm);
  return white;
}

export type SeasonLake = Pick<Lake, 'depthClass' | 'areaKm2' | 'center' | 'meanDepthM'>;

/** The lake's surveyed mean depth if it has a usable one (finite, above 0 m), else null. */
export function surveyedDepthM(lake: Pick<Lake, 'meanDepthM'>): number | null {
  const d = lake.meanDepthM;
  return typeof d === 'number' && Number.isFinite(d) && d > 0 ? d : null;
}

/**
 * Mean depth the season run assumes, in metres. A surveyed depth is used as it is for all
 * three; without one, the shallow, typical and deep depth of the lake's area class.
 */
export function depthRangeFor(lake: Pick<Lake, 'depthClass' | 'meanDepthM'>, p: ModelParams = MODEL): DepthRange {
  const d = surveyedDepthM(lake);
  if (d !== null) return { shallow: d, typical: d, deep: d };
  return { ...p.depth[lake.depthClass] };
}

/** A season run without the verdict: freeze-up dates, every day, and the day that counts as today. */
export type Season = Omit<IceStory, 'verdict'>;

/**
 * Runs the season day by day with the given numbers. Each day depends only on
 * that day and the ones before it, so forecast days can never change an
 * earlier day. A day is a forecast only if its date is after `today`. The
 * season's `today` is the row dated `today`, or the last row before it.
 */
export function runSeason(weather: DayWeather[], lake: SeasonLake, today: string, p: ModelParams = MODEL): Season {
  const fp = p.freezeUp[lake.depthClass];
  const th = fp.coolingDegreeDays;
  const phys: Physics = { ice: p.ice, slushHeatShare: p.slushHeatShare };
  const sorted = [...weather].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  let cooling = 0;
  let low: TrackState = newTrack();
  let mid: TrackState = newTrack();
  let high: TrackState = newTrack();
  const days: IceDay[] = [];

  for (const w of sorted) {
    const input = cleanDay(w);
    cooling = coolingStep(cooling, input.tMean, fp);
    low = trackStep(low, w.date, input, cooling, th.late, fp, p.tracks.low, phys);
    mid = trackStep(mid, w.date, input, cooling, th.likely, fp, p.tracks.mid, phys);
    high = trackStep(high, w.date, input, cooling, th.early, fp, p.tracks.high, phys);

    const [a, b, c] = [iceCm(low), iceCm(mid), iceCm(high)].map(round1).sort((x, y) => x - y);
    const ice: Band = { low: a, mid: b, high: c };
    days.push({
      date: w.date,
      frozen: ice.high > 0,
      ice,
      whiteIceCm: round1(Math.min(mid.whiteCm, ice.mid)),
      whiteIceLowCm: round1(Math.min(whiteOfLowEnd([low, mid, high], ice.low), ice.low)),
      snowOnTopCm: round1(mid.snowCm),
      slushCm: { low: round1(low.slushCm), mid: round1(mid.slushCm) },
      forecast: w.date > today,
    });
  }

  let todayDay: IceDay | null = null;
  for (const d of days) {
    if (d.date <= today) todayDay = d;
  }

  return { freezeUp: { early: high.iceOn, likely: mid.iceOn, late: low.iceOn }, days, today: todayDay };
}
