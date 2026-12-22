// The place search: the box, the status line under it, and the result list.
import type { LatLon } from '../../core/types';
import { h, setText } from './dom';
import { icon } from './icons';
import { searchMessage, searchState, type SearchOutcome } from './screenState';
import { WORDS } from './words';

export interface Place {
  label: string;
  center: LatLon;
  kind: string;
  /** OSM id of a lake from search results (Place.osmId in src/core/lake/search.ts). */
  osmId?: string;
}

/** The most results listed. */
export const MAX_RESULTS = 6;

export interface SearchOpts {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
  /** Opens a found place: its centre and, for a lake, its OSM id. */
  onPick(p: Place): void;
}

export interface Search {
  form: HTMLFormElement;
  input: HTMLInputElement;
  /** The status line; aria-live, so screen readers hear each state's sentence. */
  status: HTMLParagraphElement;
  results: HTMLUListElement;
  /** Shows the line for an outcome that does not come from the search itself, such as locating. */
  say(o: SearchOutcome): void;
  dispose(): void;
}

export function createSearch(opts: SearchOpts): Search {
  let ctl: AbortController | null = null;
  const input = h('input', {
    type: 'search', name: 'q', placeholder: WORDS.searchPlaceholder,
    'aria-label': WORDS.searchLabel, autocomplete: 'off', enterkeyhint: 'search',
  });
  const form = h('form', { class: 'search', role: 'search' }, input, h('button', { type: 'submit', class: 'go', 'aria-label': WORDS.searchGo, title: WORDS.searchGo }, icon('search')));
  const status = h('p', { class: 'status', 'aria-live': 'polite' });
  const results = h('ul', { class: 'results' });
  const say = (o: SearchOutcome) => setText(status, searchMessage(searchState(o)));

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    ctl?.abort();
    const mine = (ctl = new AbortController());
    results.replaceChildren();
    say({ kind: 'searching' });
    try {
      const found = await opts.searchPlaces(q, mine.signal);
      if (mine.signal.aborted) return;
      say({ kind: 'found', count: found.length });
      if (found.length === 1) return opts.onPick(found[0]);
      for (const p of found.slice(0, MAX_RESULTS)) {
        const b = h('button', { type: 'button' }, p.label);
        b.addEventListener('click', () => opts.onPick(p));
        results.append(h('li', null, b));
      }
    } catch (e) {
      if (mine.signal.aborted) return;
      say({ kind: 'search-error', error: e });
      console.warn(e);
    }
  });

  return { form, input, status, results, say, dispose: () => ctl?.abort() };
}
