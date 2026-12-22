// Finding a lake: the search box, "Use my location", the message and the results. The home screen starts
// with it, and on wide screens it comes back under the message when a lookup found no lake.
import type { LatLon } from '../../core/types';
import { h } from './dom';
import { icon } from './icons';
import { createSearch, type Place, type Search } from './search';
import { WORDS } from './words';

/** Opens a point; see HomeOpts.onOpen in home.ts. */
export type OpenPoint = (at: LatLon, exact: boolean, osmId?: string, name?: string) => void;

export interface FinderOpts {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
  onOpen: OpenPoint;
  /** Runs when the list of results changes; an empty list when the box is cleared. */
  onFound?(found: readonly Place[]): void;
}

export interface Finder {
  search: Search;
  locate: HTMLButtonElement;
  /** Opens a result. */
  pick(p: Place): void;
  /** The results in the list now. */
  found(): readonly Place[];
  dispose(): void;
}

/** The places of the last search, for the way back from a lake: the list keeps them too (search.ts). */
let lastFound: readonly Place[] = [];

export function createFinder(opts: FinderOpts): Finder {
  let disposed = false;
  const pick = (p: Place) => opts.onOpen(p.center, false, p.osmId, p.osmId ? p.label.split(',')[0] : undefined);
  const search = createSearch({
    async searchPlaces(q, signal) {
      const found = await opts.searchPlaces(q, signal);
      if (!disposed && !signal?.aborted) {
        lastFound = found;
        opts.onFound?.(found);
      }
      return found;
    },
    onPick: pick,
  });
  search.form.addEventListener('reset', () => {
    lastFound = [];
    opts.onFound?.(lastFound);
  });

  const locate = h('button', { type: 'button', class: 'locate' }, icon('locate'), h('span', null, WORDS.locate));
  locate.addEventListener('click', () => {
    if (!('geolocation' in navigator)) return search.say({ kind: 'no-location' });
    search.say({ kind: 'locating' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!disposed) opts.onOpen({ lat: pos.coords.latitude, lon: pos.coords.longitude }, false);
      },
      () => search.say({ kind: 'no-location' }),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 },
    );
  });

  return {
    search,
    locate,
    pick,
    found: () => lastFound,
    dispose() {
      disposed = true;
      search.dispose();
    },
  };
}
