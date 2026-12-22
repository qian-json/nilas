// The map tiles in quiet colours: water stays blue, land and roads turn to a light grey.
import { describe, expect, test } from 'vitest';
import { LAND_COLOR, quietPixels } from '../../src/app/map/tone';

function quiet(r: number, g: number, b: number): [number, number, number] {
  const px = new Uint8ClampedArray([r, g, b, 255]);
  quietPixels(px);
  expect(px[3]).toBe(255);
  return [px[0], px[1], px[2]];
}
const spread = (c: readonly number[]) => Math.max(...c) - Math.min(...c);

describe('quietPixels', () => {
  test("OpenStreetMap's water keeps its blue", () => {
    const [r, g, b] = quiet(0xaa, 0xd3, 0xdf);
    expect(b).toBeGreaterThan(g);
    expect(b - r).toBeGreaterThan(38);
  });

  test('forest, motorway red and trunk road orange turn to a light grey', () => {
    for (const c of [[173, 209, 158], [232, 146, 162], [249, 178, 156]] as [number, number, number][]) {
      const out = quiet(...c);
      expect(spread(out), String(c)).toBeLessThan(10);
      expect(Math.min(...out)).toBeGreaterThan(170);
    }
  });

  test('a tile that has not come yet has the grey of land, so the gap never looks like a lake', () => {
    expect(LAND_COLOR).toBe(`rgb(${quiet(242, 239, 233).join(', ')})`);
    expect(spread(quiet(242, 239, 233))).toBeLessThan(6);
  });

  test('white stays white and black text stays dark enough to read', () => {
    expect(quiet(255, 255, 255)).toEqual([255, 255, 255]);
    expect(quiet(0, 0, 0)[0]).toBeLessThan(100);
  });
});
