import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { CREDIT_LINKS, DNR_RULE, SAY, VERDICT_SHORT, VERDICT_WORDS, WORDS, creditText, type CreditPart } from '../../src/app/ui/words';
import { FREEZE_UP, THRESHOLDS_CM, TRACKS } from '../../src/core/ice/params';
import { FORECAST_DAYS } from '../../src/app/ui/flow';
import { NAME, TAGLINE } from '../../src/brand';

function strings(o: unknown): string[] {
  if (typeof o === 'string') return [o];
  if (o && typeof o === 'object') return Object.values(o).flatMap(strings);
  return [];
}

/** Every string the app can show, with the sentence builders filled in. */
function allShown(): string[] {
  const amount = SAY.iceAmount(3, 7, 9, 18);
  return [
    ...strings(WORDS),
    ...strings(VERDICT_WORDS),
    ...strings(VERDICT_SHORT),
    ...strings(SAY),
    DNR_RULE,
    amount,
    SAY.verdictNotYet(amount),
    SAY.verdictMaybe(amount),
    SAY.froze(SAY.betweenDates('12', '19 December')),
    SAY.frozeOrWill(SAY.onDate('14 December')),
    SAY.willFreeze(SAY.onDate('14 December')),
    SAY.day('past', '14 December'),
    SAY.day('today', '21 December'),
    SAY.day('forecast', '25 December'),
    SAY.dayAria('forecast', '25 December', amount),
    SAY.dayAria('past', '1 December', null),
    SAY.savedWeather('21 December 2026'),
    SAY.savedWeather('21 December 2026', '20 December 2026'),
    ...creditLines().map(creditText),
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
  NAME.toLowerCase(), 'minnesota', 'dnr', 'openstreetmap', 'open-meteo', 'open-meteo.com', 'nominatim', 'photon',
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
  const words = sentence.match(/[A-Za-z0-9][A-Za-z0-9.'-]*/g) ?? [];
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
  expect(WORDS.estimate).toMatch(/Drill a hole and measure the ice before you walk on it\./);
});

test('the 4-inch rule names its source wherever it appears', () => {
  expect(DNR_RULE).toBe('Minnesota DNR: stay off ice thinner than 4 inches (10 cm).');
  for (const s of allShown()) if (/4 inches/.test(s)) expect(s, s).toMatch(/Minnesota DNR/);
});

test('ice amounts read as numbers with both units', () => {
  expect(SAY.iceAmount(3, 7, 9, 18)).toBe('3 to 7 inches (9 to 18 cm)');
  expect(SAY.iceAmount(0, 1, 0, 2)).toBe('0 to 1 inch (0 to 2 cm)');
  expect(SAY.iceAmount(4, 4, 10, 11)).toBe('4 inches (10 to 11 cm)');
  expect(SAY.iceAmount(4, 4, 10, 10)).toBe('4 inches (10 cm)');
});

test('verdict sentences carry the numbers and say what to do', () => {
  const amount = SAY.iceAmount(3, 7, 9, 18);
  expect(SAY.verdictNotYet(amount)).toBe(
    'Nilas estimates 3 to 7 inches (9 to 18 cm) of ice on this lake today. The low end of this estimate is under 4 inches (10 cm). Minnesota DNR: stay off ice thinner than 4 inches (10 cm). Do not walk on this ice.',
  );
  expect(SAY.verdictMaybe(SAY.iceAmount(4, 8, 11, 20))).toMatch(/^Nilas estimates 4 to 8 inches \(11 to 20 cm\) of ice/);
  expect(SAY.verdictMaybe(amount)).toMatch(/Drill a hole and measure the ice before you walk on it\.$/);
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
  expect(VERDICT_SHORT['open-water']).toMatch(/^Nilas estimates no ice/);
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

test('README reads in under 450 words above the Run section', () => {
  const top = readmeProse(README.slice(0, README.indexOf('\n## Run')));
  const words = top.match(/\S*[A-Za-z0-9]\S*/g) ?? [];
  expect(words.length).toBeLessThan(450);
});

test('README accuracy is a marked placeholder or cites the accuracy notes', () => {
  const acc = readmeSections(README).get('Accuracy') ?? '';
  expect(acc).toMatch(/ACCURACY-PLACEHOLDER|notes\/(accuracy[^\s`]*|learned[^\s`]*)\.md/);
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

test('README numbers match the model it describes', () => {
  const how = readmeSections(README).get('How it works') ?? '';
  const f = FREEZE_UP;
  expect(how).toContain(
    `${f.pond.coolingDegreeDays.likely} °C·days for a pond, ${f.small.coolingDegreeDays.likely} for a small lake and ${f.large.coolingDegreeDays.likely} for a large lake`,
  );
  const ins = [TRACKS.low, TRACKS.mid, TRACKS.high].map((t) => t.snowInsulation);
  expect(how).toContain(`1 cm of snow insulates like ${Math.min(...ins)} to ${Math.max(...ins)} cm of ice`);
  expect(how).toContain(`${FORECAST_DAYS} days ahead`);
  expect(how).toMatch(/1 September/);
  expect(THRESHOLDS_CM.walk).toBe(10);
  expect(readmeSections(README).get('Answers')).toContain('4 inches (10 cm)');
});
