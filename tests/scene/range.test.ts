import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { THRESHOLDS_CM } from '../../src/core/ice';
import {
  depthY,
  growthLayers,
  iceTotal,
  RANGE_KEY,
  RANGE_LABEL,
  RANGE_MIN_CM,
  rangeLabelDepth,
  rangeSpans,
  sampleAt,
  sampleDay,
  solidSpans,
  spansFor,
  type IceSample,
} from '../../src/app/scene/layout';

const sample = (low: number, mid: number, high: number, white = 0, snow = 0): IceSample => ({
  clear: mid - white,
  white,
  snow,
  low,
  high,
});

function day(date: string, low: number, mid: number, high: number, white = 0, forecast = false): IceDay {
  return { date, frozen: high > 0, ice: { low, mid, high }, whiteIceCm: white, snowOnTopCm: 0, forecast };
}

function story(days: IceDay[]): IceStory {
  return { freezeUp: { early: null, likely: null, late: null }, days, today: null, verdict: 'not-yet' };
}

describe('the estimate as a range: solid to the low estimate, hatched to the high', () => {
  test('low 0, mid 0, high 16: a visible range under a water surface, with no solid ice', () => {
    const r = rangeSpans(sample(0, 0, 16));
    expect(r.solid).toBeNull();
    expect(r.range).not.toBeNull();
    expect(r.range!.top).toBeCloseTo(0);
    expect(r.range!.bottom).toBeCloseTo(-16);
    expect(r.underWater).toBe(true);
    expect(r.scale).toBe(0);
  });

  test('low 8, mid 12, high 16: solid to 8 cm, range from 8 to 16 cm', () => {
    const r = rangeSpans(sample(8, 12, 16));
    expect(r.solid).toEqual({ top: 0, bottom: -8 });
    expect(r.range!.top).toBeCloseTo(-8);
    expect(r.range!.bottom).toBeCloseTo(-16);
    expect(r.underWater).toBe(false);
    expect(r.scale).toBeCloseTo(8 / 12);
  });

  test('the range and the solid ice are measured on the same scale as the reference lines', () => {
    const r = rangeSpans(sample(8, 12, 16));
    expect(r.solid!.bottom).toBe(depthY(8));
    expect(r.range!.bottom).toBe(depthY(16));
    // 8 cm of solid ice stops short of the 4 inch (10 cm) line; the range crosses it.
    expect(r.solid!.bottom).toBeGreaterThan(depthY(THRESHOLDS_CM.walk));
    expect(r.range!.bottom).toBeLessThan(depthY(THRESHOLDS_CM.walk));
  });

  test('low 0, mid 6, high 18: still no solid ice, and the range runs down to the high estimate', () => {
    const r = rangeSpans(sample(0, 6, 18));
    expect(r.solid).toBeNull();
    expect(r.underWater).toBe(true);
    expect(r.range!.bottom).toBeCloseTo(-18);
  });

  test('open water: nothing drawn', () => {
    const r = rangeSpans(sample(0, 0, 0));
    expect(r).toEqual({ solid: null, range: null, underWater: false, scale: 0 });
    expect(rangeSpans(sampleDay(day('a', 0, 0, 0)))).toEqual(r);
  });

  test('a band thinner than the minimum draws solid ice only', () => {
    const r = rangeSpans(sample(10, 10, 10 + RANGE_MIN_CM / 2));
    expect(r.solid).toEqual({ top: 0, bottom: -10 });
    expect(r.range).toBeNull();
    expect(r.underWater).toBe(false);
  });

  test('a trace of high ice over open water is not drawn as a range', () => {
    const r = rangeSpans(sample(0, 0, RANGE_MIN_CM / 2));
    expect(r.range).toBeNull();
    expect(r.underWater).toBe(false);
  });

  test('works from an IceDay, as the model writes it', () => {
    // Lake Bemidji, saved on 2026-12-21: 0 to 15.7 cm, middle 0.
    const r = rangeSpans(sampleDay(day('2026-12-21', 0, 0, 15.7)));
    expect(r.solid).toBeNull();
    expect(r.underWater).toBe(true);
    expect(r.range!.bottom).toBeCloseTo(-15.7);
  });
});

describe('night layers inside the solid ice', () => {
  const st = story([
    day('a', 0, 0, 0),
    day('b', 1, 2, 3),
    day('c', 2, 4, 6),
    day('d', 4.2, 7, 9.8, 1),
  ]);
  const layers = growthLayers(st);

  test('fill the solid ice from the top to the low estimate with no gaps, in night order', () => {
    for (const t of [1, 1.5, 2, 2.7, 3]) {
      const s = sampleAt(st, t);
      const spans = solidSpans(layers, s).sort((a, b) => b.top - a.top);
      expect(spans.length).toBeGreaterThan(0);
      expect(spans[0].top).toBeCloseTo(0);
      expect(spans[spans.length - 1].bottom).toBeCloseTo(-s.low);
      for (let i = 1; i < spans.length; i++) expect(spans[i].top).toBeCloseTo(spans[i - 1].bottom);
    }
  });

  test('keep the same layers, kinds and order as the middle estimate, scaled to the low one', () => {
    const s = sampleAt(st, 3);
    const mid = spansFor(layers, s);
    const solid = solidSpans(layers, s);
    expect(solid.map((p) => [p.layer, p.kind])).toEqual(mid.map((p) => [p.layer, p.kind]));
    const k = s.low / iceTotal(s);
    solid.forEach((p, i) => {
      expect(p.top).toBeCloseTo(mid[i].top * k);
      expect(p.bottom).toBeCloseTo(mid[i].bottom * k);
    });
  });

  test('no solid ice, no layers', () => {
    expect(solidSpans(layers, sampleDay(day('x', 0, 6, 18)))).toEqual([]);
  });
});

describe('the scene draws the range', () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
  const indexSrc = read('../../src/app/scene/index.ts');
  const shaderSrc = read('../../src/app/scene/shaders.ts');

  test('the night layers, the water and the snow follow the solid ice, not the middle estimate', () => {
    expect(indexSrc).toMatch(/solidSpans\(layers, s, night\)/);
    expect(indexSrc).not.toMatch(/spansFor\(layers, s\)/);
    expect(indexSrc).toMatch(/const waterTop = depthY\(solidCm\)/);
    expect(indexSrc).toMatch(/const sn = rs\.solid \? snowSpan\(s\) : null/);
  });

  test('the range ends at the high estimate, where the water starts, and it is hatched on every face', () => {
    const water = shaderSrc.slice(shaderSrc.indexOf('export const waterFragment'), shaderSrc.indexOf('export const shadowFragment'));
    expect(water).toMatch(/float inside = 1\.0 - smoothstep\(uHigh - px \* 0\.5, uHigh \+ px \* 0\.5, d\)/);
    expect(water).toMatch(/col = mix\(col, maybe, inside\)/);
    // The water below the range is as dark as open water.
    expect(water).toMatch(/clamp\(\(d - uHigh\)/);
  });

  test('the top shows the range from above only when the low estimate is 0', () => {
    expect(indexSrc).toMatch(/u\.surface\.value = rs\.underWater \? 1 : 0/);
    expect(shaderSrc).toMatch(/mix\(open, range\([^;]+, uSurface\)/);
  });
});

describe('the words on the range', () => {
  const at = (low: number, high: number, need = 3) => rangeLabelDepth(rangeSpans(sample(low, low, high)).range, THRESHOLDS_CM.walk, need);

  test('they say that the ice can end there, and claim nothing about its strength', () => {
    expect(RANGE_LABEL).toBe('The ice can end here');
    expect(RANGE_KEY).toContain('can end');
  });

  test('they sit in the middle of the range, off the red line', () => {
    expect(at(26, 46)).toBeCloseTo(36);
    // The red line at 10 cm crosses 0 to 17 cm: the words go in the wider part, above it.
    expect(at(0, 17)).toBeCloseTo(5);
    expect(at(0, 30)).toBeCloseTo(20);
  });

  test('a range too thin for the words, or no range, has none', () => {
    expect(at(26, 28)).toBeNull();
    expect(at(0, 0)).toBeNull();
  });
});
