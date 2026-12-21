import { NAME } from '../../brand';
import { growIce } from '../../core/ice/index';
import { lakeAt, searchPlaces } from '../../core/lake/index';
import type { LatLon } from '../../core/types';
import { fetchWeather, seasonStart } from '../../core/weather/index';
import { h } from './dom';
import type { StoryDeps } from './flow';
import { todayISO } from './format';
import { renderHome, type Place } from './home';
import { renderLakeView } from './lakeView';
import { parseRoute, routeQuery, type Route } from './link';
import { WORDS } from './words';

export interface AppDeps extends StoryDeps {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
}

const DEFAULT_DEPS: AppDeps = { lakeAt, seasonStart, fetchWeather, growIce, searchPlaces };

// A point not known to be on a lake (a search hit, the user's location) stays out of the
// address bar; once a lake is found the link names the lake's center, not the point.
interface NavState { at: LatLon; exact: boolean }

/** Mounts the app into root. Returns a function that tears it down. */
export function startApp(root: HTMLElement, deps: AppDeps = DEFAULT_DEPS): () => void {
  document.title = NAME;
  const screen = h('div', { class: 'screen' });
  const foot = h('footer', { class: 'estimate' }, WORDS.estimate);
  root.replaceChildren(screen, foot);
  let cleanup: (() => void) | null = null;

  function render(route: Route, exact = true): void {
    cleanup?.();
    screen.replaceChildren();
    window.scrollTo(0, 0);
    if (route.kind === 'home') {
      cleanup = renderHome(screen, {
        searchPlaces: deps.searchPlaces,
        onOpen: (at, isExact) => open(at, isExact),
        onSample: () => go({ kind: 'sample' }),
      });
      return;
    }
    cleanup = renderLakeView(screen, {
      start: route.kind === 'sample' ? { kind: 'sample' } : { kind: 'load', at: route.at, exact },
      deps,
      today: () => todayISO(),
      // Entries this app pushed carry a state; a landing from a shared link does not.
      onBack: () => (history.state ? history.back() : go({ kind: 'home' })),
      onRoute: (r) => history.replaceState(history.state, '', routeQuery(r) || location.pathname),
    });
  }

  function go(route: Route): void {
    history.pushState({ pushed: true }, '', routeQuery(route) || location.pathname);
    render(route);
  }

  function open(at: LatLon, exact: boolean): void {
    if (exact) return go({ kind: 'lake', at });
    const st: NavState = { at, exact };
    history.pushState(st, '', location.pathname);
    render({ kind: 'lake', at }, false);
  }

  function fromLocation(): void {
    const st = history.state as Partial<NavState> | null;
    const route = parseRoute(location.search);
    if (route.kind === 'home' && st?.at) render({ kind: 'lake', at: st.at }, st.exact ?? false);
    else render(route);
  }

  window.addEventListener('popstate', fromLocation);
  fromLocation();

  return () => {
    window.removeEventListener('popstate', fromLocation);
    cleanup?.();
    root.replaceChildren();
  };
}
