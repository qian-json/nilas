// The coloured field at the top of the lake screen: back and share, the lake's name, today's answer
// and the range. While the lake loads the field freezes over (ice/freeze.ts); when a load fails it says so on
// the frost colour.
import { createFreeze } from '../ice/freeze';
import type { Answer } from './answer';
import { h, prefersStill, setText } from './dom';
import { icon, iconButton } from './icons';
import type { StatusAction, StatusView } from './screenState';
import { WORDS } from './words';

/** How long the copy confirmation stays, in ms. */
const COPIED_MS = 4000;

/** How much of the field is ice at the end of each step: the lake, the weather, the estimate. */
const FROZEN = [0.4, 0.85, 1] as const;

const ACTION_LABEL: Record<StatusAction, string> = { retry: WORDS.retry, sample: WORDS.showSample };

export interface AnswerField {
  /** <header class="field" data-tone="stop | drill | water | frost">. */
  el: HTMLElement;
  /** Shows today's answer. name: the lake's name, or null. */
  showAnswer(name: string | null, a: Answer): void;
  /** Shows a load step or a failure. name: the lake's name when it is known before the lookup ends. */
  showStatus(view: StatusView, name: string | null): void;
  /** Shows the share button. link: the address to copy, or null to hide the button. */
  setLink(link: (() => string) | null): void;
  /** Shows the save button. toggle: saves the lake or takes it off the list, and says which. Null hides the button. */
  setSave(save: { on: boolean; toggle(): boolean } | null): void;
  dispose(): void;
}

export function createAnswerField(onBack: () => void, onAction: (a: StatusAction) => void): AnswerField {
  const back = h('button', { type: 'button', class: 'back', 'aria-label': WORDS.backLabel }, icon('back'), h('span', null, WORDS.back));
  const copied = h('p', { class: 'copied', role: 'status' });
  const share = iconButton('share', WORDS.share, 'share');
  share.hidden = true;

  const saveText = h('span');
  const save = h('button', { type: 'button', class: 'save' }, icon('save'), saveText);
  save.hidden = true;

  const name = h('h1', { class: 'lake-name' });
  const answer = h('p', { class: 'answer' });
  const inches = h('span', { class: 'in' });
  const cm = h('span', { class: 'cm' });
  const range = h('p', { class: 'range' }, inches, ' ', cm);
  const sub = h('p', { class: 'sub' });
  const msg = h('p', { class: 'msg' });
  const acts = h('div', { class: 'acts' });
  // One live region: a screen reader hears each load step, then the answer.
  const body = h('div', { class: 'field-body', 'aria-live': 'polite' }, name, answer, range, sub, msg);
  const el = h('header', { class: 'field', 'data-tone': 'frost' }, h('div', { class: 'bar' }, back, copied, save, share), body, acts);
  const freeze = createFreeze(prefersStill());
  el.append(freeze.el);
  let step = 0;

  let link: (() => string) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  /** Sets a line's text and hides the line when there is none. */
  function line(p: HTMLElement, text: string | null): void {
    setText(p, text ?? '');
    p.hidden = !text;
  }

  let toggle: (() => boolean) | null = null;
  function showSaved(on: boolean): void {
    save.setAttribute('aria-pressed', String(on));
    setText(saveText, on ? WORDS.saved : WORDS.save);
  }
  save.addEventListener('click', () => { if (toggle) showSaved(toggle()); });
  back.addEventListener('click', () => onBack());
  share.addEventListener('click', async () => {
    if (!link) return;
    const url = link();
    try {
      await navigator.clipboard.writeText(url);
      setText(copied, WORDS.copied);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        setText(copied, '');
      }, COPIED_MS);
    } catch {
      window.prompt(WORDS.sharePrompt, url);
    }
  });

  for (const p of [name, answer, range, sub, msg]) p.hidden = true;

  return {
    el,
    showAnswer(lake, a) {
      el.setAttribute('data-tone', a.tone);
      el.classList.remove('busy');
      if (step) freeze.smash();
      step = 0;
      line(msg, null);
      acts.replaceChildren();
      line(name, lake ?? WORDS.unnamed);
      line(answer, a.headline);
      setText(inches, a.range?.inches ?? '');
      setText(cm, a.range ? `(${a.range.cm})` : '');
      range.hidden = !a.range;
      line(sub, a.sub);
    },
    showStatus(view, lake) {
      el.setAttribute('data-tone', 'frost');
      el.classList.toggle('busy', view.busy);
      line(name, lake);
      line(answer, null);
      range.hidden = true;
      line(sub, null);
      line(msg, view.msg);
      if (view.busy) freeze.grow(FROZEN[Math.min(step++, 2)]!);
      else { freeze.clear(); step = 0; }
      acts.replaceChildren(...view.acts.map((a) => {
        const b = h('button', { type: 'button', class: a === 'retry' ? 'btn primary' : 'btn' }, ACTION_LABEL[a]);
        b.addEventListener('click', () => onAction(a));
        return b;
      }));
    },
    setLink(l) {
      link = l;
      share.hidden = !l;
    },
    setSave(s) {
      toggle = s?.toggle ?? null;
      save.hidden = !s;
      if (s) showSaved(s.on);
    },
    dispose() {
      if (timer !== null) clearTimeout(timer);
      freeze.dispose();
    },
  };
}
