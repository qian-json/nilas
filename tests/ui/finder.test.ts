// The search box and "Use my location", as the home screen and the screen without a lake use them.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createFinder } from '../../src/app/ui/finder';
import type { Place } from '../../src/app/ui/search';
import { WORDS } from '../../src/app/ui/words';
import { readRepo } from './css';
import { fake, installFakeDom } from './fakeDom';

const at = { lat: 47, lon: -95 };
const FOUND: Place[] = [
  { label: 'Cass Lake, Minnesota', kind: 'lake', center: at, osmId: 'osm:way/1' },
  { label: 'Cass Lake, Cass, Minnesota', kind: 'town', center: at },
];

let uninstall: () => void;
beforeEach(() => { uninstall = installFakeDom().uninstall; });
afterEach(() => {
  uninstall();
  vi.unstubAllGlobals();
});

function setup() {
  const onOpen = vi.fn();
  const onFound = vi.fn();
  const f = createFinder({ searchPlaces: async () => FOUND, onOpen, onFound });
  return { f, onOpen, onFound };
}

describe('the finder', () => {
  test('a search tells the map what it found, and clearing the box takes the marks away', async () => {
    const { f, onFound } = setup();
    f.search.input.value = 'Cass Lake';
    fake(f.search.input).dispatch('input');
    fake(f.search.form).dispatch('submit');
    await new Promise((r) => setTimeout(r));
    expect(onFound).toHaveBeenLastCalledWith(FOUND);
    expect(f.found()).toEqual(FOUND);
    fake(f.search.form).dispatch('reset');
    expect(onFound).toHaveBeenLastCalledWith([]);
    expect(f.found()).toEqual([]);
  });

  test('a lake opens by its own id and name; a town opens as a point near a lake', () => {
    const { f, onOpen } = setup();
    f.pick(FOUND[0]);
    expect(onOpen).toHaveBeenLastCalledWith(at, false, 'osm:way/1', 'Cass Lake');
    f.pick(FOUND[1]);
    expect(onOpen).toHaveBeenLastCalledWith(at, false, undefined, undefined);
  });

  test('without a location the message says so and nothing opens', () => {
    vi.stubGlobal('navigator', {});
    const { f, onOpen } = setup();
    fake(f.locate).click();
    expect(fake(f.locate).textContent).toContain(WORDS.locate);
    expect(onOpen).not.toHaveBeenCalled();
    expect(fake(f.search.status).textContent.length).toBeGreaterThan(0);
  });
});

test('on wide screens the finder shows under the message when a lookup failed, and only then', () => {
  const src = readRepo('src/app/ui/layoutDesktop.ts');
  expect(src).toContain("wide.matches && main.getAttribute('data-view') === 'failed'");
  expect(src).toContain('field.after(box)');
});
