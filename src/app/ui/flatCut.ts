// A flat cut through the ice, for browsers without WebGL. It shows what the 3D block shows: ice down to
// the low estimate, a pale range to the high estimate, water below, and the 4 inch line.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceDay, IceStory } from '../../core/types';
import { h, setVars } from './dom';
import type { NightWindow } from './flow';
import { CHART_WORDS } from './words';

export interface FlatCut {
  el: HTMLDivElement;
  /** Sets the depth scale from the deepest night in the window. */
  setStory(s: IceStory, w: NightWindow): void;
  show(d: IceDay | undefined): void;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

export function createFlatCut(): FlatCut {
  const low = h('span', { class: 'f-label low' }, h('span', null, CHART_WORDS.low));
  const high = h('span', { class: 'f-label high' }, h('span', null, CHART_WORDS.high));
  const el = h('div', { class: 'flat', hidden: '', 'aria-hidden': 'true' },
    h('span', { class: 'f-snow' }), h('span', { class: 'f-low' }), h('span', { class: 'f-range' }),
    h('span', { class: 'f-walk' }, h('span', null, CHART_WORDS.minimum)), low, high,
  );
  let depth = THRESHOLDS_CM.walk * 2.5; // cm shown below the surface

  return {
    el,
    setStory(s, w) {
      const hi = Math.max(0, ...s.days.slice(w.first, w.last + 1).map((d) => (d.frozen ? d.ice.high : 0)));
      depth = Math.max(THRESHOLDS_CM.walk * 1.8, hi * 1.2);
      setVars(el, { '--walk': pct(THRESHOLDS_CM.walk / depth) });
    },
    show(d) {
      const f = (c: number) => pct(clamp(c / depth, 0, 1));
      const lo = d?.frozen ? Math.max(0, d.ice.low) : 0;
      const hi = d?.frozen ? Math.max(0, d.ice.high) : 0;
      setVars(el, { '--snow': f(d?.frozen ? d.snowOnTopCm : 0), '--lo': f(lo), '--hi': f(hi) });
      // A label closer than 1.5 cm to the 4 inch label steps aside; the key under the drawing names the parts.
      const near = (cm: number) => Math.abs(cm - THRESHOLDS_CM.walk) < 1.5;
      low.hidden = near(lo) || hi - lo < 1.5;
      high.hidden = near(hi) || hi <= 0;
    },
  };
}
