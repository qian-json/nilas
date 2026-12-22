// The lakes marked on the home map: where their signs go, and how the lists reach the map.
import { describe, expect, test, vi } from 'vitest';
import { createPinBoard, placeSigns, SIGN_GAP, spreadMarks, type MapPin, type PinTarget } from '../../src/app/map/pins';
import { lakePin, placePins } from '../../src/app/ui/home';
import { readRepo } from '../ui/css';

const box = (x: number, y: number, w = 100, h = 40) => ({ p: { x, y }, w, h });

const ROOM = { width: 400, height: 400 };

describe('placeSigns', () => {
  test('a sign goes over its mark, then right, left or under it where that has no room', () => {
    expect(placeSigns([box(200, 100)], ROOM)).toEqual(['top']);
    // Too near the top of the map.
    expect(placeSigns([box(200, 30)], ROOM)).toEqual(['right']);
    expect(placeSigns([box(400 - SIGN_GAP - 100, 30)], ROOM)).toEqual(['right']);
    expect(placeSigns([box(350, 30)], ROOM)).toEqual(['left']);
    expect(placeSigns([box(60, 30)], { width: 120, height: 400 })).toEqual(['bottom']);
  });

  test('every sign is whole on the map, or its mark stands alone', () => {
    expect(placeSigns([box(60, 30)], { width: 90, height: 400 })).toEqual(['none']);
    expect(placeSigns([box(50, 100)], ROOM)).toEqual(['top']);
    expect(placeSigns([box(49, 100)], ROOM)).toEqual(['right']);
  });

  test('a sign keeps off the hint, the buttons and the credit of the map', () => {
    const hint = { x0: 0, x1: 260, y0: 0, y1: 50 };
    expect(placeSigns([box(200, 70)], ROOM)).toEqual(['top']);
    expect(placeSigns([box(200, 70)], { ...ROOM, keepOff: [hint] })).toEqual(['right']);
    // The sign on the right would run into the credit.
    const list = { x0: 0, x1: 400, y0: 0, y1: 345 };
    const credit = { x0: 150, x1: 400, y0: 375, y1: 400 };
    expect(placeSigns([box(90, 370)], { ...ROOM, keepOff: [list] })).toEqual(['right']);
    expect(placeSigns([box(90, 370)], { ...ROOM, keepOff: [list, credit] })).toEqual(['none']);
  });

  test('a sign keeps off the other marks and the other signs, or its mark stands alone', () => {
    // The second mark is where the first sign would go.
    expect(placeSigns([box(200, 200), box(210, 165)], ROOM)).toEqual(['right', 'top']);
    expect(placeSigns([box(200, 200), box(210, 200)], ROOM)).toEqual(['top', 'bottom']);
    expect(placeSigns([box(200, 200), box(210, 330)], ROOM)).toEqual(['top', 'top']);
    const crowd = [box(200, 200), box(200, 165), box(235, 200), box(165, 200), box(200, 235)];
    expect(placeSigns(crowd, ROOM)[0]).toBe('none');
  });

  test('the mark lit from the list always gets its sign, and the others make room', () => {
    const crowd = [box(200, 200), box(200, 165), box(235, 200), box(165, 200), box(200, 235)];
    expect(placeSigns(crowd, ROOM, 0)[0]).toBe('top');
  });

  test('a numbered mark shows its sign only while it is lit', () => {
    const two = [{ ...box(200, 200), numbered: true }, { ...box(300, 300), numbered: true }];
    expect(placeSigns(two, ROOM)).toEqual(['none', 'none']);
    expect(placeSigns(two, ROOM, 1)).toEqual(['none', 'top']);
  });
});

describe('spreadMarks', () => {
  test('numbered marks on one point stand side by side, and marks with room stay on their lakes', () => {
    const far = [{ x: 10, y: 10 }, { x: 90, y: 10 }];
    expect(spreadMarks(far)).toEqual(far);
    const out = spreadMarks([{ x: 100, y: 100 }, { x: 101, y: 102 }, { x: 99, y: 99 }]);
    expect(out[0]).toEqual({ x: 100, y: 100 });
    for (const [i, a] of out.entries()) {
      for (const b of out.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(26);
    }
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
    // The number is the one in front of the row in the list.
    expect(pins.map((p) => p.number)).toEqual([1, 2]);
    pins[1].onOpen();
    expect(onPick).toHaveBeenCalledWith(found[1]);
  });

  test('the marks repeat the list, so the Tab key and screen readers skip them', () => {
    const src = readRepo('src/app/map/index.ts');
    expect(src).toContain("pinLayer.setAttribute('aria-hidden', 'true')");
    expect(src).toContain('b.tabIndex = -1');
  });
});
