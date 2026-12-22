import { describe, expect, test } from 'vitest';
import {
  MAX_LAT, MAX_ZOOM, MIN_ZOOM, type View,
  centerPlacing, clampView, fitPoints, isTap, panBy, project, ringToScreen, tileUrl, tileZoom,
  toLatLon, toScreen, unproject, visibleTiles, wheelZoomDelta, worldSize, wrapLon, zoomAround,
} from '../../src/app/map/geo';

const mendota = { lat: 43.1097, lon: -89.4176 };
const view = (over: Partial<View> = {}): View => ({ center: mendota, zoom: 12, width: 800, height: 600, ...over });

describe('projection', () => {
  test('known points at zoom 0', () => {
    expect(project({ lat: 0, lon: 0 }, 0)).toEqual({ x: 128, y: 128 });
    expect(project({ lat: 0, lon: -180 }, 0).x).toBe(0);
    expect(project({ lat: MAX_LAT, lon: 180 }, 0).x).toBe(256);
    expect(project({ lat: MAX_LAT, lon: 0 }, 0).y).toBeCloseTo(0, 6);
    expect(project({ lat: -MAX_LAT, lon: 0 }, 0).y).toBeCloseTo(256, 6);
  });

  test('matches the OSM tile for Lake Mendota at zoom 12', () => {
    const p = project(mendota, 12);
    expect(Math.floor(p.x / 256)).toBe(1030);
    expect(Math.floor(p.y / 256)).toBe(1503);
  });

  test('round trips', () => {
    for (const p of [mendota, { lat: 64.8, lon: 147.7 }, { lat: -33.9, lon: 18.4 }, { lat: 0, lon: 0 }]) {
      for (const z of [0, 3.5, 12, 19]) {
        const q = unproject(project(p, z), z);
        expect(q.lat).toBeCloseTo(p.lat, 9);
        expect(q.lon).toBeCloseTo(p.lon, 9);
      }
    }
  });

  test('clamps the poles', () => {
    expect(project({ lat: 90, lon: 0 }, 2).y).toBeCloseTo(0, 6);
  });

  test('world size doubles per zoom', () => {
    expect(worldSize(0)).toBe(256);
    expect(worldSize(3)).toBe(2048);
  });

  test('wrapLon', () => {
    expect(wrapLon(190)).toBeCloseTo(-170);
    expect(wrapLon(-190)).toBeCloseTo(170);
    expect(wrapLon(180)).toBe(180);
    expect(wrapLon(-180)).toBe(-180);
    expect(wrapLon(540)).toBe(180);
    expect(wrapLon(45)).toBe(45);
  });
});

describe('screen mapping', () => {
  test('the center lands in the middle and back', () => {
    const v = view();
    const s = toScreen(v, mendota);
    expect(s.x).toBeCloseTo(400, 6);
    expect(s.y).toBeCloseTo(300, 6);
    const p = toLatLon(v, { x: 123, y: 456 });
    const back = toScreen(v, p);
    expect(back.x).toBeCloseTo(123, 6);
    expect(back.y).toBeCloseTo(456, 6);
  });

  test('north is up and east is right', () => {
    const v = view();
    expect(toScreen(v, { lat: 43.2, lon: -89.4176 }).y).toBeLessThan(300);
    expect(toScreen(v, { lat: 43.1097, lon: -89.3 }).x).toBeGreaterThan(400);
  });

  test('picks the nearest copy across the antimeridian', () => {
    const v = view({ center: { lat: 0, lon: 179.9 }, zoom: 10 });
    const s = toScreen(v, { lat: 0, lon: -179.9 });
    expect(s.x).toBeGreaterThan(400);
    expect(s.x).toBeLessThan(800);
  });
});

describe('view changes', () => {
  test('zoomAround keeps the anchor still', () => {
    const v = view();
    const anchor = { x: 100, y: 500 };
    const before = toLatLon(v, anchor);
    const z = zoomAround(v, anchor, 14.3);
    expect(z.zoom).toBe(14.3);
    const after = toLatLon(z, anchor);
    expect(after.lat).toBeCloseTo(before.lat, 9);
    expect(after.lon).toBeCloseTo(before.lon, 9);
  });

  test('zoomAround clamps the zoom', () => {
    expect(zoomAround(view(), { x: 400, y: 300 }, 40).zoom).toBe(MAX_ZOOM);
    expect(zoomAround(view(), { x: 400, y: 300 }, -5).zoom).toBe(MIN_ZOOM);
  });

  test('centerPlacing puts a point under a screen spot', () => {
    const v = view();
    const p = { lat: 43.08, lon: -89.38 };
    const c = centerPlacing(v, p, { x: 650, y: 120 }, 13);
    const s = toScreen({ ...v, center: c, zoom: 13 }, p);
    expect(s.x).toBeCloseTo(650, 6);
    expect(s.y).toBeCloseTo(120, 6);
  });

  test('panBy moves the map with the finger', () => {
    const v = view();
    const moved = panBy(v, 50, -20);
    const s = toScreen(moved, mendota);
    expect(s.x).toBeCloseTo(450, 6);
    expect(s.y).toBeCloseTo(280, 6);
  });

  test('clampView keeps the poles off screen', () => {
    const v = clampView(view({ center: { lat: 85, lon: 0 }, zoom: 3 }));
    expect(toScreen(v, { lat: MAX_LAT, lon: 0 }).y).toBeCloseTo(0, 6);
    const small = clampView(view({ center: { lat: 60, lon: 0 }, zoom: 1 }));
    expect(small.center.lat).toBeCloseTo(0, 9);
  });

  test('clampView wraps longitude', () => {
    expect(clampView(view({ center: { lat: 10, lon: 370 } })).center.lon).toBeCloseTo(10, 9);
  });
});

describe('tiles', () => {
  test('tile zoom rounds and clamps', () => {
    expect(tileZoom(12.4)).toBe(12);
    expect(tileZoom(12.6)).toBe(13);
    expect(tileZoom(25)).toBe(MAX_ZOOM);
  });

  test('covers the whole view without gaps', () => {
    for (const v of [view(), view({ zoom: 12.4 }), view({ zoom: 12.6, width: 1013, height: 377 })]) {
      const tiles = visibleTiles(v);
      expect(tiles.length).toBeGreaterThan(0);
      expect(Math.min(...tiles.map((t) => t.sx))).toBeLessThanOrEqual(0);
      expect(Math.min(...tiles.map((t) => t.sy))).toBeLessThanOrEqual(0);
      expect(Math.max(...tiles.map((t) => t.sx + t.size))).toBeGreaterThanOrEqual(v.width);
      expect(Math.max(...tiles.map((t) => t.sy + t.size))).toBeGreaterThanOrEqual(v.height);
      // Neighbours share edges exactly, so no hairline seams.
      const byPos = new Map(tiles.map((t) => [`${t.sx},${t.sy}`, t]));
      for (const t of tiles) {
        const right = [...byPos.values()].find((u) => u.sy === t.sy && u.sx > t.sx && u.sx - t.sx < t.size + 2);
        if (right) expect(right.sx).toBe(t.sx + t.size);
      }
    }
  });

  test('no tile lies fully off screen', () => {
    const v = view({ zoom: 11.7 });
    for (const t of visibleTiles(v)) {
      expect(t.sx + t.size).toBeGreaterThan(0);
      expect(t.sy + t.size).toBeGreaterThan(0);
      expect(t.sx).toBeLessThan(v.width);
      expect(t.sy).toBeLessThan(v.height);
    }
  });

  test('a 800x600 view at a whole zoom needs a small handful', () => {
    const n = visibleTiles(view()).length;
    expect(n).toBeGreaterThanOrEqual(12);
    expect(n).toBeLessThanOrEqual(20);
  });

  test('the center tile comes first', () => {
    const [first] = visibleTiles(view());
    expect(first).toMatchObject({ z: 12, x: 1030, y: 1503 });
  });

  test('the tiles some levels out cover the same view with far fewer tiles', () => {
    const v = view();
    const out = visibleTiles(v, 3);
    expect(out.length).toBeLessThanOrEqual(4);
    expect(out[0].z).toBe(tileZoom(v.zoom) - 3);
    expect(Math.min(...out.map((t) => t.sx))).toBeLessThanOrEqual(0);
    expect(Math.min(...out.map((t) => t.sy))).toBeLessThanOrEqual(0);
    expect(Math.max(...out.map((t) => t.sx + t.size))).toBeGreaterThanOrEqual(v.width);
    expect(Math.max(...out.map((t) => t.sy + t.size))).toBeGreaterThanOrEqual(v.height);
    expect(visibleTiles(view({ zoom: 1 }), 3)[0].z).toBe(0);
  });

  test('wraps x and never leaves the world vertically', () => {
    const v = view({ center: { lat: 0, lon: 179.99 }, zoom: 3 });
    const tiles = visibleTiles(v);
    for (const t of tiles) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThan(8);
      expect(t.y).toBeGreaterThanOrEqual(0);
      expect(t.y).toBeLessThan(8);
    }
    expect(tiles.some((t) => t.x === 0)).toBe(true);
    expect(tiles.some((t) => t.x === 7)).toBe(true);
  });

  test('url', () => {
    expect(tileUrl(12, 1030, 1500)).toBe('https://tile.openstreetmap.org/12/1030/1500.png');
  });
});

describe('rings', () => {
  test('projects each vertex', () => {
    const v = view();
    const ring = [mendota, { lat: 43.12, lon: -89.40 }, { lat: 43.10, lon: -89.39 }];
    const pts = ringToScreen(v, ring);
    expect(pts).toHaveLength(3);
    pts.forEach((p, i) => {
      const s = toScreen(v, ring[i]);
      expect(p.x).toBeCloseTo(s.x, 6);
      expect(p.y).toBeCloseTo(s.y, 6);
    });
  });

  test('does not jump across the antimeridian', () => {
    const v = view({ center: { lat: 0, lon: 180 }, zoom: 8 });
    const pts = ringToScreen(v, [{ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }, { lat: 0.1, lon: -179.9 }]);
    expect(Math.abs(pts[1].x - pts[0].x)).toBeLessThan(100);
    expect(pts[1].x).toBeGreaterThan(pts[0].x);
  });

  test('empty ring', () => {
    expect(ringToScreen(view(), [])).toEqual([]);
  });
});

describe('input', () => {
  test('tap versus drag', () => {
    expect(isTap(0, 120, false, false)).toBe(true);
    expect(isTap(4, 120, false, false)).toBe(true);
    expect(isTap(8, 120, false, false)).toBe(false);
    expect(isTap(8, 120, true, false)).toBe(true);
    expect(isTap(0, 900, false, false)).toBe(false);
    expect(isTap(0, 100, true, true)).toBe(false);
  });

  test('wheel zoom', () => {
    expect(wheelZoomDelta(-100, 0, false)).toBeCloseTo(0.2);
    expect(wheelZoomDelta(100, 0, false)).toBeCloseTo(-0.2);
    expect(wheelZoomDelta(3, 1, false)).toBeCloseTo(-0.096);
    expect(wheelZoomDelta(-10, 0, true)).toBeCloseTo(0.1);
    expect(wheelZoomDelta(-100000, 0, false)).toBe(1);
  });
});

describe('fitPoints', () => {
  const view: View = { center: { lat: 0, lon: 0 }, zoom: 3, width: 600, height: 800 };
  const inside = (v: View, p: { lat: number; lon: number }, pad: number) => {
    const s = toScreen(v, p);
    expect(s.x).toBeGreaterThanOrEqual(pad - 1);
    expect(s.x).toBeLessThanOrEqual(v.width - pad + 1);
    expect(s.y).toBeGreaterThanOrEqual(pad - 1);
    expect(s.y).toBeLessThanOrEqual(v.height - pad + 1);
  };

  test('every point is on the map with the room asked for', () => {
    const pts = [{ lat: 43.1, lon: -89.4 }, { lat: 62.5, lon: -114.4 }, { lat: 47.5, lon: -94.9 }];
    const v = fitPoints(view, pts, 100, 9);
    for (const p of pts) inside(v, p, 100);
    expect(v.zoom).toBeGreaterThan(3);
  });

  test('one point is centred at the closest zoom allowed', () => {
    const v = fitPoints(view, [{ lat: 60, lon: 25 }], 100, 9);
    expect(v.zoom).toBe(9);
    expect(v.center.lat).toBeCloseTo(60, 6);
    expect(v.center.lon).toBeCloseTo(25, 6);
  });

  test('two points on both sides of the antimeridian stay close together', () => {
    const v = fitPoints(view, [{ lat: 60, lon: 179 }, { lat: 60, lon: -179 }], 100, 12);
    expect(Math.abs(v.center.lon)).toBeCloseTo(180, 6);
    expect(v.zoom).toBeGreaterThan(6);
  });

  test('no points: the view stays', () => {
    expect(fitPoints(view, [], 100, 9)).toBe(view);
  });
});
