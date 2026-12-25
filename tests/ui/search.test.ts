// The place search: two-line results, the clear button, and a list that is still there after going back.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createSearch, MAX_RESULTS, resultLines, type Place } from '../../src/app/ui/search';
import { WORDS } from '../../src/app/ui/words';
import { fake, installFakeDom } from './fakeDom';

const at = { lat: 47, lon: -95 };
const place = (label: string, kind = 'lake'): Place => ({ label, kind, center: at, osmId: kind === 'lake' ? 'osm:way/1' : undefined });
const LONG = [place('Long Lake, Itasca, Minnesota'), place('Long Lake, Hennepin, Minnesota', 'town')];

let uninstall: () => void;
beforeEach(() => { uninstall = installFakeDom().uninstall; });
afterEach(() => uninstall());

/** A search with a fake place service, and what a person does to it. */
function setup(found: Place[] | Error) {
  const onPick = vi.fn();
  const s = createSearch({ searchPlaces: async () => { if (found instanceof Error) throw found; return found; }, onPick });
  const clear = fake(s.form).find((e) => e.className === 'clear')[0];
  return {
    s, onPick, clear,
    rows: () => fake(s.results).children.filter((li) => li.className !== 'results-head').map((li) => li.textContent),
    async search(q: string) {
      s.input.value = q;
      fake(s.input).dispatch('input');
      fake(s.form).dispatch('submit');
      await new Promise((r) => setTimeout(r));
    },
    reset: () => fake(s.form).dispatch('reset'),
  };
}

describe('result lines', () => {
  test('the name first, then what the place is and where', () => {
    expect(resultLines(LONG[0])).toEqual({ name: 'Long Lake', where: 'Lake in Itasca, Minnesota' });
    expect(resultLines(LONG[1])).toEqual({ name: 'Long Lake', where: 'Town in Hennepin, Minnesota' });
    expect(resultLines(place('Madison, Wisconsin', 'city')).where).toBe('City in Wisconsin');
    expect(resultLines(place('Red Lake', 'reservoir')).where).toBe('Lake');
  });

  test('a kind with no plain word shows the place alone', () => {
    expect(resultLines(place('Itasca State Park, Minnesota', 'nature_reserve'))).toEqual({ name: 'Itasca State Park', where: 'Minnesota' });
  });
});

describe('searching', () => {
  test('one result opens at once; more are listed, up to the limit', async () => {
    const one = setup([LONG[0]]);
    await one.search('Long Lake');
    expect(one.onPick).toHaveBeenCalledWith(LONG[0]);
    const many = setup(Array.from({ length: 9 }, (_, i) => place(`Lake ${i}, Minnesota`)));
    await many.search('Lake');
    expect(many.rows()).toHaveLength(MAX_RESULTS);
    many.reset();
  });

  test('the clear button shows only with text, and empties the box, the list and the message', async () => {
    const t = setup(LONG);
    expect(t.clear.hidden).toBe(true);
    await t.search('Long Lake');
    expect(t.clear.hidden).toBe(false);
    expect(t.rows()).toHaveLength(2);
    t.reset();
    expect(t.clear.hidden).toBe(true);
    expect(t.s.input.value).toBe('');
    expect(t.rows()).toEqual([]);
  });

  test('after going back from a lake the list is there again; clearing forgets it', async () => {
    const t = setup(LONG);
    await t.search('Long Lake');
    t.s.dispose();
    const back = setup([]);
    expect(back.s.input.value).toBe('Long Lake');
    expect(back.rows()).toHaveLength(2);
    back.reset();
    expect(setup([]).rows()).toEqual([]);
  });

  test('no result and a failure each say so in the status line', async () => {
    const none = setup([]);
    await none.search('zzz');
    expect(fake(none.s.status).textContent).toBe(WORDS.noResults);
    expect(fake(none.s.status).children.map((e) => [e.tagName, e.textContent])).toEqual([['STRONG', 'Nilas found no lake or town with that name.']]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = setup(new TypeError('Failed to fetch'));
    await down.search('zzz');
    expect(fake(down.s.status).textContent).toBe(WORDS.searchFailed);
    warn.mockRestore();
  });
});
