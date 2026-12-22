// The day chart as numbers: true scale, the 4 inch line, the forecast part, the dates, and the words over it.
import { describe, expect, test } from 'vitest';
import { chartGeometry, chartSvg, dayAtX, readoutText, trendText } from '../../src/app/ui/dayChart';
import { THRESHOLDS_CM } from '../../src/core/ice/params';
import type { IceDay, IceStory } from '../../src/core/types';

const plus = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);
const day = (i: number, low: number, high: number, forecast = false): IceDay => ({
  date: plus(i), frozen: high > 0, ice: { low, mid: (low + high) / 2, high }, whiteIceCm: 0, snowOnTopCm: 0, forecast,
});
/** n observed days and 7 forecast days, half a cm thicker each day. */
const days = (n: number) => Array.from({ length: n + 7 }, (_, i) => day(i, i * 0.5, i * 0.5 + 5, i >= n));
const story = (d: IceDay[]): IceStory => ({ freezeUp: { early: null, likely: null, late: null }, days: d, today: d[d.length - 8] ?? null, verdict: 'not-yet' });

describe('chartGeometry', () => {
  for (const [w, h] of [[343, 200], [560, 200], [900, 260]]) {
    for (const n of [8, 40, 100]) {
      const d = days(n);
      const win = { first: 0, today: n - 1, last: d.length - 1 };
      const g = chartGeometry(d, win, w, h);

      test(`${n} days in ${w} x ${h}: every bar inside the plot, low above high, at one scale`, () => {
        expect(g.bars).toHaveLength(d.length);
        const perCm = (g.minimumY - g.plot.y0) / THRESHOLDS_CM.walk;
        for (const b of g.bars) {
          expect(b.x).toBeGreaterThanOrEqual(g.plot.x0 - 0.01);
          expect(b.x + b.w).toBeLessThanOrEqual(g.plot.x1 + 0.01);
          expect(b.high).toBeLessThanOrEqual(g.plot.y1);
          expect(b.low - g.plot.y0).toBeCloseTo(d[b.i].ice.low * perCm, 6);
          expect(b.high - g.plot.y0).toBeCloseTo(d[b.i].ice.high * perCm, 6);
        }
      });

      test(`${n} days in ${w} x ${h}: the 4 inch label is there, and no two dates overlap`, () => {
        expect(g.ticks.map((t) => t.inches)).toContain(4);
        expect(g.dates.some((x) => x.today)).toBe(true);
        const span = (x: (typeof g.dates)[number]) => (x.anchor === 'start' ? [x.x, x.x + 48] : x.anchor === 'end' ? [x.x - 48, x.x] : [x.x - 24, x.x + 24]);
        const spans = g.dates.map(span).sort((a, b) => a[0] - b[0]);
        for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThanOrEqual(spans[i - 1][1]);
      });

      test(`${n} days in ${w} x ${h}: a tap on a bar gives its day; a tap outside gives the nearest end`, () => {
        for (const b of g.bars) expect(dayAtX(g, win, b.x + b.w / 2)).toBe(b.i);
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

  test('the forecast part starts after today; without forecast days there is none', () => {
    const d = days(10);
    const g = chartGeometry(d, { first: 0, today: 9, last: 16 }, 343, 200);
    expect(g.forecastX).toBeCloseTo(g.plot.x0 + 10 * g.slot);
    expect(chartGeometry(d, { first: 0, today: 16, last: 16 }, 343, 200).forecastX).toBeNull();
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
  });

  test('the readout gives both units, or says there is no ice', () => {
    expect(readoutText(day(0, 5, 23))).toEqual({ inches: '1 to 10 inches', cm: '(5 to 23 cm)' });
    expect(readoutText(day(0, 0, 0))).toEqual({ inches: 'No ice', cm: '' });
  });

  test('saved weather: the chart names the date and does not say "Today"', () => {
    const d = days(10);
    const g = chartGeometry(d, { first: 0, today: 9, last: 16 }, 343, 200);
    expect(chartSvg(g, d, 343, 200)).toContain('>Today<');
    expect(chartSvg(g, d, 343, 200, false)).not.toContain('Today');
    expect(chartSvg(g, d, 343, 200, false)).toContain('>10 Dec<');
  });
});
