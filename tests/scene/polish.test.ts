import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, tokens } from '../ui/css';
import { describe, expect, test } from 'vitest';
import type { IceDay, IceStory } from '../../src/core/types';
import { snowItCanCarry } from '../../src/core/ice/model';
import {
  CLEAR_COLOR,
  clampDay,
  FORECAST_OPACITY,
  iceTotal,
  LABEL_FONT,
  sampleDay,
  snowSpan,
  SNOW_MIN_CM,
  spansFor,
  growthLayers,
  thresholdNote,
  wrapLines,
} from '../../src/app/scene/layout';
import { sampleStory } from '../../dev/scene.sample';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const indexSrc = read('../../src/app/scene/index.ts');
const shaderSrc = read('../../src/app/scene/shaders.ts');

function day(date: string, mid: number, white = 0, snow = 0, forecast = false): IceDay {
  return { date, frozen: mid > 0, ice: { low: mid * 0.6, mid, high: mid * 1.4 }, whiteIceCm: white, snowOnTopCm: snow, forecast };
}

function story(days: IceDay[]): IceStory {
  return { freezeUp: { early: null, likely: null, late: null }, days, today: null, verdict: 'not-yet' };
}

describe('design tokens in the scene', () => {
  test('the renderer clears to --c-frost, so the block stands on the same panel', () => {
    expect(`#${CLEAR_COLOR.toString(16)}`).toBe(tokens().get('--c-frost'));
    // The red line is --c-stop, its outline --c-page, the water hairline --c-water.
    for (const [name, hex] of [['page', 'c-page'], ['stop', 'c-stop'], ['water', 'c-water']]) {
      const n = parseInt(resolve(`var(--${hex})`).replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, '#$1$1$2$2$3$3').slice(1), 16);
      expect(indexSrc).toContain(`${name}: 0x${n.toString(16).padStart(6, '0')}`);
    }
    expect(indexSrc).toMatch(/renderer\.setClearColor\(CLEAR_COLOR, 1\)/);
  });

  test('canvas labels use Schibsted Grotesk Variable, then ui-sans-serif', () => {
    expect(LABEL_FONT.startsWith("'Schibsted Grotesk Variable', ui-sans-serif")).toBe(true);
    expect(indexSrc).not.toMatch(/getComputedStyle/);
    expect(indexSrc).toMatch(/fonts\.load\(/);
  });

  test('forecast nights are drawn at 30% opacity', () => {
    expect(FORECAST_OPACITY).toBe(0.3);
    expect(indexSrc).toMatch(/clearGhost: layerMaterial\(glsl\.clearFragment, FORECAST_OPACITY\)/);
    expect(indexSrc).toMatch(/whiteGhost: layerMaterial\(glsl\.whiteFragment, FORECAST_OPACITY\)/);
    // The old ghost darkened the colour toward the night instead of making it see-through.
    expect(shaderSrc).not.toMatch(/ghosted\(/);
    expect(shaderSrc).toMatch(/vec4\(mix\(col, RIME, edge\), mix\(uAlpha, 0\.85, edge\)\)/);
  });
});

describe('snow: same cm scale as the ice, a separate layer on top', () => {
  // A 3 to 7 inch estimate (7.6 to 17.8 cm) with a few cm of snow.
  const s = sampleDay(day('a', 12.7, 2, 4));

  test('the snow box is exactly as tall as the snow, from the top of the ice up', () => {
    const sn = snowSpan(s);
    expect(sn).not.toBeNull();
    expect(sn!.bottom).toBe(0);
    expect(sn!.top - sn!.bottom).toBeCloseTo(4);
  });

  test('cm for cm, the snow is drawn at the same scale as the ice under it', () => {
    const sn = snowSpan(s)!;
    const spans = spansFor(growthLayers(story([day('a', 0), day('b', 6), day('c', 12.7, 2, 4)])), s);
    const iceTop = Math.max(...spans.map((p) => p.top));
    const iceBottom = Math.min(...spans.map((p) => p.bottom));
    expect(iceTop).toBeCloseTo(sn.bottom);
    expect(iceTop - iceBottom).toBeCloseTo(iceTotal(s));
    expect((sn.top - sn.bottom) / (iceTop - iceBottom)).toBeCloseTo(4 / 12.7);
  });

  test('a trace of snow is not drawn', () => {
    expect(snowSpan(sampleDay(day('a', 10, 0, SNOW_MIN_CM / 2)))).toBeNull();
    expect(snowSpan(sampleDay(day('a', 0, 0, 5)))).toBeNull();
  });

  test('the snow shader separates the snow from the ice with a water blue hairline', () => {
    expect(shaderSrc).toMatch(/col = mix\(col, DEEP, hair \* 0\.45\)/);
  });

  test('the dev sample keeps no more snow than its ice can float, as the model does', () => {
    const st = sampleStory();
    for (const d of st.days) {
      if (!d.frozen) continue;
      expect(d.snowOnTopCm).toBeLessThanOrEqual(snowItCanCarry(d.ice.mid) + 0.11);
    }
    // On every night with snow, the snow is less than half as thick as the ice under it.
    const snowy = st.days.filter((d) => d.frozen && d.snowOnTopCm > 0);
    expect(snowy.length).toBeGreaterThan(0);
    for (const d of snowy) expect(d.snowOnTopCm).toBeLessThan(d.ice.mid / 2);
  });
});

describe('setDay', () => {
  const st = story([day('a', 0), day('b', 2), day('c', 4)]);

  test('steps land on a night, clamped to the story', () => {
    expect(clampDay(st, 1.4)).toBe(1);
    expect(clampDay(st, 1.6)).toBe(2);
    expect(clampDay(st, -3)).toBe(0);
    expect(clampDay(st, 99)).toBe(2);
    expect(clampDay(st, Number.NaN)).toBe(0);
    expect(clampDay(story([]), 4)).toBe(0);
  });

  test('immediate scrubbing may land between nights, clamped to the story', () => {
    expect(clampDay(st, 1.4, true)).toBeCloseTo(1.4);
    expect(clampDay(st, 99, true)).toBe(2);
    expect(clampDay(st, -1, true)).toBe(0);
  });

  test('the immediate option keeps the one-argument call working', () => {
    expect(indexSrc).toMatch(/setDay\(i: number, opts\?: SetDayOptions\): void;/);
    expect(indexSrc).toMatch(/immediate\?: boolean;/);
  });
});

describe('line notes', () => {
  test('are full sentences with a number and a unit, and never say safe', () => {
    for (const cm of [10, 20]) {
      const n = thresholdNote(cm)!;
      expect(n).toMatch(/^[A-Z].*\.$/);
      expect(n).toMatch(/Minnesota DNR/);
      expect(n).toMatch(/\d+ inches/);
      expect(n).not.toMatch(/safe|solid|good to go|trust|—|·|→/i);
    }
    expect(thresholdNote(20)).toMatch(/white ice/);
  });

  test('wrap at spaces to the width given', () => {
    const measure = (s: string) => s.length;
    expect(wrapLines('aa bb cc dd', 5, measure)).toEqual(['aa bb', 'cc dd']);
    expect(wrapLines('aa bb cc', 100, measure)).toEqual(['aa bb cc']);
    expect(wrapLines('averylongword b', 4, measure)).toEqual(['averylongword', 'b']);
    expect(wrapLines('', 10, measure)).toEqual([]);
  });
});
