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
  /** The number of its row in the list. The mark shows it, and the sign shows only under the pointer. */
  number?: number;
  onOpen(): void;
}

/** The side of the mark the sign is on; none leaves the mark alone. */
export type Side = 'top' | 'right' | 'left' | 'bottom' | 'none';

export interface SignBox {
  /** The mark, in map pixels. */
  p: Pt;
  /** The size of the sign. */
  w: number;
  h: number;
  /** The mark has a number: it is larger, and its sign shows only when it is asked for. */
  numbered?: boolean;
}

/** A box on the map, in map pixels. */
export interface Rect { x0: number; x1: number; y0: number; y1: number }

/** Where signs may go: on the map, off the boxes of its hint, its buttons and its credit. */
export interface SignRoom { width: number; height: number; keepOff?: readonly Rect[] }

/** From the middle of a mark to its sign, px. */
export const SIGN_GAP = 14;

/** Half the size of a mark with its white edge, px. */
const MARK_R = 10;
const NUMBER_R = 14;

const meet = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/**
 * Numbered marks that would lie on each other stand side by side: a lake and the town named after it are
 * one point on a map of a large area. The first keeps its place, and the next goes to the right of it.
 */
export function spreadMarks(points: readonly Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    let x = p.x;
    for (;;) {
      const hit = out.find((q) => Math.hypot(q.x - x, q.y - p.y) < 2 * NUMBER_R - 2);
      if (!hit) break;
      x = hit.x + 2 * NUMBER_R;
    }
    out.push({ x, y: p.y });
  }
  return out;
}

/**
 * Puts each sign over its mark, like a sign on a post: the map writes a town's name beside or under it.
 * Where that has no room, the sign goes right, left or under. It stays whole on the map and off the other
 * marks and the signs before it. A sign with no room is left out. first: the index to place before the
 * others; its sign may cover a mark, because the person asked for it.
 */
export function placeSigns(boxes: readonly SignBox[], room: SignRoom, first: number | null = null): Side[] {
  const taken: Rect[] = [...(room.keepOff ?? [])];
  const marks = boxes.map(({ p, numbered }): Rect => {
    const r = numbered ? NUMBER_R : MARK_R;
    return { x0: p.x - r, x1: p.x + r, y0: p.y - r, y1: p.y + r };
  });
  const out: Side[] = boxes.map(() => 'none');

  function place(i: number, coverMarks: boolean): boolean {
    const { p, w, h, numbered } = boxes[i];
    const gap = SIGN_GAP + (numbered ? NUMBER_R - MARK_R : 0);
    const mid = { x0: p.x - w / 2, y0: p.y - h / 2 };
    const at: [Side, number, number][] = [
      ['top', mid.x0, p.y - gap - h], ['right', p.x + gap, mid.y0], ['left', p.x - gap - w, mid.y0], ['bottom', mid.x0, p.y + gap],
    ];
    for (const [side, x0, y0] of at) {
      const r: Rect = { x0, x1: x0 + w, y0, y1: y0 + h };
      if (r.x0 < 0 || r.y0 < 0 || r.x1 > room.width || r.y1 > room.height || taken.some((s) => meet(r, s))) continue;
      if (!coverMarks && marks.some((m, k) => k !== i && meet(r, m))) continue;
      taken.push(r);
      out[i] = side;
      return true;
    }
    return false;
  }

  if (first !== null && boxes[first] && !place(first, false)) place(first, true);
  boxes.forEach((b, i) => {
    if (i !== first && !b.numbered) place(i, false);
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
