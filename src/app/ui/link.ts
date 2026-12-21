// Share links: ?lat=..&lon=.. for a place, ?sample=1 for the offline sample.
import type { LatLon } from '../../core/types';

export type Route = { kind: 'home' } | { kind: 'lake'; at: LatLon } | { kind: 'sample' };

function num(s: string | null): number | null {
  if (s === null || s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseRoute(search: string): Route {
  const q = new URLSearchParams(search);
  if (q.has('sample')) return { kind: 'sample' };
  const lat = num(q.get('lat'));
  const lon = num(q.get('lon'));
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { kind: 'home' };
  return { kind: 'lake', at: { lat, lon } };
}

/** Query string for a route, "" for home. Four decimals is about 10 m. */
export function routeQuery(r: Route): string {
  if (r.kind === 'sample') return '?sample=1';
  if (r.kind === 'lake') return `?lat=${r.at.lat.toFixed(4)}&lon=${r.at.lon.toFixed(4)}`;
  return '';
}

/** Full link from a page address, dropping any old query or hash. */
export function shareLink(href: string, r: Route): string {
  const base = href.split(/[?#]/)[0];
  return base + routeQuery(r);
}
