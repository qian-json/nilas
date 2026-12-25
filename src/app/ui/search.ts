// The place search: the box with its clear and search buttons, the status line, and the result list.
import type { LatLon } from '../../core/types';
import { h, setText } from './dom';
import { icon } from './icons';
import { searchMessage, searchState, type SearchOutcome } from './screenState';
import { HOME_WORDS, RESULT_WORDS, WORDS } from './words';

export interface Place {
  label: string;
  center: LatLon;
  kind: string;
  /** OSM id of a lake from search results (Place.osmId in src/core/lake/search.ts). */
  osmId?: string;
  /** Rough area, water only. */
  approxAreaKm2?: number;
}

/** The most results listed. */
export const MAX_RESULTS = 6;

export interface SearchOpts {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
  /** Opens a found place: its centre and, for a lake, its OSM id. */
  onPick(p: Place): void;
}

export interface Search {
  /** Submitting it searches. Resetting it (the clear button, or form.reset()) empties the box and the results. */
  form: HTMLFormElement;
  input: HTMLInputElement;
  /** The status line; aria-live, so screen readers hear each state's sentence. */
  status: HTMLParagraphElement;
  results: HTMLUListElement;
  /** Shows the line for an outcome that does not come from the search itself, such as locating. */
  say(o: SearchOutcome): void;
  dispose(): void;
}

const LAKE_KINDS: readonly string[] = ['lake', 'pond', 'reservoir', 'lagoon', 'oxbow', 'water'];
const TOWN_KINDS: readonly string[] = ['town', 'village', 'hamlet'];

/** A result on two lines: its name, then what it is and where. Lakes and towns often share a name. */
export function resultLines(p: Pick<Place, 'label' | 'kind'>): { name: string; where: string } {
  const [name, ...rest] = p.label.split(', ');
  const where = rest.join(', ');
  if (LAKE_KINDS.includes(p.kind)) return { name, where: RESULT_WORDS.lake(where) };
  if (p.kind === 'city') return { name, where: RESULT_WORDS.city(where) };
  if (TOWN_KINDS.includes(p.kind)) return { name, where: RESULT_WORDS.town(where) };
  return { name, where };
}

/**
 * The last list with more than one result. Many lakes share a name, so a person who opened the wrong
 * one and goes back finds the list as it was. Clearing the box forgets it.
 */
let kept: { q: string; found: Place[] } | null = null;

export function createSearch(opts: SearchOpts): Search {
  let ctl: AbortController | null = null;
  const input = h('input', {
    type: 'search', name: 'q', placeholder: WORDS.searchPlaceholder,
    'aria-label': WORDS.searchLabel, autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'search',
  });
  const clear = h('button', { type: 'reset', class: 'clear', 'aria-label': HOME_WORDS.clearSearch, title: HOME_WORDS.clearSearch }, icon('close'));
  const go = h('button', { type: 'submit', class: 'go', 'aria-label': WORDS.searchGo, title: WORDS.searchGo }, icon('search'));
  const form = h('form', { class: 'search', role: 'search' }, input, clear, go);
  const status = h('p', { class: 'status', 'aria-live': 'polite' });
  const results = h('ul', { class: 'results' });
  const say = (o: SearchOutcome) => {
    const s = searchState(o);
    const text = searchMessage(s);
    // The button turns while it searches; the words are for a screen reader.
    form.classList.toggle('busy', s.name === 'searching');
    status.classList.toggle('unseen', s.name === 'searching');
    const failed = s.name === 'no-results' || s.name === 'search-failed' || s.name === 'no-location';
    if (!failed) return setText(status, text);
    // What happened is bold; what to do next follows in normal weight.
    const cut = text.indexOf('. ') + 1;
    status.replaceChildren(h('strong', null, text.slice(0, cut)), text.slice(cut));
  };
  const showClear = () => { clear.hidden = !input.value; };

  function list(found: readonly Place[]): void {
    const head = found.length ? [h('li', { class: 'results-head' }, HOME_WORDS.chooseResult)] : [];
    results.replaceChildren(...head, ...found.slice(0, MAX_RESULTS).map((p) => {
      const t = resultLines(p);
      const b = h('button', { type: 'button' }, h('span', { class: 'name' }, t.name), ' ', t.where ? h('span', { class: 'where' }, t.where) : null);
      b.addEventListener('click', () => opts.onPick(p));
      return h('li', null, b);
    }));
  }

  // Escape closes what the search found, from the box, the button or the list.
  for (const el of [form, results] as HTMLElement[]) {
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing || !input.value) return;
      form.reset();
      input.focus();
    });
  }
  // The arrows go through the results, and back to the box.
  for (const el of [input, results] as HTMLElement[]) {
    el.addEventListener('keydown', (e) => {
      const rows = [...results.querySelectorAll('button')];
      if (!rows.length) return;
      const at = rows.findIndex((b) => b === document.activeElement);
      // Two columns on wide screens (landing.css): down is the result under this one, right the one beside it.
      const two = rows[1]?.offsetTop === rows[0]!.offsetTop;
      const by: Record<string, number> = at < 0 ? { ArrowDown: 1 } : two
        ? { ArrowDown: 2, ArrowUp: at < 2 ? -at - 1 : -2, ArrowRight: at % 2 ? 0 : 1, ArrowLeft: at % 2 ? -1 : 0 } : { ArrowDown: 1, ArrowUp: -1 };
      const i = at + (by[e.key] ?? 0);
      if (i === at || i >= rows.length) return;
      e.preventDefault();
      (rows[i] ?? input).focus();
    });
  }
  input.addEventListener('input', () => {
    showClear();
    // An emptied box takes what it found with it.
    if (!input.value && results.childElementCount + status.childNodes.length) form.reset();
  });
  clear.addEventListener('click', () => input.focus());
  form.addEventListener('reset', () => {
    ctl?.abort();
    kept = null;
    input.value = '';
    list([]);
    say({ kind: 'idle' });
    showClear();
  });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) return input.focus();
    ctl?.abort();
    const mine = (ctl = new AbortController());
    kept = null;
    list([]);
    say({ kind: 'searching' });
    try {
      const found = await opts.searchPlaces(q, mine.signal);
      if (mine.signal.aborted) return;
      say({ kind: 'found', count: found.length });
      if (found.length === 1) return opts.onPick(found[0]);
      if (found.length) kept = { q, found };
      list(found);
    } catch (e) {
      if (mine.signal.aborted) return;
      say({ kind: 'search-error', error: e });
      console.warn(e);
    }
  });

  if (kept) {
    input.value = kept.q;
    list(kept.found);
  }
  showClear();

  return { form, input, status, results, say, dispose: () => ctl?.abort() };
}
