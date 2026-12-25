// The home screen's camera and the winter it passes, and the cut on the lake screen.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import { BEATS, depthAt, edgeAt, lakeCut, leanView, restFor, RESTS, shownAt, SIDES, SURFACE, viewAt, type ReplayDay, type View } from '../../src/app/ice/camera';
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
  test('the camera rises from the water, looks down at the question and ends level in front of the cut', () => {
    const [low, top, end] = [viewAt(0), viewAt(RESTS[1]), viewAt(1)];
    expect(low.pitch).toBe(0);
    expect(low.cam[1]).toBeLessThan(1);
    expect(top.pitch).toBeGreaterThan(0.8);
    expect(end.pitch).toBe(0);
    expect(end.cut).toBe(0);
    for (let p = 0.01; p <= 1; p += 0.01) {
      const up = viewAt(p).cam[1] - viewAt(p - 0.01).cam[1];
      if (p <= BEATS.rise[1]) expect(up).toBeGreaterThan(0);
      else if (p - 0.01 >= BEATS.down[0]) expect(up).toBeLessThanOrEqual(0);
      expect(Object.values(viewAt(p)).flat().every(Number.isFinite)).toBe(true);
    }
  });

  test('the rise starts at the top of the letters and takes them down and off the screen, never up', () => {
    for (const edge of [-0.08, 0.06, 0.09, 0.12]) {
      expect(edgeAt(viewAt(0, edge))).toBeCloseTo(edge);
      let last = edge;
      for (let p = 0; p <= RESTS[1]; p += RESTS[1] / 60) {
        const at = edgeAt(viewAt(p, edge));
        expect(at, `${edge} ${p}`).toBeGreaterThanOrEqual(last - 1e-3);
        last = at;
      }
      expect(edgeAt(viewAt(RESTS[1] - 1e-6, edge))).toBeGreaterThan(1);
    }
    // The two parts of the path meet: no jump at the question.
    const [a, b] = [viewAt(RESTS[1] - 1e-9), viewAt(RESTS[1])];
    for (const k of ['pitch', 'shift', 'cut', 'half'] as const) expect(a[k]).toBeCloseTo(b[k], 4);
    expect(a.cam[1]).toBeCloseTo(b.cam[1], 3);
  });

  test('no stretch of the scroll is dead: every hundredth of it changes the picture', () => {
    const { days } = frameLake();
    const seen = (p: number) => { const v = viewAt(p); const s = shownAt(p, days); return [v.cam[1], v.pitch * 60, v.cut, s.low, s.high, s.right ?? 0, s.day, (v.aside ?? 0) * 60, v.half * 60]; };
    for (let p = 0; p < 0.995; p += 0.01) {
      const [a, b] = [seen(p), seen(p + 0.01)];
      expect(Math.max(...a.map((x, i) => Math.abs(x - b[i]!))), p.toFixed(2)).toBeGreaterThan(0.04);
    }
  });

  test('a scroll that stops half way goes on to a complete picture in its own direction', () => {
    const [, ask, cut, under, winter] = RESTS;
    expect(restFor(ask * 0.4, 1)).toBe(ask);
    expect(restFor(ask * 0.4, -1)).toBe(0);
    expect(restFor(ask * 0.02, 1)).toBe(0);
    expect(restFor((ask + cut) / 2, 1)).toBe(cut);
    expect(restFor((ask + cut) / 2, -1)).toBe(ask);
    expect(restFor((cut + under) / 2, 1)).toBe(under);
    expect(restFor((under + winter) / 2, 1)).toBe(winter);
    expect(restFor((under + winter) / 2, -1)).toBe(under);
    for (const p of [...RESTS, (winter + 1) / 2, 1]) expect(restFor(p, 1), String(p)).toBeNull();
  });

  test('the camera falls under the thin side: only thin ice is on the screen, over a red line it does not reach', () => {
    const at = BEATS.fall[1];
    for (const thin of ['left', 'right'] as const) {
      const v = viewAt(at, undefined, thin);
      // Over to the thin side, so far that the middle of the lake is off the screen (stage.ts).
      expect(v.aside).toBe(thin === 'left' ? -1 : 1);
      expect(v.deep).toBe(1);
      const s = shownAt(at, [], thin);
      expect(thin === 'left' ? s.low : s.right).toBe(SIDES.thin);
      expect(depthAt(v, SIDES.thin)).toBeLessThan(depthAt(v, 4));
      // More than half of the screen is left for the number.
      expect(depthAt(v, 4)).toBeLessThan(0.36);
    }
  });

  test('the ice over the letters moves with their eye, and its front edge stays at the letters', () => {
    for (const look of [[-1, -1], [1, 1], [0.6, -0.4]] as const) {
      const v = viewAt(0, 0.09, 'left', look);
      expect(edgeAt(v)).toBeCloseTo(0.09);
      expect(Math.sign(v.cam[0])).toBe(Math.sign(look[0]));
      expect(v.cam[1]).toBeGreaterThan(0.2);
      // It ends before the question, so every picture after it is the same for everybody.
      expect(viewAt(BEATS.rise[1] * 0.6, 0.09, 'left', look)).toEqual(viewAt(BEATS.rise[1] * 0.6, 0.09));
    }
  });

  test('from the question on the eye leans, and every depth in front of the cut stays on its line', () => {
    for (const look of [[-1, -1], [1, 1], [0.6, -0.4]] as const) {
      for (const p of [0, BEATS.rise[1] / 2]) expect(leanView(viewAt(p), p, look)).toEqual(viewAt(p));
      for (const p of [BEATS.down[1], BEATS.fall[1], BEATS.days[0], 1]) {
        const [v, l] = [viewAt(p), leanView(viewAt(p), p, look)];
        for (const inches of [0, 2, 4, 18]) expect(depthAt(l, inches)).toBeCloseTo(depthAt(v, inches), 9);
        // Sideways too: the lens goes back by what the eye went, at the distance of the face.
        expect(l.pan! - l.cam[0] / l.cam[2]).toBeCloseTo(0, 9);
        expect(Math.sign(l.cam[0])).toBe(Math.sign(look[0]));
        expect(l.cam[1]).toBeGreaterThan(2);
      }
      // Over the question the front of the ice stays, so it cannot come up into the picture.
      expect(edgeAt(leanView(viewAt(RESTS[1]), RESTS[1], look))).toBeCloseTo(edgeAt(viewAt(RESTS[1])), 6);
    }
  });

  test('the thick side is not seen again: it turns thin while it is off the screen', () => {
    for (const thin of ['left', 'right'] as const) for (let p = BEATS.clear[0] + 0.001; p <= BEATS.clear[1]; p += 0.002) {
      const s = shownAt(p, [], thin);
      expect(s.right ?? s.low, p.toFixed(3)).toBe(s.low);
      expect(s.low).toBeLessThanOrEqual(SIDES.thin);
    }
    expect(Math.abs(viewAt(BEATS.clear[0]).aside ?? 0)).toBe(1);
  });

  test('the way out of the water never stands still: the camera moves at every point of it', () => {
    const [a, b] = BEATS.clear;
    const step = (b - a) / 20;
    for (let p = a; p < b - 1e-9; p += step) {
      const by = Math.abs((viewAt(p).aside ?? 0) - (viewAt(p + step).aside ?? 0));
      expect(by, p.toFixed(3)).toBeGreaterThan(0.02);
    }
  });

  test('in the winter the camera stands still, so only the ice moves', () => {
    expect(viewAt(BEATS.days[0])).toEqual(viewAt(1));
    expect(viewAt(1).aside).toBeCloseTo(0);
    expect(BEATS.days[1]).toBe(1);
  });

  test('the names of the depths are where the camera draws them', () => {
    for (const inches of [0, 4, 10, 18]) for (const p of [BEATS.down[1], BEATS.fall[1], 1]) expect(depthAt(viewAt(p), inches)).toBeCloseTo(onScreen(viewAt(p), -inches));
    for (const p of [BEATS.down[1], 1]) expect(depthAt(viewAt(p), 0)).toBeCloseTo(SURFACE);
  });

  test('with less motion asked for, the camera never stops half way', () => {
    for (let p = 0; p <= 1; p += 0.01) {
      const q = calmScroll(p);
      expect(RESTS.some((r) => r === q) || q >= BEATS.days[0], String(p)).toBe(true);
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

  test('the end of the scroll shows the estimate of the last day', () => {
    const end = shownAt(1, days);
    expect(end.day).toBe(days.length - 1);
    expect(end.low).toBeCloseTo((story.today?.ice.low ?? 0) / 2.54);
    expect(end.high).toBeCloseTo((story.today?.ice.high ?? 0) / 2.54);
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
    expect(shownAt(0.8, [] as ReplayDay[])).toMatchObject({ day: 0, low: 0, high: 0, snow: 0 });
  });

  test('temperatures have a real minus sign and no minus zero', () => {
    expect(airText(-23.2)).toBe('Air each day: \u221210 °F (\u221223 °C)');
    expect(airText(-0.2)).toContain('32 °F (0 °C)');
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
