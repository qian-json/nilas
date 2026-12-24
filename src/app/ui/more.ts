// The end of a screen: rows that open for more (why this answer, the method, the licenses), and the
// credit line that is always visible.
import { counting } from '../count';
import { creditRuns, creditsLines, type Credits, type CreditPiece } from './credits';
import { h } from './dom';
import { howButton } from './howSheet';
import { icon } from './icons';
import { CREDIT_LINE, MORE_WORDS } from './words';

export interface More {
  /** <section class="more">. */
  el: HTMLElement;
  /** Fills "Why Nilas gives this answer"; null hides the row. */
  setWhy(lines: readonly string[] | null): void;
}

/** A row that opens in place: <details class="row-more">. */
export function moreRow(title: string, ...body: Node[]): HTMLDetailsElement {
  return h('details', { class: 'row-more' },
    h('summary', null, h('span', null, title), icon('down')),
    h('div', { class: 'row-body' }, ...body),
  );
}

/** The short credit with its links, always visible. */
export function creditLine(parts: readonly CreditPiece[] = CREDIT_LINE): HTMLParagraphElement {
  const p = h('p', { class: 'credit-line' });
  for (const r of creditRuns(parts)) {
    p.append(r.href ? h('a', { href: r.href, target: '_blank', rel: 'noopener' }, r.text) : r.text);
  }
  return p;
}

/** onHow opens the sheet "How Nilas estimates the ice, and its limits". */
export function createMore(credits: Credits | null | undefined, onHow?: (opener: HTMLElement) => void): More {
  const why = moreRow(MORE_WORDS.why);
  why.hidden = true;
  const how = onHow ? howButton('row-more how-open', onHow) : null;
  how?.append(icon('next'));
  const licenses = credits ? moreRow(credits.heading, ...creditsLines(credits), ...(counting ? [h('p', null, MORE_WORDS.counts)] : [])) : null;
  const el = h('section', { class: 'more' }, why, how, licenses, creditLine());
  const body = why.children[1];
  return {
    el,
    setWhy(lines) {
      why.hidden = !lines;
      body.replaceChildren(...(lines ?? []).map((t) => h('p', null, t)));
    },
  };
}
