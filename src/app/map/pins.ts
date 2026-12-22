// Lakes marked on the map: a small square on the lake in the colour of its answer, and a white sign
// beside it with the lake's name and its result. The list beside the map holds the same lakes for the
// keyboard and for screen readers, so the marks are for the pointer only.
import type { LatLon } from '../../core/types';
import type { Pt } from './geo';

export interface MapPin {
  at: LatLon;
  name: string;
  /** The line under the name: "0 to 7 inches", or a place. May be empty. */
  note: string;
  /** stop, drill and water are the colours of the answers; none for a place without one. */
  tone: 'stop' | 'drill' | 'water' | 'none';
  onOpen(): void;
}

/** The side of the mark the sign is on; none leaves the mark alone. */
export type Side = 'right' | 'left' | 'none';

export interface SignBox {
  /** The mark, in map pixels. */
  p: Pt;
  /** The size of the sign. */
  w: number;
  h: number;
}

/** From the middle of a mark to its sign, px. */
export const SIGN_GAP = 14;

/** Half the size of a mark with its white edge, px. */
const MARK_R = 10;

interface Rect { x0: number; x1: number; y0: number; y1: number }
const meet = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/**
 * Puts each sign right of its mark, else left of it, where it stays on the map and off the other marks
 * and the signs before it. A sign with no room is left out. first: the index to place before the others;
 * its sign may cover a mark, because the person asked for it.
 */
export function placeSigns(boxes: readonly SignBox[], width: number, first: number | null = null): Side[] {
  const signs: Rect[] = [];
  const marks = boxes.map(({ p }): Rect => ({ x0: p.x - MARK_R, x1: p.x + MARK_R, y0: p.y - MARK_R, y1: p.y + MARK_R }));
  const out: Side[] = boxes.map(() => 'none');

  function place(i: number, coverMarks: boolean): boolean {
    const { p, w, h } = boxes[i];
    for (const side of ['right', 'left'] as const) {
      const x0 = side === 'right' ? p.x + SIGN_GAP : p.x - SIGN_GAP - w;
      const r: Rect = { x0, x1: x0 + w, y0: p.y - h / 2, y1: p.y + h / 2 };
      if (r.x0 < 0 || r.x1 > width || signs.some((s) => meet(r, s))) continue;
      if (!coverMarks && marks.some((m, k) => k !== i && meet(r, m))) continue;
      signs.push(r);
      out[i] = side;
      return true;
    }
    return false;
  }

  if (first !== null && boxes[first] && !place(first, false)) place(first, true);
  boxes.forEach((_, i) => {
    if (i !== first) place(i, false);
  });
  return out;
}

/** What shows pins: the map. */
export interface PinTarget {
  /** fit: also move the map so that every pin is on it. */
  showPins(pins: readonly MapPin[], fit: boolean): void;
  /** Marks one pin as the one the pointer or the focus is on in the list. */
  lightPin(i: number | null): void;
}

export interface PinBoard {
  set(pins: readonly MapPin[], fit?: boolean): void;
  light(i: number | null): void;
  /** Joins a map; it gets the pins there are now, and every change. Returns the way to leave. */
  join(map: PinTarget): () => void;
}

/** Holds the pins until the map has loaded. */
export function createPinBoard(): PinBoard {
  let pins: readonly MapPin[] = [];
  let fitted = false;
  let map: PinTarget | null = null;
  return {
    set(next, fit = false) {
      pins = next;
      fitted = fit;
      map?.showPins(next, fit);
    },
    light(i) {
      map?.lightPin(i);
    },
    join(m) {
      map = m;
      m.showPins(pins, fitted);
      return () => {
        if (map === m) map = null;
      };
    },
  };
}

/** The pins of the home screen: home.ts fills it, and the map in layoutDesktop.ts shows it. */
export const homePins = createPinBoard();
