import { describe, expect, test } from 'vitest';
import { landingFor, parseRoute, routeQuery, shareLink, stateAfterShow } from '../../src/app/ui/link';

test('round trip', () => {
  const q = routeQuery({ kind: 'lake', at: { lat: 43.10512345, lon: -89.42 } });
  expect(q).toBe('?lat=43.1051&lon=-89.4200');
  expect(parseRoute(q)).toEqual({ kind: 'lake', at: { lat: 43.1051, lon: -89.42 } });
});

test('bad or missing params go home', () => {
  for (const s of ['', '?lat=43', '?lat=abc&lon=1', '?lat=91&lon=0', '?lat=0&lon=181', '?lat=&lon=']) {
    expect(parseRoute(s)).toEqual({ kind: 'home' });
  }
});

test('sample route', () => {
  expect(parseRoute('?sample=1')).toEqual({ kind: 'sample' });
  expect(routeQuery({ kind: 'sample' })).toBe('?sample=1');
  expect(routeQuery({ kind: 'home' })).toBe('');
});

test('shareLink drops the old query and hash', () => {
  expect(shareLink('https://x.test/app/?lat=1&lon=2#top', { kind: 'lake', at: { lat: 3, lon: 4 } }))
    .toBe('https://x.test/app/?lat=3.0000&lon=4.0000');
});

describe('navigation state', () => {
  const hit = { lat: 43.1066, lon: -89.4198 };
  const osmId = 'osm:relation/1997948';
  const lakeUrl = parseRoute('?lat=43.1000&lon=-89.4000');

  test('a search hit with an OSM id reopens from the hit with its id, before and after the address bar names the lake', () => {
    const st = { at: hit, exact: false, osmId };
    expect(landingFor({ kind: 'home' }, st)).toEqual({ route: { kind: 'lake', at: hit }, exact: false, osmId });
    expect(landingFor(lakeUrl, st)).toEqual({ route: { kind: 'lake', at: hit }, exact: false, osmId });
    expect(landingFor({ kind: 'sample' }, st)).toEqual({ route: { kind: 'sample' }, exact: true });
  });

  test('without an OSM id nothing changes', () => {
    const st = { at: hit, exact: false };
    expect(landingFor({ kind: 'home' }, st)).toEqual({ route: { kind: 'lake', at: hit }, exact: false });
    expect(landingFor(lakeUrl, st)).toEqual({ route: lakeUrl, exact: true });
    expect(landingFor(lakeUrl, { pushed: true })).toEqual({ route: lakeUrl, exact: true });
    expect(landingFor(lakeUrl, null)).toEqual({ route: lakeUrl, exact: true });
    expect(landingFor({ kind: 'home' }, null)).toEqual({ route: { kind: 'home' }, exact: true });
  });

  test('the OSM id stays while the searched lake is shown and goes once a tap or the sample replaces it', () => {
    const st = { at: hit, exact: false, osmId };
    expect(stateAfterShow(st, osmId)).toBe(st);
    expect(stateAfterShow(st, undefined)).toEqual({ pushed: true });
    const plain = { at: hit, exact: false };
    expect(stateAfterShow(plain, undefined)).toBe(plain);
    expect(stateAfterShow(null, undefined)).toBeNull();
  });
});
