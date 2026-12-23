// The cut through the ice on the lake screen: the same picture as on the home screen, for one lake and one
// day. The ice is full down to the low estimate and hatched from there to the high estimate. One red
// line marks 4 inches. When a story loads, the ice grows from freeze-up to the day of the answer. The
// names of the depths are HTML beside their lines. Only the ice moves.
import { THRESHOLDS_CM } from '../../core/ice/params';
import type { IceStory } from '../../core/types';
import {
  clampDay, dodgeLabels, easeOutCubic, edgeLabels, growMs, growthAt, growthStartIndex, LAYER_LABELS, sampleAt, startDayIndex, tweenSeconds,
} from './depths';
import { lakeCut, type CutView } from './camera';
import { createIceStage } from './stage';

export interface IceCut {
  setStory(s: IceStory): void;
  /** Shows day i. immediate: jump there (while dragging); the day may be between two days. */
  setDay(i: number, opts?: { immediate?: boolean }): void;
  resize(): void;
  dispose(): void;
}

const CM_PER_IN = 2.54;
const LABEL_PX = 28;
/** Under this much ice, cm, there is nothing to name. */
const MIN_CM = 0.3;

type Move = { from: number; to: number; start: number; ms: number; grow: boolean };

const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The most ice and the most snow of a season, inches. The 4 inch line always has room. */
export function seasonDepth(story: IceStory): { deepest: number; snow: number } {
  const days = story.days.filter((d) => d.frozen);
  return {
    deepest: Math.max(THRESHOLDS_CM.walk * 1.5, ...days.map((d) => d.ice.high)) / CM_PER_IN,
    snow: Math.max(0, ...days.map((d) => d.snowOnTopCm)) / CM_PER_IN,
  };
}

/** Throws when the browser has no WebGL 2. onLost runs when the picture is lost later. */
export function createIceCut(canvas: HTMLCanvasElement, onLost: () => void): IceCut {
  const stage = createIceStage(canvas, onLost);
  if (!stage) throw new Error('WebGL 2 is not available');
  const mark = (cls: string) => {
    const p = document.createElement('p');
    p.className = `stage-mark ${cls}`;
    p.setAttribute('aria-hidden', 'true');
    canvas.after(p);
    return p;
  };
  const min = mark('min');
  const top = mark('snow');
  const low = mark('low');
  const high = mark('high');
  top.textContent = LAYER_LABELS.snow;
  min.textContent = `4 in (${THRESHOLDS_CM.walk} cm)`;

  let story: IceStory | null = null;
  let cut: CutView = lakeCut(6, 0);
  let shown = 0;
  let asked: number | null = null;
  let move: Move | null = null;
  let frame = 0;

  function paint(): void {
    if (!story) return;
    const s = sampleAt(story, shown);
    const ice = s.high >= MIN_CM;
    stage!.draw({
      view: cut.view,
      shown: { day: 0, low: s.low / CM_PER_IN, high: ice ? s.high / CM_PER_IN : 0, snow: s.low > 0 ? s.snow / CM_PER_IN : 0, drill: 0, cut: 1 },
      plain: !ice,
    });
    const h = canvas.clientHeight || 1;
    const y = (cm: number) => cut.at(cm / CM_PER_IN) * h;
    min.hidden = high.hidden = !ice;
    low.hidden = !ice || s.low < MIN_CM;
    min.style.top = `${y(THRESHOLDS_CM.walk).toFixed(1)}px`;
    const words = edgeLabels(s.low, s.high);
    low.textContent = words.low;
    high.textContent = words.high;
    // Snow is not ice: it has its name, and every depth starts under it.
    top.hidden = low.hidden || s.snow < MIN_CM;
    const right = [{ el: top, at: -s.snow / 2 }, { el: low, at: s.low }, { el: high, at: s.high }].filter((m) => !m.el.hidden);
    dodgeLabels(right.map((m) => y(m.at)), LABEL_PX, 0, h).forEach((px, i) => { right[i].el.style.top = `${px.toFixed(1)}px`; });
  }

  function tick(now: number): void {
    frame = 0;
    if (move) {
      const t = now - move.start;
      shown = move.grow ? growthAt(t, move.from, move.to, move.ms) : move.from + (move.to - move.from) * easeOutCubic(t / move.ms);
      if (t >= move.ms) {
        shown = move.to;
        move = null;
      } else ask();
    }
    paint();
  }
  const ask = () => { if (!frame) frame = requestAnimationFrame(tick); };

  return {
    setStory(s) {
      story = s;
      const { deepest, snow } = seasonDepth(s);
      cut = lakeCut(deepest, snow);
      const to = clampDay(s, asked ?? startDayIndex(s));
      const from = Math.min(growthStartIndex(s), to);
      const grows = !still() && to - from >= 1;
      shown = grows ? from : to;
      move = grows ? { from, to, start: performance.now(), ms: growMs(to - from), grow: true } : null;
      ask();
    },
    setDay(i, opts) {
      const to = story ? clampDay(story, i, opts?.immediate) : i;
      asked = to;
      if (!story) return;
      // The day the growth already runs to changes nothing.
      if (move?.to === to && !opts?.immediate) return;
      const ms = opts?.immediate || still() ? 0 : tweenSeconds(shown, to) * 1000;
      move = ms ? { from: shown, to, start: performance.now(), ms, grow: false } : null;
      if (!ms) shown = to;
      ask();
    },
    resize: ask,
    dispose() {
      cancelAnimationFrame(frame);
      stage.dispose();
      for (const m of [min, top, low, high]) m.remove();
    },
  };
}
