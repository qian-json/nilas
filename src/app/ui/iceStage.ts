// The stage: the 3D cut through the ice (loaded on demand), the flat cut for browsers without
// WebGL, and whatever sits on top of them (the status box).
import type { IceDay, IceStory } from '../../core/types';
import { growthSeconds } from '../scene/layout';
import { h, prefersStill } from './dom';
import { createFlatCut } from './flatCut';
import type { NightWindow } from './flow';

interface SceneHandle { setStory(s: IceStory): void; setDay(i: number, opts?: { immediate?: boolean }): void; resize(): void; dispose(): void }

export interface IceStage {
  el: HTMLDivElement;
  setStory(story: IceStory, win: NightWindow): void;
  /** Forgets the story; the last ice drawn stays until the next one. */
  clear(): void;
  /** Shows night i. immediate: jump there without the growth animation (while dragging). */
  showDay(i: number, day: IceDay | undefined, immediate: boolean): void;
  /** True once the 3D scene has loaded, or has failed and the flat cut stands in. */
  ready(): boolean;
  /** Seconds the 3D growth to night today takes; 0 when nothing animates. */
  settle(story: IceStory, today: number): number;
  dispose(): void;
}

/** onReady runs once, when the scene loads or fails. */
export function createIceStage(over: HTMLElement, onReady: () => void): IceStage {
  const canvas = h('canvas', { class: 'scene', 'aria-hidden': 'true' });
  const flat = createFlatCut();
  const el = h('div', { class: 'stage' }, canvas, flat.el, over);
  let scene: SceneHandle | null = null;
  let story: IceStory | null = null;
  let day = 0;
  let disposed = false;
  let ro: ResizeObserver | null = null;

  import('../scene/index')
    .then(({ createIceScene }) => {
      if (disposed) return;
      scene = createIceScene(canvas);
      if (story) {
        scene.setStory(story);
        scene.setDay(day);
      }
      onReady();
      ro = new ResizeObserver(() => scene?.resize());
      ro.observe(el);
    })
    .catch((e) => {
      // No WebGL: draw the same layers flat.
      console.warn(e);
      canvas.hidden = true;
      flat.el.hidden = false;
      onReady();
    });

  return {
    el,
    setStory(s, win) {
      story = s;
      flat.setStory(s, win);
      scene?.setStory(s);
    },
    clear() {
      story = null;
    },
    showDay(i, d, immediate) {
      flat.show(d);
      day = i;
      if (!d) return;
      scene?.setDay(i, { immediate });
    },
    ready: () => scene !== null || !!canvas.hidden,
    settle: (s, today) => (scene && !canvas.hidden && !prefersStill() ? growthSeconds(s, today) : 0),
    dispose() {
      disposed = true;
      ro?.disconnect();
      scene?.dispose();
      scene = null;
    },
  };
}
