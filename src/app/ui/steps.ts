// What to do next, under the picture: numbered steps before a walk on ice, or, on a lake with no ice,
// what to do about ice a person can see. The steps are a sequence, so they carry numbers.
import type { IceStory } from '../../core/types';
import { afterFirst, type Answer } from './answer';
import { h, setText } from './dom';
import { CAUTION_WORDS, HELD_BACK_WORDS, STEP_WORDS } from './words';

export interface Steps {
  /** <section class="steps" data-tone="...">. */
  el: HTMLElement;
  show(story: IceStory, a: Answer): void;
}

/** The heading and the lines for an answer. numbered: the lines are steps in order. */
export function stepsFor(story: Pick<IceStory, 'heldBack'>, a: Pick<Answer, 'tone' | 'picture'>): { heading: string; lines: string[]; numbered: boolean } {
  // The field above says not to walk on any ice, the caution's first sentence, so this starts with the reason.
  if (a.tone === 'water') return { heading: STEP_WORDS.openHeading, lines: [afterFirst(CAUTION_WORDS['ice-on-open-water'])], numbered: false };
  const reason = story.heldBack?.reason;
  if (!a.picture && reason) return { heading: STEP_WORDS.otherHeading, lines: [HELD_BACK_WORDS[reason]], numbered: false };
  const measure = [STEP_WORDS.drill, STEP_WORDS.thin, STEP_WORDS.repeat];
  if (a.tone === 'drill') return { heading: STEP_WORDS.heading, lines: measure, numbered: true };
  return { heading: STEP_WORDS.stopHeading, lines: [reason ? STEP_WORDS.waitHeld : STEP_WORDS.wait, ...measure], numbered: true };
}

export function createSteps(): Steps {
  const heading = h('h2', { id: 'steps-heading' });
  const body = h('div', { class: 'steps-body' });
  const el = h('section', { class: 'steps', 'aria-labelledby': 'steps-heading' }, heading, body);
  return {
    el,
    show(story, a) {
      const s = stepsFor(story, a);
      el.setAttribute('data-tone', a.tone);
      setText(heading, s.heading);
      body.replaceChildren(
        s.numbered ? h('ol', null, ...s.lines.map((t) => h('li', null, t))) : h('p', null, s.lines.join(' ')),
      );
    },
  };
}
