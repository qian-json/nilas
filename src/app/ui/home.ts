// The home screen: find a lake first, then the lakes opened before, then the example lakes with the
// answer each one gets from its saved weather. On wide screens a map beside the column takes a click,
// and marks the lakes of the lists, or the results of a search.
import { NAME } from '../../brand';
import { homePins, type MapPin } from '../map/pins';
import { growIce } from '../../core/ice/index';
import type { IceStory, LatLon } from '../../core/types';
import { loadSnapshot } from '../../data';
import type { Credits } from './credits';
import { HOME_LAKES } from './demo';
import { h, setText } from './dom';
import { dayLabel, dayLabelWithYear } from './format';
import { icon } from './icons';
import { lakeRow, rowRange, sharedScale, type RowResult } from './lakeRow';
import { layoutHome } from './layout';
import { createMore } from './more';
import { loadRecent } from './recent';
import { createSearch, MAX_RESULTS, type Place } from './search';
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

const TONE = { 'open-water': 'water', 'not-yet': 'stop', 'maybe-drill': 'drill' } as const;

/** A lake of the lists as a mark on the map. */
export function lakePin(l: { name: string; at: LatLon; result: RowResult | null }, onOpen: () => void): MapPin {
  return { at: l.at, name: l.name, note: l.result ? rowRange(l.result) : '', tone: l.result ? TONE[l.result.verdict] : 'none', onOpen };
}

/** The results of a search as marks: the name, then the first part of the place, which tells equal names apart. */
export function placePins(found: readonly Place[], onPick: (p: Place) => void): MapPin[] {
  return found.slice(0, MAX_RESULTS).map((p) => {
    const [name, place = ''] = p.label.split(', ');
    return { at: p.center, name, note: place, tone: 'none', onOpen: () => onPick(p) };
  });
}

/** The places of the last search, for the way back from a lake: the list keeps them too (search.ts). */
let lastFound: Place[] = [];

/** Renders the home screen into root and returns its cleanup. */
export function renderHome(root: HTMLElement, opts: HomeOpts): () => void {
  let disposed = false;
  const pickPlace = (p: Place) => opts.onOpen(p.center, false, p.osmId, p.osmId ? p.label.split(',')[0] : undefined);
  const search = createSearch({
    async searchPlaces(q, signal) {
      const found = await opts.searchPlaces(q, signal);
      if (!disposed && !signal?.aborted) {
        lastFound = found;
        markPlaces();
      }
      return found;
    },
    onPick: pickPlace,
  });
  search.form.addEventListener('reset', () => {
    lastFound = [];
    homePins.set(lakePins);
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

  let lakePins: MapPin[] = [];
  /** Marks the results on the map and moves the map to them. */
  function markPlaces(): void {
    if (lastFound.length) homePins.set(placePins(lastFound, pickPlace), true);
    else homePins.set(lakePins);
  }

  /** The row under the pointer or the focus lights its mark. offset: the index of the list's first mark. */
  function lightFrom(list: HTMLElement, offset: number): void {
    const light = (e: Event) => {
      const row = (e.target as Element).closest('li');
      homePins.light(row ? offset + [...list.children].indexOf(row) : null);
    };
    const dark = () => homePins.light(null);
    for (const on of ['pointerover', 'focusin']) list.addEventListener(on, light);
    for (const off of ['pointerleave', 'focusout']) list.addEventListener(off, dark);
  }

  /** Draws both lists on one scale, so every bar on the screen compares. */
  function drawRows(results: (RowResult | null)[]): void {
    const mine = opened.map((l) => ({
      name: l.name, where: HOME_WORDS.openedOn(dayLabel(l.date)), result: { verdict: l.verdict, low: l.low, high: l.high },
    }));
    const theirs = shownLakes.map((d, i) => ({ name: d.name, where: d.place, result: results[i] }));
    const scale = sharedScale([...mine, ...theirs]);
    recentList.replaceChildren(...mine.map((r, i) => lakeRow(r, scale, () => opts.onOpen(opened[i].at, true, undefined, r.name))));
    exampleList.replaceChildren(...theirs.map((r, i) => lakeRow(r, scale, () => opts.onOpen(shownLakes[i].at, true, undefined, r.name))));
    lakePins = [...mine.map((r, i) => ({ ...r, at: opened[i].at })), ...theirs.map((r, i) => ({ ...r, at: shownLakes[i].at }))]
      .map((l) => lakePin(l, () => opts.onOpen(l.at, true, undefined, l.name)));
    if (!search.results.childElementCount) homePins.set(lakePins);
  }

  if (search.results.childElementCount) markPlaces();
  drawRows(shownLakes.map(() => null));
  lightFrom(recentList, 0);
  lightFrom(exampleList, opened.length);
  lightFrom(search.results, 0);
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
