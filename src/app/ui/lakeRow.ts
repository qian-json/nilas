// A lake in a list: its name and its answer first, then its place and range, and a bar on a scale that
// every row shares, so the rows compare. The red mark on the bar is 4 inches.
import type { Band, Verdict } from '../../core/types';
import { h } from './dom';
import { rangeParts } from './format';
import { gauge } from './gauge';
import { ANSWER_WORDS, HOME_WORDS, ROW_ANSWER, WORDS } from './words';

export { gauge, sharedScale } from './gauge';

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
    h('span', { class: 'verdict' }, r ? ROW_ANSWER[r.verdict] : HOME_WORDS.noResult), ' ',
    h('span', { class: 'where' }, row.where), ' ',
    h('span', { class: 'amount' }, r ? rowRange(r) : ''),
    gauge(r, scaleCm),
  );
  b.addEventListener('click', onOpen);
  return h('li', null, b);
}
