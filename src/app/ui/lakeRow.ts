// A lake in a list: its name and place, its range, its answer, and a bar on a scale that every row
// shares, so the rows compare. The red mark on the bar is 4 inches.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { Band, Verdict } from '../../core/types';
import { h, setVars } from './dom';
import { rangeParts } from './format';
import { ANSWER_WORDS, HOME_WORDS, ROW_ANSWER, WORDS } from './words';

export interface RowResult {
  verdict: Verdict;
  /** The low and high estimate in cm; null with no ice or no estimate. */
  low: number | null;
  high: number | null;
}

export interface LakeRow {
  name: string;
  /** The place, or the day of the result. */
  where: string;
  /** Null while it is not known. */
  result: RowResult | null;
}

/** The least depth the shared scale covers, cm (12 inches). */
const SCALE_MIN_CM = 30.48;

/** The depth at the right end of every bar in a list, cm. */
export function sharedScale(rows: readonly { result: RowResult | null }[]): number {
  return Math.max(SCALE_MIN_CM, ...rows.map((r) => (r.result?.high ?? 0) * 1.05));
}

const pct = (x: number) => `${(Math.min(1, Math.max(0, x)) * 100).toFixed(2)}%`;

/** The bar: ice from the low to the high estimate, on a track of scaleCm. Decoration for the text beside it. */
export function gauge(result: RowResult | null, scaleCm: number): HTMLElement {
  const el = h('span', { class: 'gauge', 'aria-hidden': 'true' }, h('span', { class: 'g-low' }), h('span', { class: 'g-range' }), h('span', { class: 'g-min' }));
  if (result?.high) el.setAttribute('data-ice', '');
  setVars(el, {
    '--g-low': pct((result?.low ?? 0) / scaleCm),
    '--g-high': pct((result?.high ?? 0) / scaleCm),
    '--g-min': pct(THRESHOLDS_CM.walk / scaleCm),
  });
  return el;
}

/** "10 to 18 in", or "No ice". */
export function rowRange(r: RowResult): string {
  const band: Band | null = r.low !== null && r.high !== null ? { low: r.low, mid: r.low, high: r.high } : null;
  const p = band ? rangeParts(band) : null;
  if (p) return ANSWER_WORDS.inches(p.inLo, p.inHi);
  return r.verdict === 'open-water' ? WORDS.noIce : '';
}

/** One row: a button that opens the lake. */
export function lakeRow(row: LakeRow, scaleCm: number, onOpen: () => void): HTMLLIElement {
  const r = row.result;
  const tone = !r ? 'none' : r.verdict === 'maybe-drill' ? 'drill' : r.verdict === 'open-water' ? 'water' : 'stop';
  const b = h('button', { type: 'button', class: 'lake-row', 'data-tone': tone },
    h('span', { class: 'name' }, row.name), ' ',
    h('span', { class: 'amount' }, r ? rowRange(r) : ''), ' ',
    h('span', { class: 'where' }, row.where), ' ',
    h('span', { class: 'verdict' }, r ? ROW_ANSWER[r.verdict] : HOME_WORDS.noResult),
    gauge(r, scaleCm),
  );
  b.addEventListener('click', onOpen);
  return h('li', null, b);
}
