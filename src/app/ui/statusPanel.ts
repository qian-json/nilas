// The status box over the ice: a sentence, optional buttons, and a busy bar while loading.
import { h, setText } from './dom';
import type { StatusAction, StatusView } from './screenState';
import { WORDS } from './words';

export interface StatusPanel {
  el: HTMLDivElement;
  /** Shows a state's view; run is called with the action of a pressed button. */
  show(view: StatusView): void;
  clear(): void;
}

const LABEL: Record<StatusAction, string> = { retry: WORDS.retry, sample: WORDS.showSample };

export function createStatusPanel(run: (a: StatusAction) => void): StatusPanel {
  const msg = h('p', { class: 'msg' });
  const acts = h('div', { class: 'acts' });
  const el = h('div', { class: 'status', 'aria-live': 'polite', hidden: '' }, msg, acts);

  function show(view: StatusView): void {
    setText(msg, view.msg);
    acts.replaceChildren(...view.acts.map((a) => {
      const b = h('button', { type: 'button' }, LABEL[a]);
      b.addEventListener('click', () => run(a));
      return b;
    }));
    el.hidden = !view.msg && view.acts.length === 0;
    el.classList.toggle('busy', view.busy);
  }

  return { el, show, clear: () => show({ msg: '', acts: [], busy: false }) };
}
