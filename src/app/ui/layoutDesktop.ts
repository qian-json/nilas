// Desktop-only behaviour. The desktop layout itself is in ../style/desktop.css.
import type { LatLon } from '../../core/types';
import { homePins } from '../map/pins';
import { demoLakeFor } from './demo';
import { setText } from './dom';
import type { Layout } from './layout';
import { loadRecent } from './recent';

/** The view the home map opens on: the upper Midwest and the Great Lakes, where two of the example lakes are. */
const HOME_VIEW = { center: { lat: 46.4, lon: -91.4 }, zoom: 6 };
/** Closer in, around a lake the person looked up before. */
const OWN_ZOOM = 7;

/** Over the home map while it shows a large area, where a click zooms in (PICK_MIN_ZOOM in map/index.ts). */
export const ZOOM_HINT = 'Click the map to zoom in on your lake.';

/** Opens on the last lake the person looked up. An example lake says nothing about where they are. */
export function homeView(recent: readonly { at: LatLon }[]): { center: LatLon; zoom: number } {
  const own = recent.find((l) => !demoLakeFor(l.at));
  return own ? { center: own.at, zoom: OWN_ZOOM } : HOME_VIEW;
}

/** The width where the map shows; the same as BREAKPOINT_PX in layout.ts. */
const WIDE = '(min-width: 1024px)';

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
};
