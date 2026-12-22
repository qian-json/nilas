// The block: the 3D cut through the ice (loaded on demand), the flat cut for browsers without WebGL,
// and the key under them. The scene loads only when a story with ice is shown.
import type { IceDay, IceStory } from '../../core/types';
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
  const el = h('figure', { class: 'ice' }, h('div', { class: 'stage-box' }, stage, dayName), h('figcaption', { class: 'key' }, `${BLOCK_WORDS.key} ${BLOCK_WORDS.red}`));
  let scene: SceneHandle | null = null;
  let asked = false;
  let story: IceStory | null = null;
  let day = 0;
  let disposed = false;
  let ro: ResizeObserver | null = null;

  function load(): void {
    if (asked) return;
    asked = true;
    import('../scene/index')
      .then(({ createIceScene }) => {
        if (disposed) return;
        scene = createIceScene(canvas);
        if (story) {
          scene.setStory(story);
          scene.setDay(day);
        }
        ro = new ResizeObserver(() => scene?.resize());
        ro.observe(stage);
      })
      .catch((e) => {
        // No WebGL: draw the same layers flat.
        console.warn(e);
        canvas.hidden = true;
        flat.el.hidden = false;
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
      flat.show(d);
      day = i;
      dayName.hidden = !away || !d;
      if (!d) return;
      setText(dayName, dayLabelLong(d.date));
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
