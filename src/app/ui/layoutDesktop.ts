// Desktop-only behaviour. The desktop layout itself is in ../style/desktop.css.
import { searchPlaces } from '../../core/lake/index';
import type { LatLon } from '../../core/types';
import { homePins } from '../map/pins';
import { demoLakeFor } from './demo';
import { h, setText } from './dom';
import { createFinder, type Finder, type OpenPoint } from './finder';
import type { Layout } from './layout';
import type { NavState } from './link';
import { loadRecent } from './recent';

/** The view the home map opens on: the upper Midwest and the Great Lakes, where two of the example lakes are. */
const HOME_VIEW = { center: { lat: 46.4, lon: -91.4 }, zoom: 6 };
/** Closer in, around a lake the person looked up before. */
const OWN_ZOOM = 7;

/** Over the home map while it shows a large area, where a click zooms in (PICK_MIN_ZOOM in map/index.ts). */
export const ZOOM_HINT = 'Choose a place on the map to zoom in.';

/** Opens on the last lake the person looked up. An example lake says nothing about where they are. */
export function homeView(recent: readonly { at: LatLon }[]): { center: LatLon; zoom: number } {
  const own = recent.find((l) => !demoLakeFor(l.at));
  return own ? { center: own.at, zoom: OWN_ZOOM } : HOME_VIEW;
}

/** The width where the map shows; the same as BREAKPOINT_PX in layout.ts. */
const WIDE = '(min-width: 1024px)';

/** Opens a point from the lake screen the way the back and forward buttons do: app.ts reads it from the history. */
const openFromHistory: OpenPoint = (at, exact, osmId, name) => {
  const st: NavState = { at, exact, osmId, name };
  history.pushState(st, '', location.pathname);
  dispatchEvent(new PopStateEvent('popstate', { state: st }));
};

export const desktop: Layout = {
  name: 'desktop',
  home({ search, map: el, onPick }) {
    if (typeof matchMedia !== 'function') return;
    // With a mouse or trackpad, at any width, the search box takes focus at once, without scrolling.
    // On touch screens it does not, so the keyboard does not open until the person taps.
    if (matchMedia('(pointer: fine)').matches) search.focus({ preventScroll: true });

    // The map loads only when it shows, so phones do not download tiles they never see.
    const wide = matchMedia(WIDE);
    let map: { dispose(): void } | null = null;
    let asked = false;
    let disposed = false;
    let leave = () => {};
    const hint = el.parentElement?.querySelector<HTMLElement>('.map-hint') ?? null;
    const pickHint = hint?.textContent ?? '';
    const load = () => {
      if (asked || !wide.matches) return;
      asked = true;
      import('../map/index')
        .then(({ createMap }) => {
          if (disposed) return;
          const m = createMap(el, homeView(loadRecent()));
          m.onPick(onPick);
          if (hint) m.onReach((picks) => setText(hint, picks ? pickHint : ZOOM_HINT));
          leave = homePins.join(m);
          map = m;
        })
        .catch((e: unknown) => console.warn(e));
    };
    load();
    wide.addEventListener?.('change', load);
    return () => {
      disposed = true;
      wide.removeEventListener?.('change', load);
      leave();
      map?.dispose();
    };
  },
  // No lake at the point, or a download failed: the left column gets the search box, so the next step is
  // under the message and not only on the map. On phones the map itself comes right under the message.
  lake({ root }) {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return;
    const main = root.querySelector('.lake');
    const field = root.querySelector('.field');
    if (!main || !field) return;
    const wide = matchMedia(WIDE);
    let finder: Finder | null = null;
    let box: HTMLElement | null = null;
    const sync = () => {
      const on = wide.matches && main.getAttribute('data-view') === 'failed';
      if (on && !box) {
        finder = createFinder({ searchPlaces, onOpen: openFromHistory });
        const { form, status, results } = finder.search;
        box = h('section', { class: 'find' }, form, finder.locate, status, results);
        field.after(box);
      }
      if (box) box.hidden = !on;
    };
    const seen = new MutationObserver(sync);
    seen.observe(main, { attributes: true, attributeFilter: ['data-view'] });
    wide.addEventListener?.('change', sync);
    sync();
    return () => {
      seen.disconnect();
      wide.removeEventListener?.('change', sync);
      finder?.dispose();
    };
  },
};
