// A lake in a list, and its range in words.
import type { Band, Verdict } from '../../core/types';
import { rangeParts } from './format';
import { ANSWER_WORDS, WORDS } from './words';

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
