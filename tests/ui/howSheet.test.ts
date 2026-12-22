// The sheet "How Nilas estimates the ice, and its limits": what it says, where its numbers come from,
// its dialog labels and its keyboard behaviour (Esc closes it and the focus returns to the opener).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { Credits } from '../../src/app/ui/credits';
import { createHowSheet, heldOutText, HELD_OUT, howButton, lineText, longDate, sheetSections } from '../../src/app/ui/howSheet';
import { createMore } from '../../src/app/ui/more';
import { HOW_LINKS, HOW_WORDS } from '../../src/app/ui/words';
import { readRepo, rule } from './css';
import { fake, installFakeDom, type FakeDocument, type FakeElement } from './fakeDom';

// The shape of WORDS.credits on the copy track, with made-up text.
const CREDITS: Credits = {
  heading: 'Data sources and licenses',
  osm: ['Outlines are ', { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' }, '.'],
  weather: ['Weather by ', { text: 'Open-Meteo.com', href: 'https://open-meteo.com/' }, '.'],
  search: ['Search by ', { text: 'Nominatim', href: 'https://nominatim.org/' }, '.'],
};

/** The bias of the middle estimate in inches: the 8.8 cm of the notes. */
const THIN_IN = (Math.abs(HELD_OUT.midBiasCm) / 2.54).toFixed(1);

/** Every sentence of the sheet as plain text, section by section. */
const sectionText = (credits: Credits | null = null) =>
  Object.fromEntries(sheetSections(credits).map((s) => [s.id,
    [s.heading, ...(s.figures ?? []).map((f) => `${f.value} ${f.rest}`), ...s.paras, ...(s.list ?? []), ...(s.after ?? [])].map((x) => (typeof x === 'string' ? x : lineText(x))).join('\n')]));

/** The wording rules (notes/wording.md) that a sheet sentence can break; copy's full guard runs on integrate. */
function wordingProblems(text: string): string[] {
  const out: string[] = [];
  if (/safe|\bsolid\b|good to go|\btrust|guarantee/i.test(text)) out.push('says the ice will hold');
  if (/[—–]/.test(text)) out.push('dash');
  if (/[→←⇒]|->/.test(text)) out.push('arrow');
  if (/…|\.\.\./.test(text)) out.push('ellipsis');
  if (/~/.test(text)) out.push('tilde');
  if (/\b(maybe|mystery|just|simply|really|very|clearly|magic)\b/i.test(text)) out.push('banned word');
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    if (/^[a-z]{2,}ly$/.test(w) && !['only', 'early', 'daily'].includes(w)) out.push(`-ly word "${w}"`);
  }
  if (/\b[A-Z]{4,}\b/.test(text)) out.push('all capitals');
  return out;
}

describe('what the sheet says', () => {
  test('the sections come in order: method, the test, what Nilas cannot see, the lines, then the credits', () => {
    expect(sheetSections(null).map((s) => s.id)).toEqual(['method', 'tested', 'unseen', 'lines']);
    expect(sheetSections(CREDITS).map((s) => s.id)).toEqual(['method', 'tested', 'unseen', 'lines', 'credits']);
  });

  test('the method is three sentences', () => {
    expect(HOW_WORDS.method.sentences).toHaveLength(3);
    for (const s of HOW_WORDS.method.sentences) expect(s).toMatch(/^[A-Z].*\.$/);
    expect(sectionText().method).toContain('OpenStreetMap');
    expect(sectionText().method).toContain('Open-Meteo');
    expect(sectionText().method).toContain('low end');
  });

  test('it names what Nilas cannot see: springs, currents, pressure ridges, the middle of the lake and the shore', () => {
    const t = sectionText().unseen;
    for (const w of ['springs', 'currents', 'pressure ridges', 'middle of the lake', 'shore']) expect(t).toContain(w);
    expect(t).toContain('Drill a hole and measure the ice before you walk on it.');
  });

  test('the 4-inch and 8-inch lines name the Minnesota DNR and link to its pages', () => {
    const lines = sheetSections(null).find((s) => s.id === 'lines')!;
    const t = sectionText().lines;
    expect(t).toContain('4 inches (10 cm)');
    expect(t).toContain('8-inch (20 cm)');
    expect(t).toContain('Minnesota DNR (Department of Natural Resources)');
    const hrefs = lines.paras.flat().flatMap((p) => (typeof p === 'string' ? [] : [p.href]));
    expect(hrefs).toEqual([HOW_LINKS.dnrEarlyIce, HOW_LINKS.dnrWhiteIce]);
  });

  test('every source link is an https address on an agency site', () => {
    for (const url of Object.values(HOW_LINKS)) expect(url).toMatch(/^https:\/\/(www\.)?dnr\.(state\.mn\.us|wisconsin\.gov)\//);
    const all = sheetSections(CREDITS).flatMap((s) => [...s.paras, ...(s.list ?? []), ...(s.after ?? [])]).flat();
    for (const p of all) if (typeof p !== 'string') expect(p.href).toMatch(/^https:\/\//);
  });

  test('the test section starts with three figures, then says what the test leaves out', () => {
    const s = sheetSections(null).find((x) => x.id === 'tested')!;
    expect(s.figures!.map((f) => f.value)).toEqual(['57 lakes', '98.1%', '9.7 days']);
    const t = sectionText().tested;
    expect(t).toContain('57 lakes have 1,681 readings of measured ice in this test. The model was tuned on other lakes.');
    // The share under the low end is said too: the ice was thinner there than the least Nilas gave.
    expect(t).toContain('98.1% of the readings were at or above the low end of the estimate. In the rest, the ice was thinner than the low end.');
    expect(t).toContain('9.7 days is the average error of the freeze-over date, for 184 dates on 32 lakes.');
    expect(t).toContain('The middle estimate was 3.5 inches (8.8 cm) too thin on average.');
    expect(t).toContain('Most of the readings are from Finland: 1,434 of 1,681, on 14 lakes.');
    expect(t).toContain('North America has 247 readings on 21 lakes. 178 of them are from 4 lakes in Canada. They cover 10 winters between 1979-80 and 2015-16.');
    expect(t).toContain('So the test says little about lakes in Canada and the US today.');
    expect(t).toContain('This is held-out test 3, run on 22 December 2026.');
  });

  test('no sentence calls the run untuned; the untuned numbers come only after the sentence that names that model', () => {
    const all = Object.values(sectionText(CREDITS)).join('\n');
    expect(all).not.toContain('before any tuning');
    const n = heldOutText();
    const first = all.indexOf('The first version of Nilas had no tuned numbers. On the same lakes,');
    expect(first).toBeGreaterThan(0);
    for (const old of [n.roughFreezeMissDays, `${n.roughLowAtOrBelowPct}%`]) {
      expect(all.indexOf(old), old).toBeGreaterThan(first);
      expect(HOW_WORDS.tested.run(n).slice(2).join(' ')).toContain(old);
    }
  });

  test('every number in the test section is one of the held-out numbers (or its date)', () => {
    const n = heldOutText();
    const allowed = new Set([...Object.values(n).flatMap((v) => v.split(/[ -]/)), '22', '2026', THIN_IN]);
    const nums = sectionText().tested.match(/\d[\d,.]*\d|\d/g) ?? [];
    expect(nums.length).toBeGreaterThan(15);
    for (const x of nums) expect(allowed, x).toContain(x);
  });

  test('the numbers are written out with separators and one decimal', () => {
    expect(heldOutText()).toMatchObject({
      look: '3', runDate: '22 December 2026', readings: '1,681', lowAtOrBelowPct: '98.1', midThinCm: '8.8',
      freezeMissDays: '9.7', neverFroze: '0', roughFreezeMissDays: '11.8', finlandReadings: '1,434',
    });
    expect(longDate('2026-01-05')).toBe('5 January 2026');
  });

  test('the sheet gives the same text as the run the README cites (look 3, as copy wrote it out)', () => {
    expect(heldOutText()).toEqual({
      look: '3', runDate: '22 December 2026', lakes: '57', readings: '1,681', lowAtOrBelowPct: '98.1', midThinCm: '8.8', midThinIn: '3.5',
      freezeLakes: '32', freezeDates: '184', freezeMissDays: '9.7', neverFroze: '0',
      roughLowAtOrBelowPct: '97.4', roughFreezeMissDays: '11.8', roughNeverFroze: '3',
      finlandReadings: '1,434', finlandLakes: '14', naReadings: '247', naLakes: '21',
      naOldReadings: '178', naOldLakes: '4', naOldWinters: '10', naOldFirstWinter: '1979-80', naOldLastWinter: '2015-16',
    });
  });

  test('the credits section draws the credit lines in order', () => {
    const credits = sheetSections(CREDITS).at(-1)!;
    expect(credits.heading).toBe(CREDITS.heading);
    expect(credits.paras.map(lineText)).toEqual([
      'Outlines are © OpenStreetMap contributors.', 'Weather by Open-Meteo.com.', 'Search by Nominatim.',
    ]);
  });

  test('every sentence follows the wording rules and none says "safe"', () => {
    const texts = [HOW_WORDS.title, HOW_WORDS.close, ...Object.values(sectionText())];
    for (const t of texts) expect(wordingProblems(t), t).toEqual([]);
    for (const url of Object.values(HOW_LINKS)) expect(url).not.toMatch(/safe/i);
  });
});

// notes/ is shared between the worktrees and is not in the repository; without it this part is skipped.
const ACCURACY = fileURLToPath(new URL('../../notes/accuracy.md', import.meta.url));
const LOOKS = fileURLToPath(new URL('../../notes/accuracy-heldout-looks.md', import.meta.url));
const hasNotes = existsSync(ACCURACY) && existsSync(LOOKS);

describe.skipIf(!hasNotes)('the held-out numbers match notes/accuracy.md', () => {
  const md = hasNotes ? readFileSync(ACCURACY, 'utf8') : '';
  const looks = hasNotes ? readFileSync(LOOKS, 'utf8') : '';
  const head = `\n## After: held-out lakes (look ${HELD_OUT.look}, commit ${HELD_OUT.commit})\n`;
  const at = md.indexOf(head);
  const rest = at < 0 ? '' : md.slice(at + head.length);
  /** The look 3 section of notes/accuracy.md, up to the next heading. */
  const section = rest.slice(0, rest.search(/\n## /) < 0 ? undefined : rest.search(/\n## /));
  const n = heldOutText();
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const has = (text: string, re: RegExp) => expect(text, String(re)).toMatch(re);
  /** HELD_OUT fields checked by the tests below; the last test makes sure none is left out. */
  const checked = new Set<string>(['commit']);
  const check = (...k: (keyof typeof HELD_OUT)[]) => k.forEach((x) => checked.add(x));

  check('look', 'runDate');
  test('the run: look 3 on 22 December 2026, commit 23ff416, with its own section in the notes', () => {
    expect(at, head).toBeGreaterThanOrEqual(0);
    expect(section.length).toBeGreaterThan(500);
    const [y, m, d] = HELD_OUT.runDate.split('-');
    has(looks, new RegExp(`^- look ${HELD_OUT.look}, ${y}-${m}-${d}T[^,]+, commit ${HELD_OUT.commit}, .*low edge at or below ${esc(n.lowAtOrBelowPct)}%; ice-on mean abs ${esc(n.freezeMissDays)} d$`, 'm'));
  });

  check('lakes', 'readings', 'freezeDates');
  test('look 3 section: the lakes, readings and dates of the run', () => {
    has(section, new RegExp(`on the same ${esc(n.lakes)} lakes, ${esc(n.readings)} readings and ${esc(n.freezeDates)} dates`));
  });

  check('lowAtOrBelowPct', 'roughLowAtOrBelowPct', 'midBiasCm');
  test('look 3 section, thickness "All": share at or below the low edge and the bias of the middle, new and untuned', () => {
    has(section, new RegExp(`^\\| All \\| ${esc(n.readings)} \\| ${esc(n.roughLowAtOrBelowPct)}% / ${esc(n.lowAtOrBelowPct)}% \\| -[\\d.]+ / -${esc(n.midThinCm)} cm \\|`, 'm'));
  });

  check('freezeMissDays', 'roughFreezeMissDays', 'neverFroze', 'roughNeverFroze');
  test('look 3 section, ice-on "All": the freeze-up error and the winters that never froze, untuned and new', () => {
    has(section, new RegExp(`^\\| All \\| ${esc(n.freezeDates)} \\| ${esc(n.roughFreezeMissDays)} d \\| ${esc(n.freezeMissDays)} d \\| [^|]+\\| [^|]+\\| ${esc(n.roughNeverFroze)} / ${esc(n.neverFroze)} \\|`, 'm'));
  });

  check('finlandReadings');
  test('look 3 section, thickness "Finland": the Finnish readings', () => {
    has(section, new RegExp(`^\\| Finland \\| ${esc(n.finlandReadings)} \\| `, 'm'));
  });

  check('freezeLakes', 'finlandLakes', 'naReadings', 'naLakes', 'naOldReadings', 'naOldLakes', 'naOldWinters',
    'naOldFirstWinter', 'naOldLastWinter');
  test('the counts the look 3 section does not repeat: freeze-up lakes, Finnish lakes, North American readings', () => {
    // The same 184 dates as look 3.
    has(md, new RegExp(`Ice-on, ${esc(n.freezeDates)} first-freeze dates on ${esc(n.freezeLakes)} lakes`));
    // Split table, "syke" row: tuning | held out, each lakes / readings / dates.
    has(md, new RegExp(`^\\| syke \\| [^|]+\\| ${esc(n.finlandLakes)} / ${esc(n.finlandReadings)} / \\d+ \\|$`, 'm'));
    has(md, new RegExp(`Held-out North American thickness is now ${esc(n.naReadings)} readings on ${esc(n.naLakes)} lakes`));
    has(md, new RegExp(`${esc(n.naOldReadings)} of the ${esc(n.naReadings)} readings come from ${esc(n.naOldLakes)} inland stations in ${esc(n.naOldWinters)} lake-seasons`));
    has(md, new RegExp(`Every ITP season is ${esc(n.naOldFirstWinter)} to ${esc(n.naOldLastWinter)}`));
  });

  test('every HELD_OUT field is checked against the notes', () => {
    expect([...checked].sort()).toEqual(Object.keys(HELD_OUT).sort());
  });
});

describe('the dialog', () => {
  let doc: FakeDocument;
  let uninstall: () => void;
  beforeEach(() => ({ doc, uninstall } = installFakeDom()));
  afterEach(() => uninstall());

  const byTag = (root: FakeElement, tag: string) => root.find((e) => e.tagName === tag.toUpperCase());

  test('a native dialog labelled by its title, with a Close button', () => {
    const sheet = createHowSheet(CREDITS);
    const d = fake(sheet.el);
    expect(d.tagName).toBe('DIALOG');
    const title = d.find((e) => e.id === d.getAttribute('aria-labelledby'));
    expect(title).toHaveLength(1);
    expect(title[0].tagName).toBe('H2');
    expect(title[0].textContent).toBe(HOW_WORDS.title);
    const close = byTag(d, 'button');
    expect(close.map((b) => b.textContent)).toEqual([HOW_WORDS.close]);
    expect(close[0].getAttribute('type')).toBe('button');
    expect(sheet.isOpen()).toBe(false);
  });

  test('every section is labelled by its own heading', () => {
    const d = fake(createHowSheet(CREDITS).el);
    const sections = byTag(d, 'section');
    expect(sections).toHaveLength(5);
    for (const s of sections) {
      const head = s.find((e) => e.id === s.getAttribute('aria-labelledby'));
      expect(head.map((e) => e.tagName)).toEqual(['H3']);
      expect(head[0].textContent.length).toBeGreaterThan(3);
    }
    expect(sections.at(-1)!.textContent).toContain(CREDITS.heading);
    expect(byTag(fake(createHowSheet(null).el), 'section')).toHaveLength(4);
  });

  test('links open in a new tab with rel noopener', () => {
    const links = byTag(fake(createHowSheet(CREDITS).el), 'a');
    // 4 in the list of what Nilas cannot see, 2 under the lines, 3 in the credits.
    expect(links.length).toBe(9);
    for (const a of links) {
      expect(a.getAttribute('href')).toMatch(/^https:\/\//);
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener');
    }
  });

  test('the whole dialog text has no "safe" in any form', () => {
    const d = fake(createHowSheet(CREDITS).el);
    expect(d.textContent).not.toMatch(/safe/i);
    for (const e of [d, ...d.all()]) for (const v of e.attrs.values()) expect(v).not.toMatch(/safe/i);
  });

  test('Esc closes it and the focus returns to the control that opened it', () => {
    const sheet = createHowSheet(null);
    const opener = fake(doc.createElement('button'));
    doc.body.append(opener, fake(sheet.el));
    sheet.open(opener as unknown as HTMLElement);
    expect(fake(sheet.el).modal).toBe(true);
    fake(sheet.el).pressEscape();
    expect(sheet.isOpen()).toBe(false);
    expect(doc.activeElement).toBe(opener);
  });

  test('the Close button and a click on the backdrop close it; a click inside does not', () => {
    const sheet = createHowSheet(CREDITS);
    const d = fake(sheet.el);
    const opener = fake(doc.createElement('button'));
    doc.body.append(opener, d);
    sheet.open(opener as unknown as HTMLElement);
    byTag(d, 'p')[0].click();
    expect(sheet.isOpen()).toBe(true);
    byTag(d, 'button')[0].click();
    expect(sheet.isOpen()).toBe(false);
    expect(doc.activeElement).toBe(opener);

    sheet.open(opener as unknown as HTMLElement);
    d.click();
    expect(sheet.isOpen()).toBe(false);
    expect(opener.focused).toBe(2);
  });

  test('opening twice does nothing the second time; an opener gone from the page gets no focus', () => {
    const sheet = createHowSheet(null);
    doc.body.append(fake(sheet.el));
    const gone = fake(doc.createElement('button'));
    sheet.open(gone as unknown as HTMLElement);
    expect(() => sheet.open(gone as unknown as HTMLElement)).not.toThrow();
    sheet.close();
    expect(gone.focused).toBe(0);
    sheet.dispose();
    expect(fake(sheet.el).parent).toBeNull();
  });
});

describe('the openers', () => {
  let uninstall: () => void;
  beforeEach(() => ({ uninstall } = installFakeDom()));
  afterEach(() => uninstall());

  test('howButton: a button named by the sheet title that says it opens a dialog and passes itself as the opener', () => {
    let got: unknown = null;
    const b = fake(howButton('link how-open', (o) => (got = o)));
    expect(b.tagName).toBe('BUTTON');
    expect(b.getAttribute('type')).toBe('button');
    expect(b.getAttribute('aria-haspopup')).toBe('dialog');
    expect(b.textContent).toBe(HOW_WORDS.title);
    b.click();
    expect(got).toBe(b);
  });

  test('the end of each screen has a row that opens the sheet, right after "Why Nilas gives this answer"', () => {
    let got: unknown = null;
    const kids = fake(createMore(CREDITS, (o) => (got = o)).el).children;
    const row = kids.find((k) => k.classList.contains('how-open'))!;
    expect(row.tagName).toBe('BUTTON');
    expect(row.textContent).toContain(HOW_WORDS.title);
    expect(kids.indexOf(row)).toBe(1);
    row.click();
    expect(got).toBe(row);
    expect(fake(createMore(CREDITS).el).find((e) => e.classList.contains('how-open'))).toHaveLength(0);
  });

  test('app.ts makes one sheet with the credits and gives every screen the opener', () => {
    const app = readRepo('src/app/ui/app.ts');
    expect(app.match(/createHowSheet\(CREDITS\)/g)).toHaveLength(1);
    expect(app.match(/^\s+onHow,$/gm)).toHaveLength(2);
    for (const f of ['lakeView.ts', 'home.ts']) {
      expect(readRepo(`src/app/ui/${f}`)).toContain('createMore(opts.credits, opts.onHow?.bind(opts))');
    }
  });
});

describe('the sheet styles', () => {
  const base = readRepo('src/app/style/base.css');
  const mobile = readRepo('src/app/style/mobile.css');

  test('the dialog shows only when open, over a dimmed page, and its body scrolls under a fixed header', () => {
    expect(base).toMatch(/\.sheet\[open\] \{ display: flex;/);
    expect(rule(base, '.sheet')).not.toHaveProperty('display');
    expect(rule(base, '.sheet::backdrop').background).toBe('var(--c-ink-50)');
    expect(rule(base, '.sheet-body')['overflow-y']).toBe('auto');
    expect(rule(base, '.sheet-head').flex).toBe('none');
  });

  test('on phones it is a sheet from the bottom edge', () => {
    expect(mobile).toMatch(/\.sheet \{[^}]*margin: auto 0 0;/);
  });

  test('the row that opens it is at least the touch size', () => {
    expect(base).toMatch(/button\.row-more \{[^}]*min-height: 56px/);
  });
});
