import { NAME, TAGLINE } from '../../brand';
import type { LatLon } from '../../core/types';
import { DEMO_LAKES } from './demo';
import { h, setText } from './dom';
import { WORDS } from './words';

export interface Place { label: string; center: LatLon; kind: string }

export interface HomeOpts {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
  /** Open a point. `exact` means the point is known to be on the water. */
  onOpen(at: LatLon, exact: boolean): void;
  onSample(): void;
}

/** Renders the home screen into root and returns its cleanup. */
export function renderHome(root: HTMLElement, opts: HomeOpts): () => void {
  let ctl: AbortController | null = null;

  const input = h('input', {
    type: 'search', name: 'q', placeholder: WORDS.searchPlaceholder,
    'aria-label': WORDS.searchLabel, autocomplete: 'off', enterkeyhint: 'search',
  });
  const form = h('form', { class: 'search', role: 'search' }, input, h('button', { type: 'submit' }, WORDS.searchGo));
  const status = h('p', { class: 'status', 'aria-live': 'polite' });
  const results = h('ul', { class: 'results' });
  const locate = h('button', { type: 'button', class: 'locate' }, WORDS.locate);

  const demos = h('ul', { class: 'demos' });
  for (const d of DEMO_LAKES) {
    const b = h('button', { type: 'button' }, d.name, h('span', { class: 'where' }, d.where));
    b.addEventListener('click', () => opts.onOpen(d.at, true));
    demos.append(h('li', null, b));
  }
  const sample = h('button', { type: 'button', class: 'link' }, WORDS.sample);
  sample.addEventListener('click', () => opts.onSample());

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    ctl?.abort();
    const mine = (ctl = new AbortController());
    results.replaceChildren();
    setText(status, WORDS.searching);
    try {
      const found = await opts.searchPlaces(q, mine.signal);
      if (mine.signal.aborted) return;
      setText(status, found.length ? '' : WORDS.noResults);
      if (found.length === 1) return opts.onOpen(found[0].center, false);
      for (const p of found.slice(0, 6)) {
        const b = h('button', { type: 'button' }, p.label);
        b.addEventListener('click', () => opts.onOpen(p.center, false));
        results.append(h('li', null, b));
      }
    } catch (e) {
      if (mine.signal.aborted) return;
      setText(status, WORDS.failed);
      console.warn(e);
    }
  });

  locate.addEventListener('click', () => {
    if (!('geolocation' in navigator)) return setText(status, WORDS.noLocation);
    setText(status, WORDS.locating);
    navigator.geolocation.getCurrentPosition(
      (pos) => opts.onOpen({ lat: pos.coords.latitude, lon: pos.coords.longitude }, false),
      () => setText(status, WORDS.noLocation),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 },
    );
  });

  root.append(
    h('main', { class: 'home' },
      h('h1', null, NAME),
      h('p', { class: 'tagline' }, TAGLINE),
      form,
      status,
      results,
      locate,
      h('p', { class: 'or' }, WORDS.demos),
      demos,
      sample,
    ),
  );
  input.focus({ preventScroll: true });

  return () => {
    ctl?.abort();
  };
}
