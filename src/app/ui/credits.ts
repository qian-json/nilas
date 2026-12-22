// The data credits: one line per data source, each line text with links. The words live in words.ts
// (WORDS.credits); this file only draws them. more.ts puts the lines in a row that opens and keeps a
// short credit visible; the sheet (howSheet.ts) ends with the same lines.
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

/** The credit lines as paragraphs. Links open in a new tab and stay reachable by keyboard. */
export function creditsLines(credits: Credits): HTMLParagraphElement[] {
  return CREDIT_ORDER.map((k) => {
    const p = h('p');
    for (const r of creditRuns(credits[k])) {
      p.append(r.href ? h('a', { href: r.href, target: '_blank', rel: 'noopener' }, r.text) : r.text);
    }
    return p;
  });
}
