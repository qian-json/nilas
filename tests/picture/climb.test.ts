// The flight from the ice to the globe, and the letters as a wall in space (camera.ts).
import { describe, expect, test } from 'vitest';
import { climbAt, climbFrom, EARTH_IN, edgeAt, faceMatrix, groundScale, offMap, seenAt, viewAt, BEATS, type View } from '../../src/app/ice/camera';

const [w, h] = [1440, 813];
const at = { x: 1044, y: 406 };
const start = viewAt(0, 0.09, 'left', [0.4, -0.3]);
const climb = (k: number) => climbAt(k, start, w, h, at, 308);

/** What the shader does backwards: a point of space (inches) on the screen, px. */
function onScreen(v: View, p: readonly [number, number, number]): [number, number] {
  const [c, s] = [Math.cos(v.pitch), Math.sin(v.pitch)];
  const [x, y, z] = [p[0] - v.cam[0], p[1] - v.cam[1], p[2] - v.cam[2]];
  const [ly, lz] = [y * c - z * s, y * s + z * c];
  const vx = (x / -lz + (v.pan ?? v.cam[0] / v.cam[2])) / v.half;
  const vy = (ly / -lz - v.shift) / v.half;
  return [(vx * h + w) / 2, (h - vy * h) / 2];
}
/** A point through a CSS matrix3d. */
function through(m: string, [x, y]: readonly [number, number]): [number, number] {
  const q = m.slice(9, -1).split(',').map(Number);
  const one = q[3]! * x + q[7]! * y + q[15]!;
  return [(q[0]! * x + q[4]! * y + q[12]!) / one, (q[1]! * x + q[5]! * y + q[13]!) / one];
}

describe('the letters stand in space', () => {
  test('each point of their wall goes where the camera sees it', () => {
    for (const to of [viewAt(BEATS.rise[1] * 0.3, 0.09), viewAt(BEATS.rise[1] * 0.7, 0.09), climb(0.12), climb(0.2)]) {
      const m = faceMatrix(start, to, w, h)!;
      for (const [x, y] of [[-20, 0], [15, -4], [0, -12], [28, -20]] as const) {
        const a = through(m, onScreen(start, [x, y, start.cut]));
        const b = onScreen(to, [x, y, to.cut]);
        expect(a[0]).toBeCloseTo(b[0], 1);
        expect(a[1]).toBeCloseTo(b[1], 1);
      }
    }
  });

  test('from the same view they do not move', () => {
    expect(through(faceMatrix(start, start, w, h)!, [300, 200]).map(Math.round)).toEqual([300, 200]);
  });
});

describe('the flight to the globe', () => {
  test('it starts as the first screen', () => {
    const a = climb(0);
    expect(edgeAt(a)).toBeCloseTo(edgeAt(start), 6);
    for (const p of [[10, 0, -40], [-30, 0, -900]] as const) {
      const [x, y] = [onScreen(a, p), onScreen(start, p)];
      expect(Math.hypot(x[0] - y[0], x[1] - y[1])).toBeLessThan(0.01);
    }
  });

  test('it ends as the globe in its place, seen straight from above', () => {
    const b = climb(1);
    expect(b.pitch).toBeCloseTo(Math.PI / 2, 6);
    expect(b.radius).toBeCloseTo(308, 3);
    // The straight look is at the middle of the globe.
    expect(((b.pan! / b.half) * h + w) / 2).toBeCloseTo(at.x, 3);
    expect((h + (b.shift / b.half) * h) / 2).toBeCloseTo(at.y, 3);
  });

  test('it only goes up, and nothing jumps from one frame to the next', () => {
    const n = 110;
    let last = climb(0);
    for (let i = 1; i <= n; i++) {
      const c = climb(i / n);
      expect(c.height, String(i)).toBeGreaterThan(last.height);
      expect(Math.log(c.height + 40) - Math.log(last.height + 40)).toBeLessThan(0.5);
      expect(Math.abs(c.pitch - last.pitch)).toBeLessThan(0.13);
      if (c.height > EARTH_IN * 0.02) {
        expect(c.radius).toBeLessThan(last.radius);
        expect(last.radius / c.radius).toBeLessThan(1.35);
      }
      last = c;
    }
  });

  test('first it stands on the ice and looks over it, with the shore in the middle of the screen', () => {
    const c = climb(0.24);
    const shore = onScreen(c, [0, 0, -1e5])[1] / h;
    expect(shore).toBeGreaterThan(0.3);
    expect(shore).toBeLessThan(0.62);
    // The letters are under the lower edge then.
    expect(edgeAt(c)).toBeGreaterThan(1);
  });
});

describe('the way down from a map', () => {
  /** Where a place at an angle right of and over the middle (radians) is on the flight's screen. */
  const seen = (c: ReturnType<typeof climb>, right: number, up: number) => {
    const far = 1 + c.height / EARTH_IN;
    return seenAt(c, w, h, Math.sin(right), Math.sqrt(1 - Math.sin(right) ** 2 - Math.sin(up) ** 2) - far, -Math.sin(up));
  };

  test('the first picture is the map, at every scale', () => {
    for (const r of [400, 3000, 20_000, 250_000, 2_000_000]) {
      const k = climbFrom(r, start, w, h, at, 308);
      const c = offMap(climb(k), r, 1, w, h, at);
      for (const [x, y] of [[0, 0], [-900, 100], [300, -380]] as const) {
        if (Math.hypot(x, y) > r) continue;
        const p = seen(c, Math.asin(x / r), Math.asin(y / r));
        expect(Math.hypot(p.x - at.x - x, p.y - at.y + y)).toBeLessThan(4);
      }
    }
  });

  test('it only comes nearer', () => {
    const k0 = climbFrom(250_000, start, w, h, at, 308);
    let last = 0;
    for (let i = 0; i <= 20; i++) {
      const c = offMap(climb(k0 * (1 - i / 40)), 250_000, 1 - i / 20, w, h, at);
      expect(groundScale(c, h)).toBeGreaterThan(last);
      last = groundScale(c, h);
    }
  });
});
