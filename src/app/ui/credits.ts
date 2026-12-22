// The data credits block: a heading and one line per data source, each line text with links.
// The words live in words.ts (WORDS.credits, owned by the copy track); this file only draws them.
// app.ts passes the credits to the home screen and the lake screen. Without credits nothing renders.
import { h } from './dom';

/** A piece of a credit line: plain text, or text that links to href. The same shape as CreditPart in words.ts. */
export type CreditPiece = string | { readonly text: string; readonly href: string };

/** The credits a screen shows. WORDS.credits fits this shape; its short map credit is not drawn here. */
export interface Credits {
  readonly heading: string;
  readonly osm: readonly CreditPiece[];
  readonly weather: readonly CreditPiece[];
  readonly search: readonly CreditPiece[];
}

/** The order the lines appear in. */
export const CREDIT_ORDER = ['osm', 'weather', 'search'] as const;

/** A credit line as runs of text, each with its link address or null. Empty text is dropped. */
export function creditRuns(parts: readonly CreditPiece[]): { text: string; href: string | null }[] {
  return parts
    .map((p) => (typeof p === 'string' ? { text: p, href: null } : { text: p.text, href: p.href }))
    .filter((r) => r.text !== '');
}

/** One credit line as a paragraph. Links open in a new tab and stay reachable by keyboard. */
function creditLine(parts: readonly CreditPiece[]): HTMLParagraphElement {
  const p = h('p');
  for (const r of creditRuns(parts)) {
    p.append(r.href ? h('a', { href: r.href, target: '_blank', rel: 'noopener' }, r.text) : r.text);
  }
  return p;
}

let nextId = 0;

/** The credits block, or null when there are no credits to show. */
export function creditsBlock(credits: Credits | null | undefined): HTMLElement | null {
  if (!credits) return null;
  const id = `credits-${++nextId}`;
  return h('section', { class: 'credits', 'aria-labelledby': id },
    h('h2', { id, class: 'credits-heading' }, credits.heading),
    ...CREDIT_ORDER.map((k) => creditLine(credits[k])),
  );
}
