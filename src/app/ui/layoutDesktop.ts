// Desktop-only behaviour. The desktop layout itself is in ../style/desktop.css.
import type { Layout } from './layout';

/** The view the home map opens on: the upper Midwest and the Great Lakes, where two of the example lakes are. */
const HOME_VIEW = { center: { lat: 46.4, lon: -91.4 }, zoom: 6 };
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
    const load = () => {
      if (asked || !wide.matches) return;
      asked = true;
      import('../map/index')
        .then(({ createMap }) => {
          if (disposed) return;
          const m = createMap(el, HOME_VIEW);
          m.onPick(onPick);
          map = m;
        })
        .catch((e: unknown) => console.warn(e));
    };
    load();
    wide.addEventListener?.('change', load);
    return () => {
      disposed = true;
      wide.removeEventListener?.('change', load);
      map?.dispose();
    };
  },
};
