// The estimate for the shown day: a label that says it is an estimate and for which day, then the
// low, middle and high estimate, each in inches and cm. Screen readers hear one sentence per number
// (the columns are hidden from them). Without ice the three columns give way to "No ice".
// Also the line that says which day is shown and whether it comes from the forecast.
import type { IceDay } from '../../core/types';
import { h, setText } from './dom';
import { bandAriaText, bandText, dayKind, dayLabel, dayText, type BandParts } from './format';
import { BAND_WORDS, WORDS } from './words';

export interface BandReadout {
  /** The label, the three numbers (or "No ice") and the screen reader sentences. */
  el: HTMLElement;
  /** Which day the band is for, and whether it comes from the forecast. */
  when: HTMLParagraphElement;
  /** today: the day the estimate is for. */
  show(day: IceDay | undefined, today: string): void;
}

const ENDS: readonly (keyof BandParts)[] = ['low', 'mid', 'high'];

let nextId = 0;

export function createBandReadout(): BandReadout {
  const labelId = `band-label-${++nextId}`;
  const label = h('p', { class: 'band-label', id: labelId });
  const said = h('p', { class: 'sr-only' });
  const cells = ENDS.map((end) => {
    const inches = h('span', { class: 'v' });
    const cm = h('span', { class: 'cm' });
    const cell = h('div', { class: `cell ${end}` }, h('dt', null, BAND_WORDS[end]), h('dd', null, inches, cm));
    return { end, cell, inches, cm };
  });
  const list = h('dl', { class: 'band-cells', 'aria-hidden': 'true' }, ...cells.map((c) => c.cell));
  const none = h('p', { class: 'band-none', 'aria-hidden': 'true', hidden: '' }, WORDS.noIce);
  const el = h('div', { class: 'band', role: 'group', 'aria-labelledby': labelId }, label, list, none, said);
  const when = h('p', { class: 'when' });

  return {
    el,
    when,
    show(day, today) {
      const kind = day ? dayKind(day, today) : 'today';
      setText(label, BAND_WORDS.label(kind, day ? dayLabel(day.date) : dayLabel(today)));
      const t = day?.frozen ? bandText(day.ice) : null;
      for (const c of cells) {
        setText(c.inches, t ? t[c.end].inches : '');
        setText(c.cm, t ? t[c.end].cm : '');
      }
      list.hidden = !t;
      none.hidden = !!t;
      el.dataset.ice = t ? 'some' : 'none';
      setText(said, day?.frozen ? bandAriaText(day.ice) : WORDS.noIce);
      setText(when, day ? dayText(day, today) : '');
      el.classList.toggle('fc', kind === 'forecast');
      when.classList.toggle('fc', kind === 'forecast');
    },
  };
}
