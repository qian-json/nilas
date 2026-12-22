// Slush of the low and middle runs on each day, for the safety review. Made-up weather.
import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import { runSeason } from '../../src/core/ice/model';
import type { DayWeather } from '../../src/core/types';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// 60 days of -10 °C on a small lake, then 3 days of 25 cm of snow a day at -1 °C, then cold again.
const start = '2026-11-01';
const weather: DayWeather[] = Array.from({ length: 70 }, (_, i) => {
  const date = addDays(start, i);
  const snowy = i >= 60 && i < 63;
  const t = i < 5 ? 4 : snowy ? -1 : -10;
  return { date, tMean: t, tMin: t - 3, tMax: t + 3, snowfallCm: snowy ? 25 : 0, snowDepthCm: null, source: 'archive' as const };
});
const lake = { depthClass: 'small' as const, areaKm2: 1, center: { lat: 46.5, lon: -94.5 } };
const floodDay = addDays(start, 62);

describe('runSeason fills slushCm', () => {
  const s = runSeason(weather, lake, addDays(start, 69));

  test('every day has it, low and middle run, at or above 0 and rounded to 0.1 cm', () => {
    for (const d of s.days) {
      expect(d.slushCm).toBeDefined();
      for (const v of [d.slushCm!.low, d.slushCm!.mid]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(Math.round(v * 10) / 10).toBe(v);
      }
    }
  });

  test('no slush before the snow, slush when heavy snow sinks the ice', () => {
    for (const d of s.days.filter((x) => x.date < addDays(start, 60))) expect(d.slushCm).toEqual({ low: 0, mid: 0 });
    const flooded = s.days.find((d) => d.date === floodDay)!;
    expect(Math.max(flooded.slushCm!.low, flooded.slushCm!.mid)).toBeGreaterThan(0);
  });

  test('cold days after the snow freeze the slush down, never up', () => {
    const after = s.days.filter((d) => d.date > addDays(start, 63));
    for (let i = 1; i < after.length; i++) {
      expect(after[i].slushCm!.low).toBeLessThanOrEqual(after[i - 1].slushCm!.low);
      expect(after[i].slushCm!.mid).toBeLessThanOrEqual(after[i - 1].slushCm!.mid);
    }
  });

  test('growIce days carry it too, and the bands are what they were without it', () => {
    const story = growIce(weather, lake, floodDay);
    const row = story.days.find((d) => d.date === floodDay)!;
    expect(row.slushCm).toEqual(s.days.find((d) => d.date === floodDay)!.slushCm);
    expect(row.ice).toEqual(s.days.find((d) => d.date === floodDay)!.ice);
  });
});
