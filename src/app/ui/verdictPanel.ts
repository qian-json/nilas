// The readout, the same on every layout: the lake name, today's answer in one sentence at the large
// type step, the band (low, middle and high, inches and cm), on other days than today a line that
// says the answer is for today, the full verdict sentences, the line that says which day is shown,
// and the freeze-up line. On phones mobile.css dissolves the box and puts the ice between the band
// and the rest; the DOM order (the screen reader order) stays the same.
import type { IceStory } from '../../core/types';
import type { BandReadout } from './bandReadout';
import { h, setText, setVars } from './dom';
import { freezeText, iceAmountText, rangeParts } from './format';
import { shortAnswer, type EstimateName } from './screenState';
import { SAY, WORDS, answerSentences } from './words';

/** Extra time after the verdict's reveal before the fallback timer shows it anyway, in ms. */
const REVEAL_SLACK_MS = 600;

export interface VerdictPanel {
  el: HTMLElement;
  /** name: the lake's name, or null. today: the day the estimate is for. */
  show(name: string | null, story: IceStory, today: string, state: EstimateName): void;
  /**
   * away: a night other than the answer's day is shown, so the answer steps back to grey. note: the
   * line above the full answer that names the answer's day and the shown day (answerDayText in
   * format.ts); shown only while away.
   */
  setAway(away: boolean, note?: string | null): void;
  /** Hides the answer until reveal runs. */
  hold(): void;
  /** Lands the answer after settle seconds (the ice growth to today). Does nothing unless held. */
  reveal(settle: number): void;
  clear(): void;
  dispose(): void;
}

/** how: the link under the answer that opens the sheet "How Nilas estimates the ice, and its limits" (howSheet.ts). */
export function createVerdictPanel(band: BandReadout, how: HTMLElement | null = null): VerdictPanel {
  const title = h('h1', { class: 'title' });
  const short = h('p', { class: 'short' });
  const verdict = h('p', { class: 'verdict' });
  // Says the full answer is for today while the band shows another day (hidden on today).
  const answerDay = h('p', { class: 'answer-day', hidden: '' });
  const freeze = h('p', { class: 'freeze' });
  const el = h('section', { class: 'readout', hidden: '' }, title, short, band.el, answerDay, verdict, how, band.when, freeze);
  /** Both carry today's answer and land together when the ice has grown. */
  const statements = [verdict, short];
  let revealTimer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = () => {
    if (revealTimer !== null) clearTimeout(revealTimer);
    revealTimer = null;
  };

  return {
    el,
    show(name, story, today, state) {
      setText(title, name ?? WORDS.unnamed);
      // The verdict is about today, so it takes today's band, the band it came from. answerSentences
      // gives the held-back sentence when the safety review held the answer back, then each caution.
      const p = story.today ? rangeParts(story.today.ice) : null;
      const low = p ? SAY.iceLow(p.inLo, p.cmLo) : undefined;
      setText(verdict, answerSentences(story, story.today ? iceAmountText(story.today.ice) : null, low).join(' '));
      setText(short, shortAnswer(state));
      for (const s of statements) s.dataset.verdict = story.verdict;
      setText(freeze, freezeText(story, today));
      el.hidden = false;
    },
    setAway(away, note = null) {
      const line = away && note ? note : '';
      el.classList.toggle('away', away);
      setText(answerDay, line);
      answerDay.hidden = !line;
    },
    hold() {
      stopTimer();
      for (const s of statements) {
        s.classList.remove('land');
        s.classList.add('hold');
      }
    },
    reveal(settle) {
      if (!verdict.classList.contains('hold')) return;
      for (const s of statements) {
        setVars(s, { '--settle': `${settle.toFixed(2)}s` });
        s.classList.remove('hold');
      }
      void verdict.offsetWidth;
      for (const s of statements) s.classList.add('land');
      // A page in the background may not run the animation; the sentences must not stay hidden.
      revealTimer = setTimeout(() => {
        revealTimer = null;
        for (const s of statements) s.classList.remove('land');
      }, settle * 1000 + REVEAL_SLACK_MS);
    },
    clear() {
      setText(title, '');
      setText(answerDay, '');
      answerDay.hidden = true;
      el.hidden = true;
    },
    dispose: stopTimer,
  };
}
