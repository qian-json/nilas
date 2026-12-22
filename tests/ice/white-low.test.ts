// White ice of the run behind the low end, for the safety review. Made-up weather.
import { describe, expect, test } from 'vitest';
import { newTrack, runSeason, whiteOfLowEnd, type TrackState } from '../../src/core/ice/model';
import type { DayWeather } from '../../src/core/types';

const run = (clearCm: number, whiteCm: number): TrackState => ({ ...newTrack(), iced: true, clearCm, whiteCm });

describe('whiteOfLowEnd', () => {
  test('the run whose total is the low end, not the middle run', () => {
    expect(whiteOfLowEnd([run(8, 4), run(15, 0), run(20, 1)], 12)).toBe(4);
  });

  test('runs tied at the low end give the most white ice', () => {
    expect(whiteOfLowEnd([run(10, 2), run(7, 5), run(30, 0)], 12)).toBe(5);
  });

  test('no ice gives no white ice', () => {
    expect(whiteOfLowEnd([newTrack(), newTrack(), newTrack()], 0)).toBe(0);
  });
});

describe('runSeason fills whiteIceLowCm', () => {
  // Three weeks of hard cold, then heavy snow on cold days, so the ice floods and white ice forms.
  const weather: DayWeather[] = [];
  const start = Date.parse('2025-11-01T00:00:00Z');
  for (let i = 0; i < 70; i++) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const snow = i >= 25 && i % 3 === 0 ? 15 : 0;
    weather.push({ date, tMean: -12, tMin: -16, tMax: -8, snowfallCm: snow, snowDepthCm: null, source: 'archive' });
  }
  const s = runSeason(weather, { depthClass: 'pond', areaKm2: 0.05, center: { lat: 62, lon: 26 } }, '2026-01-09');

  test('every day has it, at or under the low end', () => {
    for (const d of s.days) {
      expect(d.whiteIceLowCm).toBeDefined();
      expect(d.whiteIceLowCm!).toBeGreaterThanOrEqual(0);
      expect(d.whiteIceLowCm!).toBeLessThanOrEqual(d.ice.low);
    }
  });

  test('white ice forms in the low run under heavy snow', () => {
    expect(s.days.some((d) => (d.whiteIceLowCm ?? 0) > 0)).toBe(true);
  });
});
