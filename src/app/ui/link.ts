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

/**
 * What app.ts keeps in history.state for a point that is not in the address bar.
 * A point not known to be on a lake (a search hit, the user's location) stays out of the
 * address bar; once a lake is found the link names the lake's center, not the point.
 * A search hit's OSM id lives here too, beside the hit's own centre, so back and forward
 * ask for the same lake.
 */
export interface NavState {
  at: LatLon;
  exact: boolean;
  osmId?: string;
  /** The lake's name when a list already had it, so the screen can show it while the lake loads. */
  name?: string;
}

/** What to render for an address and a history state. */
export interface Landing { route: Route; exact: boolean; osmId?: string }

export function landingFor(route: Route, state: unknown): Landing {
  const st = state as Partial<NavState> | null | undefined;
  const at = st?.at;
  const exact = st?.exact ?? false;
  // A searched lake reopens from the search hit's centre with its OSM id, whatever the address bar shows.
  if (at && typeof st?.osmId === 'string' && route.kind !== 'sample') return { route: { kind: 'lake', at }, exact, osmId: st.osmId };
  if (route.kind === 'home' && at) return { route: { kind: 'lake', at }, exact };
  return { route, exact: true };
}

/**
 * The history state to keep once the lake screen shows a place. shownOsmId is the OSM id the
 * shown lake was loaded with. When a tap or the sample replaced the searched lake, the OSM id
 * is dropped and back and forward follow the address bar.
 */
export function stateAfterShow(state: unknown, shownOsmId: string | undefined): unknown {
  const st = state as Partial<NavState> | null | undefined;
  if (!st?.osmId || st.osmId === shownOsmId) return state;
  return { pushed: true };
}
