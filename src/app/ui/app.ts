import { NAME } from '../../brand';
import { growIce } from '../../core/ice/index';
import { lakeAt, searchPlaces } from '../../core/lake/index';
import type { LatLon } from '../../core/types';
import { fetchWeather, seasonStart } from '../../core/weather/index';
import type { Credits } from './credits';
import { h } from './dom';
import { trackFoot } from './foot';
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

/**
 * The data credits on the home screen and the lake screen. On the branch that has the copy
 * track's words this line reads `const CREDITS: Credits | null = WORDS.credits;`.
 */
const CREDITS: Credits | null = WORDS.credits;

/** Mounts the app into root. Returns a function that tears it down. */
export function startApp(root: HTMLElement, deps: AppDeps = DEFAULT_DEPS): () => void {
  document.title = NAME;
  const screen = h('div', { class: 'screen' });
  const foot = h('footer', { class: 'estimate' }, WORDS.estimate);
  // One sheet for the whole app: "How Nilas estimates the ice, and its limits". Every screen opens it.
  const how = createHowSheet(CREDITS);
  const onHow = (opener: HTMLElement) => how.open(opener);
  root.replaceChildren(screen, foot, how.el);
  // The layout keeps room for whichever bar is fixed at the bottom; see foot.ts.
  const feet = trackFoot(document.documentElement);
  feet.watch(foot);
  let cleanup: (() => void) | null = null;
  let unwatchBars: (() => void)[] = [];

  function render(route: Route, exact = true, osmId?: string): void {
    cleanup?.();
    for (const u of unwatchBars) u();
    unwatchBars = [];
    how.close();
    screen.replaceChildren();
    window.scrollTo(0, 0);
    if (route.kind === 'home') {
      cleanup = renderHome(screen, {
        searchPlaces: deps.searchPlaces,
        onOpen: (at, isExact, osmId) => open(at, isExact, osmId),
        onSample: () => go({ kind: 'sample' }),
        onHow,
        credits: CREDITS,
      });
      return;
    }
    cleanup = renderLakeView(screen, {
      start: route.kind === 'sample' ? { kind: 'sample' } : { kind: 'load', at: route.at, exact, osmId },
      deps,
      today: () => todayISO(),
      // Entries this app pushed carry a state; a landing from a shared link does not.
      onBack: () => (history.state ? history.back() : go({ kind: 'home' })),
      onRoute: (r, shownOsmId) =>
        history.replaceState(stateAfterShow(history.state, shownOsmId), '', routeQuery(r) || location.pathname),
      onHow,
      credits: CREDITS,
    });
    // A layout's own bottom bar (on phones, the lake screen's one-line notice) stands in for the footer.
    unwatchBars = [...screen.querySelectorAll(':scope > [data-foot]')].map((el) => feet.watch(el));
  }

  function go(route: Route): void {
    history.pushState({ pushed: true }, '', routeQuery(route) || location.pathname);
    render(route);
  }

  function open(at: LatLon, exact: boolean, osmId?: string): void {
    if (exact && !osmId) return go({ kind: 'lake', at });
    const st: NavState = osmId ? { at, exact, osmId } : { at, exact };
    history.pushState(st, '', location.pathname);
    render({ kind: 'lake', at }, exact, osmId);
  }

  function fromLocation(): void {
    const { route, exact, osmId } = landingFor(parseRoute(location.search), history.state);
    render(route, exact, osmId);
  }

  window.addEventListener('popstate', fromLocation);
  fromLocation();

  return () => {
    window.removeEventListener('popstate', fromLocation);
    cleanup?.();
    feet.dispose();
    how.dispose();
    root.replaceChildren();
  };
}
