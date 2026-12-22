import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import {
  growthLayers,
  iceTotal,
  nightAt,
  sampleAt,
  sampleDay,
  spansFor,
  stateAt,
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

  test('on night 34 the new ice at the bottom is night 34, starting at night 33 depth', () => {
    const spans = clearOn(34);
    const bottom = spans[spans.length - 1];
    const d34 = sampleDay(s.days[34]);
    expect(bottom.l.day).toBe(34);
    expect(bottom.l.from).toBeCloseTo(sampleDay(s.days[33]).clear, 6);
    expect(bottom.bottom).toBeCloseTo(-d34.white - d34.clear, 6);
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
    expect(ls.map((l) => [l.day, l.from, l.to, l.showUntil])).toEqual([
      [1, 0, 2, Infinity],
      [2, 2, 5, Infinity],
      [3, 5, 7, Infinity],
    ]);
  });

  test('white ice that melts from the top and grows back starts at its old top', () => {
    const st = story([day('a', 6, false, 4), day('b', 5, false, 3), day('c', 7, false, 5)]);
    const ls = growthLayers(st).filter((l) => l.kind === 'white');
    const back = ls.find((l) => l.day === 2);
    expect(back?.from).toBeCloseTo(3);
  });
});

describe('open water and the labels', () => {
  const index = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');
  const shaders = readFileSync(fileURLToPath(new URL('../../src/app/scene/shaders.ts', import.meta.url)), 'utf8');

  test('on open water the only label is the water surface, and the red line is hidden', () => {
    expect(WATER_LABEL).toBe('Water surface');
    expect(index).toMatch(/l\.kind === 'top' \? !linesShown$/m);
    // Every other label waits for ice in the estimate.
    expect(index).toMatch(/\? linesShown && named\[l\.kind\]\n\s+: linesShown && /);
    expect(index).toMatch(/stroke\.visible = outline\.visible = linesShown/);
  });

  test('the open-water top has no pattern finer than the block (the old ripple aliased)', () => {
    const water = shaders.slice(shaders.indexOf('export const waterFragment'), shaders.indexOf('export const shadowFragment'));
    expect(water).not.toMatch(/sin\(vWorld\.x \* 0\.35/);
    expect(water).toMatch(/uSurface/);
  });

  test('a melting night wets the top', () => {
    expect(index).toMatch(/stateAt\(story, shown\) === 'melting' \? 1 : 0/);
    expect(shaders).toMatch(/vec3 wetTop\(vec3 col\)/);
  });
});
