import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import {
  forecastEdges,
  growthLayers,
  iceTotal,
  nightAt,
  sampleAt,
  sampleDay,
  solidSpans,
  spansFor,
  stateAt,
  TOP_LABEL,
  WATER_LABEL,
} from '../../src/app/scene/layout';
import { sampleStory, TODAY } from '../../dev/scene.sample';

function day(date: string, mid: number, forecast = false, white = 0): IceDay {
  return { date, frozen: mid > 0, ice: { low: mid, mid, high: mid }, whiteIceCm: white, snowOnTopCm: 0, forecast };
}
const story = (days: IceDay[]): IceStory => ({ freezeUp: { early: null, likely: null, late: null }, days, today: null, verdict: 'not-yet' });

const s = sampleStory();
const last = s.days.length - 1;

describe('stateAt on the sample story', () => {
  test('day 5 is open water', () => {
    expect(stateAt(s, 5)).toBe('open');
  });

  test('days 30 to 33 are melting: each is thinner than the night before', () => {
    for (let i = 30; i <= 33; i++) {
      expect(iceTotal(sampleDay(s.days[i]))).toBeLessThan(iceTotal(sampleDay(s.days[i - 1])));
      expect(stateAt(s, i)).toBe('melting');
    }
  });

  test('day 34 up to today is refrozen; the nights before the thaw were growing', () => {
    for (let i = 34; i <= TODAY; i++) expect(stateAt(s, i)).toBe('refrozen');
    for (let i = 10; i < 30; i++) expect(stateAt(s, i)).toBe('growing');
  });

  test('the nights after today, and the last day, are forecast', () => {
    expect(stateAt(s, last)).toBe('forecast');
    for (let i = TODAY + 1; i <= last; i++) expect(stateAt(s, i)).toBe('forecast');
  });

  test('a fractional day takes the state of the night the ice is moving toward', () => {
    expect(nightAt(s, 29.4)).toBe(30);
    expect(stateAt(s, 29.4)).toBe('melting');
    expect(stateAt(s, 33.5)).toBe('refrozen');
    expect(nightAt(s, 30)).toBe(30);
    expect(nightAt(s, -3)).toBe(0);
    expect(nightAt(s, 1e9)).toBe(last);
  });
});

describe('stateAt on small stories', () => {
  test('an estimate with a low end of 0 and a high end above 0 is ice, not open water', () => {
    const d: IceDay = { date: 'a', frozen: true, ice: { low: 0, mid: 0, high: 16 }, whiteIceCm: 0, snowOnTopCm: 0, forecast: false };
    expect(stateAt(story([d]), 0)).toBe('growing');
  });

  test('ice that melts to open water and freezes again is growing, not refrozen', () => {
    const st = story([day('a', 4), day('b', 2), day('c', 0), day('d', 3)]);
    expect(stateAt(st, 1)).toBe('melting');
    expect(stateAt(st, 2)).toBe('open');
    expect(stateAt(st, 3)).toBe('growing');
  });

  test('a drop under 0.05 cm is not a thaw', () => {
    const st = story([day('a', 4), day('b', 3.97), day('c', 5)]);
    expect(stateAt(st, 1)).toBe('growing');
    expect(stateAt(st, 2)).toBe('growing');
  });

  test('an empty story is open water', () => {
    expect(stateAt(story([]), 0)).toBe('open');
  });
});

describe('rings after a thaw belong to the nights they grew on', () => {
  const layers = growthLayers(s);
  const clearOn = (t: number) =>
    spansFor(layers, sampleAt(s, t), nightAt(s, t))
      .filter((sp) => sp.kind === 'clear')
      .map((sp) => ({ ...sp, l: layers[sp.layer] }))
      .sort((a, b) => b.top - a.top);

  test('on night 33 (end of the thaw) every ring is from a night before the thaw, and none is past the ice', () => {
    const spans = clearOn(33);
    const ice = sampleDay(s.days[33]);
    expect(spans.length).toBeGreaterThan(0);
    for (const sp of spans) expect(sp.l.day).toBeLessThan(30);
    expect(spans[spans.length - 1].bottom).toBeCloseTo(-ice.white - ice.clear, 6);
  });

  test('on night 34 the new ice at the bottom is night 34, marked as the melt seam, starting at night 33 depth', () => {
    const spans = clearOn(34);
    const bottom = spans[spans.length - 1];
    const d33 = sampleDay(s.days[33]);
    const d34 = sampleDay(s.days[34]);
    expect(bottom.l.day).toBe(34);
    expect(bottom.l.seam).toBe(true);
    expect(bottom.l.from).toBeCloseTo(d33.clear, 6);
    expect(bottom.bottom).toBeCloseTo(-d34.white - d34.clear, 6);
    // Only the first night that grows back carries the seam.
    expect(layers.filter((l) => l.seam && l.kind === 'clear')).toHaveLength(1);
  });

  test('the clear rings tile the clear ice with no gap or overlap on every night and in between', () => {
    for (let t = 0; t <= last; t += 0.25) {
      const smp = sampleAt(s, t);
      const spans = clearOn(t);
      let y = -smp.white;
      for (const sp of spans) {
        expect(sp.top).toBeCloseTo(y, 6);
        y = sp.bottom;
      }
      expect(y).toBeCloseTo(-smp.white - smp.clear, 6);
    }
  });

  test('a story with no thaw keeps the layers it had before, all on show to the end', () => {
    const st = story([day('a', 0), day('b', 2), day('c', 5), day('d', 7)]);
    const ls = growthLayers(st);
    expect(ls.map((l) => [l.day, l.from, l.to, l.showUntil, l.seam])).toEqual([
      [1, 0, 2, Infinity, false],
      [2, 2, 5, Infinity, false],
      [3, 5, 7, Infinity, false],
    ]);
  });

  test('white ice that melts from the top and grows back gets a seam at its old top', () => {
    const st = story([day('a', 6, false, 4), day('b', 5, false, 3), day('c', 7, false, 5)]);
    const ls = growthLayers(st).filter((l) => l.kind === 'white');
    const back = ls.find((l) => l.day === 2);
    expect(back?.seam).toBe(true);
    expect(back?.from).toBeCloseTo(3);
  });
});

describe('forecast nights: one ghost volume, one edge at today', () => {
  const layers = growthLayers(s);

  test('on the last day the forecast clear ice has one edge, at the depth today ends', () => {
    const smp = sampleAt(s, last);
    const spans = solidSpans(layers, smp, nightAt(s, last));
    const ghosts = spans.filter((sp) => layers[sp.layer].forecast && sp.kind === 'clear');
    expect(ghosts.length).toBeGreaterThan(1);
    const edges = forecastEdges(layers, spans);
    const observed = spans.filter((sp) => !layers[sp.layer].forecast && sp.kind === 'clear');
    const todayBottom = Math.min(...observed.map((sp) => sp.bottom));
    expect(edges.clear).not.toBeNull();
    expect(edges.clear!).toBeCloseTo(todayBottom, 6);
  });

  test('no edge when the shown night has no forecast ice', () => {
    const smp = sampleAt(s, TODAY);
    const edges = forecastEdges(layers, solidSpans(layers, smp, nightAt(s, TODAY)));
    expect(edges).toEqual({ clear: null, white: null });
  });

  const shaders = readFileSync(fileURLToPath(new URL('../../src/app/scene/shaders.ts', import.meta.url)), 'utf8');
  test('the ghost draws no seam per night and one dashed line at uEdge', () => {
    expect(shaders).toMatch(/float seam\(\) \{\s*if \(ghost\(\)\) return 0\.0;/);
    expect(shaders).toMatch(/abs\(vWorld\.y - uEdge\)/);
    // Per-night shade only on observed nights.
    expect(shaders).toMatch(/vec3 rings\(vec3 col, float hairline\) \{\s*if \(ghost\(\)\) return col;/);
  });
});

describe('open water and the labels', () => {
  const index = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');
  const shaders = readFileSync(fileURLToPath(new URL('../../src/app/scene/shaders.ts', import.meta.url)), 'utf8');

  test('the top line is labelled as the water surface on open water', () => {
    expect(WATER_LABEL).toBe('Water surface');
    expect(TOP_LABEL).toBe('Top of the ice');
    expect(index).toMatch(/const topText = hasIce \? TOP_LABEL : WATER_LABEL/);
  });

  test('the open-water top has no pattern finer than the block (the old ripple aliased)', () => {
    const water = shaders.slice(shaders.indexOf('export const waterFragment'), shaders.indexOf('export const backgroundVertex'));
    expect(water).not.toMatch(/sin\(vWorld\.x \* 0\.35/);
    expect(water).toMatch(/uSurface/);
  });

  test('a melting night wets the top', () => {
    expect(index).toMatch(/stateAt\(story, shown\) === 'melting' \? 1 : 0/);
    expect(shaders).toMatch(/vec3 wetTop\(vec3 col\)/);
  });
});
