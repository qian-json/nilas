// The home screen: find a lake first, then the lakes opened before, then the example lakes with the
// answer each one gets from its saved weather. On wide screens a map beside the column takes a click.
import { NAME } from '../../brand';
import { growIce } from '../../core/ice/index';
import type { IceStory, LatLon } from '../../core/types';
import { loadSnapshot } from '../../data';
import type { Credits } from './credits';
import { HOME_LAKES } from './demo';
import { h, setText } from './dom';
import { dayLabel, dayLabelWithYear } from './format';
import { icon } from './icons';
import { lakeRow, sharedScale, type RowResult } from './lakeRow';
import { layoutHome } from './layout';
import { createMore } from './more';
import { loadRecent } from './recent';
import { createSearch, type Place } from './search';
import { HOME_WORDS, WORDS } from './words';

export type { Place } from './search';

export interface HomeOpts {
  searchPlaces(q: string, signal?: AbortSignal): Promise<Place[]>;
  /**
   * Open a point. `exact` means the point is known to be on the water.
   * `osmId` comes only from a search result, together with that result's own centre.
   * `name` is the lake's name, to show while it loads.
   */
  onOpen(at: LatLon, exact: boolean, osmId?: string, name?: string): void;
  onSample(): void;
  /** Opens the sheet "How Nilas estimates the ice, and its limits"; opener gets the focus back when it closes. */
  onHow?(opener: HTMLElement): void;
  /** The data credits, in a row that opens at the end of the screen. */
  credits?: Credits | null;
}

/** What a row shows of a story: its answer for today and today's low and high estimate. */
export function rowResult(story: IceStory): RowResult {
  const ice = story.today?.frozen && story.verdict !== 'open-water' ? story.today.ice : null;
  return { verdict: story.verdict, low: ice?.low ?? null, high: ice?.high ?? null };
}

/** Renders the home screen into root and returns its cleanup. */
export function renderHome(root: HTMLElement, opts: HomeOpts): () => void {
  let disposed = false;
  const search = createSearch({
    searchPlaces: opts.searchPlaces,
    onPick: (p) => opts.onOpen(p.center, false, p.osmId, p.osmId ? p.label.split(',')[0] : undefined),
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

  const opened = loadRecent();
  // An example lake that is already in the list above is not listed twice.
  const shownLakes = HOME_LAKES.filter((d) => !opened.some((l) => l.name === d.name));
  const recentList = h('ul', { class: 'lake-list' });
  const recent = opened.length
    ? h('section', { class: 'recent', 'aria-labelledby': 'recent-heading' }, h('h2', { id: 'recent-heading' }, HOME_WORDS.recent), recentList)
    : null;

  const exampleList = h('ul', { class: 'lake-list' });
  const examplesDate = h('p', { class: 'key' });
  const sample = h('button', { type: 'button', class: 'link' }, WORDS.sample);
  sample.addEventListener('click', () => opts.onSample());
  const examples = h('section', { class: 'examples', 'aria-labelledby': 'examples-heading' },
    h('h2', { id: 'examples-heading' }, WORDS.demos), exampleList, examplesDate);
  examples.hidden = !shownLakes.length;

  /** Draws both lists on one scale, so every bar on the screen compares. */
  function drawRows(results: (RowResult | null)[]): void {
    const mine = opened.map((l) => ({
      name: l.name, where: HOME_WORDS.openedOn(dayLabel(l.date)), result: { verdict: l.verdict, low: l.low, high: l.high },
    }));
    const theirs = shownLakes.map((d, i) => ({ name: d.name, where: d.place, result: results[i] }));
    const scale = sharedScale([...mine, ...theirs]);
    recentList.replaceChildren(...mine.map((r, i) => lakeRow(r, scale, () => opts.onOpen(opened[i].at, true, undefined, r.name))));
    exampleList.replaceChildren(...theirs.map((r, i) => lakeRow(r, scale, () => opts.onOpen(shownLakes[i].at, true, undefined, r.name))));
  }

  drawRows(shownLakes.map(() => null));
  void Promise.all(shownLakes.map((d) => loadSnapshot(d.name))).then((snaps) => {
    if (disposed) return;
    drawRows(snaps.map((s) => (s ? rowResult(growIce(s.weather, s.lake, s.savedOn)) : null)));
    // The three copies are saved in one run; the oldest day is the one to name if they ever differ.
    const days = snaps.flatMap((s) => (s ? [s.savedOn] : [])).sort();
    if (days.length) setText(examplesDate, HOME_WORDS.examplesDate(dayLabelWithYear(days[0])));
  });

  const more = createMore(opts.credits, opts.onHow?.bind(opts));
  const mapEl = h('div', { class: 'map' });
  root.append(
    h('main', { class: 'home' },
      h('div', { class: 'home-col' },
        h('header', { class: 'intro' }, h('p', { class: 'wordmark' }, NAME), h('h1', null, HOME_WORDS.title)),
        h('section', { class: 'find' }, search.form, locate, search.status, search.results),
        h('div', { class: 'lists' }, recent, examples, h('p', { class: 'key' }, HOME_WORDS.gaugeKey)),
        h('section', { class: 'about', 'aria-labelledby': 'about-heading' },
          h('h2', { id: 'about-heading' }, HOME_WORDS.aboutHeading),
          h('p', null, WORDS.homeIntro), h('p', null, WORDS.estimate), sample),
        more.el,
      ),
      h('div', { class: 'home-map' }, h('p', { class: 'map-hint' }, HOME_WORDS.mapHint), mapEl),
    ),
  );
  const unLayout = layoutHome({ root, search: search.input, map: mapEl, onPick: (at) => opts.onOpen(at, true) });

  return () => {
    disposed = true;
    search.dispose();
    unLayout();
  };
}
