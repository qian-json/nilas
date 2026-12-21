import { describe, expect, test } from 'vitest';
import mendota from './fixtures/nominatim-reverse-mendota.json';
import land from './fixtures/nominatim-reverse-land.json';
import { lakeFromReverse, reverseUrl } from '../../src/core/lake/nominatim';

describe('Nominatim reverse lookup', () => {
  test('a point on Lake Mendota gives the lake with its outline', () => {
    const lake = lakeFromReverse(mendota, { lat: 43.105, lon: -89.42 });
    expect(lake?.name).toBe('Lake Mendota');
    expect(lake?.ring.length).toBeGreaterThan(20);
    // Lake Mendota is about 40 km².
    expect(lake?.areaKm2).toBeGreaterThan(35);
    expect(lake?.areaKm2).toBeLessThan(45);
    expect(lake?.depthClass).toBe('large');
  });

  test('a point outside the outline gives null', () => {
    expect(lakeFromReverse(mendota, { lat: 43.0747, lon: -89.3841 })).toBeNull();
  });

  test('a river is not a lake', () => {
    expect(lakeFromReverse(land, { lat: 43.0747, lon: -89.3841 })).toBeNull();
  });

  test('the request asks for natural features with outlines', () => {
    const u = new URL(reverseUrl({ lat: 43.105, lon: -89.42 }));
    expect(u.searchParams.get('layer')).toBe('natural');
    expect(u.searchParams.get('polygon_geojson')).toBe('1');
  });
});

import photonMille from './fixtures/photon-reverse-millelacs.json';
import lookupMille from './fixtures/nominatim-lookup-millelacs.json';
import { waterCandidates } from '../../src/core/lake/nominatim';

describe('big lakes via Photon candidates', () => {
  const MILLE = { lat: 46.24, lon: -93.65 };

  test('Mille Lacs is the water body whose box holds the point', () => {
    const c = waterCandidates(photonMille, MILLE);
    expect(c[0]).toMatchObject({ osmType: 'R', osmId: 1965404 });
  });

  test('its outline from the lookup holds the point', () => {
    const lake = lakeFromReverse(lookupMille[0], MILLE);
    expect(lake?.name).toBe('Mille Lacs Lake');
    // Mille Lacs is about 520 km².
    expect(lake?.areaKm2).toBeGreaterThan(450);
    expect(lake?.depthClass).toBe('large');
  });
});
