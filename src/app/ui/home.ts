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
import { h, setText, setVars } from './dom';
import { icon } from './icons';
import type { HomeVoyage, Voyage } from './voyage';
import { createFinder } from './finder';
import { arrive, water } from './below';
import { testDots } from './dots';
import { dayLabel, dayLabelWithYear } from './format';
import { drawColumns, minLine } from './hang';
import { HELD_OUT, heldOutText, howButton } from './howSheet';
import { createHero } from './hero';
import { createLanding } from './landing';
import { rowRange, type RowResult } from './lakeRow';
import { layoutHome } from './layout';
import { createMore } from './more';
import { loadRecent, loadSaved, sameLake } from './recent';
import { MAX_RESULTS, type Place } from './search';
import { createToTop, goUp } from './toTop';
import { HOME_WORDS, LAND_WORDS } from './words';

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
  /** The globe behind the search. */
  voyage?: Voyage;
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

/** The place of el in a row of things that come one after the other in the opening (landing.css). */
function inTurn<T extends HTMLElement>(el: T, i: number): T {
  setVars(el, { '--i': i });
  return el;
}

/** Renders the home screen into root and returns its cleanup. */
export function renderHome(root: HTMLElement, opts: HomeOpts): () => void {
  let disposed = false;
  let voyage: HomeVoyage | null = null;
  const finder = createFinder({ searchPlaces: opts.searchPlaces, onOpen: opts.onOpen, onFound: (found) => { markPlaces(); voyage?.found(found); } });
  const { search, locate } = finder;
  /** Opens a lake that was not found by the search. */
  const open: HomeOpts['onOpen'] = (...a) => { finder.forget(); opts.onOpen(...a); };

  // The saved lakes, or the ones opened before: one tap from the first screen.
  const saved = loadSaved();
  const opened = saved.length ? saved : loadRecent().slice(0, 3);
  const recent = opened.length
    ? h('section', { class: 'recent', 'aria-labelledby': 'recent-heading' }, h('h2', { id: 'recent-heading' }, saved.length ? HOME_WORDS.saved : HOME_WORDS.recent),
      h('ul', null, ...opened.map((l, i) => {
        const b = h('button', { type: 'button' }, h('strong', null, l.name), ' ',
          h('span', null, `${rowRange({ verdict: l.verdict, low: l.low, high: l.high })}, ${dayLabel(l.date)}`));
        b.addEventListener('click', () => open(l.at, true, undefined, l.name));
        return inTurn(h('li', null, b), i);
      })))
    : null;

  /** Opens the globe without a search (voyage.ts). Phones have their own map screen (layoutMobile.ts). */
  const browse = h('button', { type: 'button', class: 'locate browse' }, icon('globe'), h('span', null, HOME_WORDS.globeOpen));
  const go = search.form.querySelector<HTMLButtonElement>('.go');
  go?.replaceChildren(HOME_WORDS.go);
  for (const a of ['aria-label', 'title']) go?.removeAttribute(a);
  const top = h('div', { class: 'land-top' },
    h('h1', null, h('span', null, HOME_WORDS.title[0]), ' ', h('span', null, ...HOME_WORDS.title[1].split(' ').flatMap((w, i) => [i ? ' ' : '', inTurn(h('span', { class: 'word-step' }, w), i)]))),
    h('section', { class: 'find' }, search.form, search.status, search.results, locate, browse),
    recent,
  );
  const hero = createHero(NAME, top);
  // The box has the focus from the start: in an empty box, the keys that scroll a page go on to the next picture.
  search.input.addEventListener('keydown', (e) => {
    if (search.input.value || (e.key !== ' ' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    search.input.blur();
    hero.el.querySelector<HTMLButtonElement>('.hero-down')?.click();
  });
  const landing = createLanding(hero);
  voyage = opts.voyage?.home({ hero, landing, form: search.form, input: search.input, results: search.results, browse, found: finder.found(), pick: finder.pick, open: (at) => open(at, true) }) ?? null;

  // The example lakes, on one scale.
  const lakesDate = h('p', null, LAND_WORDS.lakesKey);
  const list = h('ul', { class: 'hang-list' });
  const line = minLine();
  const lakes = h('section', { class: 'hang', 'aria-labelledby': 'lakes-heading' },
    h('div', { class: 'hang-says-what' }, h('h2', { id: 'lakes-heading' }, LAND_WORDS.lakes), lakesDate), h('div', { class: 'hang-box' }, list, line));

  // The held-out test, with its misses first.
  const n = heldOutText();
  const thinner = 100 - HELD_OUT.lowAtOrBelowPct;
  const how = opts.onHow ? howButton('btn', opts.onHow) : null;
  const proof = h('section', { class: 'proof', 'aria-labelledby': 'proof-heading' },
    h('div', { class: 'proof-text' },
      h('h2', { id: 'proof-heading' }, LAND_WORDS.tested(n.readings)),
      h('ul', { class: 'proof-key' }, h('li', { class: 'thick' }, LAND_WORDS.testedThick(n.lowAtOrBelowPct)), h('li', { class: 'thin' }, LAND_WORDS.testedThin(thinner.toFixed(1)))),
      h('p', { class: 'proof-where' }, LAND_WORDS.testedWhere(n.thicknessLakes)), how),
    testDots(HELD_OUT.readings, thinner));

  let lakePins: MapPin[] = [];
  /** Marks the results on the map and moves the map to them. */
  function markPlaces(): void {
    if (finder.found().length) homePins.set(placePins(finder.found(), finder.pick), true);
    else homePins.set(lakePins);
  }

  function drawLakes(results: (RowResult | null)[]): void {
    const rows = HOME_LAKES.map((d, i) => ({
      name: d.name, where: d.place, at: d.at, result: results[i], onOpen: () => open(d.at, true, undefined, d.name),
    }));
    drawColumns(list, line, rows);
    const mine = opened.filter((l) => !HOME_LAKES.some((d) => sameLake(d, l))).map((l) => ({
      name: l.name, at: l.at, result: { verdict: l.verdict, low: l.low, high: l.high }, onOpen: () => open(l.at, true, undefined, l.name),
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
    if (first && story) landing.setStory(story, first.weather, first.savedOn, first.lake);
    // The three copies are saved in one run; the oldest day is the one to name if they ever differ.
    const days = snaps.flatMap((s) => (s ? [s.savedOn] : [])).sort();
    if (days.length) setText(lakesDate, `${LAND_WORDS.lakesOn(dayLabelWithYear(days[0]))} ${LAND_WORDS.lakesKey}`);
  });

  // What the name means, and the way back to the search box.
  const logo = h('div', { class: 'logo' });
  logo.innerHTML = logoSvg();
  const again = h('button', { type: 'button', class: 'btn' }, LAND_WORDS.find);
  again.addEventListener('click', () => {
    goUp();
    search.input.focus({ preventScroll: true });
  });
  const word = h('section', { class: 'word' }, logo,
    h('div', { class: 'word-text' }, h('h2', null, LAND_WORDS.word), h('p', { class: 'land-source' }, LAND_WORDS.wordSource),
      h('p', null, LAND_WORDS.free), again));
  // The sheet "How Nilas estimates the ice" opens from the test above.
  const more = createMore(opts.credits);
  const up = createToTop();
  const mapEl = h('div', { class: 'map' });
  root.append(
    h('main', { class: 'home' },
      landing.el, lakes, proof,
      h('section', { class: 'home-map', 'aria-labelledby': 'map-heading' },
        h('div', { class: 'map-says' }, h('h2', { id: 'map-heading' }, LAND_WORDS.map), h('p', { class: 'map-hint' })), mapEl),
      word,
      h('div', { class: 'home-end' },
        more.el),
      up.el,
    ),
  );
  const unLayout = layoutHome({ root, search: search.input, map: mapEl, onPick: (at) => open(at, true) });

  // Down here it goes on being the same cold water (below.ts).
  const ends = [water(lakes), water(word), arrive(list)];

  return () => {
    disposed = true;
    for (const end of ends) end();
    up.dispose();
    voyage?.dispose();
    hero.dispose();
    landing.dispose();
    finder.dispose();
    unLayout();
  };
}
