// A flat cut through the ice, for browsers without WebGL. It shows what the 3D block shows, with the same
// labels: snow, ice down to the low estimate, a pale hatched part to the high estimate, water below, and
// the 4 inch line.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceDay, IceStory } from '../../core/types';
import { dodgeLabels, edgeLabels, LAYER_LABELS, minimumLabel, RANGE_LABEL, rangeLabelDepth } from '../ice/depths';
import { h, setText, setVars } from './dom';
import type { NightWindow } from './flow';

export interface FlatCut {
  el: HTMLDivElement;
  /** Sets the depth scale from the deepest night in the window. */
  setStory(s: IceStory, w: NightWindow): void;
  show(d: IceDay | undefined): void;
}

const LINE_PX = 19;
/** Where the surface sits, and how much of the height the drawn depth takes: --surf and --k in base.css. */
const SURFACE = 0.22;
const DEPTH = 0.7;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pct = (x: number) => `${(x * 100).toFixed(3)}%`;

/**
 * How far each label moves from its line, in px, so that no two touch. The first line of a label sits
 * centred on its line. fracs: each label's depth as a share of the drawn depth.
 */
export function labelShifts(fracs: readonly number[], lines: readonly number[], height: number): number[] {
  // Centre of each label's text: its first line is on the mark, the rest hang below.
  const mid = fracs.map((f, i) => (SURFACE + f * DEPTH) * height + ((lines[i] - 1) * LINE_PX) / 2);
  return dodgeLabels(mid, lines.map((n) => n * LINE_PX), 0, height).map((y, i) => y - mid[i]);
}

export function createFlatCut(): FlatCut {
  const text = () => h('span', null);
  const [low, high, least, snow, zero] = [text(), text(), text(), text(), text()];
  const lowMark = h('span', { class: 'f-label low' }, low);
  const highMark = h('span', { class: 'f-label high' }, high);
  least.append(...minimumLabel(THRESHOLDS_CM.walk).flatMap((t, i) => (i ? [h('br'), t] : [t])));
  least.style.textAlign = 'right';
  setText(snow, LAYER_LABELS.snow);
  setText(zero, LAYER_LABELS.zero);
  const snowMark = h('span', { class: 'f-label' }, snow);
  const zeroMark = h('span', { class: 'f-label' }, zero);
  zeroMark.style.setProperty('top', 'var(--surf)');
  snowMark.style.setProperty('top', 'calc(var(--surf) - var(--snow) * var(--k) / 2)');
  // The same pale ground and slanted lines as the 3D block, with the same words where they fit.
  const zone = h('span', null, RANGE_LABEL);
  const range = h('span', { class: 'f-range' }, zone);
  range.style.setProperty('background', 'repeating-linear-gradient(135deg, var(--c-ice) 0 1.3px, transparent 1.3px 9px), var(--c-frost)');
  for (const [k, v] of [['position', 'absolute'], ['left', '50%'], ['top', '50%'], ['transform', 'translate(-50%, -50%)'], ['padding', '0 var(--s2)'],
    ['background', 'var(--c-frost)'], ['font-size', 'var(--t-small)'], ['font-weight', 'var(--w-ui)'], ['white-space', 'nowrap']]) zone.style.setProperty(k, v);
  for (const el of [low, high, least, snow, zero]) el.style.lineHeight = `${LINE_PX}px`;
  const walk = h('span', { class: 'f-walk' }, least);
  const el = h('div', { class: 'flat', hidden: '', 'aria-hidden': 'true' },
    h('span', { class: 'f-snow' }), h('span', { class: 'f-low' }), range, walk, zeroMark, snowMark, lowMark, highMark,
  );
  // Room for the name of the line beside the drawing.
  el.style.left = '124px';
  let depth = THRESHOLDS_CM.walk * 2.5; // cm shown below the surface
  let day: IceDay | undefined;

  function place(): void {
    const f = (c: number) => clamp(c / depth, 0, 1);
    const ice = day?.frozen && day.ice.high > 0 ? day : null;
    const lo = ice ? Math.max(0, ice.ice.low) : 0;
    const hi = ice ? ice.ice.high : 0;
    const snowCm = ice && lo > 0 ? ice.snowOnTopCm : 0;
    setVars(el, { '--snow': pct(f(snowCm)), '--lo': pct(f(lo)), '--hi': pct(f(hi)) });
    // With no ice there is nothing to measure: no red line, no low, no high.
    walk.hidden = highMark.hidden = !ice;
    lowMark.hidden = !ice || hi - lo < 0.3;
    zeroMark.hidden = !ice || lo <= 0;
    snowMark.hidden = snowCm < 0.3;
    const words = edgeLabels(lo, hi);
    setText(low, words.low);
    setText(high, words.high);
    const on = [
      { el: snow, cm: -snowCm / 2, lines: 1, shown: !snowMark.hidden },
      { el: zero, cm: 0, lines: 1, shown: !zeroMark.hidden },
      { el: low, cm: lo, lines: 1, shown: !lowMark.hidden },
      { el: least, cm: THRESHOLDS_CM.walk, lines: 2, shown: !walk.hidden },
      { el: high, cm: hi, lines: 1, shown: !highMark.hidden },
    ].filter((l) => l.shown);
    const height = el.clientHeight || 300;
    // The words on the range go beside the red line, or away when neither side has room for them.
    const at = rangeLabelDepth(ice && hi > lo ? { top: -lo, bottom: -hi } : null, THRESHOLDS_CM.walk, ((LINE_PX + 6) / (height * DEPTH)) * depth);
    zone.hidden = at === null;
    if (at !== null) zone.style.setProperty('top', pct((at - lo) / (hi - lo)));
    const by = labelShifts(on.map((l) => (l.cm < 0 ? l.cm / depth : f(l.cm))), on.map((l) => l.lines), height);
    on.forEach((l, i) => (l.el.style.transform = `translateY(${by[i].toFixed(1)}px)`));
  }

  return {
    el,
    setStory(s, w) {
      const hi = Math.max(0, ...s.days.slice(w.first, w.last + 1).map((d) => (d.frozen ? d.ice.high : 0)));
      depth = Math.max(THRESHOLDS_CM.walk * 1.8, hi * 1.2);
      setVars(el, { '--walk': pct(THRESHOLDS_CM.walk / depth) });
    },
    show(d) {
      day = d;
      place();
    },
  };
}
