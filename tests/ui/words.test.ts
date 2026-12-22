import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { CREDIT_LINKS, DNR_RULE, SAY, VERDICT_SHORT, VERDICT_WORDS, WORDS, creditText, type CreditPart } from '../../src/app/ui/words';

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

test('no ui source file says safe in a string', () => {
  const dir = join(import.meta.dirname, '../../src/app/ui');
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), 'utf8');
    for (const lit of text.match(/(['"`])(?:(?!\1).)*\1/g) ?? []) expect(lit.toLowerCase(), f).not.toMatch(/safe/);
  }
});

test('wording rules: no em dashes, arrows, ellipses, all-caps labels or filler words', () => {
  for (const s of allShown()) {
    expect(s, s).not.toMatch(/[—–→←…]/);
    expect(s, s).not.toMatch(/\b[A-Z]{4,}\b/);
    expect(s.toLowerCase(), s).not.toMatch(/\b(just|simply|really|truly|magic|stunning|powerful|seamless|maybe|mystery)\b/);
    expect(s, s).not.toMatch(/~/);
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
