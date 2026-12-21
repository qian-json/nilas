// One day at a time: lake cooling, ice-on, growth, snow, white ice, melt.

import { ICE, SLUSH_HEAT_SHARE, type FreezeUpParams, type TrackParams } from './params';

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
export function snowItCanCarry(iceCmNow: number): number {
  return (iceCmNow * (ICE.waterDensity - ICE.iceDensity)) / ICE.snowDensity;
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
): TrackState {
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
  const excess = s.snowCm - snowItCanCarry(iceCm(s));
  if (excess > 0) {
    s.snowCm -= excess;
    s.slushCm += excess;
  }

  if (t < ICE.freezingPointC) {
    // Cold day: the heat that leaves freezes slush first, then grows ice below.
    let gain = stefanGain(iceCm(s), s.snowCm, ICE.freezingPointC - t, tp);
    if (s.slushCm > 0) {
      const frozen = Math.min(s.slushCm, gain / SLUSH_HEAT_SHARE);
      s.slushCm -= frozen;
      s.whiteCm += frozen;
      gain -= frozen * SLUSH_HEAT_SHARE;
    }
    s.clearCm += gain;
  }

  if (iceCm(s) < ICE.minIceCm) {
    return { ...newTrack(), iceOn: s.iceOn };
  }
  return s;
}
