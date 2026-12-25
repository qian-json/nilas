// Phone-only behaviour. The phone layout itself is in ../style/mobile.css, which also hides what this
// file adds on wide screens, so a window that changes width needs no new render.
import { demoLakeFor } from './demo';
import { h } from './dom';
import { zoomForArea } from './format';
import { homePins } from '../map/pins';
import { icon } from './icons';
import type { Layout } from './layout';
import { createMapScreen } from './mapScreen';
import { loadRecent } from './recent';
import { PHONE_WORDS } from './words';

/**
 * The map opens on the last lake the person looked up, or on the upper Midwest and the Great Lakes.
 * An example lake says nothing about where they are, so it does not count.
 */
const FIRST_VIEW = { center: { lat: 46.4, lon: -91.4 }, zoom: 5 };
const NEAR_ZOOM = 10;
const PICK_ZOOM = 12;

/** The browser's own bar takes the colour at the top of the screen: the answer field, or the ice on the home screen. */
function followField(field: Element | null, watch = field): () => void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!field || !watch || !meta || typeof MutationObserver !== 'function') return () => {};
  const before = meta.content;
  const paint = () => { meta.content = field.closest('.searching') ? before : getComputedStyle(field).backgroundColor; };
  const seen = new MutationObserver(paint);
  seen.observe(watch, { attributes: true, attributeFilter: ['data-tone', 'class'] });
  paint();
  return () => {
    seen.disconnect();
    meta.content = before;
  };
}

export const mobile: Layout = {
  name: 'mobile',

  home({ root, search, onPick }) {
    if (typeof document === 'undefined') return;
    const home = root.querySelector('.home');
    const form = root.querySelector<HTMLFormElement>('.search');
    const locate = root.querySelector('.locate');
    const results = root.querySelector('.results');
    if (!home || !form || !locate || !results) return;

    // The same marks as on the map of wide screens: the lakes in the lists, or the results of a search.
    const screen = createMapScreen(onPick, homePins);
    const choose = h('button', { type: 'button', class: 'locate choose' }, icon('map'), h('span', null, PHONE_WORDS.chooseOnMap));
    choose.addEventListener('click', () => {
      const last = loadRecent().find((l) => !demoLakeFor(l.at));
      screen.open({ ...(last ? { center: last.at, zoom: NEAR_ZOOM } : FIRST_VIEW), lake: null });
    });
    locate.after(choose);
    root.append(screen.el);

    // Searching: the box goes to the top of the screen, above the keyboard, and the rest makes room.
    // It starts with a tap or a typed letter, not with focus, which a page can set by itself.
    const leave = h('button', { type: 'button', class: 'icon-btn leave', 'aria-label': PHONE_WORDS.leaveSearch, title: PHONE_WORDS.leaveSearch }, icon('back'));
    form.before(leave);
    const bar = followField(root.querySelector('.hero'), home);
    const setSearching = (on: boolean) => {
      if (home.classList.contains('searching') === on) return;
      home.classList.toggle('searching', on);
      if (on && typeof scrollTo === 'function') scrollTo(0, 0);
    };
    const start = () => setSearching(true);
    search.addEventListener('click', start);
    search.addEventListener('input', start);
    leave.addEventListener('click', () => {
      form.reset();
      search.blur();
      setSearching(false);
    });
    // After a search the keyboard closes on touch screens, so the results have the whole screen.
    form.addEventListener('submit', () => {
      if (!search.value.trim()) start();
      if (search.value.trim() && matchMedia('(pointer: coarse)').matches) search.blur();
    });
    // Back from a lake to a list that search.ts kept.
    if (results.childElementCount) start();

    return () => {
      bar();
      screen.dispose();
    };
  },

  lake({ root, view, onPick }) {
    if (typeof document === 'undefined') return;
    const map = root.querySelector('.place .map');
    const screen = createMapScreen(onPick);
    // A small map that takes drags would stop the page from scrolling under the thumb. On phones it is a
    // picture, and the row under it opens the map on the whole screen. mobile.css spreads the row's tap
    // area over the picture.
    const open = h('button', { type: 'button', class: 'map-open' }, h('span', null, PHONE_WORDS.chooseAnother), icon('next'));
    open.addEventListener('click', () => {
      const { lake, at } = view();
      const center = lake?.center ?? at;
      if (center) screen.open({ center, zoom: lake ? zoomForArea(lake.areaKm2) : PICK_ZOOM, lake });
    });
    map?.after(open);
    root.append(screen.el);
    const unfollow = followField(root.querySelector('.field'));
    return () => {
      unfollow();
      screen.dispose();
    };
  },
};
