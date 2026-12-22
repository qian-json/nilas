import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  ANSWER_WORDS, BLOCK_WORDS, CAUTION_SHORT, CHART_WORDS, CREDIT_LINE, HOME_WORDS, MORE_WORDS, PHONE_WORDS, RESULT_WORDS, ROW_ANSWER, STEP_WORDS,
  BAND_WORDS, CAUTION_WORDS, CREDIT_LINKS, answerSentences, DNR_RULE, HELD_BACK_SHORT, HELD_BACK_WORDS, heldBackShort, HOW_WORDS, SAFETY_SAY, SAY, VERDICT_SHORT, VERDICT_WORDS, WORDS, creditText,
  type CreditPart, type HeldOutText,
} from '../../src/app/ui/words';
import type { HeldBackReason } from '../../src/core/types';
import * as params from '../../src/core/ice/params';
import { THRESHOLDS_CM, TRACKS } from '../../src/core/ice/params';
import { FORECAST_DAYS } from '../../src/app/ui/flow';
import { NAME, TAGLINE } from '../../src/brand';

function strings(o: unknown): string[] {
  if (typeof o === 'string') return [o];
  if (o && typeof o === 'object') return Object.values(o).flatMap(strings);
  return [];
}

const HELD_BACK_REASONS = Object.keys(HELD_BACK_WORDS) as HeldBackReason[];

/** Every full answer Nilas can give about the ice today, with the sentence builders filled in. */
function answers(): string[] {
  const thin = SAY.iceAmount(3, 7, 9, 18);
  const thick = SAY.iceAmount(10, 16, 26, 40);
  return [
    SAY.verdictNotYet(thin, SAY.iceLow(3, 9)),
    SAY.verdictNotYet(thin),
    SAY.verdictNotYet(SAY.iceTrace, SAY.iceLow(0, 0)),
    SAY.verdictNotYet(SAY.iceAmount(0, 3, 0, 8), SAY.iceLow(0, 0, 0.3)),
    SAY.verdictNotYet(SAY.iceAmount(0, 3, 2, 8), SAY.iceLow(0, 2)),
    SAY.verdictMaybe(thick, SAY.iceLow(10, 26)),
    SAY.verdictMaybe(thick),
    SAY.verdictNoData,
    ...HELD_BACK_REASONS.map((r) => SAFETY_SAY.verdictHeldBack(SAY.iceAmount(4, 8, 12, 20), r)),
  ];
}

/** Every answer to a tap on moving water: named and unnamed, sure and not sure, each kind of water. */
function riverAnswers(): string[] {
  const cases: [string | null, string][] = [
    ['Rideau Canal', 'canal'], ['Detroit River', 'river'], ['The Narrows', 'river'], [null, 'river'], [null, 'stream'],
    ['Pipestone River', 'stream'], [null, 'lock'], [null, 'fish_pass'], [null, 'ditch'], ['Зимняя канавка', 'unknown'],
  ];
  // Names come from OpenStreetMap as written there (the Neva point in the sweep answered Зимняя канавка).
  // The grade check scores Nilas's words; a long place name is outside its control.
  return cases.flatMap(([name, type]) => [SAY.riverHere(name, type), SAY.riverMaybe(name, type)]);
}

/** Every string the app can show, with the sentence builders filled in. */
function allShown(): string[] {
  const amount = SAY.iceAmount(3, 7, 9, 18);
  return [
    ...strings(WORDS),
    ...strings(VERDICT_WORDS),
    ...strings(VERDICT_SHORT),
    ...strings(SAY),
    ...strings(HELD_BACK_WORDS),
    ...strings(CAUTION_WORDS),
    ...strings(HELD_BACK_SHORT),
    SAY.sampleDay('3 January 2026'),
    DNR_RULE,
    amount,
    SAY.iceLow(3, 9),
    ...answers(),
    SAY.froze(SAY.betweenDates('12', '19 December')),
    SAY.frozeOrWill(SAY.onDate('14 December')),
    SAY.frozeOrWill(SAY.betweenDates('12', '19 December')),
    SAY.willFreeze(SAY.onDate('14 December')),
    SAY.willFreeze(SAY.betweenDates('12', '19 December')),
    SAY.day('past', '14 December'),
    SAY.day('today', '21 December'),
    SAY.day('forecast', '25 December'),
    SAY.dayAria('forecast', '25 December', amount),
    SAY.dayAria('past', '1 December', null),
    SAY.savedWeather('21 December 2026'),
    SAY.savedWeather('21 December 2026', '20 December 2026'),
    ...riverAnswers(),
    ...legends(),
    ...strings(BAND_WORDS),
    BAND_WORDS.label('today', '21 December'),
    BAND_WORDS.label('forecast', '25 December'),
    BAND_WORDS.aria({ low: { inches: 1, cm: 3 }, mid: { inches: 3, cm: 8 }, high: { inches: 5, cm: 13 } }),
    ...strings(BAND_WORDS.empty(true)),
    ...strings(BAND_WORDS.empty(false)),
    ...creditLines().map(creditText),
    ...sheetShown(),
    ...strings(HOME_WORDS), HOME_WORDS.examplesDate('21 December 2026'), HOME_WORDS.openedOn('22 December'), HOME_WORDS.recentDate('22 December'),
    ...strings(ROW_ANSWER), ...strings(CAUTION_SHORT), ...strings(STEP_WORDS), ...strings(MORE_WORDS),
    ...strings(ANSWER_WORDS), ANSWER_WORDS.noIce('today'), ANSWER_WORDS.noIce('on 21 December'),
    ANSWER_WORDS.reasonStop(ANSWER_WORDS.low(0, 0)), ANSWER_WORDS.reasonStop(ANSWER_WORDS.low(0, 2)),
    ANSWER_WORDS.reasonDrill(ANSWER_WORDS.low(10, 26)), ANSWER_WORDS.middle(5, 12), ANSWER_WORDS.allNone('today'), SAY.noFreezeBy('29 December'),
    ...strings(CHART_WORDS), CHART_WORDS.readoutDay('forecast', 'Friday 26 December'), CHART_WORDS.backTo('21 December'),
    ...(['thicker', 'thinner', 'same', 'gone'] as const).map((w) => CHART_WORDS.trend(w, '29 December', '2 to 9 inches')),
    ...strings(BLOCK_WORDS), BLOCK_WORDS.alt('22 December', amount), BLOCK_WORDS.alt('22 December', null),
    creditText(CREDIT_LINE),
    ...strings(PHONE_WORDS), RESULT_WORDS.lake('Itasca, Minnesota'), RESULT_WORDS.city(''), RESULT_WORDS.town('Wisconsin'),
  ];
}

/**
 * The held-out test the sheet and README.md "Accuracy" both report: look 3 of
 * notes/accuracy-heldout-looks.md (22 Dec 2026, commit 23ff416), section "After: held-out lakes
 * (look 3, commit 23ff416)" of notes/accuracy.md. The test 'the sheet and the README cite one run'
 * reads every value from those notes. howSheet.ts HELD_OUT must give the same text.
 */
const HELD_OUT_LOOK_3: HeldOutText = {
  look: '3', runDate: '22 December 2026', lakes: '57', readings: '1,681', lowAtOrBelowPct: '98.1', midThinCm: '8.8',
  freezeLakes: '32', freezeDates: '184', freezeMissDays: '9.7', neverFroze: '0',
  roughLowAtOrBelowPct: '97.4', roughFreezeMissDays: '11.8', roughNeverFroze: '3',
  finlandReadings: '1,434', finlandLakes: '14', naReadings: '247', naLakes: '21',
  naOldReadings: '178', naOldLakes: '4', naOldWinters: '10', naOldFirstWinter: '1979-80', naOldLastWinter: '2015-16',
};

/** Every sentence of the sheet "How Nilas estimates the ice, and its limits", links as their text. */
function sheetShown(): string[] {
  const W = HOW_WORDS;
  const oneWinter = { ...HELD_OUT_LOOK_3, neverFroze: '1', roughNeverFroze: '2' };
  return [
    W.title, W.openShort, W.close, W.method.heading, ...W.method.sentences, W.unseen.heading, W.unseen.intro,
    ...W.unseen.items.map(creditText), W.unseen.action, W.lines.heading, ...W.lines.items.map(creditText),
    W.tested.heading, ...W.tested.sentences(HELD_OUT_LOOK_3), ...W.tested.caveat(HELD_OUT_LOOK_3),
    ...W.tested.sentences(oneWinter),
  ];
}

/** The legend under the 3D block, in each case the lake view can show. */
function legends(): string[] {
  return [
    SAY.legend({ lines: true, band: true }),
    SAY.legend({ lines: true, band: false }),
    SAY.legend({ lines: false, band: false }),
  ];
}

const { heading, map, ...longCredits } = WORDS.credits;
/** Every credit line, each as its list of parts. */
function creditLines(): (readonly CreditPart[])[] {
  return [...Object.values(longCredits), map];
}
/** The links in a credit line, as label and address. */
function links(parts: readonly CreditPart[]): { text: string; href: string }[] {
  return parts.filter((p): p is { text: string; href: string } => typeof p !== 'string');
}

test('only the three verdicts exist', () => {
  expect(Object.keys(VERDICT_WORDS).sort()).toEqual(['maybe-drill', 'not-yet', 'open-water']);
  expect(Object.keys(VERDICT_SHORT).sort()).toEqual(['maybe-drill', 'not-yet', 'open-water']);
});

test('no shown word calls ice safe, solid or good to go', () => {
  for (const s of allShown()) expect(s.toLowerCase()).not.toMatch(/safe|solid|good to go|trust|guarantee/);
});

// Wording guard. One set of rules for every sentence a person can read: words.ts output, brand.ts,
// every string literal in src/app and src/core/safety, the error messages in src/core, README.md
// and the title and description in index.html. Rules: notes/wording.md.

const ROOT = join(import.meta.dirname, '../..');

/** Common adverbs and filler that the wording rules ban. Any other word ending in -ly is banned too, unless OK_LY lists it. */
const BANNED_ADVERBS = [
  'just', 'simply', 'really', 'truly', 'very', 'quite', 'basically', 'actually', 'literally',
  'easily', 'quickly', 'completely', 'fully', 'highly', 'extremely', 'incredibly', 'seamlessly',
  'effortlessly', 'perfectly', 'totally', 'absolutely', 'definitely', 'certainly', 'surely',
  'clearly', 'obviously', 'essentially', 'significantly', 'accurately', 'precisely', 'reliably',
  'super', 'pretty', 'somewhat', 'rather', 'instantly', 'finally', 'suddenly', 'probably',
];
/** Words that end in -ly and are not adverbs, or that a precise sentence needs. */
const OK_LY = new Set([
  'only', 'early', 'daily', 'hourly', 'nightly', 'weekly', 'monthly', 'yearly', 'july', 'italy',
  'family', 'apply', 'reply', 'rely', 'supply', 'ally', 'fly', 'assembly', 'anomaly',
]);
/** Hype words and phrases. "maybe" and "mystery" are here because Nilas never answers with them. */
const HYPE = [
  'magic', 'magical', 'stunning', 'powerful', 'seamless', 'cutting-edge', 'revolutionary', 'revolutionize',
  'game-changing', 'game changer', 'groundbreaking', 'innovative', 'amazing', 'awesome', 'incredible',
  'unleash', 'supercharge', 'effortless', 'blazing', 'world-class', 'state-of-the-art', 'next-generation',
  'delve', 'elevate', 'unlock', 'empower', 'leverage', 'journey', 'mystery', 'maybe', 'beautiful',
  'ultimate', 'best-in-class', 'robust',
];
/** Words that tell a person the ice will hold them. "safe" in any form, inside any word. */
const HOLD_WORDS = /safe|\bsolid\b|good to go|\btrust|guarantee/i;

/** Known names and months count as one syllable each in the reading-level check: a reader takes them as given. */
const ONE_SYLLABLE = new Set([
  NAME.toLowerCase(), 'minnesota', 'dnr', 'departmentname', 'openstreetmap', 'open-meteo', 'open-meteo.com', 'nominatim', 'photon',
  'overpass', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october',
  'november', 'december',
]);

/**
 * Every wording problem in one piece of text a person reads, as short labels.
 * prose is false for single tokens and code (CSS values, GLSL, query strings): those get only the hard checks.
 */
function wordingProblems(text: string, prose = true): string[] {
  const out: string[] = [];
  let plain = text.replace(/<[^>]*>/g, ' ');
  // In code (GLSL, CSS) only "safe" counts, comments included. The other checks skip code comments,
  // which no one sees on screen.
  const hold = prose ? HOLD_WORDS : /safe/i;
  if (hold.test(plain.replace(/safe-area/g, ''))) out.push('says the ice will hold');
  if (!prose) plain = plain.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
  if (/[—–]/.test(plain)) out.push('em or en dash');
  if (/[→←⇒]|->/.test(plain)) out.push('arrow');
  if (/…|\.\.\./.test(plain)) out.push('ellipsis');
  if (!prose) return out;
  const lower = plain.toLowerCase();
  for (const w of lower.match(/[a-z]+(?:-[a-z]+)*/g) ?? []) {
    for (const part of w.split('-')) {
      if (BANNED_ADVERBS.includes(part)) out.push(`adverb "${part}"`);
      else if (/^[a-z]{2,}ly$/.test(part) && !OK_LY.has(part)) out.push(`-ly word "${part}"`);
    }
  }
  for (const h of HYPE) if (new RegExp(`(?<![\\w-])${h}(?![\\w-])`).test(lower)) out.push(`hype "${h}"`);
  for (const caps of plain.match(/\b[A-Z]{4,}\b/g) ?? []) out.push(`all capitals "${caps}"`);
  if (/~/.test(plain)) out.push('tilde');
  return out;
}

/** False for code-like literals: CSS values, GLSL, selectors, query strings and single tokens. */
function isProse(lit: string): boolean {
  const plain = lit.replace(/<[^>]*>/g, ' ').trim();
  if (!/[A-Za-z]{2,}\s+[A-Za-z]/.test(plain)) return false;
  return !/[{};=\\]|\bvar\(|\brgba?\(|\b\d+(px|ms|rem|em|vh|vw|deg)\b/.test(plain);
}

/** The string literals in a TypeScript source, template literal parts included, comments and regex literals skipped. */
function literals(src: string): string[] {
  const out: string[] = [];
  const n = src.length;
  let i = 0;
  let prev = ''; // the last character that was not white space, to tell a regex from a division
  const braces: number[] = []; // open-brace depth inside each ${ } of the template literals we are in
  const escape = (): string => {
    const c = src[i + 1];
    if (c === 'u' && src[i + 2] === '{') {
      const end = src.indexOf('}', i);
      const cp = parseInt(src.slice(i + 3, end), 16);
      i = end + 1;
      return String.fromCodePoint(cp);
    }
    if (c === 'u') {
      const cp = parseInt(src.slice(i + 2, i + 6), 16);
      i += 6;
      return String.fromCharCode(cp);
    }
    if (c === 'x') {
      const cp = parseInt(src.slice(i + 2, i + 4), 16);
      i += 4;
      return String.fromCharCode(cp);
    }
    i += 2;
    return c === 'n' || c === 't' ? ' ' : c;
  };
  const template = (): void => {
    let buf = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') buf += escape();
      else if (c === '`') {
        i++;
        out.push(buf);
        prev = 'a';
        return;
      } else if (c === '$' && src[i + 1] === '{') {
        out.push(buf);
        i += 2;
        braces.push(0);
        prev = '{';
        return;
      } else {
        buf += c;
        i++;
      }
    }
    out.push(buf);
  };
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
    } else if (c === "'" || c === '"') {
      let buf = '';
      i++;
      while (i < n && src[i] !== c && src[i] !== '\n') buf += src[i] === '\\' ? escape() : src[i++];
      i++;
      out.push(buf);
      prev = 'a';
    } else if (c === '`') {
      i++;
      template();
    } else if (braces.length && c === '{') {
      braces[braces.length - 1]++;
      i++;
      prev = c;
    } else if (braces.length && c === '}' && braces[braces.length - 1] === 0) {
      braces.pop();
      i++;
      template();
    } else if (braces.length && c === '}') {
      braces[braces.length - 1]--;
      i++;
      prev = c;
    } else if (c === '/' && !/[\w)\]$]/.test(prev)) {
      // A regex literal: skip to its closing slash, outside any [ ] class, then its flags.
      i++;
      let cls = false;
      while (i < n && src[i] !== '\n') {
        const d = src[i];
        if (d === '\\') {
          i += 2;
          continue;
        }
        if (d === '[') cls = true;
        else if (d === ']') cls = false;
        else if (d === '/' && !cls) break;
        i++;
      }
      i++;
      while (/[a-z]/.test(src[i] ?? '')) i++;
      prev = 'a';
    } else {
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  return out;
}

function tsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return tsFiles(p);
    return /\.ts$/.test(f) && !/\.d\.ts$/.test(f) ? [p] : [];
  });
}

/** Source files whose strings a person can read: the app, the safety review, brand.ts and the error messages in core. */
function visibleSourceFiles(): string[] {
  const errors = tsFiles(join(ROOT, 'src/core')).filter((f) => /\/errors?\.ts$/.test(f));
  return [...tsFiles(join(ROOT, 'src/app')), ...tsFiles(join(ROOT, 'src/core/safety')), ...errors, join(ROOT, 'src/brand.ts')];
}

/** Syllables in one word, by vowel groups, for the Flesch-Kincaid grade. Numbers and known names count as one. */
function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[.,:;!?()"']/g, '');
  if (/^\d/.test(w) || ONE_SYLLABLE.has(w)) return 1;
  if (/^[A-Z]{2,}$/.test(word)) return word.length;
  const letters = w.replace(/[^a-z]/g, '');
  if (letters.length <= 3) return 1;
  const core = letters.replace(/(?:[^laeiouy]es|[^laeiouy]ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (core.match(/[aeiouy]{1,2}/g) ?? []).length);
}

/** Flesch-Kincaid grade of one sentence: 0.39 words per sentence + 11.8 syllables per word - 15.59. */
function gradeLevel(sentence: string): number {
  // The DNR's full name is a proper name, read as one word like "OpenStreetMap".
  const words = sentence.replace(/Department of Natural Resources/g, 'DepartmentName').match(/[A-Za-z0-9][A-Za-z0-9.'-]*/g) ?? [];
  const syl = words.reduce((a, w) => a + syllables(w.replace(/\.$/, '')), 0);
  return 0.39 * words.length + (11.8 * syl) / words.length - 15.59;
}

/** A text split into sentences; a full stop inside a number ("4.0") does not end one. */
function sentencesOf(text: string): string[] {
  return (text.match(/(?:[^.!?]|\.(?=\d))+(?:[.!?]|$)/g) ?? []).map((s) => s.trim()).filter(Boolean);
}

test('the wording guard catches each banned pattern', () => {
  expect(wordingProblems('Nilas says the ice is safe.')).toContain('says the ice will hold');
  expect(wordingProblems('Unsafe ice.')).toContain('says the ice will hold');
  expect(wordingProblems('Nilas estimates — today.')).toContain('em or en dash');
  expect(wordingProblems('From 1 – 4 inches.')).toContain('em or en dash');
  expect(wordingProblems('Measure → walk')).toContain('arrow');
  expect(wordingProblems('Loading...')).toContain('ellipsis');
  expect(wordingProblems('Nilas simply estimates.')).toContain('adverb "simply"');
  expect(wordingProblems('Nilas estimates the ice rapidly.')).toContain('-ly word "rapidly"');
  expect(wordingProblems('A stunning estimate.')).toContain('hype "stunning"');
  expect(wordingProblems('THIN ICE')).toContain('all capitals "THIN"');
  expect(wordingProblems('Nilas estimates the daily weather only for today.')).toEqual([]);
  expect(wordingProblems('maybe-drill', false)).toEqual([]);
  expect(wordingProblems('env(safe-area-inset-top)', false)).toEqual([]);
  expect(wordingProblems('safe', false)).toContain('says the ice will hold');
  expect(wordingProblems('float a = 1.0; // a solid edge, not water — glsl', false)).toEqual([]);
  expect(wordingProblems('float a = 1.0; // safe', false)).toContain('says the ice will hold');
  expect(wordingProblems('solid ice', false)).toEqual([]);
  expect(isProse('Zoom in')).toBe(true);
  expect(isProse('clip-path 180ms var(--ease)')).toBe(false);
  expect(isProse('nilas-map-zoom')).toBe(false);
  expect(gradeLevel('Do not walk on this ice.')).toBeLessThan(7);
  expect(gradeLevel('The considerable uncertainty associated with meteorological interpolation necessitates verification.')).toBeGreaterThan(7);
  expect(sentencesOf('One. Two is 4.5 cm. Three')).toEqual(['One.', 'Two is 4.5 cm.', 'Three']);
});

test('the literal scanner finds strings and skips comments and regexes', () => {
  const src = [
    '// safe in a comment',
    'const a = \'one\' + "two"; /* safe */',
    "const b = `three ${x ? 'four' : `five ${y}`} six`;",
    "const r = /it's/g; const d = 4 / 2 / 1;",
    "const e = '\\u2014';",
  ].join('\n');
  expect(literals(src)).toEqual(['one', 'two', 'three ', 'four', 'five ', '', ' six', '—']);
});

test('every word the app shows follows the wording rules', () => {
  for (const s of allShown()) expect(wordingProblems(s), s).toEqual([]);
});

test('every string literal in the app, the safety review, brand.ts and core error messages follows the wording rules', () => {
  const files = visibleSourceFiles();
  expect(files.length).toBeGreaterThan(10);
  for (const f of files) {
    for (const lit of literals(readFileSync(f, 'utf8'))) {
      expect(wordingProblems(lit, isProse(lit)), `${f.slice(ROOT.length + 1)}: ${lit.slice(0, 120)}`).toEqual([]);
    }
  }
});

test('the page title, description and noscript line in index.html follow the wording rules', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? '';
  const description = html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '';
  const noscript = html.match(/<noscript>([^<]*)<\/noscript>/)?.[1] ?? '';
  expect(title).not.toBe('');
  expect(description).not.toBe('');
  for (const s of [title, description, noscript, TAGLINE]) expect(wordingProblems(s), s).toEqual([]);
});

test('a 12-year-old can read every answer: each sentence scores grade 7 or lower on Flesch-Kincaid', () => {
  const credits = new Set(creditLines().map(creditText));
  for (const s of allShown().filter((t) => !credits.has(t))) {
    // Labels such as "today" or "Try again" are not sentences, and one or two words give no grade.
    const sentences = sentencesOf(s).filter((t) => /^[A-Z0-9].*\.$/.test(t) && t.split(' ').length >= 3);
    for (const sentence of sentences) expect(gradeLevel(sentence), sentence).toBeLessThanOrEqual(7);
  }
});

test('messages are full sentences that end with a full stop', () => {
  const sentences = [
    WORDS.homeIntro, WORDS.searching, WORDS.noResults, WORDS.searchFailed, WORDS.locating, WORDS.noLocation,
    WORDS.copied, WORDS.sampleBadge, WORDS.estimate, WORDS.tapLake, WORDS.noLake, WORDS.offline, WORDS.busy,
    WORDS.failed, WORDS.noFreeze, ...Object.values(WORDS.steps), ...Object.values(VERDICT_WORDS), DNR_RULE,
    WORDS.estimateShort, ...Object.values(VERDICT_SHORT), SAY.savedWeather('21 December 2026'),
  ];
  for (const s of sentences) expect(s, s).toMatch(/^[A-Z].*\.$/);
});

test('the estimate notice says it is an estimate and not a measurement', () => {
  expect(WORDS.estimate).toMatch(/estimates/);
  expect(WORDS.estimate).toMatch(/does not measure/);
  expect(WORDS.estimate).toMatch(/Do not walk on ice that you have not measured\./);
});

test('the 4-inch rule names its source wherever it appears', () => {
  expect(DNR_RULE).toBe(
    'The Minnesota DNR (Department of Natural Resources) says to stay off ice thinner than 4 inches (10 cm). ' +
      'Nilas uses this number for lakes in every state and country.',
  );
  for (const s of allShown()) if (/4 inches/.test(s)) expect(s, s).toMatch(/Minnesota DNR/);
});

test('the 4-inch rule is full sentences with no colon', () => {
  expect(DNR_RULE).not.toMatch(/:/);
  for (const s of sentencesOf(DNR_RULE)) expect(s, s).toMatch(/^[A-Z].* (says|uses) .*\.$/);
});

test('every answer spells out DNR once, at its first mention, and says Nilas uses the Minnesota number for every lake', () => {
  for (const s of answers().filter((a) => /DNR/.test(a))) {
    expect(s.match(/Department of Natural Resources/g)?.length, s).toBe(1);
    expect(s.indexOf('DNR (Department of Natural Resources)'), s).toBe(s.indexOf('DNR'));
    expect(s, s).toContain('Nilas uses this number for lakes in every state and country.');
  }
});

/** The sentence that tells the person what to do. */
const ACTION = /^(Do not walk on this ice\b|Drill a hole and measure the ice before you walk on it\.)/;

test('every answer puts the action in sentence 1 or 2, before any detail', () => {
  const checked = answers();
  expect(checked).toContain(SAY.verdictNoData);
  for (const s of checked) {
    const at = sentencesOf(s).findIndex((t) => ACTION.test(t));
    expect(at, s).toBeGreaterThanOrEqual(0);
    expect(at, s).toBeLessThanOrEqual(1);
  }
  for (const s of Object.values(VERDICT_WORDS).filter((v) => v !== VERDICT_WORDS['open-water'])) {
    expect(sentencesOf(s).findIndex((t) => ACTION.test(t)), s).toBe(1);
  }
});

test('the low end appears with its number and its side of the 4-inch minimum', () => {
  const thin = SAY.iceAmount(3, 7, 9, 18);
  expect(SAY.verdictNotYet(thin, SAY.iceLow(3, 9))).toContain(
    'The low end of this estimate, 3 inches (9 cm), is below the 4-inch (10 cm) minimum.',
  );
  expect(SAY.verdictMaybe(SAY.iceAmount(10, 16, 26, 40), SAY.iceLow(10, 26))).toContain(
    'The low end of this estimate, 10 inches (26 cm), is at or above the 4-inch (10 cm) minimum.',
  );
  expect(SAY.verdictMaybe(SAY.iceAmount(4, 8, 10, 20), SAY.iceLow(4, 10))).toContain(
    'The low end of this estimate, 4 inches (10 cm), is at or above the 4-inch (10 cm) minimum.',
  );
  expect(SAY.iceLow(1, 2)).toBe('1 inch (2 cm)');
  // Without the low end's number the sentence still says which side of 4 inches it is on.
  expect(SAY.verdictNotYet(thin)).toContain('The low end of this estimate is below 4 inches (10 cm).');
  expect(SAY.verdictMaybe(thin)).toContain('The low end of this estimate is at or above 4 inches (10 cm).');
});

test('the "maybe" answer explains white ice and the ice Nilas cannot see in plain words', () => {
  const s = SAY.verdictMaybe(SAY.iceAmount(10, 16, 26, 40), SAY.iceLow(10, 26));
  expect(s).toContain('White ice is cloudy ice that forms when wet snow on the lake freezes.');
  expect(s).toContain('8 inches (20 cm) for white ice');
  expect(s).toContain('Nilas cannot see springs, moving water, or cracks and ridges in the ice.');
  expect(s).not.toMatch(/pressure ridge|current/);
});

test('answerSentences passes the low end through and keeps the action second', () => {
  const amount = SAY.iceAmount(10, 16, 26, 40);
  const low = SAY.iceLow(10, 26);
  const maybe = answerSentences({ verdict: 'maybe-drill', heldBack: null, cautions: ['white-ice-counted'] }, amount, low);
  expect(maybe).toEqual([SAY.verdictMaybe(amount, low), CAUTION_WORDS['white-ice-counted']]);
  const held = answerSentences({ verdict: 'not-yet', heldBack: { reason: 'thaw', lowCm: 12 }, cautions: [] }, amount, low);
  expect(held).toEqual([SAFETY_SAY.verdictHeldBack(amount, 'thaw')]);
  expect(answerSentences({ verdict: 'not-yet' }, SAY.iceAmount(1, 3, 3, 8), SAY.iceLow(1, 3))[0]).toContain(
    'The low end of this estimate, 1 inch (3 cm), is below the 4-inch (10 cm) minimum.',
  );
  expect(answerSentences({ verdict: 'maybe-drill' }, null)).toEqual([SAY.verdictNoData]);
  for (const s of [...maybe, ...held]) expect(wordingProblems(s), s).toEqual([]);
});

test('a one-day freeze-up range says "This date", a longer range "These dates" or "The dates after today"', () => {
  expect(SAY.willFreeze(SAY.onDate('27 December'))).toBe(
    'Nilas estimates that this lake will freeze over on 27 December. This date comes from the weather forecast.',
  );
  expect(SAY.willFreeze(SAY.betweenDates('20', '27 December'))).toBe(
    'Nilas estimates that this lake will freeze over between 20 and 27 December. These dates come from the weather forecast.',
  );
  expect(SAY.frozeOrWill(SAY.onDate('27 December'))).toMatch(/This date comes from the weather forecast\.$/);
  expect(SAY.frozeOrWill(SAY.betweenDates('20', '27 December'))).toBe(
    'Nilas estimates that this lake froze over, or will freeze over, between 20 and 27 December. ' +
      'The dates after today come from the weather forecast.',
  );
});

test('ice amounts read as numbers with both units', () => {
  expect(SAY.iceAmount(3, 7, 9, 18)).toBe('3 to 7 inches (9 to 18 cm)');
  expect(SAY.iceAmount(0, 1, 0, 2)).toBe('0 to 1 inch (0 to 2 cm)');
  expect(SAY.iceAmount(4, 4, 10, 11)).toBe('4 inches (10 to 11 cm)');
  expect(SAY.iceAmount(4, 4, 10, 10)).toBe('4 inches (10 cm)');
  // Inches first, as in every other amount.
  expect(SAY.iceTrace).toBe('less than half an inch (less than 1 cm)');
});

test('verdict sentences carry the numbers and say what to do', () => {
  const amount = SAY.iceAmount(3, 7, 9, 18);
  expect(SAY.verdictNotYet(amount, SAY.iceLow(3, 9))).toBe(
    'Nilas estimates 3 to 7 inches (9 to 18 cm) of ice on this lake today. Do not walk on this ice. ' +
      'The Minnesota DNR (Department of Natural Resources) says to stay off ice thinner than 4 inches (10 cm). ' +
      'Nilas uses this number for lakes in every state and country. ' +
      'The low end of this estimate, 3 inches (9 cm), is below the 4-inch (10 cm) minimum.',
  );
  expect(SAY.verdictMaybe(SAY.iceAmount(4, 8, 11, 20))).toMatch(/^Nilas estimates 4 to 8 inches \(11 to 20 cm\) of ice/);
  expect(SAY.verdictMaybe(amount)).toMatch(/^Nilas estimates [^.]+\. Drill a hole and measure the ice before you walk on it\. /);
  expect(SAY.verdictNoData).toMatch(/^Nilas has no weather data for today[^.]*\. Do not walk on this ice until you drill a hole and measure it\.$/);
});

test('a held-back answer gives the estimate, then the action, then the reason, then the rule', () => {
  const amount = SAY.iceAmount(4, 8, 12, 20);
  for (const r of HELD_BACK_REASONS) {
    const s = SAFETY_SAY.verdictHeldBack(amount, r);
    expect(s, r).toMatch(/^Nilas estimates 4 to 8 inches \(12 to 20 cm\) of ice on this lake today\. Do not walk on this ice\. /);
    const why = HELD_BACK_WORDS[r].replace('DNR', 'DNR (Department of Natural Resources)');
    expect(s.startsWith(`Nilas estimates 4 to 8 inches (12 to 20 cm) of ice on this lake today. Do not walk on this ice. ${why} `), r).toBe(true);
    expect(s.endsWith(' says to stay off ice thinner than 4 inches (10 cm). Nilas uses this number for lakes in every state and country.'), r).toBe(true);
    expect(s, r).not.toMatch(/is below the 4-inch \(10 cm\) minimum/);
  }
  expect(HELD_BACK_WORDS['new-ice']).toContain('formed 7 days ago or less');
  expect(HELD_BACK_WORDS['decaying-ice']).toContain('on at least 1 of the last 7 days');
  expect(HELD_BACK_WORDS['decaying-ice']).toContain('Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice');
  expect(HELD_BACK_WORDS['white-ice']).toContain('White ice is cloudy ice');
});

// Each held-back and caution sentence must stay true for the case that shows it (notes/safety-cases.md).
test('held-back and caution sentences state what the safety rules test, and mark model output as an estimate', () => {
  // Case 1: the reason fires only when this estimate holds white ice.
  expect(HELD_BACK_WORDS['white-ice']).toMatch(/^Nilas estimates that part of this ice is white ice\. /);
  // Case 4: a thaw day is a day with a mean above 0 °C or a day any estimate thinned, in a window that includes today.
  expect(HELD_BACK_WORDS['decaying-ice']).toContain(
    `A thaw day is a day when ${NAME} estimates that some ice melts. A day when the air is above 0 °C (32 °F) on average is a thaw day too.`,
  );
  expect(HELD_BACK_WORDS['decaying-ice']).toContain('There was a thaw day on at least 1 of the last 7 days, today included.');
  // Case 7: slush is model output, so the sentence says Nilas estimates it.
  expect(HELD_BACK_WORDS.slush).toMatch(/^Nilas estimates that there is slush on this ice today\. /);
  // Case 8: the 15 cm is the sum of 2 days.
  expect(HELD_BACK_WORDS['heavy-snow']).toMatch(/fell today and the day before, added together\./);
  // Case 9: the drop can fall on today, and today's weather is the forecast.
  expect(CAUTION_WORDS['cold-drop']).toContain('The weather for today comes from the forecast.');
  // Every recent-weather sentence that can rest on today's weather says where that weather comes from.
  for (const r of ['thaw', 'rain', 'heavy-snow'] as const) expect(HELD_BACK_WORDS[r], r).toContain('The weather for today comes from the forecast.');
});

// Widths measured from Schibsted Grotesk: 17 px weight 600 averages about 7.9 px a character, 13 px weight 500
// about 6.1 px. 343 px of text fit on a 375 px phone; these budgets keep each line well under that.
test('the short phone lines stay one line long on a 375 px phone', () => {
  for (const s of Object.values(VERDICT_SHORT)) expect(s.length, s).toBeLessThanOrEqual(36);
  expect(WORDS.estimateShort.length).toBeLessThanOrEqual(50);
});

test('the short verdicts give the same instruction as the full ones', () => {
  expect(VERDICT_WORDS['not-yet']).toContain(VERDICT_SHORT['not-yet']);
  expect(VERDICT_SHORT['maybe-drill']).toMatch(/^Drill a hole and measure the ice/);
  // Open water: the full answer states the estimate once; the short line gives the action, not a second "no ice".
  expect(VERDICT_SHORT['open-water']).toMatch(/^Do not walk on /);
});

test('the short estimate notice says it is an estimate and not a measurement', () => {
  expect(WORDS.estimateShort).toMatch(/estimates/);
  expect(WORDS.estimateShort).toMatch(/does not measure/);
});

test('the saved-weather note names the saved day, the estimate day and that the ice today can be thinner', () => {
  expect(SAY.savedWeather('21 December 2026')).toBe(
    'Nilas could not reach the weather service, so it used a copy of the weather that it saved on 21 December 2026. ' +
      'This estimate is for 21 December 2026. The ice today can be thinner.',
  );
  expect(SAY.savedWeather('21 December 2026', '20 December 2026')).toMatch(
    /saved on 21 December 2026\. This estimate is for 20 December 2026\. The ice today can be thinner\.$/,
  );
});

test('the credits name OpenStreetMap contributors and the ODbL, with links to both', () => {
  const osm = WORDS.credits.osm;
  expect(creditText(osm)).toBe(
    'Lake outlines, place names and the map are © OpenStreetMap contributors. ' +
      'OpenStreetMap shares this data under the Open Database License (ODbL).',
  );
  expect(links(osm)).toEqual([
    { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
    { text: 'Open Database License (ODbL)', href: 'https://opendatacommons.org/licenses/odbl/' },
  ]);
});

test('the credits name Open-Meteo.com and CC BY 4.0, with links to both', () => {
  const weather = WORDS.credits.weather;
  expect(creditText(weather)).toMatch(/weather data by Open-Meteo\.com\./);
  expect(creditText(weather)).toMatch(/Creative Commons Attribution 4\.0 license \(CC BY 4\.0\)\.$/);
  expect(links(weather).map((l) => l.href)).toEqual(['https://open-meteo.com/', 'https://creativecommons.org/licenses/by/4.0/']);
});

test('the credits name the place search services and the license of their data', () => {
  const search = creditText(WORDS.credits.search);
  for (const name of ['Nominatim', 'Photon', 'Overpass API']) expect(search).toContain(name);
  expect(search).toMatch(/OpenStreetMap data under the ODbL\.$/);
  expect(links(WORDS.credits.search).map((l) => l.text)).toEqual(['Nominatim', 'Photon', 'Overpass API']);
});

test('the map corner credit links to the OpenStreetMap copyright page', () => {
  expect(links(WORDS.credits.map)).toEqual([{ text: '© OpenStreetMap contributors', href: CREDIT_LINKS.osmCopyright }]);
});

test('every credit line names a license, is a full sentence and links only to https pages', () => {
  expect(heading).toBe('Data sources and licenses');
  for (const parts of Object.values(longCredits)) {
    const text = creditText(parts);
    expect(text, text).toMatch(/ODbL|CC BY 4\.0/);
    expect(text, text).toMatch(/^[A-Z].*\.$/);
  }
  const known: string[] = Object.values(CREDIT_LINKS);
  for (const parts of creditLines()) for (const l of links(parts)) expect(known).toContain(l.href);
  for (const href of known) expect(href).toMatch(/^https:\/\/[a-z.-]+\/[a-z0-9./-]*$/);
});

// README: the page a judge opens next to the video. Same wording rules as the app.

const README = readFileSync(join(import.meta.dirname, '../../README.md'), 'utf8');

/** README text a person reads: no code blocks, no link targets, no bare URLs. */
function readmeProse(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ');
}

/** The README's level-2 sections, by heading. */
function readmeSections(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of md.split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n');
    out.set(part.slice(0, nl).trim(), part.slice(nl + 1));
  }
  return out;
}

test('README follows the wording rules: no safe, dashes, arrows, ellipses, adverbs, hype or all-caps words', () => {
  expect(wordingProblems(readmeProse(README).replace(/ACCURACY-PLACEHOLDER/g, ''))).toEqual([]);
});

test('README has no line about AI or about how its text was written', () => {
  expect(README).not.toMatch(/\bai\b|\ba\.i\.|artificial intelligence/i);
});

test('README has the sections a judge looks for, in order', () => {
  const want = ['What', 'How it works', 'Answers', 'Accuracy', 'Limits', 'Data and licenses', 'Run', 'License'];
  const got = [...readmeSections(README).keys()].filter((h) => want.includes(h));
  expect(got).toEqual(want);
});

test('README reads in 500 words or fewer above the Run section', () => {
  // 450 until the held-out table (22 Dec 2026): a table of 5 rows with both models reads faster than its word count.
  const top = readmeProse(README.slice(0, README.indexOf('\n## Run')));
  const words = top.match(/\S*[A-Za-z0-9]\S*/g) ?? [];
  expect(words.length).toBeLessThanOrEqual(500);
});

test('README accuracy names one held-out run and labels the untuned model', () => {
  const acc = readmeSections(README).get('Accuracy') ?? '';
  expect(acc).not.toMatch(/PLACEHOLDER/);
  expect(acc).toMatch(/^Held-out test \d+ \(\d+ Dec 2026, commit [0-9a-f]{7}\)/m);
  expect(acc).toContain('The untuned model is the first version');
  expect(acc).toContain('| Held-out lakes | Current | Untuned |');
  // One story: the old all-lakes baseline (31 lakes) is gone from the README.
  expect(acc).not.toMatch(/31 lakes|1,308/);
});

test('README names each data source with its license and links', () => {
  const data = readmeSections(README).get('Data and licenses') ?? '';
  for (const s of ['OpenStreetMap contributors', 'ODbL', 'Open-Meteo.com', 'CC BY 4.0', 'Nominatim', 'Photon', 'Overpass API']) {
    expect(data).toContain(s);
  }
  for (const href of [CREDIT_LINKS.osmCopyright, CREDIT_LINKS.odbl, CREDIT_LINKS.openMeteo, CREDIT_LINKS.ccBy4]) {
    expect(data).toContain(`](${href})`);
  }
  expect(readmeSections(README).get('License')).toMatch(/MIT/);
});

/**
 * The freeze-up water model (accuracy track, commit 23ff416). Read by name so this file compiles on a
 * branch that does not have it yet; there the freeze-up check below is skipped.
 */
const WATER = (params as unknown as Record<string, unknown>)['WATER'] as
  | { densestC: number; surfaceMixM: number; freezeC: number }
  | undefined;

test.skipIf(!WATER)('README freeze-up step matches the water model', () => {
  const how = readmeSections(README).get('How it works') ?? '';
  expect(how).toContain(`The whole lake cools to ${WATER!.densestC} °C, then the top ${WATER!.surfaceMixM} m cools to ${WATER!.freezeC} °C.`);
  expect(how).toContain(`Ice can form on the next day with the air below ${params.ICE.freezingPointC} °C.`);
  expect(how).not.toMatch(/°C·days for a pond/);
});

test('README numbers match the model it describes', () => {
  const how = readmeSections(README).get('How it works') ?? '';
  const ins = [TRACKS.low, TRACKS.mid, TRACKS.high].map((t) => t.snowInsulation);
  expect(how).toContain(`1 cm of snow insulates like ${Math.min(...ins)} to ${Math.max(...ins)} cm of ice`);
  expect(how).toContain(`${FORECAST_DAYS} days ahead`);
  expect(how).toMatch(/1 September/);
  expect(THRESHOLDS_CM.walk).toBe(10);
  expect(readmeSections(README).get('Answers')).toContain('4 inches (10 cm)');
});

test('README answers state the white ice and start of today rules with the DNR source', () => {
  const ans = readmeSections(README).get('Answers') ?? '';
  expect(ans).toContain('at the start or end of today');
  expect(ans).toContain('white ice counted at half its thickness');
  expect(ans).toContain('](https://www.dnr.state.mn.us/safety/ice/thickness.html)');
  // The old rule, without the two conditions, must not come back.
  expect(ans).not.toMatch(/^- 4 inches \(10 cm\) or more:/m);
});

// The README and sheet numbers come from notes/ (untracked, shared by the backtest runs). In a clone
// without notes/ these checks are skipped; where the notes exist, every number must match a line there.
const NOTES = join(import.meta.dirname, '../../notes');
const notePath = (f: string) => join(NOTES, f);
const hasNotes = ['accuracy.md', 'accuracy-heldout-looks.md', 'research/04-weather-api.md'].every((f) => existsSync(notePath(f)));

/** Every number in a text, commas removed; season spans such as 2014-15 give 2014 and 15. */
const numbersIn = (t: string) => (t.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ''));

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];

/** The first match of re in text, or a failed test that names the pattern. */
function grab(text: string, re: RegExp): RegExpExecArray {
  const m = re.exec(text);
  expect(m, String(re)).toBeTruthy();
  return m!;
}

/**
 * The held-out run the README and the sheet cite, read from the notes: look 3, commit 23ff416. Pinned
 * to that look and commit, so a later look gets its own section and cannot change these numbers
 * under the README; replacing the run is a deliberate edit of this test, the README and HELD_OUT.
 */
function heldOutFromNotes(): { text: HeldOutText; commit: string; isoDate: string; tuned: number } {
  const acc = readFileSync(notePath('accuracy.md'), 'utf8');
  const looks = readFileSync(notePath('accuracy-heldout-looks.md'), 'utf8');
  const commit = '23ff416';
  const at = acc.indexOf(`\n## After: held-out lakes (look 3, commit ${commit})\n`);
  expect(at).toBeGreaterThanOrEqual(0);
  const rest = acc.slice(at + 1);
  const after = rest.slice(0, rest.indexOf('\n## ', 1));
  const look = grab(looks, new RegExp(`^- look 3, (\\d{4})-(\\d\\d)-(\\d\\d)T[^,]+, commit ${commit}, .*low edge at or below ([\\d.]+)%; ice-on mean abs ([\\d.]+) d$`, 'm'));
  const same = grab(after, /on the same (\d+) lakes, ([\d,]+) readings and (\d+) dates/);
  // Thickness "All": readings | at or below rough / new | bias rough / new | mean abs | width | "maybe" under 10 cm.
  const th = grab(after, /^\| All \| ([\d,]+) \| ([\d.]+)% \/ ([\d.]+)% \| -([\d.]+) \/ -([\d.]+) cm \| [^|]+\| [^|]+\| (\d+) \/ (\d+) \|$/m);
  // Ice-on "All": dates | mean abs rough | mean abs new | bias rough | bias new | never froze rough / new | in window.
  const on = grab(after, /^\| All \| (\d+) \| ([\d.]+) d \| ([\d.]+) d \| [^|]+\| [^|]+\| (\d+) \/ (\d+) \| [^|]+\|$/m);
  const onLakes = grab(acc, /Ice-on, (\d+) first-freeze dates on (\d+) lakes/);
  const syke = grab(acc, /^\| syke \| [^|]+\| (\d+) \/ ([\d,]+) \/ \d+ \|$/m);
  const fin = grab(after, /^\| Finland \| ([\d,]+) \| [\d.]+% \/ [\d.]+% \|/m);
  const na = grab(acc, /Held-out North American thickness is now ([\d,]+) readings on (\d+) lakes/);
  const old = grab(acc, /(\d+) of the ([\d,]+) readings come from (\d+) inland stations in (\d+) lake-seasons/);
  const itp = grab(acc, /Every ITP season is (\d{4}-\d\d) to (\d{4}-\d\d)/);
  const knobs = grab(acc, /fit-freezeup\.ts -- --cv 5 --knobs (\S+)/);
  // One run: the counts agree across the lines they come from.
  expect(same[2]).toBe(th[1]);
  expect(same[3]).toBe(on[1]);
  expect(onLakes[1]).toBe(on[1]);
  expect(fin[1]).toBe(syke[2]);
  expect(old[2]).toBe(na[1]);
  expect(look[4]).toBe(th[3]);
  expect(look[5]).toBe(on[3]);
  return {
    commit,
    isoDate: `${look[1]}-${look[2]}-${look[3]}`,
    tuned: knobs[1]!.split(',').length,
    text: {
      look: '3', runDate: `${Number(look[3])} ${MONTH_NAMES[Number(look[2]) - 1]} ${look[1]}`,
      lakes: same[1]!, readings: th[1]!, lowAtOrBelowPct: th[3]!, midThinCm: th[5]!,
      freezeLakes: onLakes[2]!, freezeDates: on[1]!, freezeMissDays: on[3]!, neverFroze: on[5]!,
      roughLowAtOrBelowPct: th[2]!, roughFreezeMissDays: on[2]!, roughNeverFroze: on[4]!,
      finlandReadings: syke[2]!, finlandLakes: syke[1]!, naReadings: na[1]!, naLakes: na[2]!,
      naOldReadings: old[1]!, naOldLakes: old[3]!, naOldWinters: old[4]!, naOldFirstWinter: itp[1]!, naOldLastWinter: itp[2]!,
    },
  };
}

/** The "maybe" counts under 10 cm (current, untuned) from the look 3 thickness row. */
function maybeCounts(): { current: string; rough: string } {
  const acc = readFileSync(notePath('accuracy.md'), 'utf8');
  const rest = acc.slice(acc.indexOf('\n## After: held-out lakes (look 3, commit 23ff416)\n') + 1);
  const th = grab(rest, /^\| All \| [\d,]+ \| [^|]+\| [^|]+\| ([\d.]+) \/ ([\d.]+) cm \| [^|]+\| (\d+) \/ (\d+) \|$/m);
  return { rough: th[3]!, current: th[4]! };
}

describe.skipIf(!hasNotes)('the sheet and the README cite one held-out run, and every number is in the notes', () => {
  const run = hasNotes ? heldOutFromNotes() : null;
  const acc = readmeSections(README).get('Accuracy') ?? '';
  const n = run?.text ?? HELD_OUT_LOOK_3;

  test('the sheet numbers are the notes of look 3, as written out for HOW_WORDS.tested', () => {
    expect(run!.text).toEqual(HELD_OUT_LOOK_3);
  });

  test('README names the same run: look number, date and commit', () => {
    const [y, m, d] = run!.isoDate.split('-');
    const short = `${Number(d)} ${MONTH_NAMES[Number(m) - 1]!.slice(0, 3)} ${y}`;
    expect(acc).toContain(`Held-out test ${n.look} (${short}, commit ${run!.commit}) compares Nilas with measured ice on ${n.lakes} lakes kept out of tuning.`);
    expect(HOW_WORDS.tested.sentences(n)).toContain(`This is held-out test ${n.look}, run on ${n.runDate}.`);
    expect(acc).toContain(`The current model tunes ${run!.tuned} numbers in step 3.`);
  });

  test('README table: the current model and the untuned model on the same readings', () => {
    const mc = maybeCounts();
    const rest = readFileSync(notePath('accuracy.md'), 'utf8');
    const mae = grab(rest.slice(rest.indexOf('look 3, commit 23ff416)\n')), /^\| All \| [\d,]+ \| [^|]+\| [^|]+\| ([\d.]+) \/ ([\d.]+) cm \|/m);
    expect(acc).toContain(`| Low estimate at or below the measured ice (${n.readings} readings) | ${n.lowAtOrBelowPct}% | ${n.roughLowAtOrBelowPct}% |`);
    expect(acc).toContain(`| Middle estimate, mean miss | ${mae[2]} cm | ${mae[1]} cm |`);
    expect(acc).toContain(`| Freeze-up date, mean miss (${n.freezeDates} dates) | ${n.freezeMissDays} days | ${n.roughFreezeMissDays} days |`);
    expect(acc).toContain(`| Winters with no freeze-up while the lake froze | ${n.neverFroze} | ${n.roughNeverFroze} |`);
    expect(acc).toContain(`| "Drill a hole" days over less than ${THRESHOLDS_CM.walk} cm of ice, by the low estimate alone | ${mc.current} | ${mc.rough} |`);
  });

  test('the North America caveat holds after the ECCC readings, in README and sheet', () => {
    expect(acc).toContain(
      `${n.finlandReadings} readings come from ${n.finlandLakes} lakes in Finland and ${n.naReadings} from ${n.naLakes} lakes in North America, ` +
        `${n.naOldReadings} of those from ${n.naOldLakes} lakes in Canada in ${n.naOldWinters} winters between ${n.naOldFirstWinter} and ${n.naOldLastWinter}.`,
    );
    const caveat = HOW_WORDS.tested.caveat(n).join(' ');
    expect(caveat).toContain(`North America has ${n.naReadings} readings on ${n.naLakes} lakes.`);
    expect(caveat).toContain(`${n.naOldReadings} of them come from ${n.naOldLakes} lakes in Canada`);
    // The count before the ECCC Ice Thickness Program (17 readings on 4 lakes) must not come back.
    expect(`${acc} ${caveat}`).not.toMatch(/\b17 readings\b/);
  });

  test('every number in the README Accuracy section and in the sheet test section comes from the notes', () => {
    const mc = maybeCounts();
    const rest = readFileSync(notePath('accuracy.md'), 'utf8');
    const mae = grab(rest.slice(rest.indexOf('look 3, commit 23ff416)\n')), /^\| All \| [\d,]+ \| [^|]+\| [^|]+\| ([\d.]+) \/ ([\d.]+) cm \|/m);
    const allowed = new Set([
      ...numbersIn(Object.values(n).join(' ')), ...numbersIn(run!.isoDate.replace(/-/g, ' ')),
      mc.current, mc.rough, mae[1]!, mae[2]!, String(run!.tuned), String(THRESHOLDS_CM.walk), '3',
    ]);
    // The commit hash is a name, not a number; "step 3" names a step of "How it works".
    expect(numbersIn(acc.replace(`commit ${run!.commit}`, '')).filter((x) => !allowed.has(x))).toEqual([]);
    const sheet = [...HOW_WORDS.tested.sentences(n), ...HOW_WORDS.tested.caveat(n)].join(' ');
    expect(numbersIn(sheet).filter((x) => !allowed.has(x))).toEqual([]);
  });

  test('grid cell width matches the weather research note', () => {
    const r04 = readFileSync(notePath('research/04-weather-api.md'), 'utf8');
    const lim = readmeSections(README).get('Limits') ?? '';
    const w = /grid cell (\d+) to (\d+) km wide/.exec(lim);
    expect(w).toBeTruthy();
    expect(r04).toContain(`IFS ${w![1]} km`);
    const deg = /ERA5 (\d+\.\d+) deg/.exec(r04);
    expect(deg).toBeTruthy();
    // 1 degree of latitude is 111.2 km.
    expect(Number(w![2])).toBe(Math.round(Number(deg![1]) * 111.2));
  });
});

describe('the sheet test section (HOW_WORDS.tested)', () => {
  test('it names the run, the current model first and the untuned model on the same lakes', () => {
    const t = HOW_WORDS.tested.sentences(HELD_OUT_LOOK_3);
    expect(t).toContain('This is held-out test 3, run on 22 December 2026.');
    expect(t).toContain('In 98.1% of them, the low end of the estimate was at or below the measured ice.');
    expect(t).toContain('The first version of the model had no tuned numbers. It was tested on the same lakes.');
    expect(t).toContain('Its low end was at or below the measured ice in 97.4% of the readings.');
    expect(t.indexOf('The first version of the model had no tuned numbers. It was tested on the same lakes.'))
      .toBeGreaterThan(t.indexOf('The estimated date was 9.7 days off on average.'));
  });

  test('0, 1 and more winters with no freeze-over read as full sentences', () => {
    const say = (a: string, b: string) => HOW_WORDS.tested.sentences({ ...HELD_OUT_LOOK_3, neverFroze: a, roughNeverFroze: b });
    expect(say('0', '3')).toContain('In each of these winters, Nilas estimated a freeze-over date.');
    expect(say('0', '3')).toContain('In 3 winters, it estimated no freeze-over while the lake froze.');
    expect(say('1', '0')).toContain('In 1 winter, Nilas estimated no freeze-over while the lake froze.');
    expect(say('1', '0')).toContain('In each of these winters, it estimated a freeze-over date.');
  });
});

describe('failure and river words (lookup, search and weather failures; a tap on moving water)', () => {
  test('a lookup failure names OpenStreetMap, not the weather service', () => {
    for (const s of [WORDS.lookupOffline, WORDS.lookupBusy, WORDS.lookupTimeout]) {
      expect(s, s).toMatch(/OpenStreetMap/);
      expect(s, s).not.toMatch(/weather/);
      expect(s, s).toMatch(/^[A-Z].*\.$/);
    }
    expect(WORDS.lookupOffline).toMatch(/online/);
    expect(WORDS.lookupBusy).toMatch(/too many requests/);
  });

  test('each timeout says the service did not answer in time and that Nilas stopped waiting', () => {
    for (const s of [WORDS.lookupTimeout, WORDS.searchTimeout, WORDS.weatherTimeout]) {
      expect(s, s).toMatch(/did not answer in time, so Nilas stopped waiting\./);
      // A timeout can be one request (6 s) or the whole lookup (12 s), so no sentence names a number of seconds.
      expect(s, s).not.toMatch(/\d+ ?(s|seconds)\b/);
    }
    expect(WORDS.searchTimeout).toMatch(/place search/);
    expect(WORDS.weatherTimeout).toMatch(/weather service/);
  });

  test('a canal says "a canal", a river "a river", and a name gets "the" once', () => {
    expect(SAY.riverHere('Rideau Canal', 'canal')).toMatch(/^OpenStreetMap shows the Rideau Canal, a canal, at this point\./);
    expect(SAY.riverMaybe('Rideau Canal', 'canal')).toMatch(/^OpenStreetMap shows the Rideau Canal, a canal, near this point\./);
    expect(SAY.riverHere('Detroit River', 'river')).toMatch(/^OpenStreetMap shows the Detroit River, a river, at this point\./);
    expect(SAY.riverHere(null, 'canal')).toMatch(/^OpenStreetMap shows a canal at this point\./);
    expect(SAY.riverHere('  ', 'river')).toMatch(/^OpenStreetMap shows a river at this point\./);
    expect(SAY.riverHere('The Narrows', 'river')).toMatch(/^OpenStreetMap shows The Narrows, a river, at this point\./);
    expect(SAY.riverHere(null, 'riverbank')).toContain('a river at this point');
    expect(SAY.riverHere(null, 'brook')).toContain('a stream at this point');
    expect(SAY.riverHere(null, 'lock')).toContain('a canal lock at this point');
    expect(SAY.riverHere(null, 'something-new')).toContain('a waterway at this point');
  });

  test('a river answer gives no estimate, warns about ice over moving water with its source, and offers no retry', () => {
    for (const s of riverAnswers()) {
      expect(s, s).toContain('Nilas estimates ice on lakes only');
      expect(s, s).toContain(
        'The Minnesota DNR (Department of Natural Resources) says that ice over moving water is often dangerous.',
      );
      expect(s, s).not.toMatch(/try again|inches|cm\b|\bfroze/i);
    }
    expect(SAY.riverHere('Rideau Canal', 'canal')).toContain('so it gives no ice estimate here.');
  });

  test('a river found only near the point says a lake is not ruled out and tells the person to search by name', () => {
    const s = SAY.riverMaybe('Rideau Canal', 'canal');
    expect(s).toContain('Nilas could not check for a lake at this point, because the service that lists lakes did not answer.');
    expect(s).toMatch(/If you meant a lake, search for it by name\.$/);
    expect(SAY.riverHere('Rideau Canal', 'canal')).not.toMatch(/could not check|search for it/);
  });

  test('the new failure and river sentences are in allShown, so the guard and the grade 7 check read them', () => {
    const shown = allShown();
    for (const s of [WORDS.lookupOffline, WORDS.lookupBusy, WORDS.lookupTimeout, WORDS.searchTimeout, WORDS.weatherTimeout,
      SAY.riverHere('Rideau Canal', 'canal'), SAY.riverMaybe('Rideau Canal', 'canal'), SAY.riverHere(null, 'river')]) {
      expect(shown, s).toContain(s);
      expect(wordingProblems(s), s).toEqual([]);
      for (const t of sentencesOf(s)) expect(gradeLevel(t), t).toBeLessThanOrEqual(7);
    }
  });
});

describe('the legend under the 3D block (estimate band, depth lines, open water)', () => {
  test('the band sentence says the bottom of the ice is an estimate inside the band and names all three estimates', () => {
    const b = WORDS.bandNote;
    expect(b).toMatch(/^Nilas estimates that the bottom of the ice is somewhere in the pale striped band\./);
    expect(b).toContain('The top of the band is the low estimate.');
    expect(b).toContain('The white line at the bottom of the band is the high estimate.');
    expect(b).toContain('The dashed white line is the middle estimate.');
    // The band's top or bottom alone must not read as the thickness: no single number, no "thick".
    expect(b).not.toMatch(/\d|thick/);
  });

  test('the open-water legend names the water surface and says why no depth lines show', () => {
    const o = WORDS.linesNoteOpen;
    expect(o).toContain('The top line marks the water surface.');
    // True on a trace day too (high end above 0 but under 0.3 cm), where the readout shows a trace of ice
    // and the scene still hides the lines: the sentence must not read as "no lines, so no ice".
    expect(o).toContain('On this day, Nilas estimates no ice or less than ⅛ inch (0.3 cm) of ice, so it draws no depth lines.');
    expect(o).not.toMatch(/only on days when it estimates some ice/);
    expect(o).not.toMatch(/top of the ice|mark depths/);
  });

  test('legend picks the sentences for the day: band first, then the lines; open water alone', () => {
    expect(SAY.legend({ lines: true, band: true })).toBe(`${WORDS.bandNote} ${WORDS.linesNote}`);
    expect(SAY.legend({ lines: true, band: false })).toBe(WORDS.linesNote);
    expect(SAY.legend({ lines: false, band: false })).toBe(WORDS.linesNoteOpen);
    // The scene draws no band without depth lines; if it ever did, open water still wins.
    expect(SAY.legend({ lines: false, band: true })).toBe(WORDS.linesNoteOpen);
  });

  test('the legend sentences are in allShown, pass the guard and score grade 7 or lower', () => {
    const shown = allShown();
    for (const s of [WORDS.bandNote, WORDS.linesNoteOpen, ...legends()]) {
      expect(shown, s).toContain(s);
      expect(wordingProblems(s), s).toEqual([]);
      for (const t of sentencesOf(s)) expect(gradeLevel(t), t).toBeLessThanOrEqual(7);
    }
  });
});

// K3: open water, trace days and a 0 cm low end each say "no ice" once, in words that agree.
describe('no ice, a trace of ice and a low end of 0 cm', () => {
  /** Sentences that say this lake has no ice, or has not frozen over. */
  const NO_ICE = /\bno ice\b|not frozen|has not frozen/i;
  const ow = { low: 0, mid: 0, high: 0 };

  test('open water shows one no-ice sentence: the answer; the short line gives the action, the freeze line the forecast', async () => {
    const { freezeText } = await import('../../src/app/ui/format');
    const story = {
      verdict: 'open-water' as const, heldBack: null, cautions: [],
      freezeUp: { early: null, likely: null, late: null },
      days: [{ date: '2026-12-22', frozen: false, ice: ow, forecast: false, whiteIceCm: 0, snowOnTopCm: 0 }],
      today: { date: '2026-12-22', frozen: false, ice: ow, forecast: false, whiteIceCm: 0, snowOnTopCm: 0 },
    };
    // What the open-water screen shows as sentences (verdictPanel): short line, answer, freeze line.
    const shown = [
      VERDICT_SHORT['open-water'],
      ...answerSentences(story, null),
      freezeText(story as unknown as Parameters<typeof freezeText>[0], '2026-12-22'),
    ];
    const sentences = shown.flatMap(sentencesOf);
    expect(sentences.filter((t) => NO_ICE.test(t)), shown.join(' | ')).toEqual([
      'Nilas estimates that this lake has no ice today.',
    ]);
    expect(VERDICT_SHORT['open-water']).toBe('Do not walk on any ice on this lake.');
    expect(WORDS.noFreeze).toBe('Nilas estimates that this lake does not freeze over before the forecast ends.');
    for (const s of shown) expect(wordingProblems(s), s).toEqual([]);
  });

  test('a trace day gets its own label, not "No ice", and the label agrees with SAY.iceTrace', async () => {
    const { iceAmountText, rangeParts } = await import('../../src/app/ui/format');
    const trace = { low: 0, mid: 0.1, high: 0.3 };
    // The readout has no numbers for this band, but the day has ice and the answer says how much.
    expect(rangeParts(trace)).toBeNull();
    expect(iceAmountText(trace)).toBe(SAY.iceTrace);
    const shown = BAND_WORDS.empty(trace.high > 0);
    expect(shown.label).not.toBe(WORDS.noIce);
    expect(shown.aria).not.toBe(WORDS.noIce);
    expect(shown.label).toBe('Under ½ in (under 1 cm)');
    expect(shown.aria).toContain(SAY.iceTrace);
    expect(SAY.iceTrace).toContain('less than 1 cm');
    // A day without ice keeps "No ice".
    expect(BAND_WORDS.empty(false)).toEqual({ label: WORDS.noIce, aria: WORDS.noIce });
    for (const s of Object.values(shown)) expect(wordingProblems(s), s).toEqual([]);
  });

  test('a low end of 0 cm says the lake has no ice there, never "0 inches (0 cm)"', () => {
    expect(SAY.iceLow(0, 0)).not.toContain('0 inches (0 cm)');
    const amount = SAY.iceAmount(0, 3, 0, 8);
    const s = SAY.verdictNotYet(amount, SAY.iceLow(0, 0));
    expect(s).not.toMatch(/\b0 inches|\(0 cm\)/);
    expect(s).toContain('At the low end of this estimate, this lake has no ice.');
    expect(s.match(/no ice/g)?.length, s).toBe(1);
  });

  test('a low end that rounds down to 0 cm but is above 0 says less than 1 cm, not no ice', () => {
    const amount = SAY.iceAmount(0, 3, 0, 8);
    expect(SAY.verdictNotYet(amount, SAY.iceLow(0, 0, 0.3))).toContain(
      'At the low end of this estimate, this lake has less than half an inch (less than 1 cm) of ice.',
    );
    expect(SAY.iceLow(0, 0, 0)).toBe(SAY.iceLow(0, 0));
    // answerSentences reads the true low end from the story when the caller passes the rounded one.
    const day = (low: number) => ({ date: '2026-12-22', frozen: true, ice: { low, mid: 3, high: 8 }, forecast: false, whiteIceCm: 0, snowOnTopCm: 0 });
    const [withTrace] = answerSentences({ verdict: 'not-yet', today: day(0.3) }, amount, SAY.iceLow(0, 0));
    expect(withTrace).toContain('this lake has less than half an inch (less than 1 cm) of ice.');
    const [withNone] = answerSentences({ verdict: 'not-yet', today: day(0) }, amount, SAY.iceLow(0, 0));
    expect(withNone).toContain('At the low end of this estimate, this lake has no ice.');
  });

  test('a low end under 1 inch but above 0 cm says less than 1 inch, not 0 inches', () => {
    expect(SAY.iceLow(0, 2)).toBe('less than 1 inch (2 cm)');
    expect(SAY.verdictNotYet(SAY.iceAmount(0, 3, 2, 8), SAY.iceLow(0, 2))).toContain(
      'The low end of this estimate, less than 1 inch (2 cm), is below the 4-inch (10 cm) minimum.',
    );
    expect(SAY.iceLow(1, 2)).toBe('1 inch (2 cm)');
  });
});

// K5: what the browser read of the integrate build (desktop 1024x768 and 375 px) found.
describe('presentation: the reason for a held-back answer is above the fold, and no line contradicts the answer', () => {
  // Every reason on integrate's HeldBackReason (src/core/types.ts there), including the ones not yet on this branch.
  const ALL_REASONS = [
    'white-ice', 'grows-today', 'new-ice', 'decaying-ice', 'thaw', 'rain', 'slush', 'heavy-snow',
    'salt-water', 'sea-bay', 'flowing-water', 'stale-weather',
  ];

  test('each held-back reason has a large line: the action first, then one sentence of reason', () => {
    for (const r of [...ALL_REASONS, ...HELD_BACK_REASONS]) {
      const line = heldBackShort(r);
      expect(line, r).toBe(HELD_BACK_SHORT[r]);
      const parts = sentencesOf(line ?? '');
      expect(parts, r).toHaveLength(2);
      expect(parts[0], r).toBe('Do not walk on this ice.');
    }
  });

  test('the large line names the same fact as the full held-back answer', () => {
    expect(HELD_BACK_SHORT['new-ice']).toContain('7 days ago or less');
    expect(HELD_BACK_WORDS['new-ice']).toContain('7 days ago or less');
    expect(HELD_BACK_SHORT.thaw).toContain('above 0 °C (32 °F) for a whole day, today or the day before');
    expect(HELD_BACK_WORDS.thaw).toContain('above 0 °C (32 °F) for a whole day, today or the day before');
    expect(HELD_BACK_SHORT['heavy-snow']).toContain('15 cm (6 in) or more');
    expect(HELD_BACK_WORDS['heavy-snow']).toContain('15 cm (6 in) or more');
    expect(HELD_BACK_SHORT.slush).toContain('slush');
    expect(HELD_BACK_SHORT['white-ice']).toContain('white ice');
    expect(HELD_BACK_SHORT['grows-today']).toContain('start of today');
    // The water-body reasons on integrate say "may be"; the large line must not say more.
    for (const r of ['salt-water', 'sea-bay', 'flowing-water']) expect(HELD_BACK_SHORT[r], r).toMatch(/This water may be /);
  });

  test('the large line fits the phone: at most 100 characters (3 lines of 22 px type at 375 px)', () => {
    for (const s of Object.values(HELD_BACK_SHORT)) expect(s.length, s).toBeLessThanOrEqual(100);
  });

  test('without a held-back reason the screen keeps the verdict line; an unknown reason still says stay off', () => {
    expect(heldBackShort(undefined)).toBeNull();
    expect(heldBackShort(null)).toBeNull();
    expect(heldBackShort('a-reason-from-a-later-branch')).toBe(VERDICT_SHORT['not-yet']);
  });

  test('the reason comes before the 4-inch rule, so the answer box shows it before it scrolls', () => {
    const s = SAFETY_SAY.verdictHeldBack(SAY.iceAmount(4, 8, 10, 20), 'new-ice');
    expect(s.indexOf('7 days ago or less')).toBeLessThan(s.indexOf('Department of Natural Resources'));
    // On Shagawa Lake (47.913, -91.870) on 22 Dec 2026 the box showed about 5 lines (40 words) at 1024x768.
    const words = s.slice(0, s.indexOf('7 days ago or less')).split(/\s+/).length;
    expect(words).toBeLessThanOrEqual(40);
  });

  test('the notice on every screen gives no step that sends a person onto the ice', () => {
    // It shows on open water and "not yet" too, where the answer is "Do not walk on any ice".
    expect(WORDS.estimate).not.toMatch(/before you walk/);
    expect(WORDS.estimate).not.toMatch(/Drill a hole/);
    expect(WORDS.estimate).toMatch(/^Nilas estimates the ice from weather data and does not measure it\./);
  });

  test('a maybe with white ice says the counted low end clears the minimum, next to the 8-inch rule', () => {
    const amount = SAY.iceAmount(6, 13, 15, 33);
    const out = answerSentences({ verdict: 'maybe-drill', heldBack: null, cautions: ['white-ice-counted'] }, amount, SAY.iceLow(6, 15));
    expect(out[0]).toContain('doubles the minimum to 8 inches (20 cm) for white ice');
    expect(out[1]).toMatch(/Counted that way, the low end of this estimate is 4 inches \(10 cm\) or more at the start of today\.$/);
    expect(out[1]).not.toMatch(/below/);
  });

  test('the sample lake names its day without calling it today', () => {
    const s = SAY.sampleDay('3 January 2026');
    expect(s).toBe('Nilas made this sample estimate for 3 January 2026 from made-up weather.');
    expect(s).not.toMatch(/today/);
  });

  test('melts-today does not claim ice at the start of today when only the high end had it', () => {
    expect(CAUTION_WORDS['melts-today']).toMatch(/may have had ice at the start of today/);
  });
});
