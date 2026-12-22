// The full-screen map for phones: a named dialog that a tap on a lake closes before the lake opens.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createMapScreen } from '../../src/app/ui/mapScreen';
import { PHONE_WORDS } from '../../src/app/ui/words';
import { fake, installFakeDom } from './fakeDom';

const map = { showLake: vi.fn(), pick: null as null | ((p: unknown) => void), dispose: vi.fn(), views: [] as unknown[], fail: false };
vi.mock('../../src/app/map/index', () => ({
  createMap: (_el: unknown, view: unknown) => {
    if (map.fail) throw new Error('no canvas');
    map.views.push(view);
    return { showLake: map.showLake, onPick: (cb: (p: unknown) => void) => { map.pick = cb; }, dispose: map.dispose, setView: vi.fn() };
  },
}));

const VIEW = { center: { lat: 47, lon: -95 }, zoom: 10, lake: null };
const loaded = () => new Promise((r) => setTimeout(r, 20));

let uninstall: () => void;
beforeEach(() => {
  uninstall = installFakeDom().uninstall;
  Object.assign(map, { pick: null, views: [], fail: false });
  map.dispose.mockClear();
});
afterEach(() => uninstall());

test('it is a modal dialog named by its title, with one Close button that has the focus', async () => {
  const s = createMapScreen(vi.fn());
  const el = fake(s.el);
  const title = el.find((e) => e.id === el.getAttribute('aria-labelledby'))[0];
  expect(title.textContent).toBe(PHONE_WORDS.mapTitle);
  s.open(VIEW);
  expect(el.modal).toBe(true);
  const close = el.find((e) => e.tagName === 'BUTTON');
  expect(close.map((b) => b.textContent)).toEqual([PHONE_WORDS.closeMap]);
  expect(close[0].focused).toBe(1);
  await loaded();
  expect(map.views).toEqual([{ center: VIEW.center, zoom: 10 }]);
  close[0].click();
  expect(el.open).toBe(false);
  expect(map.dispose).toHaveBeenCalledTimes(1);
});

test('a tapped point closes the map, then opens the lake', async () => {
  const order: string[] = [];
  const s = createMapScreen(() => order.push(`pick, open: ${fake(s.el).open}`));
  s.open(VIEW);
  await loaded();
  map.pick!({ lat: 47.1, lon: -95.1 });
  expect(order).toEqual(['pick, open: false']);
});

test('without a map it closes, so the page under it can be used', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  map.fail = true;
  const s = createMapScreen(vi.fn());
  s.open(VIEW);
  await loaded();
  expect(fake(s.el).open).toBe(false);
  warn.mockRestore();
});
