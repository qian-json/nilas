import { describe, expect, test } from 'vitest';
import { assembleRings, boxAreaKm2, pointInRing, ringAreaKm2, ringCentroid, thinRing } from '../../src/core/lake/geo';
import { depthClassFor } from '../../src/core/lake';

const square = [
  { lat: 0, lon: 0 },
  { lat: 0, lon: 1 },
  { lat: 1, lon: 1 },
  { lat: 1, lon: 0 },
];

describe('geo', () => {
  test('one degree square at the equator is about 12,364 km²', () => {
    expect(ringAreaKm2(square)).toBeCloseTo(12364, -1);
    expect(ringAreaKm2([...square, square[0]])).toBeCloseTo(ringAreaKm2(square), 6);
    expect(ringAreaKm2([...square].reverse())).toBeCloseTo(ringAreaKm2(square), 6);
    expect(boxAreaKm2(0, 0, 1, 1)).toBeCloseTo(ringAreaKm2(square), 0);
  });

  test('area shrinks with latitude', () => {
    const north = square.map((p) => ({ lat: p.lat + 60, lon: p.lon }));
    expect(ringAreaKm2(north)).toBeLessThan(ringAreaKm2(square) * 0.55);
  });

  test('point in ring', () => {
    expect(pointInRing({ lat: 0.5, lon: 0.5 }, square)).toBe(true);
    expect(pointInRing({ lat: 1.5, lon: 0.5 }, square)).toBe(false);
    expect(pointInRing({ lat: 0.5, lon: -0.1 }, square)).toBe(false);
  });

  test('centroid of a square is its middle', () => {
    const c = ringCentroid(square);
    expect(c.lat).toBeCloseTo(0.5, 3);
    expect(c.lon).toBeCloseTo(0.5, 3);
  });

  test('assembles pieces in any direction into one closed ring', () => {
    const a = { lat: 0, lon: 0 }, b = { lat: 0, lon: 1 }, c = { lat: 1, lon: 1 }, d = { lat: 1, lon: 0 };
    const rings = assembleRings([[a, b], [c, b], [c, d], [a, d]]);
    expect(rings).toHaveLength(1);
    expect(rings[0][0]).toEqual(rings[0][rings[0].length - 1]);
    expect(ringAreaKm2(rings[0])).toBeCloseTo(ringAreaKm2(square), 3);
  });

  test('keeps separate rings apart', () => {
    const s2 = square.map((p) => ({ lat: p.lat + 5, lon: p.lon }));
    const rings = assembleRings([[...square, square[0]], [...s2, s2[0]]]);
    expect(rings).toHaveLength(2);
  });

  test('thinning caps the point count', () => {
    const ring = Array.from({ length: 5000 }, (_, i) => ({ lat: Math.sin(i), lon: Math.cos(i) }));
    expect(thinRing(ring, 100)).toHaveLength(100);
    expect(thinRing(square, 100)).toBe(square);
  });
});

describe('depthClassFor', () => {
  test('bands by area', () => {
    expect(depthClassFor(0)).toBe('pond');
    expect(depthClassFor(0.05)).toBe('pond');
    expect(depthClassFor(0.1)).toBe('small');
    expect(depthClassFor(9.99)).toBe('small');
    expect(depthClassFor(10)).toBe('large');
    expect(depthClassFor(39.6)).toBe('large');
    expect(depthClassFor(Number.NaN)).toBe('pond');
  });
});
