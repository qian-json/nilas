import { expect, test } from 'vitest';
import { parseRoute, routeQuery, shareLink } from '../../src/app/ui/link';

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
