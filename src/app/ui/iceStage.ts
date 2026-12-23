// The picture on the lake screen: the ice cut open (ice/cut.ts, loaded on demand), the flat cut for
// browsers without WebGL 2, and the key under them. It loads only when a story with ice is shown.
import type { IceDay, IceStory } from '../../core/types';
import { RANGE_KEY } from '../ice/depths';
import { h, setText } from './dom';
import { createFlatCut } from './flatCut';
import type { NightWindow } from './flow';
import { dayLabel, dayLabelLong, iceAmountText } from './format';
import { BLOCK_WORDS } from './words';

interface SceneHandle { setStory(s: IceStory): void; setDay(i: number, opts?: { immediate?: boolean }): void; resize(): void; dispose(): void }

export interface IceStage {
  /** <figure class="ice">: .stage-box (.stage with the canvas or flat cut, .stage-day) and .key. */
  el: HTMLElement;
  /** The drawing itself, for sideways drags. */
  stage: HTMLElement;
  setStory(story: IceStory, win: NightWindow): void;
  /** Forgets the story. */
  clear(): void;
  /**
   * Shows day i. immediate: jump there without the growth animation (while dragging).
   * away: day i is not the day of the answer, so the drawing names its day.
   */
  showDay(i: number, day: IceDay | undefined, immediate: boolean, away?: boolean): void;
  dispose(): void;
}

export function createIceStage(): IceStage {
  const canvas = h('canvas', { class: 'scene', 'aria-hidden': 'true' });
  const flat = createFlatCut();
  const stage = h('div', { class: 'stage', role: 'img' }, canvas, flat.el);
  const dayName = h('p', { class: 'stage-day', hidden: '' });
  // The red line, the snow and the two ends have their names in the drawing, so the key says only what the hatched part is.
  const key = h('figcaption', { class: 'key' }, RANGE_KEY);
  const el = h('figure', { class: 'ice' }, h('div', { class: 'stage-box' }, stage, dayName), key);
  let scene: SceneHandle | null = null;
  let asked = false;
  let story: IceStory | null = null;
  let day = 0;
  let shown: IceDay | undefined;
  let disposed = false;
  let ro: ResizeObserver | null = null;

  function load(): void {
    if (asked) return;
    asked = true;
    const goFlat = () => {
      if (disposed) return;
      scene?.dispose();
      scene = null;
      ro?.disconnect();
      canvas.hidden = true;
      flat.el.hidden = false;
      flat.show(shown);
      ro = new ResizeObserver(() => flat.show(shown));
      ro.observe(stage);
    };
    import('../ice/cut')
      .then(({ createIceCut }) => {
        if (disposed) return;
        scene = createIceCut(canvas, goFlat);
        if (story) {
          scene.setStory(story);
          scene.setDay(day);
        }
        ro = new ResizeObserver(() => scene?.resize());
        ro.observe(stage);
      })
      .catch((e) => {
        // No WebGL 2: draw the same layers flat.
        console.warn(e);
        goFlat();
      });
  }

  return {
    el,
    stage,
    setStory(s, win) {
      story = s;
      flat.setStory(s, win);
      scene?.setStory(s);
      load();
    },
    clear() {
      story = null;
    },
    showDay(i, d, immediate, away = false) {
      shown = d;
      flat.show(d);
      day = i;
      dayName.hidden = !away || !d;
      if (!d) return;
      setText(dayName, dayLabelLong(d.date));
      setText(key, d.frozen && d.ice.high > 0 ? RANGE_KEY : BLOCK_WORDS.none);
      stage.setAttribute('aria-label', BLOCK_WORDS.alt(dayLabel(d.date), d.frozen ? iceAmountText(d.ice) : null));
      scene?.setDay(i, { immediate });
    },
    dispose() {
      disposed = true;
      ro?.disconnect();
      scene?.dispose();
      scene = null;
    },
  };
}
