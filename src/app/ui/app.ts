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
import { createVoyage } from './voyage';
import { WORDS } from './words';

export interface AppDeps extends StoryDeps {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
}

/** The controls of the home screen that open a lake. */
const OPENERS = ['.results button', '.recent button', '.hang-lake'] as const;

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
  const voyage = createVoyage(root, deps.lakeAt);
  /** The lookup of the lake screen: the globe on the way there outlines the lake as soon as it is found. */
  const lakeDeps: AppDeps = { ...deps, async lakeAt(p, signal, o) { const l = await deps.lakeAt(p, signal, o); if (l && !signal?.aborted) voyage.outline(l); return l; } };
  let cleanup: (() => void) | null = null;
  /** Where each found lake is, "Itasca, Minnesota", by its OSM id: the list of opened lakes shows it. */
  const places = new Map<string, string>();

  async function searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]> {
    const found = await deps.searchPlaces(q, signal);
    for (const p of found) if (p.osmId) places.set(p.osmId, p.label.split(', ').slice(1).join(', '));
    return found;
  }

  /** Where the person was on the home screen, and on which control, for the way back to it. */
  function keepPlace(): void {
    if (!screen.querySelector('.home')) return;
    const on = document.activeElement;
    const from = OPENERS.flatMap((q, i) => { const n = [...screen.querySelectorAll(q)].findIndex((e) => e === on); return n < 0 ? [] : [[i, n] as const]; })[0];
    history.replaceState({ ...(history.state as object | null), y: Math.round(scrollY), from }, '', location.href);
  }
  function takePlace(): void {
    const { y = 0, from } = (history.state ?? {}) as { y?: number; from?: readonly [number, number] };
    if (!y && !from) return;
    scrollTo({ top: y, behavior: 'instant' });
    const e = from ? screen.querySelectorAll<HTMLElement>(OPENERS[from[0]]!)[from[1]] : null;
    if (e) e.focus({ preventScroll: true });
    else if (y > innerHeight / 2) (document.activeElement as HTMLElement | null)?.blur();
  }

  function render(route: Route, exact = true, osmId?: string, name?: string): void {
    cleanup?.();
    how.close();
    screen.replaceChildren();
    window.scrollTo(0, 0);
    if (route.kind === 'home') {
      voyage.stop();
      // The home screen is not in its place until its pictures are there.
      cover();
      cleanup = renderHome(screen, {
        searchPlaces,
        onOpen: open,
        onSample: () => go({ kind: 'sample' }),
        onHow,
        credits: CREDITS,
        voyage,
      });
      if (loaded) {
        const mine = opening;
        takePlace();
        // What came under the loading screen can have changed the height of the page.
        void shown().then(() => { if (mine === opening) takePlace(); });
      }
      void uncover(!screen.querySelector('.results li'));
      return;
    }
    cleanup = renderLakeView(screen, {
      start: route.kind === 'sample' ? { kind: 'sample' } : { kind: 'load', at: route.at, exact, osmId, name },
      deps: lakeDeps,
      today: () => todayISO(),
      placeOf: (id) => places.get(id),
      // Entries this app pushed carry a state; a landing from a shared link does not.
      onBack: () => (history.state ? history.back() : go({ kind: 'home' })),
      onRoute: (r, shownOsmId) =>
        history.replaceState(stateAfterShow(history.state, shownOsmId), '', routeQuery(r) || location.pathname),
      onShown: (lake, picture) => voyage.land(lake, picture),
      onHow,
      credits: CREDITS,
    });
    // The keyboard goes on from the top of the new screen.
    const main = screen.querySelector<HTMLElement>('.lake');
    if (main && loaded) { main.tabIndex = -1; main.focus({ preventScroll: true }); }
    voyage.arrive(screen);
  }

  /** On the way to a lake: its entry is in the history, and its screen is not there yet. */
  let onWay = false;
  /** The first screen of this visit is there. */
  let loaded = false;
  /** Each screen that opens has a number: a lake that waits for its flight gives way to a later choice. */
  let opening = 0;

  function go(route: Route): void {
    opening++;
    onWay = false;
    keepPlace();
    history.pushState({ pushed: true }, '', routeQuery(route) || location.pathname);
    render(route);
  }

  async function open(at: LatLon, exact: boolean, osmId?: string, name?: string): Promise<void> {
    // A second click or Enter on the way changes nothing: the camera is on its way, and the page under it is still there.
    if (onWay) return;
    const mine = ++opening;
    const route: Route = { kind: 'lake', at };
    const st: NavState | { pushed: true } = exact && !osmId ? { pushed: true } : osmId ? { at, exact, osmId, name } : { at, exact };
    // The entry is there from the click on, so the back button on the way to the lake goes back to this page.
    keepPlace();
    history.pushState(st, '', exact && !osmId ? routeQuery(route) : location.pathname);
    onWay = true;
    await voyage.leave(at).catch((e: unknown) => console.warn(e));
    // Another lake, or the back button, came first.
    if (mine !== opening) return;
    onWay = false;
    render(route, exact, osmId, name);
  }

  function fromLocation(): void {
    opening++;
    onWay = false;
    voyage.stop();
    const { route, exact, osmId } = landingFor(parseRoute(location.search), history.state);
    render(route, exact, osmId, (history.state as NavState | null)?.name);
  }

  window.addEventListener('popstate', fromLocation);
  // A page that loads, or loads again, starts at its top. The way back from a lake goes to where the person was
  // (takePlace). The browser would do that too early, before the page has its height.
  history.scrollRestoration = 'manual';
  fromLocation();
  loaded = true;
  void uncover(false);
  countVisit();

  return () => {
    window.removeEventListener('popstate', fromLocation);
    cleanup?.();
    how.dispose();
    voyage.dispose();
    root.replaceChildren();
  };
}
