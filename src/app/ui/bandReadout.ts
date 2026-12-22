// The estimate for the shown night: the range in inches and cm, and the line that says which day it is.
import type { IceDay } from '../../core/types';
import { h, setText } from './dom';
import { dayKind, dayText, rangeText } from './format';
import { WORDS } from './words';

export interface BandReadout {
  /** "3 to 6 in  8 to 13 cm", or "No ice". */
  range: HTMLParagraphElement;
  /** Which day the range is for, and whether it comes from the forecast. */
  when: HTMLParagraphElement;
  /** today: the day the estimate is for. */
  show(day: IceDay | undefined, today: string): void;
}

export function createBandReadout(): BandReadout {
  const inches = h('strong', { class: 'in' });
  const cm = h('span', { class: 'cm' });
  const range = h('p', { class: 'range' }, inches, ' ', cm);
  const when = h('p', { class: 'when' });

  return {
    range,
    when,
    show(day, today) {
      if (!day) {
        setText(inches, WORDS.noIce);
        setText(cm, '');
        setText(when, '');
        return;
      }
      const r = day.frozen ? rangeText(day.ice) : null;
      setText(inches, r ? r.inches : WORDS.noIce);
      setText(cm, r ? r.cm : '');
      setText(when, dayText(day, today));
      when.classList.toggle('fc', dayKind(day, today) === 'forecast');
    },
  };
}
