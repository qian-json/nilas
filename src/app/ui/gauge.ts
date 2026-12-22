// The small bar in a lake list: the day chart laid on its side. The water line is at the left end, full
// colour runs to the low estimate, the pale part to the high one, and the red mark is 4 inches.
// Every bar in a list has one scale, so the rows compare.
import { THRESHOLDS_CM } from '../../core/ice/params';
import { h, setVars } from './dom';

/** What a bar needs from a result: the low and high estimate in cm; null with no ice or no estimate. */
export interface GaugeRange { low: number | null; high: number | null }

/** The least depth the shared scale covers, cm (12 inches). */
const SCALE_MIN_CM = 30.48;

/** The depth at the right end of every bar in a list, cm. */
export function sharedScale(rows: readonly { result: GaugeRange | null }[]): number {
  return Math.max(SCALE_MIN_CM, ...rows.map((r) => (r.result?.high ?? 0) * 1.05));
}

const pct = (x: number) => `${(Math.min(1, Math.max(0, x)) * 100).toFixed(2)}%`;

/** The bar: ice from the low to the high estimate, on a track of scaleCm. Decoration for the text beside it. */
export function gauge(result: GaugeRange | null, scaleCm: number): HTMLElement {
  const el = h('span', { class: 'gauge', 'aria-hidden': 'true' }, h('span', { class: 'g-low' }), h('span', { class: 'g-range' }), h('span', { class: 'g-min' }));
  if (result?.high) el.setAttribute('data-ice', '');
  setVars(el, {
    '--g-low': pct((result?.low ?? 0) / scaleCm),
    '--g-high': pct((result?.high ?? 0) / scaleCm),
    '--g-min': pct(THRESHOLDS_CM.walk / scaleCm),
  });
  return el;
}
