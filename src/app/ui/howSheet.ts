// The sheet "How Nilas estimates the ice, and its limits": a native <dialog> with the method in three
// sentences, the held-out test as three figures, what Nilas cannot see, the 4-inch and 8-inch lines with
// their sources, and the data credits. app.ts makes one sheet; the home screen, the lake screen's top bar and
// the link under the answer open it. Esc, the Close button and a click on the backdrop close it, and
// the focus goes back to the control that opened it.
import { NAME } from '../../brand';
import { creditRuns, CREDIT_ORDER, type Credits, type CreditPiece } from './credits';
import { h } from './dom';
import { HOW_WORDS, type HeldOutText } from './words';

/**
 * The held-out test the sheet reports: look 3 of notes/accuracy-heldout-looks.md (22 Dec 2026,
 * commit 23ff416, the model the app runs), section "After: held-out lakes (look 3, commit 23ff416)"
 * of notes/accuracy.md. The rough* fields are the untuned first model, scored in the same run on the
 * same readings and dates. README.md "Accuracy" cites the same run. tests/ui/howSheet.test.ts finds
 * every number on its line of the notes when the notes are present. When the model changes, run the
 * held-out test again and replace these numbers, the README table and that test together.
 */
export const HELD_OUT = {
  /** "- look 3, 2026-12-22T14:10:52.106Z, commit 23ff416" in notes/accuracy-heldout-looks.md. */
  look: 3,
  runDate: '2026-12-22',
  commit: '23ff416',
  /** Look 3 section: "on the same 57 lakes, 1,681 readings and 184 dates". */
  lakes: 57,
  readings: 1681,
  freezeDates: 184,
  /** Look 3 thickness table, "All" row: at or below rough / new, bias rough / new (mid minus measured). */
  lowAtOrBelowPct: 98.1,
  roughLowAtOrBelowPct: 97.4,
  midBiasCm: -8.8,
  /** Look 3 ice-on table, "All" row: mean abs rough and new, never froze rough / new. */
  freezeMissDays: 9.7,
  roughFreezeMissDays: 11.8,
  neverFroze: 0,
  roughNeverFroze: 3,
  /** "Ice-on, 184 first-freeze dates on 32 lakes": the same 184 dates. */
  freezeLakes: 32,
  /** Look 3 thickness table, "Finland" row; the held-out side of the "syke" row of the split table. */
  finlandReadings: 1434,
  finlandLakes: 14,
  /** "Held-out North American thickness is now 247 readings on 21 lakes". */
  naReadings: 247,
  naLakes: 21,
  /** "178 of the 247 readings come from 4 inland stations in 10 lake-seasons"; "Every ITP season is 1979-80 to 2015-16". */
  naOldReadings: 178,
  naOldLakes: 4,
  naOldWinters: 10,
  naOldFirstWinter: '1979-80',
  naOldLastWinter: '2015-16',
} as const;

export type HeldOut = typeof HELD_OUT;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];

/** "2026-12-22" as "22 December 2026". */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** A count with thousands separators: 1451 as "1,451". */
const count = (n: number) => n.toLocaleString('en-US');

/** The held-out numbers written out for the sentences in HOW_WORDS.tested. */
export function heldOutText(r: HeldOut = HELD_OUT): HeldOutText {
  return {
    look: count(r.look),
    runDate: longDate(r.runDate),
    lakes: count(r.lakes),
    readings: count(r.readings),
    lowAtOrBelowPct: r.lowAtOrBelowPct.toFixed(1),
    midThinCm: Math.abs(r.midBiasCm).toFixed(1),
    freezeLakes: count(r.freezeLakes),
    freezeDates: count(r.freezeDates),
    freezeMissDays: r.freezeMissDays.toFixed(1),
    neverFroze: count(r.neverFroze),
    roughLowAtOrBelowPct: r.roughLowAtOrBelowPct.toFixed(1),
    roughFreezeMissDays: r.roughFreezeMissDays.toFixed(1),
    roughNeverFroze: count(r.roughNeverFroze),
    finlandReadings: count(r.finlandReadings),
    finlandLakes: count(r.finlandLakes),
    naReadings: count(r.naReadings),
    naLakes: count(r.naLakes),
    naOldReadings: count(r.naOldReadings),
    naOldLakes: count(r.naOldLakes),
    naOldWinters: count(r.naOldWinters),
    naOldFirstWinter: r.naOldFirstWinter,
    naOldLastWinter: r.naOldLastWinter,
  };
}

/** A large number with the rest of its sentence. */
export interface Figure { value: string; rest: string }

/** The held-out test: three figures, then what they leave out, then the first version of the model. */
export const TEST_WORDS = {
  figures: (n: HeldOutText): Figure[] => [
    { value: `${n.lakes} lakes`, rest: `have ${n.readings} readings of measured ice in this test. The model was tuned on other lakes.` },
    { value: `${n.lowAtOrBelowPct}%`, rest: 'of the readings were at or above the low end of the estimate. In the rest, the ice was thinner than the low end.' },
    { value: `${n.freezeMissDays} days`, rest: `is the average error of the freeze-over date, for ${n.freezeDates} dates on ${n.freezeLakes} lakes.` },
  ],
  limits: (n: HeldOutText, midThinIn: string): string[] => [
    `Most of the readings are from Finland: ${n.finlandReadings} of ${n.readings}, on ${n.finlandLakes} lakes.`,
    `North America has ${n.naReadings} readings on ${n.naLakes} lakes, and ${n.naOldReadings} of them are from ${n.naOldLakes} lakes in Canada, in ${n.naOldWinters} winters between ${n.naOldFirstWinter} and ${n.naOldLastWinter}.`,
    'So the test says little about lakes in Canada and the US today.',
    `The middle estimate was ${midThinIn} inches (${n.midThinCm} cm) too thin on average.`,
  ],
  run: (n: HeldOutText): string[] => [
    `This is held-out test ${n.look}, run on ${n.runDate}.`,
    `The first version of ${NAME} had no tuned numbers. On the same lakes, ${n.roughLowAtOrBelowPct}% of the readings were at or above its low end, and its dates were ${n.roughFreezeMissDays} days off on average.`,
  ],
} as const;

/** One section of the sheet: a heading and its paragraphs and list items, each a line of text with links. */
export interface SheetSection {
  id: string;
  heading: string;
  /** Large figures under the heading. */
  figures?: Figure[];
  paras: (readonly CreditPiece[])[];
  list?: (readonly CreditPiece[])[];
  after?: (readonly CreditPiece[])[];
}

/** Everything the sheet says, in order. The credits section is there only when there are credits. */
export function sheetSections(credits: Credits | null, r: HeldOut = HELD_OUT): SheetSection[] {
  const n = heldOutText(r);
  const W = HOW_WORDS;
  const out: SheetSection[] = [
    { id: 'method', heading: W.method.heading, paras: [[W.method.sentences.join(' ')]] },
    {
      id: 'tested', heading: W.tested.heading, figures: TEST_WORDS.figures(n),
      paras: [[TEST_WORDS.limits(n, (Math.abs(r.midBiasCm) / 2.54).toFixed(1)).join(' ')], [TEST_WORDS.run(n).join(' ')]],
    },
    {
      id: 'unseen', heading: W.unseen.heading, paras: [[W.unseen.intro]],
      list: [...W.unseen.items], after: [[W.unseen.action]],
    },
    { id: 'lines', heading: W.lines.heading, paras: [...W.lines.items] },
  ];
  if (credits) {
    out.push({ id: 'credits', heading: credits.heading, paras: CREDIT_ORDER.map((k) => credits[k]) });
  }
  return out;
}

/** The plain text of a line, links included as their text. */
export function lineText(line: readonly CreditPiece[]): string {
  return creditRuns(line).map((r) => r.text).join('');
}

/** The figures of a section: each is one sentence that starts with a large number. */
function figureRow(figures: readonly Figure[]): HTMLElement {
  return h('div', { class: 'sheet-figures', style: 'display: grid; gap: var(--s4)' }, ...figures.map((f) =>
    h('p', null, h('strong', { style: 'display: block; font: var(--w-sign) var(--t-display) / 1.15 var(--font-sign)' }, f.value), ` ${f.rest}`)));
}

/** A line of text with links. Links open in a new tab. */
function line(tag: 'p' | 'li', parts: readonly CreditPiece[]): HTMLElement {
  const el = h(tag);
  for (const r of creditRuns(parts)) {
    el.append(r.href ? h('a', { href: r.href, target: '_blank', rel: 'noopener' }, r.text) : r.text);
  }
  return el;
}

/**
 * A button that opens the sheet, with the sheet's title as its text. A button and not a link,
 * because it opens a dialog and goes to no address.
 */
export function howButton(className: string, onHow: (opener: HTMLElement) => void): HTMLButtonElement {
  const b = h('button', { type: 'button', class: className, 'aria-haspopup': 'dialog' }, HOW_WORDS.title);
  b.addEventListener('click', () => onHow(b));
  return b;
}

export interface HowSheet {
  /** The <dialog>. app.ts puts it next to the screen. */
  el: HTMLDialogElement;
  /** Opens the sheet; the focus returns to opener when it closes. */
  open(opener: HTMLElement | null): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

/** Builds the sheet. It stays closed until open() runs. */
export function createHowSheet(credits: Credits | null, r: HeldOut = HELD_OUT): HowSheet {
  const titleId = 'how-title';
  const close = h('button', { type: 'button', class: 'sheet-close' }, HOW_WORDS.close);
  const body = h('div', { class: 'sheet-body' });
  for (const s of sheetSections(credits, r)) {
    const headId = `how-${s.id}`;
    body.append(
      h('section', { class: `sheet-part sheet-${s.id}`, 'aria-labelledby': headId },
        h('h3', { id: headId }, s.heading),
        s.figures ? figureRow(s.figures) : null,
        ...s.paras.map((p) => line('p', p)),
        s.list ? h('ul', null, ...s.list.map((p) => line('li', p))) : null,
        ...(s.after ?? []).map((p) => line('p', p)),
      ),
    );
  }
  const el = h('dialog', { class: 'sheet', 'aria-labelledby': titleId },
    h('div', { class: 'sheet-inner' },
      h('header', { class: 'sheet-head' }, h('h2', { id: titleId }, HOW_WORDS.title), close),
      body,
    ),
  );

  let opener: HTMLElement | null = null;

  const onClose = () => {
    const back = opener;
    opener = null;
    // The browser moves the focus back too; this covers browsers that do not, and a closed opener.
    if (back && back.isConnected) back.focus();
  };
  const onClick = (e: Event) => {
    // A click on the dialog itself, outside .sheet-inner, is a click on the backdrop.
    if (e.target === el) el.close();
  };
  close.addEventListener('click', () => el.close());
  el.addEventListener('close', onClose);
  el.addEventListener('click', onClick);

  return {
    el,
    open(from) {
      if (el.open) return;
      opener = from;
      el.showModal();
      body.scrollTop = 0;
    },
    close() {
      if (el.open) el.close();
    },
    isOpen: () => el.open,
    dispose() {
      if (el.open) el.close();
      el.removeEventListener('close', onClose);
      el.removeEventListener('click', onClick);
      el.remove();
    },
  };
}
