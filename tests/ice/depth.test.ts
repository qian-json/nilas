// The depth a season run assumes: a surveyed mean depth, or the range of the area class.
import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import { depthRangeFor, surveyedDepthM } from '../../src/core/ice/model';
import { DEPTH_BY_CLASS, MODEL } from '../../src/core/ice/params';
import type { DayWeather, Lake } from '../../src/core/types';

describe('depth by area class', () => {
  test('every class goes shallow, typical, deep, and the app model reads it', () => {
    for (const c of ['pond', 'small', 'large'] as const) {
      const r = DEPTH_BY_CLASS[c];
      expect(r.shallow).toBeGreaterThan(0);
      expect(r.shallow).toBeLessThan(r.typical);
      expect(r.typical).toBeLessThan(r.deep);
    }
    expect(MODEL.depth).toBe(DEPTH_BY_CLASS);
  });

  test('a surveyed depth is used for all three', () => {
    expect(depthRangeFor({ depthClass: 'large', meanDepthM: 4.4 })).toEqual({ shallow: 4.4, typical: 4.4, deep: 4.4 });
  });

  test('no depth, or an unusable one, falls back to the class range', () => {
    for (const meanDepthM of [undefined, 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(surveyedDepthM({ meanDepthM })).toBeNull();
      expect(depthRangeFor({ depthClass: 'small', meanDepthM })).toEqual(DEPTH_BY_CLASS.small);
    }
  });

  test('the range comes from the params passed in, and is a copy', () => {
    const p = { ...MODEL, depth: { ...MODEL.depth, pond: { shallow: 1, typical: 2, deep: 3 } } };
    const r = depthRangeFor({ depthClass: 'pond' }, p);
    expect(r).toEqual({ shallow: 1, typical: 2, deep: 3 });
    r.deep = 99;
    expect(p.depth.pond.deep).toBe(3);
  });

  test('growIce takes a lake with a mean depth', () => {
    const weather: DayWeather[] = [
      { date: '2025-12-01', tMean: -10, tMin: -14, tMax: -6, snowfallCm: 0, snowDepthCm: 0, source: 'archive' },
    ];
    const lake: Pick<Lake, 'depthClass' | 'areaKm2' | 'center' | 'meanDepthM'> = {
      depthClass: 'small',
      areaKm2: 1.3,
      center: { lat: 43.05, lon: -89.42 },
      meanDepthM: 2.7,
    };
    expect(growIce(weather, lake, '2025-12-01').days).toHaveLength(1);
  });
});
