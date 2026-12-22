// A flat cut through the ice, for browsers without WebGL. Same layers, same reference line.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceDay, IceStory } from '../../core/types';
import { thresholdLabel } from '../scene/layout';
import { h, setVars } from './dom';
import type { NightWindow } from './flow';

export interface FlatCut {
  el: HTMLDivElement;
  /** Sets the depth scale from the deepest night in the window. */
  setStory(s: IceStory, w: NightWindow): void;
  show(d: IceDay | undefined): void;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

export function createFlatCut(): FlatCut {
  const snow = h('span', { class: 'f-snow' });
  const white = h('span', { class: 'f-white' });
  const clear = h('span', { class: 'f-clear' });
  const haze = h('span', { class: 'f-haze' });
  const walk = h('span', { class: 'f-walk' }, h('span', null, thresholdLabel(THRESHOLDS_CM.walk)));
  const el = h('div', { class: 'flat', hidden: '', 'aria-hidden': 'true' }, snow, haze, clear, white, h('span', { class: 'f-surface' }), walk);
  let depth = THRESHOLDS_CM.walk * 2.5; // cm shown below the surface

  return {
    el,
    setStory(s, w) {
      const hi = Math.max(0, ...s.days.slice(w.first, w.last + 1).map((d) => (d.frozen ? d.ice.high : 0)));
      depth = Math.max(THRESHOLDS_CM.walk * 2.5, hi * 1.2);
      setVars(el, { '--walk': pct(THRESHOLDS_CM.walk / depth) });
    },
    show(d) {
      const frozen = !!d?.frozen;
      const mid = frozen ? Math.max(0, d!.ice.mid) : 0;
      const w = frozen ? clamp(d!.whiteIceCm, 0, mid) : 0;
      const f = (c: number) => pct(clamp(c / depth, 0, 1));
      setVars(el, {
        '--snow': f(d ? d.snowOnTopCm : 0),
        '--white': f(w),
        '--clear': f(mid - w),
        '--lo': f(frozen ? d!.ice.low : 0),
        '--hi': f(frozen ? d!.ice.high : 0),
      });
      el.classList.toggle('fc', !!d?.forecast);
    },
  };
}
