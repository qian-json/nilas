import { NAME, TAGLINE } from '../../brand';
import { growIce } from '../../core/ice/index';
import type { IceStory, LatLon } from '../../core/types';
import { loadSnapshot } from '../../data';
import { DEMO_LAKES, LANDING_LAKE } from './demo';
import { h, prefersStill, setText } from './dom';
import { nightWindow } from './flow';
import { WORDS } from './words';

export interface Place {
  label: string;
  center: LatLon;
  kind: string;
  /** OSM id of a lake from search results (Place.osmId in src/core/lake/search.ts). */
  osmId?: string;
}

export interface HomeOpts {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
  /**
   * Open a point. `exact` means the point is known to be on the water.
   * `osmId` comes only from a search result, together with that result's own centre.
   */
  onOpen(at: LatLon, exact: boolean, osmId?: string): void;
  onSample(): void;
}

/** A cut through lake ice, drawn in CSS. Decoration only: no numbers, no claims. */
function iceCut(): HTMLElement {
  return h('div', { class: 'cut', 'aria-hidden': 'true' },
    h('span', { class: 'c-snow' }),
    h('span', { class: 'c-white' }),
    h('span', { class: 'c-clear' }),
    h('span', { class: 'c-line' }),
  );
}

/** How long the landing growth takes, in ms. */
export const LANDING_MS = 3000;
/** The share of the clear ice shown before the growth starts (the CSS animation starts at 0.08 too). */
const LANDING_START = 0.08;

/**
 * The ice's middle estimate on each night from the night before it first has ice to the story's
 * today, as a share of the deepest of those nights (0 to 1). Empty when it has no ice by today.
 * The decoration keeps the cut's fixed proportions, so it never shows a real thickness.
 */
export function landingNights(story: IceStory): number[] {
  const win = nightWindow(story);
  if (!win) return [];
  const days = story.days.slice(win.first, win.today + 1);
  // Start on the last night before the middle estimate has ice, so the growth starts at once.
  const firstIce = days.findIndex((d) => d.ice.mid > 0);
  if (firstIce < 0) return [];
  const nights = days.slice(Math.max(0, firstIce - 1));
  const top = Math.max(...nights.map((d) => d.ice.mid));
  return nights.map((d) => Math.min(1, Math.max(0, d.ice.mid / top)));
}

/**
 * Grows the clear ice in the decorative cut night by night from the saved Frame Lake weather,
 * in about LANDING_MS, then stops. With reduced motion the CSS draws the final state and this does nothing.
 * If the saved copy cannot load, the CSS growth plays instead. Returns a function that stops it.
 */
function growLanding(cut: HTMLElement): () => void {
  const clear = cut.querySelector<HTMLElement>('.c-clear');
  if (!clear || prefersStill() || typeof requestAnimationFrame !== 'function') return () => {};
  let stopped = false;
  let frame = 0;
  const clip = (f: number) => (clear.style.clipPath = `inset(0 0 ${((1 - f) * 100).toFixed(2)}% 0)`);
  const release = () => {
    clear.style.removeProperty('animation');
    clear.style.removeProperty('clip-path');
    clear.style.removeProperty('transition');
  };
  // Hold the CSS growth until the data arrives.
  clear.style.animation = 'none';
  clip(LANDING_START);

  loadSnapshot(LANDING_LAKE)
    .then((snap) => {
      if (stopped) return;
      const nights = snap ? landingNights(growIce(snap.weather, snap.lake, snap.savedOn)) : [];
      if (nights.length < 2) return release();
      clear.style.transition = 'clip-path var(--dur-mid) var(--ease)';
      let shown = -1;
      let t0: number | null = null;
      const step = (t: number) => {
        if (stopped) return;
        t0 ??= t;
        const i = Math.min(nights.length - 1, Math.floor(((t - t0) / LANDING_MS) * nights.length));
        if (i !== shown) {
          shown = i;
          clip(Math.max(LANDING_START, nights[i]));
        }
        if (i < nights.length - 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    })
    .catch((e: unknown) => {
      console.warn(e);
      if (!stopped) release();
    });

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
  };
}

/** Renders the home screen into root and returns its cleanup. */
export function renderHome(root: HTMLElement, opts: HomeOpts): () => void {
  let ctl: AbortController | null = null;

  const input = h('input', {
    type: 'search', name: 'q', placeholder: WORDS.searchPlaceholder,
    'aria-label': WORDS.searchLabel, autocomplete: 'off', enterkeyhint: 'search',
  });
  const form = h('form', { class: 'search', role: 'search' }, input, h('button', { type: 'submit', class: 'go' }, WORDS.searchGo));
  const status = h('p', { class: 'status', 'aria-live': 'polite' });
  const results = h('ul', { class: 'results' });
  const locate = h('button', { type: 'button', class: 'locate' }, WORDS.locate);

  const demos = h('ul', { class: 'demos' });
  for (const d of DEMO_LAKES) {
    const b = h('button', { type: 'button' }, h('span', { class: 'name' }, d.name), h('span', { class: 'where' }, d.where));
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
      if (found.length === 1) return opts.onOpen(found[0].center, false, found[0].osmId);
      for (const p of found.slice(0, 6)) {
        const b = h('button', { type: 'button' }, p.label);
        b.addEventListener('click', () => opts.onOpen(p.center, false, p.osmId));
        results.append(h('li', null, b));
      }
    } catch (e) {
      if (mine.signal.aborted) return;
      setText(status, WORDS.searchFailed);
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

  const cut = iceCut();
  root.append(
    h('main', { class: 'home' },
      h('header', { class: 'intro' },
        h('h1', null, NAME),
        h('p', { class: 'tagline' }, TAGLINE),
      ),
      cut,
      h('section', { class: 'find' },
        form,
        status,
        results,
        locate,
      ),
      h('section', { class: 'try' },
        h('h2', { class: 'or' }, WORDS.demos),
        demos,
        sample,
      ),
    ),
  );
  // Focus without scrolling; on phones this does not open the keyboard until the user taps.
  if (typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });

  const stopLanding = growLanding(cut);

  return () => {
    ctl?.abort();
    stopLanding();
  };
}
