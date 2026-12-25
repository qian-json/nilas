import { NAME } from '../../brand';
import { growIce } from '../../core/ice/index';
import { lakeAt, searchPlaces } from '../../core/lake/index';
import type { LatLon } from '../../core/types';
import { fetchWeather, seasonStart } from '../../core/weather/index';
import { countVisit } from '../count';
import { cover, shown, uncover } from './cover';
import type { Credits } from './credits';
import { h } from './dom';
import type { StoryDeps } from './flow';
import { createHowSheet } from './howSheet';
import { todayISO } from './format';
import { renderHome, type Place } from './home';
import { renderLakeView } from './lakeView';
import { landingFor, parseRoute, routeQuery, stateAfterShow, type NavState, type Route } from './link';
import { WORDS } from './words';

export interface AppDeps extends StoryDeps {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
}

const DEFAULT_DEPS: AppDeps = { lakeAt, seasonStart, fetchWeather, growIce, searchPlaces };

/** The data credits on the home screen, the lake screen and in the sheet. */
const CREDITS: Credits | null = WORDS.credits;

/** Mounts the app into root. Returns a function that tears it down. */
export function startApp(root: HTMLElement, deps: AppDeps = DEFAULT_DEPS): () => void {
  document.title = NAME;
  const screen = h('div', { class: 'screen' });
  // One sheet for the whole app: "How Nilas estimates the ice, and its limits". Every screen opens it.
  const how = createHowSheet(CREDITS);
  const onHow = (opener: HTMLElement) => how.open(opener);
  root.replaceChildren(screen, how.el);
  let cleanup: (() => void) | null = null;
  /** Where each found lake is, "Itasca, Minnesota", by its OSM id: the list of opened lakes shows it. */
  const places = new Map<string, string>();

  async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
    const found = await deps.searchPlaces(q, signal);
    for (const p of found) if (p.osmId) places.set(p.osmId, p.label.split(', ').slice(1).join(', '));
    return found;
  }

  function render(route: Route, exact = true, osmId?: string, name?: string): void {
    cleanup?.();
    how.close();
    screen.replaceChildren();
    window.scrollTo(0, 0);
    if (route.kind === 'home') {
      // The home screen is not in its place until its pictures are there.
      cover();
      cleanup = renderHome(screen, {
        searchPlaces,
        onOpen: open,
        onSample: () => go({ kind: 'sample' }),
        onHow,
        credits: CREDITS,
      });
      void uncover(true);
      return;
    }
    cleanup = renderLakeView(screen, {
      start: route.kind === 'sample' ? { kind: 'sample' } : { kind: 'load', at: route.at, exact, osmId, name },
      deps,
      today: () => todayISO(),
      placeOf: (id) => places.get(id),
      // Entries this app pushed carry a state; a landing from a shared link does not.
      onBack: () => (history.state ? history.back() : go({ kind: 'home' })),
      onRoute: (r, shownOsmId) =>
        history.replaceState(stateAfterShow(history.state, shownOsmId), '', routeQuery(r) || location.pathname),
      onHow,
      credits: CREDITS,
    });
  }

  function go(route: Route): void {
    history.pushState({ pushed: true }, '', routeQuery(route) || location.pathname);
    render(route);
  }

  function open(at: LatLon, exact: boolean, osmId?: string, name?: string): void {
    const route: Route = { kind: 'lake', at };
    if (exact && !osmId) {
      history.pushState({ pushed: true }, '', routeQuery(route));
    } else {
      const st: NavState = osmId ? { at, exact, osmId, name } : { at, exact };
      history.pushState(st, '', location.pathname);
    }
    render(route, exact, osmId, name);
  }

  function fromLocation(): void {
    const { route, exact, osmId } = landingFor(parseRoute(location.search), history.state);
    render(route, exact, osmId, (history.state as NavState | null)?.name);
  }

  window.addEventListener('popstate', fromLocation);
  // A page that loads, or loads again, starts at its top. The way back from a lake still goes to where
  // the person was, so the browser keeps the places again once the page is there.
  history.scrollRestoration = 'manual';
  fromLocation();
  void shown().then(() => { history.scrollRestoration = 'auto'; });
  void uncover(false);
  countVisit();

  return () => {
    window.removeEventListener('popstate', fromLocation);
    cleanup?.();
    how.dispose();
    root.replaceChildren();
  };
}
