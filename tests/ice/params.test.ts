import { describe, expect, test } from 'vitest';
import { growIce, ICE, MODEL, TRACKS, FREEZE_UP } from '../../src/core/ice';
import { runSeason } from '../../src/core/ice/model';
import type { ModelParams } from '../../src/core/ice/params';
import type { DayWeather } from '../../src/core/types';

// Made-up weather: 10 mild days, then 60 cold days with some snow.
function weather(): DayWeather[] {
  const out: DayWeather[] = [];
  const start = Date.parse('2026-11-01T00:00:00Z');
  for (let i = 0; i < 70; i++) {
    const t = i < 10 ? 3 : -12 + (i % 5);
    out.push({
      date: new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      tMean: t,
      tMin: t - 4,
      tMax: t + 4,
      snowfallCm: i % 9 === 0 ? 6 : 0,
      snowDepthCm: null,
      source: 'archive',
    });
  }
  return out;
}
const lake = { depthClass: 'small' as const, areaKm2: 2, center: { lat: 60, lon: 25 } };
const today = '2026-12-31';

describe('model numbers as an argument', () => {
  test('MODEL is the app numbers, and growIce uses it when none are given', () => {
    expect(MODEL.tracks).toBe(TRACKS);
    expect(MODEL.freezeUp).toBe(FREEZE_UP);
    expect(MODEL.ice).toBe(ICE);
    expect(growIce(weather(), lake, today, MODEL)).toEqual(growIce(weather(), lake, today));
  });

  test('runSeason is growIce without the verdict and the safety review', () => {
    const { verdict: _v, heldBack: _h, cautions: _c, ...story } = growIce(weather(), lake, today);
    expect(runSeason(weather(), lake, today)).toEqual(story);
  });

  test('other numbers change the answer and leave MODEL alone', () => {
    const before = JSON.stringify(MODEL);
    const p: ModelParams = JSON.parse(before);
    for (const k of ['low', 'mid', 'high'] as const) p.tracks[k].stefanA += 1;
    p.slushHeatShare = 0.73;
    p.ice = { ...p.ice, initialIceCm: 2 };
    const base = growIce(weather(), lake, today);
    const other = growIce(weather(), lake, today, p);
    expect(other.today!.ice.mid).toBeGreaterThan(base.today!.ice.mid);
    expect(JSON.stringify(MODEL)).toBe(before);
  });
});
