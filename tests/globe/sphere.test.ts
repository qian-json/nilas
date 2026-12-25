// The globe of the search (src/app/globe): the same scale as the flat map, a smooth way between two places,
// and every tile that shows.
import { describe, expect, test } from 'vitest';
import {
  angle, fitPlaces, fitRing, flight, frameOf, place, radiusFor, shift, tileGrid, tilesIn, toPlace, toScreen, unit, zoomAt, zoomFor, type Eye,
} from '../../src/app/globe/sphere';
import { toScreen as flat } from '../../src/app/map/geo';

const room = { x: 700, y: 0, w: 740, h: 900 };
const mid = { x: 1070, y: 450 };
const mendota = { lat: 43.1, lon: -89.42 };

describe('the sphere', () => {
  test('a place goes to the screen and back', () => {
    const f = frameOf(mendota);
    for (const p of [mendota, { lat: 60, lon: -120 }, { lat: 10, lon: -60 }]) {
      const s = toScreen(f, 350, mid, unit(p));
      const q = toPlace(f, 350, mid, s)!;
      expect(q.lat).toBeCloseTo(p.lat, 6);
      expect(q.lon).toBeCloseTo(p.lon, 6);
    }
    expect(toPlace(f, 350, mid, { x: mid.x + 351, y: mid.y })).toBeNull();
    expect(toScreen(f, 350, mid, unit({ lat: -43, lon: 90 })).z).toBeLessThan(0);
    expect(place(unit(mendota)).lon).toBeCloseTo(mendota.lon);
  });

  test('at a lake it is the flat map of the lake screen, to less than a pixel', () => {
    const [w, h] = [900, 900];
    for (const [at, zoom] of [[mendota, 12], [{ lat: 62.45, lon: -114.39 }, 13]] as const) {
      const f = frameOf(at);
      const r = radiusFor(zoom, at.lat);
      expect(zoomFor(r, at.lat)).toBeCloseTo(zoom);
      for (const d of [[0.05, 0.05], [-0.04, 0.06]] as const) {
        const p = { lat: at.lat + d[0], lon: at.lon + d[1] };
        const a = toScreen(f, r, { x: w / 2, y: h / 2 }, unit(p));
        const b = flat({ center: at, zoom, width: w, height: h }, p);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1);
      }
    }
  });
});

describe('the way between two places', () => {
  const globe: Eye = { lat: 47, lon: -95, r: 340 };
  const lake: Eye = { ...mendota, r: radiusFor(12, 43.1) };
  const far: Eye = { lat: 61, lon: 25, r: radiusFor(11, 61) };

  test('it starts and ends at the two eyes, without a jump', () => {
    for (const [a, b] of [[globe, lake], [lake, far], [lake, { ...lake, r: lake.r * 2 }], [lake, lake]] as const) {
      const f = flight(a, b, 1440, 340);
      for (const [k, e] of [[0, a], [1, b]] as [number, Eye][]) {
        expect(angle(f.at(k), e)).toBeLessThan(1e-6);
        expect(f.at(k).r / e.r).toBeCloseTo(1, 5);
      }
      for (const k of [1e-4, 1 - 1e-4]) {
        const e = k < 0.5 ? a : b;
        expect(Math.abs(Math.log2(f.at(k).r / e.r))).toBeLessThan(0.02);
        expect(angle(f.at(k), e) * e.r).toBeLessThan(12);
      }
    }
  });

  test('on the way to a far lake the eye goes up, but never over the whole globe', () => {
    const f = flight(lake, far, 1440, 340);
    const rs = Array.from({ length: 101 }, (_, i) => f.at(i / 100).r);
    expect(Math.min(...rs)).toBeGreaterThanOrEqual(340);
    expect(Math.min(...rs)).toBeLessThan(2000);
    expect(f.length).toBeGreaterThan(flight(globe, lake, 1440, 340).length);
  });

  test('two lakes near each other are a short way', () => {
    const near = { ...lake, lon: lake.lon + 0.1 };
    expect(flight(lake, near, 1440, 340).length).toBeLessThan(3);
  });
});

describe('what fits', () => {
  test('a ring fits the room around its centre', () => {
    const ring = [[0.05, 0], [0, 0.12], [-0.05, 0], [0, -0.12]].map(([a, b]) => ({ lat: 43.1 + a!, lon: -89.42 + b! }));
    const r = fitRing(mendota, ring, room, 24, 1e9);
    const at = ring.map((p) => toScreen(frameOf(mendota), r, mid, unit(p)));
    for (const p of at) {
      expect(p.x).toBeGreaterThanOrEqual(room.x + 23.9);
      expect(p.x).toBeLessThanOrEqual(room.x + room.w - 23.9);
      expect(p.y).toBeGreaterThanOrEqual(23.9);
    }
    expect(fitRing(mendota, ring, room, 24, 1000)).toBe(1000);
  });

  test('every place found shows, and places all over the earth show the whole globe', () => {
    const some = [mendota, { lat: 47.5, lon: -94.9 }, { lat: 45, lon: -78 }];
    const e = fitPlaces(some, room, 60, 340, 1e5);
    for (const p of some) {
      const s = toScreen(frameOf(e), e.r, mid, unit(p));
      expect(Math.hypot(s.x - mid.x, s.y - mid.y)).toBeLessThanOrEqual(room.w / 2 - 59);
    }
    expect(fitPlaces([mendota, { lat: -40, lon: 170 }], room, 60, 340, 1e5).r).toBeLessThan(400);
    expect(fitPlaces([mendota], room, 60, 340, 5000).r).toBe(5000);
  });
});

describe('the tiles', () => {
  test('every point of the screen has its tile', () => {
    const eye: Eye = { ...mendota, r: radiusFor(11.3, 43.1) };
    const all = new Set(tilesIn(eye, mid, 1440, 900, 11).map((t) => `${t.x}/${t.y}`));
    const fine = tilesIn(eye, mid, 1440, 900, 11, 25).map((t) => `${t.x}/${t.y}`);
    for (const t of fine) expect(all.has(t), t).toBe(true);
    expect(all.size).toBeLessThan(60);
  });

  test('neighbours share their edge, so there is no gap', () => {
    const a = tileGrid({ z: 6, x: 15, y: 23 }, 4).filter((c) => c.s === 1).map((c) => c.v);
    const b = tileGrid({ z: 6, x: 16, y: 23 }, 4).filter((c) => c.s === 0).map((c) => c.v);
    a.forEach((v, i) => v.forEach((x, k) => expect(x).toBeCloseTo(b[i]![k]!, 12)));
  });
});

describe('the hand on the map', () => {
  const near: Eye = { ...mendota, r: radiusFor(11, mendota.lat) };
  const at = (e: Eye, p: { lat: number; lon: number }) => toScreen(frameOf(e), e.r, mid, unit(p));

  test('the map goes with the hand', () => {
    const a = at(near, mendota);
    const b = at(shift(near, 120, -45), mendota);
    expect(b.x - a.x).toBeCloseTo(120, 0);
    expect(b.y - a.y).toBeCloseTo(-45, 0);
  });

  test('no drag turns the globe over a pole, and it goes round for ever', () => {
    let e: Eye = { lat: 47, lon: -95, r: 340 };
    for (let i = 0; i < 60; i++) e = shift(e, 90, 200);
    expect(e.lat).toBeLessThanOrEqual(78);
    expect(Math.abs(e.lon)).toBeLessThanOrEqual(180);
  });

  test('the place under the pointer stays there while it zooms', () => {
    const p = { x: mid.x - 260, y: mid.y + 190 };
    for (const [from, to] of [[near, near.r * 3], [near, near.r / 3], [{ lat: 47, lon: -95, r: 900 }, 1500]] as [Eye, number][]) {
      const place = toPlace(frameOf(from), from.r, mid, p)!;
      const s = at(zoomAt(from, to, mid, p), place);
      expect(Math.hypot(s.x - p.x, s.y - p.y)).toBeLessThan(1.5);
    }
  });
});
