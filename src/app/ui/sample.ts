// SAMPLE DATA. Made-up numbers for offline demos and fallback, not real weather.
// Anything shown from here must carry the sample badge.
import type { IceDay, IceStory, Lake } from '../../core/types';
import { addDays } from './format';
import { verdictFor } from '../../core/ice';

export const SAMPLE_LABEL = 'Sample';
export const SAMPLE_TODAY = '2026-01-03';

const START = '2025-11-20';
const END = '2026-01-10';
const FREEZE = '2025-12-08';
const SNOW_DAY = '2025-12-20';

function ring(lat: number, lon: number, dLat: number, dLon: number, n = 24) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI;
    const wobble = 1 + 0.08 * Math.sin(3 * a);
    return { lat: lat + dLat * wobble * Math.sin(a), lon: lon + dLon * wobble * Math.cos(a) };
  });
}

export const SAMPLE_LAKE: Lake = {
  id: 'sample:mendota',
  name: 'Lake Mendota',
  center: { lat: 43.105, lon: -89.42 },
  ring: ring(43.105, -89.42, 0.03, 0.055),
  areaKm2: 39.4,
  depthClass: 'large',
};

const round = (x: number) => Math.round(x * 10) / 10;

function sampleDays(): IceDay[] {
  const days: IceDay[] = [];
  for (let d = START; d <= END; d = addDays(d, 1)) {
    const since = Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${FREEZE}T00:00:00Z`)) / 86_400_000);
    const frozen = since >= 0;
    const mid = frozen ? 2.55 * Math.sqrt(since + 1) : 0;
    days.push({
      date: d,
      frozen,
      ice: { low: round(mid * 0.72), mid: round(mid), high: round(mid * 1.3) },
      whiteIceCm: d >= SNOW_DAY ? round(Math.min(3, mid * 0.2)) : 0,
      snowOnTopCm: d >= SNOW_DAY ? 6 : 0,
      forecast: d > SAMPLE_TODAY,
    });
  }
  return days;
}

const days = sampleDays();

export const SAMPLE_STORY: IceStory = {
  freezeUp: { early: '2025-12-05', likely: FREEZE, late: '2025-12-12' },
  days,
  today: days.find((d) => d.date === SAMPLE_TODAY) ?? null,
  verdict: verdictFor(days.find((d) => d.date === SAMPLE_TODAY)?.ice ?? null),
};
