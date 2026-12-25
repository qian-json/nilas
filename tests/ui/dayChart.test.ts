// The day chart as numbers: true scale, the 4 inch line, the forecast part, the dates, the words over it,
// and what a finger, a mouse and a key do.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { chartGeometry, chartSvg, chartWindow, createDayChart, dayAtX, readoutText, trendText } from '../../src/app/ui/dayChart';
import { THRESHOLDS_CM } from '../../src/core/ice/params';
import type { IceDay, IceStory } from '../../src/core/types';
import { readRepo, stripComments } from './css';
import { fake, installFakeDom, type FakeElement } from './fakeDom';

const plus = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);
const day = (i: number, low: number, high: number, forecast = false): IceDay => ({
  date: plus(i), frozen: high > 0, ice: { low, mid: (low + high) / 2, high }, whiteIceCm: 0, snowOnTopCm: 0, forecast,
});
/** n observed days and 7 forecast days, half a cm thicker each day. */
const days = (n: number) => Array.from({ length: n + 7 }, (_, i) => day(i, i * 0.5, i * 0.5 + 5, i >= n));
const story = (d: IceDay[]): IceStory => ({ freezeUp: { early: null, likely: null, late: null }, days: d, today: d[d.length - 8] ?? null, verdict: 'not-yet' });

const clampTo = (x: number, g: { start: number; points: { x: number }[] }) => Math.min(g.points[g.points.length - 1].x, Math.max(g.start, x));

describe('chartGeometry', () => {
  for (const [w, h] of [[343, 200], [560, 200], [900, 260]]) {
    for (const n of [8, 40, 100]) {
      const d = days(n);
      const win = { first: 0, today: n - 1, last: d.length - 1 };
      const g = chartGeometry(d, win, w, h);

      test(`${n} days in ${w} x ${h}: every day inside the plot, all estimates at one scale, deeper is lower`, () => {
        expect(g.points).toHaveLength(d.length);
        const perCm = (g.minimumY - g.plot.y0) / THRESHOLDS_CM.walk;
        for (const p of g.points) {
          expect(p.x).toBeGreaterThanOrEqual(g.plot.x0);
          expect(p.x).toBeLessThanOrEqual(g.plot.x1 + 0.01);
          expect(p.high).toBeLessThanOrEqual(g.plot.y1);
          for (const k of ['low', 'high'] as const) expect(p[k] - g.plot.y0).toBeCloseTo(d[p.i].ice[k] * perCm, 6);
        }
      });

      test(`${n} days in ${w} x ${h}: the 4 inch label is there, and no two dates overlap`, () => {
        expect(g.ticks.map((t) => t.inches)).toContain(4);
        expect(g.dates.some((x) => x.today)).toBe(true);
        const span = (x: (typeof g.dates)[number]) => (x.anchor === 'start' ? [x.x, x.x + 48] : x.anchor === 'end' ? [x.x - 48, x.x] : [x.x - 24, x.x + 24]);
        const spans = g.dates.map(span).sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThanOrEqual(spans[i - 1][1]);
      });

      test(`${n} days in ${w} x ${h}: a tap gives the nearest day; a tap outside gives the nearest end`, () => {
        for (const p of g.points) for (const off of [-0.4, 0, 0.4]) expect(dayAtX(g, win, clampTo(p.x + off * g.step, g))).toBe(p.i);
        expect(dayAtX(g, win, -50)).toBe(0);
        expect(dayAtX(g, win, w + 50)).toBe(d.length - 1);
      });
    }
  }

  test('the 4 inch line stays on a chart with thin ice or none', () => {
    const d = Array.from({ length: 9 }, (_, i) => day(i, 0, 0, i > 1));
    const g = chartGeometry(d, { first: 0, today: 1, last: 8 }, 343, 200);
    expect(g.minimumY).toBeLessThan(g.plot.y1);
    expect(g.minimumY).toBeGreaterThan(g.plot.y0);
  });

  test('a day without ice is on the water line, whatever its numbers say', () => {
    const d = [{ ...day(0, 5, 9), frozen: false }, day(1, 5, 9)];
    const g = chartGeometry(d, { first: 0, today: 1, last: 1 }, 343, 250);
    expect([g.points[0].low, g.points[0].high]).toEqual([g.plot.y0, g.plot.y0]);
  });

  test('forecast days are drawn apart, lighter, and named; without forecast days there is no such part', () => {
    const d = days(10);
    const win = { first: 0, today: 9, last: 16 };
    const svg = chartSvg(chartGeometry(d, win, 343, 250), d, win, 343, 250);
    expect(svg).toContain('>Forecast<');
    for (const c of ['c-low', 'c-range', 'c-hatch', 'c-high']) {
      expect(svg).toContain(`class="${c}"`);
      expect(svg).toContain(`class="${c} c-fc"`);
    }
    const all = { first: 0, today: 16, last: 16 };
    expect(chartSvg(chartGeometry(d, all, 343, 250), d, all, 343, 250)).not.toMatch(/Forecast|c-fc/);
  });

  test('only depths, dates and "Forecast" are written in the chart, so no line runs through a word over the ice', () => {
    const d = days(40);
    const win = { first: 0, today: 39, last: 46 };
    const texts = [...chartSvg(chartGeometry(d, win, 600, 250), d, win, 600, 250).matchAll(/>([^<>]+)<\/text>/g)].map((m) => m[1]);
    for (const s of texts) expect(s).toMatch(/^(\d+ in|\d+ cm|\d+ [A-Z][a-z]{2}|Today|Forecast)$/);
  });

  test('centimetres stand on the right only where there is room', () => {
    const d = days(10);
    const win = { first: 0, today: 9, last: 16 };
    expect(chartSvg(chartGeometry(d, win, 343, 250), d, win, 343, 250)).not.toContain(' cm<');
    expect(chartSvg(chartGeometry(d, win, 600, 250), d, win, 600, 250)).toContain('>10 cm<');
  });
});

describe('chartWindow', () => {
  const run = (...parts: [number, boolean][]) => parts.flatMap(([n, ice]) => Array.from({ length: n }, () => ice)).map((ice, i) => day(i, 0, ice ? 5 : 0));

  test('starts the day before the ice, not at the start of the season', () => {
    expect(chartWindow(run([60, false], [20, true], [7, true]), { first: 0, today: 79, last: 86 })).toEqual({ first: 59, today: 79, last: 86 });
    expect(chartWindow(run([20, true], [7, true]), { first: 0, today: 19, last: 26 }).first).toBe(0);
  });

  test('a short thaw stays in; ice that melted weeks before the ice on the lake now does not', () => {
    expect(chartWindow(run([10, false], [5, true], [6, false], [10, true]), { first: 10, today: 30, last: 30 }).first).toBe(9);
    expect(chartWindow(run([10, false], [5, true], [20, false], [10, true]), { first: 10, today: 44, last: 44 }).first).toBe(34);
  });

  test('ice only in the forecast: three days before today and the forecast', () => {
    expect(chartWindow(run([113, false], [3, false], [4, true]), { first: 0, today: 112, last: 119 })).toEqual({ first: 109, today: 112, last: 119 });
    expect(chartWindow(run([2, false], [4, true]), { first: 0, today: 1, last: 5 }).first).toBe(0);
  });
});

describe('words over the chart', () => {
  test('the trend sentence gives the last day and its range', () => {
    const d = days(10);
    const win = { first: 0, today: 9, last: 16 };
    expect(trendText(story(d), win)).toBe('Nilas estimates thicker ice by 17 December: 3 to 6 inches.');
    expect(trendText(story([...d].reverse()), win)).toMatch(/thinner/);
    expect(trendText(story([day(0, 5, 9), day(1, 5, 9, true)]), { first: 0, today: 0, last: 1 })).toMatch(/about the same/);
    expect(trendText(story([day(0, 5, 9), day(1, 0, 0, true)]), { first: 0, today: 0, last: 1 })).toMatch(/no ice by/);
    expect(trendText(story(d), { first: 0, today: 16, last: 16 })).toBeNull();
    // No ice now: the sentence gives the first day with ice. No ice at all: no sentence.
    expect(trendText(story([day(0, 0, 0), day(1, 0, 3, true), day(2, 2, 6, true)]), { first: 0, today: 0, last: 2 })).toBe('Nilas estimates the first ice on 2 December and 0 to 3 inches by 3 December.');
    expect(trendText(story([day(0, 0, 0), day(1, 0, 0, true)]), { first: 0, today: 0, last: 1 })).toBeNull();
  });

  test('the readout gives both units, or says there is no ice', () => {
    expect(readoutText(day(0, 5, 23))).toEqual({ inches: '1 to 10 inches', cm: '(5 to 23 cm)' });
    // A high end under 10 cm reads under 4 inches, as on the block.
    expect(readoutText(day(0, 0, 9.02))).toEqual({ inches: '0 to 3.6 inches', cm: '(0 to 9.1 cm)' });
    expect(readoutText(day(0, 0, 0))).toEqual({ inches: 'No ice', cm: '' });
  });

  test('saved weather: the chart names the date and does not say "Today"', () => {
    const d = days(10);
    const win = { first: 0, today: 9, last: 16 };
    const g = chartGeometry(d, win, 343, 200);
    expect(chartSvg(g, d, win, 343, 200)).toContain('>Today<');
    expect(chartSvg(g, d, win, 343, 200, false)).not.toContain('Today');
    expect(chartSvg(g, d, win, 343, 200, false)).toContain('>10 Dec<');
  });
});

describe('choosing a day', () => {
  let uninstall = () => {};
  let chosen: number[] = [];
  let plot: FakeElement;
  let slider: FakeElement;
  let xOf: (i: number) => number;
  const d = days(10);

  /** Runs the listeners of an element with a pointer or key event. */
  const send = (el: FakeElement, type: string, e: Record<string, unknown> = {}) => {
    const on = (el as unknown as { on: Map<string, Set<(e: unknown) => void>> }).on;
    let stopped = false;
    for (const fn of on.get(type) ?? []) fn({ type, target: el, isPrimary: true, button: 0, pointerId: 1, preventDefault: () => (stopped = true), ...e });
    return stopped;
  };

  beforeEach(() => {
    ({ uninstall } = installFakeDom());
    chosen = [];
    const chart = createDayChart((i) => {
      chosen.push(i);
      chart.mark(i);
    });
    const byClass = (c: string) => fake(chart.el).find((e) => e.className === c)[0];
    plot = byClass('chart-plot');
    slider = plot.find((e) => e.tagName === 'INPUT')[0];
    Object.assign(plot, { clientWidth: 343, clientHeight: 250, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 16 }) });
    chart.setStory(story(d), { first: 0, today: 9, last: 16 }, d[9].date);
    chart.mark(9);
    const g = chartGeometry(d, { first: 0, today: 9, last: 16 }, 343, 250);
    xOf = (i) => g.points[i].x + 16;
  });
  afterEach(() => uninstall());

  test('a mouse chooses the day it is pressed on and follows a drag', () => {
    send(plot, 'pointerdown', { pointerType: 'mouse', clientX: xOf(4) });
    send(plot, 'pointermove', { pointerType: 'mouse', clientX: xOf(12) });
    send(plot, 'pointerup', { pointerType: 'mouse', clientX: xOf(12) });
    send(plot, 'pointermove', { pointerType: 'mouse', clientX: xOf(2) });
    expect(chosen).toEqual([4, 12]);
    expect(slider.focused).toBe(1);
  });

  test('a finger that scrolls the page past the chart does not change the day', () => {
    send(plot, 'pointerdown', { pointerType: 'touch', clientX: xOf(4) });
    send(plot, 'pointermove', { pointerType: 'touch', clientX: xOf(4) + 3 });
    send(plot, 'pointercancel', { pointerType: 'touch' });
    expect(chosen).toEqual([]);
    expect(stripComments(readRepo('src/app/style/chart.css'))).toMatch(/\.chart-plot \{[^}]*touch-action: pan-y/);
  });

  test('a finger drags the day sideways, and a tap chooses the day under it', () => {
    send(plot, 'pointerdown', { pointerType: 'touch', clientX: xOf(9) });
    send(plot, 'pointermove', { pointerType: 'touch', clientX: xOf(11) });
    send(plot, 'pointerup', { pointerType: 'touch', clientX: xOf(11) });
    expect(chosen).toEqual([11]);
    send(plot, 'pointerdown', { pointerType: 'touch', clientX: xOf(3) });
    send(plot, 'pointerup', { pointerType: 'touch', clientX: xOf(3) });
    expect(chosen).toEqual([11, 3]);
  });

  test('the key names the marks: the full colour only when the low estimate has ice, and the red line always', () => {
    const chart = createDayChart(() => {});
    const key = (c: string) => fake(chart.el).find((e) => e.className === c)[0];
    chart.setStory(story(d), { first: 0, today: 9, last: 16 }, d[9].date);
    expect([key('k-low').hidden, key('k-range').textContent, key('k-min').textContent]).toEqual([false, 'Low to high', 'Minimum for walking']);
    const none = days(10).map((x) => ({ ...x, ice: { ...x.ice, low: 0 } }));
    chart.setStory(story(none), { first: 0, today: 9, last: 16 }, d[9].date);
    expect(key('k-low').hidden).toBe(true);
  });

  test('the slider has a name, a value in words, and moves a week with Page Up and Page Down', () => {
    expect(slider.getAttribute('type')).toBe('range');
    expect(slider.getAttribute('aria-label')).toBe('Choose the day to show');
    expect(slider.getAttribute('aria-valuetext')).toMatch(/^10 December, today: an estimated \d+ to [\d.]+ inches/);
    expect(send(slider, 'keydown', { key: 'PageUp' })).toBe(true);
    expect(send(slider, 'keydown', { key: 'PageDown' })).toBe(true);
    expect(chosen).toEqual([16, 9]);
    expect(send(slider, 'keydown', { key: 'ArrowRight' })).toBe(false);
  });
});
