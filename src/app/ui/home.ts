// The home screen: the logo as ice with the search box under it (hero.ts), the question of the two sides
// and one winter day by day (landing.ts), the example lakes with the answer each one gets from its saved
// weather, the held-out test, on wide screens a map that takes a click and marks these lakes or the
// results, and what the name means.
import { NAME } from '../../brand';
import { logoSvg } from '../../logo';
import { homePins, type MapPin } from '../map/pins';
import { growIce } from '../../core/ice/index';
import type { IceStory, LatLon } from '../../core/types';
import { loadSnapshot } from '../../data';
import type { Credits } from './credits';
import { HOME_LAKES } from './demo';
import { h, prefersStill, setText } from './dom';
import { createFinder } from './finder';
import { testDots } from './dots';
import { dayLabel, dayLabelWithYear } from './format';
import { drawColumns, minLine } from './hang';
import { HELD_OUT, heldOutText, howButton } from './howSheet';
import { createHero } from './hero';
import { createLanding } from './landing';
import { rowRange, type RowResult } from './lakeRow';
import { layoutHome } from './layout';
import { createMore } from './more';
import { loadRecent } from './recent';
import { MAX_RESULTS, type Place } from './search';
import { HOME_WORDS, HOW_WORDS, LAND_WORDS, WORDS } from './words';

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

/**
 * The results of a search as marks with the number of their row (desktop.css numbers the rows). The sign
 * has the name, then the first part of the place, which tells equal names apart.
 */
export function placePins(found: readonly Place[], onPick: (p: Place) => void): MapPin[] {
  return found.slice(0, MAX_RESULTS).map((p, i) => {
    const [name, place = ''] = p.label.split(', ');
    return { at: p.center, name, note: place, tone: 'none', number: i + 1, onOpen: () => onPick(p) };
  });
}

/** The lake whose winter the cut shows. */
const REPLAY = HOME_LAKES[0];

/** Renders the home screen into root and returns its cleanup. */
export function renderHome(root: HTMLElement, opts: HomeOpts): () => void {
  let disposed = false;
  const finder = createFinder({ searchPlaces: opts.searchPlaces, onOpen: opts.onOpen, onFound: () => markPlaces() });
  const { search, locate } = finder;

  // The lakes opened before: one tap from the first screen.
  const opened = loadRecent().slice(0, 3);
  const recent = opened.length
    ? h('section', { class: 'recent', 'aria-labelledby': 'recent-heading' }, h('h2', { id: 'recent-heading' }, HOME_WORDS.recent),
      h('ul', null, ...opened.map((l) => {
        const b = h('button', { type: 'button' }, h('strong', null, l.name), ' ',
          h('span', null, `${rowRange({ verdict: l.verdict, low: l.low, high: l.high })}, ${dayLabel(l.date)}`));
        b.addEventListener('click', () => opts.onOpen(l.at, true, undefined, l.name));
        return h('li', null, b);
      })))
    : null;

  const top = h('div', { class: 'land-top' },
    h('h1', null, HOME_WORDS.title),
    h('div', { class: 'land-act' },
      h('p', { class: 'promise' }, HOME_WORDS.promise),
      h('section', { class: 'find' }, search.form, search.status, search.results, locate)),
    recent,
  );
  const openReplay = () => opts.onOpen(REPLAY.at, true, undefined, REPLAY.name);
  const hero = createHero(NAME, top);
  const landing = createLanding(openReplay);

  // The example lakes, on one scale.
  const lakesTitle = h('h2', { id: 'lakes-heading' }, LAND_WORDS.lakesNoDate);
  const list = h('ul', { class: 'hang-list' });
  const line = minLine();
  const lakes = h('section', { class: 'hang', 'aria-labelledby': 'lakes-heading' },
    h('div', { class: 'hang-says-what' }, lakesTitle, h('p', null, LAND_WORDS.lakesUse)), h('div', { class: 'hang-box' }, list, line), h('p', { class: 'hang-key' }, LAND_WORDS.lakesKey));

  // The held-out test, with its misses first.
  const n = heldOutText();
  const thinner = 100 - HELD_OUT.lowAtOrBelowPct;
  const how = opts.onHow ? howButton('btn', opts.onHow) : null;
  const proof = h('section', { class: 'proof', 'aria-labelledby': 'proof-heading' },
    testDots(HELD_OUT.readings, thinner),
    h('div', { class: 'proof-text' },
      h('h2', { id: 'proof-heading' }, LAND_WORDS.tested(n.readings)),
      h('p', null, LAND_WORDS.testedDots(n.lowAtOrBelowPct, thinner.toFixed(1), n.lakes), ' ', LAND_WORDS.testedWhere),
      h('p', { class: 'proof-act' }, HOW_WORDS.unseen.action), how));

  let lakePins: MapPin[] = [];
  /** Marks the results on the map and moves the map to them. */
  function markPlaces(): void {
    if (finder.found().length) homePins.set(placePins(finder.found(), finder.pick), true);
    else homePins.set(lakePins);
  }

  function drawLakes(results: (RowResult | null)[]): void {
    const rows = HOME_LAKES.map((d, i) => ({
      name: d.name, where: d.place, at: d.at, result: results[i], onOpen: () => opts.onOpen(d.at, true, undefined, d.name),
    }));
    drawColumns(list, line, rows);
    const mine = opened.filter((l) => !HOME_LAKES.some((d) => d.name === l.name)).map((l) => ({
      name: l.name, at: l.at, result: { verdict: l.verdict, low: l.low, high: l.high }, onOpen: () => opts.onOpen(l.at, true, undefined, l.name),
    }));
    lakePins = [...mine, ...rows].map((l) => lakePin(l, l.onOpen));
    if (!search.results.childElementCount) homePins.set(lakePins);
  }

  if (search.results.childElementCount) markPlaces();
  drawLakes(HOME_LAKES.map(() => null));
  void Promise.all(HOME_LAKES.map((d) => loadSnapshot(d.name))).then((snaps) => {
    if (disposed) return;
    const stories = snaps.map((s) => (s ? growIce(s.weather, s.lake, s.savedOn) : null));
    drawLakes(stories.map((s) => (s ? rowResult(s) : null)));
    const [first, story] = [snaps[0], stories[0]];
    if (first && story) landing.setStory(story, first.weather, first.savedOn);
    // The three copies are saved in one run; the oldest day is the one to name if they ever differ.
    const days = snaps.flatMap((s) => (s ? [s.savedOn] : [])).sort();
    if (days.length) setText(lakesTitle, LAND_WORDS.lakes(dayLabelWithYear(days[0])));
  });

  const sample = h('button', { type: 'button', class: 'link' }, WORDS.sample);
  sample.addEventListener('click', () => opts.onSample());
  // What the name means, and the way back to the search box.
  const logo = h('div', { class: 'logo' });
  logo.innerHTML = logoSvg();
  const again = h('button', { type: 'button', class: 'btn' }, LAND_WORDS.find);
  again.addEventListener('click', () => {
    scrollTo({ top: 0, behavior: prefersStill() ? 'auto' : 'smooth' });
    search.input.focus({ preventScroll: true });
  });
  const word = h('section', { class: 'word' }, logo,
    h('div', { class: 'word-text' }, h('h2', null, LAND_WORDS.word), h('p', { class: 'land-source' }, LAND_WORDS.wordSource),
      h('p', null, LAND_WORDS.free), again));
  // The sheet "How Nilas estimates the ice" opens from the test above.
  const more = createMore(opts.credits);
  const mapEl = h('div', { class: 'map' });
  root.append(
    h('main', { class: 'home' },
      hero.el, landing.el, lakes, proof,
      h('section', { class: 'home-map', 'aria-labelledby': 'map-heading' },
        h('div', { class: 'map-says' }, h('h2', { id: 'map-heading' }, LAND_WORDS.map), h('p', { class: 'map-hint' }, HOME_WORDS.mapHint)), mapEl),
      word,
      h('div', { class: 'home-end' },
        sample, more.el),
    ),
  );
  const unLayout = layoutHome({ root, search: search.input, map: mapEl, onPick: (at) => opts.onOpen(at, true) });

  return () => {
    disposed = true;
    hero.dispose();
    landing.dispose();
    finder.dispose();
    unLayout();
  };
}
