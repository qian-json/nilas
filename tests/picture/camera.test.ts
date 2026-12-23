// The home screen's camera and the winter it passes, and the cut on the lake screen.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import { BEATS, depthToScreen, lakeCut, shownAt, SURFACE, viewAt, type ReplayDay, type View } from '../../src/app/ice/camera';
import { dotCounts } from '../../src/app/ui/dots';
import { sharedScale } from '../../src/app/ui/hang';
import { airText, calmScroll, replayDays } from '../../src/app/ui/landing';
import { HELD_OUT } from '../../src/app/ui/howSheet';
import { readRepo, STYLE_FILES } from '../ui/css';

const root = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));

function frameLake() {
  const s = decodeSnapshot(JSON.parse(readFileSync(root('src/data/frame-lake.json'), 'utf8')) as SnapshotFile);
  const story = growIce(s.weather, s.lake, s.savedOn);
  return { story, savedOn: s.savedOn, days: replayDays(story, s.weather, s.savedOn) };
}

/** Where a point on the cut face is on the screen, 0 at the top, as the shader's camera sees it (no tilt). */
const onScreen = (v: View, y: number) => 0.5 - ((y - v.cam[1]) / v.cam[2] - v.shift) / (2 * v.half);

describe('the scroll', () => {
  test('the camera starts over the ice, looking down, and ends level in front of the cut', () => {
    const [a, b] = [viewAt(0), viewAt(1)];
    expect(a.pitch).toBeGreaterThan(0.8);
    expect(b.pitch).toBe(0);
    expect(b.cut).toBe(0);
    for (let p = 0.02; p <= 1; p += 0.02) {
      expect(viewAt(p).cam[1]).toBeLessThanOrEqual(viewAt(p - 0.02).cam[1]);
      expect(Object.values(viewAt(p)).flat().every(Number.isFinite)).toBe(true);
    }
  });

  test('once the camera is down it stays, so only the ice moves', () => {
    expect(viewAt(BEATS.down[1])).toEqual(viewAt(1));
    expect(BEATS.down[1]).toBeLessThan(BEATS.days[0]);
    expect(BEATS.days[1]).toBeLessThan(BEATS.drill[0]);
  });

  test('the names of the depths are where the camera draws them', () => {
    for (const inches of [0, 4, 10, 18]) expect(depthToScreen(inches)).toBeCloseTo(onScreen(viewAt(1), -inches));
    expect(depthToScreen(0)).toBe(SURFACE);
  });

  test('with less motion asked for, the camera never stops half way', () => {
    for (let p = 0; p <= 1; p += 0.01) {
      const q = calmScroll(p);
      expect(q === 0 || q >= BEATS.down[1], String(p)).toBe(true);
    }
    expect(calmScroll(1)).toBe(1);
  });
});

describe('the winter of Frame Lake', () => {
  const { story, savedOn, days } = frameLake();

  test('it runs from the day before the first ice to the day the weather was saved', () => {
    expect(days[0].ice.high).toBeLessThan(0.5);
    expect(days[1].ice.high).toBeGreaterThanOrEqual(0.5);
    expect(days.at(-1)?.date).toBe(savedOn);
    expect(days.every((d) => d.tMean !== null)).toBe(true);
  });

  test('the last beat shows the estimate of the last day, and the drill waits for it', () => {
    const end = shownAt(1, days);
    expect(end.day).toBe(days.length - 1);
    expect(end.low).toBeCloseTo((story.today?.ice.low ?? 0) / 2.54);
    expect(end.high).toBeCloseTo((story.today?.ice.high ?? 0) / 2.54);
    expect(end.drill).toBe(1);
    expect(shownAt(BEATS.days[1], days).drill).toBe(0);
  });

  test('the words and the ice agree: the drawn ice is within half a day of the named day', () => {
    for (let p = BEATS.days[0]; p <= BEATS.days[1]; p += 0.005) {
      const s = shownAt(p, days);
      const near = days.slice(Math.max(0, s.day - 1), s.day + 2).map((d) => d.ice.high / 2.54);
      expect(s.high).toBeGreaterThanOrEqual(Math.min(...near) - 1e-9);
      expect(s.high).toBeLessThanOrEqual(Math.max(...near) + 1e-9);
    }
  });

  test('no days yet: the picture has no ice and no error', () => {
    expect(shownAt(0.5, [] as ReplayDay[])).toMatchObject({ day: 0, low: 0, high: 0, snow: 0 });
  });

  test('temperatures have a real minus sign and no minus zero', () => {
    expect(airText(-23.2)).toBe('Mean air temperature \u221223 °C (\u221210 °F)');
    expect(airText(-0.2)).toContain(' 0 °C (32 °F)');
  });
});

describe('the cut on the lake screen', () => {
  test('the deepest ice and the 4 inch line fit, with water under them, on one scale', () => {
    for (const [deepest, snow] of [[6, 0], [19, 4], [40, 12]]) {
      const c = lakeCut(deepest, snow);
      for (const inches of [0, 4, deepest]) expect(c.at(inches)).toBeCloseTo(onScreen(c.view, -inches));
      expect(c.at(0)).toBeCloseTo(0.3);
      expect(c.at(deepest)).toBeCloseTo(0.9);
      expect(c.at(THRESHOLDS_CM.walk / 2.54)).toBeLessThan(0.9);
      // The eye is over the snow, so the top of the lake shows.
      expect(c.view.cam[1]).toBeGreaterThan(snow);
    }
  });
});

describe('the dots and the columns', () => {
  test('one dot for each reading of the held-out test, and the red ones are its share', () => {
    const n = HELD_OUT.readings;
    const thinner = 100 - HELD_OUT.lowAtOrBelowPct;
    const { side, red } = dotCounts(n, thinner);
    expect(side * side).toBe(n);
    expect((red / n) * 100).toBeCloseTo(thinner, 1);
  });

  test('the columns share one scale, at least 12 inches deep', () => {
    expect(sharedScale([{ result: null }, { result: { high: 10 } }])).toBeCloseTo(30.48);
    expect(sharedScale([{ result: { high: 60 } }])).toBeCloseTo(63);
  });
});

test('the still pictures exist and are small', () => {
  const used = new Set(STYLE_FILES.flatMap((f) => [...readRepo(`src/app/style/${f}`).matchAll(/url\('\/([\w-]+\.webp)'\)/g)].map((m) => m[1])));
  expect([...used].sort()).toEqual(['ice-cut.webp', 'ice-top-phone.webp', 'ice-top.webp']);
  for (const f of used) {
    expect(existsSync(root(`public/${f}`)), f).toBe(true);
    expect(statSync(root(`public/${f}`)).size, f).toBeLessThan(80_000);
  }
});
