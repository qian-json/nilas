// The lakes marked on the home map: where their signs go, and how the lists reach the map.
import { describe, expect, test, vi } from 'vitest';
import { createPinBoard, placeSigns, SIGN_GAP, type MapPin, type PinTarget } from '../../src/app/map/pins';
import { lakePin, placePins } from '../../src/app/ui/home';
import { readRepo } from '../ui/css';

const box = (x: number, y: number, w = 100, h = 40) => ({ p: { x, y }, w, h });

describe('placeSigns', () => {
  test('a sign goes right of its mark, or left where the right side has no room', () => {
    expect(placeSigns([box(50, 100)], 400)).toEqual(['right']);
    expect(placeSigns([box(400 - SIGN_GAP - 100, 100)], 400)).toEqual(['right']);
    expect(placeSigns([box(350, 100)], 400)).toEqual(['left']);
  });

  test('a sign keeps off the other marks and the other signs, or its mark stands alone', () => {
    // The second mark is where the first sign would go on the right.
    expect(placeSigns([box(200, 100), box(230, 105)], 400)).toEqual(['left', 'right']);
    expect(placeSigns([box(200, 100), box(230, 105), box(170, 95)], 400)).toEqual(['none', 'right', 'left']);
    expect(placeSigns([box(200, 100), box(210, 135)], 400)).toEqual(['right', 'left']);
    expect(placeSigns([box(200, 100), box(210, 200)], 400)).toEqual(['right', 'right']);
  });

  test('the mark lit from the list always gets its sign, and the others make room', () => {
    const three = [box(200, 100), box(230, 105), box(170, 95)];
    expect(placeSigns(three, 400, 0)).toEqual(['right', 'none', 'left']);
  });
});

describe('pin board', () => {
  const pin: MapPin = { at: { lat: 1, lon: 2 }, name: 'A', note: '', tone: 'none', onOpen: () => {} };
  const target = () => ({ showPins: vi.fn(), lightPin: vi.fn() }) satisfies PinTarget;

  test('a map that loads later gets the pins that were set before, then every change', () => {
    const b = createPinBoard();
    b.light(0); // no map yet: nothing happens
    b.set([pin], true);
    const m = target();
    const leave = b.join(m);
    expect(m.showPins).toHaveBeenCalledWith([pin], true);
    b.set([]);
    expect(m.showPins).toHaveBeenLastCalledWith([], false);
    b.light(3);
    expect(m.lightPin).toHaveBeenCalledWith(3);
    leave();
    b.set([pin]);
    expect(m.showPins).toHaveBeenCalledTimes(2);
  });
});

describe('what the marks say', () => {
  const at = { lat: 47.49, lon: -94.865 };

  test('a lake with a result has its range and the colour of its answer', () => {
    expect(lakePin({ name: 'L', at, result: { verdict: 'not-yet', low: 0, high: 17 } }, () => {})).toMatchObject({ note: '0 to 7 inches', tone: 'stop' });
    expect(lakePin({ name: 'L', at, result: { verdict: 'open-water', low: null, high: null } }, () => {})).toMatchObject({ note: 'No ice', tone: 'water' });
    expect(lakePin({ name: 'L', at, result: { verdict: 'maybe-drill', low: 26, high: 46 } }, () => {})).toMatchObject({ tone: 'drill' });
    expect(lakePin({ name: 'L', at, result: null }, () => {})).toMatchObject({ note: '', tone: 'none' });
  });

  test('a search result has its name and the first part of its place, and opens that result', () => {
    const found = [{ label: 'Long Lake, Hennepin, Minnesota', center: at, kind: 'lake' }, { label: 'Long Lake', center: at, kind: 'lake' }];
    const onPick = vi.fn();
    const pins = placePins(found, onPick);
    expect(pins.map((p) => [p.name, p.note, p.tone])).toEqual([['Long Lake', 'Hennepin', 'none'], ['Long Lake', '', 'none']]);
    pins[1].onOpen();
    expect(onPick).toHaveBeenCalledWith(found[1]);
  });

  test('the marks repeat the list, so the Tab key and screen readers skip them', () => {
    const src = readRepo('src/app/map/index.ts');
    expect(src).toContain("pinLayer.setAttribute('aria-hidden', 'true')");
    expect(src).toContain('b.tabIndex = -1');
  });
});
