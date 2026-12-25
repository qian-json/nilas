// Right under the answer field: the notice that this is an estimate, the reason for the answer in one
// or two sentences, warnings that apply today, and where the weather came from when it is not live.
import type { Answer } from './answer';
import { h, setText } from './dom';
import { WORDS } from './words';

export interface Lead {
  /** <section class="lead">. The notice shows in every state, also while the lake loads. */
  el: HTMLElement;
  /** badge: the line for saved or sample weather, or null. */
  show(a: Pick<Answer, 'reason' | 'notes'>, badge: string | null): void;
  clear(): void;
}

export function createLead(): Lead {
  const reason = h('p', { class: 'reason' });
  const notes = h('ul', { class: 'notes' });
  const badge = h('p', { class: 'badge' });
  const el = h('section', { class: 'lead' }, reason, notes, h('p', { class: 'notice' }, WORDS.estimateShort), badge);

  function set(why: string | null, lines: readonly string[], from: string | null): void {
    setText(reason, why ?? '');
    reason.hidden = !why;
    notes.replaceChildren(...lines.map((n) => h('li', null, n)));
    notes.hidden = !lines.length;
    setText(badge, from ?? '');
    badge.hidden = !from;
  }
  set(null, [], null);

  return { el, show: (a, from) => set(a.reason, a.notes, from), clear: () => set(null, [], null) };
}
