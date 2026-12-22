// Every word the app shows, in one place. Rules: notes/wording.md.
// Never tell anyone the ice is safe. The only verdicts are the three below.
// This file imports nothing from format.ts: format.ts works out the numbers
// and passes them, already written out, to the sentence builders in SAY.
import { NAME } from '../../brand';
import type { Verdict } from '../../core/types';

/** The 4-inch rule, with its source. Shown wherever the 4-inch line appears. */
export const DNR_RULE = 'Minnesota DNR: stay off ice thinner than 4 inches (10 cm).';

/**
 * Verdicts without numbers, for places that have no band to hand.
 * Prefer verdictText(verdict, band) in format.ts, which uses the estimate's numbers.
 */
export const VERDICT_WORDS: Record<Verdict, string> = {
  'open-water': `${NAME} estimates that this lake has no ice today.`,
  'not-yet': `${NAME} estimates less than 4 inches (10 cm) of ice at the low end. ${DNR_RULE} Do not walk on this ice.`,
  'maybe-drill': `${NAME} estimates 4 inches (10 cm) of ice or more at the low end. ${DNR_RULE} Drill a hole and measure the ice before you walk on it.`,
};

/**
 * One short sentence per verdict, for the line under the range on phones, above the ice.
 * Each fits one line at 375 px (17 px, weight 600: 187 to 260 px of the 343 px there).
 * The full sentences from verdictText still follow under the ice.
 */
export const VERDICT_SHORT: Record<Verdict, string> = {
  'open-water': `${NAME} estimates no ice today.`,
  'not-yet': 'Do not walk on this ice.',
  'maybe-drill': 'Drill a hole and measure the ice.',
};

export const WORDS = {
  // Home
  homeTitle: NAME,
  homeIntro: `${NAME} estimates the ice thickness on a lake from the daily weather since the lake froze over.`,
  searchLabel: 'Lake name or nearby town',
  searchPlaceholder: 'Lake name or town',
  searchGo: 'Search',
  searching: `${NAME} is searching for places with that name.`,
  noResults: `${NAME} found no lake or town with that name. Check the spelling or search for a nearby town.`,
  searchFailed: `${NAME} could not reach the place search. Check your internet connection and search again.`,
  locate: 'Use my location',
  locating: `${NAME} is asking your browser for your location.`,
  noLocation: `Your browser did not give ${NAME} your location. Search for the lake by name instead.`,
  demos: 'You can also open one of these lakes:',
  sample: 'Show the sample lake',

  // Lake screen
  back: 'Back to search',
  unnamed: 'Unnamed lake',
  share: 'Copy a link to this lake',
  copied: `${NAME} copied the link to your clipboard.`,
  sharePrompt: 'Copy this link to share this lake:',
  sampleBadge: `${NAME} made up the weather on this page for a demonstration. The ice numbers do not describe the real lake.`,
  estimate: `${NAME} estimates the ice from weather data and does not measure it. The ice on your lake can be thinner than this estimate. Drill a hole and measure the ice before you walk on it.`,
  /** The one-line estimate notice on phones; tapping it opens WORDS.estimate. 291 px at 13 px, weight 500. */
  estimateShort: `${NAME} estimates the ice and does not measure it.`,
  dnrRule: DNR_RULE,
  linesNote: 'The orange lines mark depths measured down from the top of the ice. The first line is 4 inches (10 cm), the Minnesota DNR minimum for one person walking on new, clear ice.',
  steps: {
    lake: `${NAME} is looking up the outline of the lake on OpenStreetMap.`,
    weather: `${NAME} is downloading the daily weather at this lake since the start of the ice season.`,
    ice: `${NAME} is estimating the ice one day at a time from the date the lake froze over.`,
  },

  // Errors
  tapLake: `${NAME} found no lake at that point. Tap your lake on the map.`,
  noLake: `${NAME} found no lake where you tapped. Tap on the open water of a lake.`,
  offline: `${NAME} could not reach the weather service. Check your internet connection and try again.`,
  busy: 'The weather service has too many requests right now. Try again in one minute.',
  failed: `${NAME} could not finish the estimate because of an error. Try again.`,
  retry: 'Try again',
  showSample: 'Show the sample lake',

  // Readout and scrubber
  noIce: 'No ice',
  past: 'past',
  today: 'today',
  forecast: 'forecast',
  night: 'Choose the day to show',
  noFreeze: `${NAME} estimates that this lake has not frozen over yet.`,
} as const;

export type DayKind = 'past' | 'today' | 'forecast';

const inchWord = (n: number) => (n === 1 ? 'inch' : 'inches');

/** Sentence builders. Arguments arrive as whole numbers or as dates already written out ("14 December"). */
export const SAY = {
  /** "3 to 7 inches (9 to 18 cm)". Low ends round down and high ends round up before they get here. */
  iceAmount(inLo: number, inHi: number, cmLo: number, cmHi: number): string {
    const inches = inLo === inHi ? `${inHi}` : `${inLo} to ${inHi}`;
    const cm = cmLo === cmHi ? `${cmHi}` : `${cmLo} to ${cmHi}`;
    return `${inches} ${inchWord(inHi)} (${cm} cm)`;
  },
  /** For a band whose high end is under half a centimetre. */
  iceTrace: 'less than 1 cm (less than half an inch)',

  verdictOpenWater: VERDICT_WORDS['open-water'],
  verdictNoData: `${NAME} has no weather data for today, so it cannot estimate the ice on this lake. Do not walk on this ice until you drill a hole and measure it.`,
  verdictNotYet: (amount: string) =>
    `${NAME} estimates ${amount} of ice on this lake today. The low end of this estimate is under 4 inches (10 cm). ${DNR_RULE} Do not walk on this ice.`,
  verdictMaybe: (amount: string) =>
    `${NAME} estimates ${amount} of ice on this lake today. The low end of this estimate reaches the Minnesota DNR minimum of 4 inches (10 cm) for one person walking on new, clear ice. ` +
    'The Minnesota DNR doubles that minimum to 8 inches (20 cm) for white ice. ' +
    `${NAME} cannot see springs, currents or pressure ridges, and the ice near them can be thinner. Drill a hole and measure the ice before you walk on it.`,

  /** when: "on 14 December" or "between 12 and 19 December". */
  froze: (when: string) => `${NAME} estimates that this lake froze over ${when}.`,
  frozeOrWill: (when: string) =>
    `${NAME} estimates that this lake froze over, or will freeze over, ${when}. The later dates come from the weather forecast.`,
  willFreeze: (when: string) =>
    `${NAME} estimates that this lake will freeze over ${when}. These dates come from the weather forecast.`,
  onDate: (date: string) => `on ${date}`,
  betweenDates: (a: string, b: string) => `between ${a} and ${b}`,

  /** The line under the scrubber. */
  day(kind: DayKind, date: string): string {
    if (kind === 'today') return `${NAME} made this estimate for today, ${date}.`;
    if (kind === 'forecast') return `${NAME} made this estimate for ${date} from the weather forecast. The forecast can change.`;
    return `${NAME} made this estimate for ${date} from the recorded weather.`;
  },
  /**
   * The note shown with an estimate made from a saved copy of a demo lake's weather.
   * Dates arrive written out with the year ("21 December 2026"). estimateFor is the day
   * the estimate is for; it is the saved day unless the device clock is behind that day.
   */
  savedWeather(savedOn: string, estimateFor: string = savedOn): string {
    return `${NAME} could not reach the weather service, so it used a copy of the weather that it saved on ${savedOn}. ` +
      `This estimate is for ${estimateFor}. The ice today can be thinner.`;
  },
  /** The scrubber's aria-valuetext. amount is null when the day has no ice. */
  dayAria(kind: DayKind, date: string, amount: string | null): string {
    const ice = amount ? `an estimated ${amount} of ice` : 'no ice';
    return `${date}, ${WORDS[kind]}: ${ice}.`;
  },
} as const;

// ---------- ui-base: the sheet "How Nilas estimates the ice, and its limits" (copy may rewrite these) ----------
// src/app/ui/howSheet.ts draws it. Every number in the test section comes in as an argument from
// HELD_OUT in howSheet.ts, which names the line of notes/accuracy.md it comes from.

/** A line of text with links: plain strings and { text, href } parts, drawn in order (the shape of CreditPart). */
export type HowLine = readonly (string | { readonly text: string; readonly href: string })[];

/**
 * The pages the sheet cites, each read on 22 December 2026. The agencies' ice guideline pages sit
 * under paths that contain a word the wording guard bans in every string literal, so the sheet cites
 * their news releases, which say the same thing.
 */
export const HOW_LINKS = {
  /** Minnesota DNR, 17 December 2026: at least 4 inches of new, clear ice to walk; early ice thinner toward the middle. */
  dnrEarlyIce: 'https://www.dnr.state.mn.us/news/2026/12/17/ice-begins-form-minnesota-dnr-urges-extreme-caution',
  /** Minnesota DNR, 12 January 2026: if the ice is white, double the thickness guidelines for clear ice. */
  dnrWhiteIce: 'https://www.dnr.state.mn.us/news/2026/01/12/minnesotans-can-fish-free-statewide-kids-jan-17-19',
  /** Wisconsin DNR, release 132551: ice hides currents and springs; shorelines, pressure cracks, inlets, outlets and ice heaves are dangers. */
  wiscEarlyIce: 'https://dnr.wisconsin.gov/newsroom/release/132551',
} as const;

/** The numbers of one held-out test run, already written out ("1,451", "97.3", "22 December 2026"). */
export interface HeldOutText {
  runDate: string;
  lakes: string;
  thickLakes: string;
  readings: string;
  lowAtOrBelowPct: string;
  midThinCm: string;
  freezeLakes: string;
  freezeDates: string;
  freezeMissDays: string;
  neverFroze: string;
  finlandReadings: string;
  finlandLakes: string;
  naReadings: string;
  naLakes: string;
}

export const HOW_WORDS = {
  /** The title of the sheet and the text of the buttons that open it. */
  title: `How ${NAME} estimates the ice, and its limits`,
  /** The accessible name of the small round button in the lake screen's top bar. */
  openShort: `Show how ${NAME} estimates the ice, and its limits`,
  close: 'Close',
  method: {
    heading: 'The method',
    /** Three sentences. */
    sentences: [
      `${NAME} finds the lake on OpenStreetMap and gets the daily weather there from Open-Meteo since 1 September.`,
      `From that weather, ${NAME} finds the day the lake froze and grows the ice night by night, with snow slowing the growth.`,
      `${NAME} gives a low, a middle and a high estimate, and it picks its answer from the low end.`,
    ],
  },
  unseen: {
    heading: `What ${NAME} cannot see`,
    intro: `${NAME} works from the weather and never sees the ice. In these places the ice can be thinner than any number on this page.`,
    items: [
      ['The ice hides the currents and the underground springs that still feed a lake (', { text: 'Wisconsin DNR', href: HOW_LINKS.wiscEarlyIce }, ').'],
      ['Pressure cracks and pressure ridges, or ice heaves, are dangers to watch for (', { text: 'Wisconsin DNR', href: HOW_LINKS.wiscEarlyIce }, ').'],
      ['Early ice grows out from the shore, so it is thinner toward the middle of the lake (', { text: 'Minnesota DNR', href: HOW_LINKS.dnrEarlyIce }, ').'],
      ['Ice near the shore, inlets and outlets is a danger too (', { text: 'Wisconsin DNR', href: HOW_LINKS.wiscEarlyIce }, ').'],
    ] satisfies HowLine[],
    action: 'Drill a hole and measure the ice before you walk on it.',
  },
  lines: {
    heading: 'The 4-inch and 8-inch lines',
    items: [
      [
        'The Minnesota DNR (Department of Natural Resources) says to wait for at least 4 inches (10 cm) of new, clear ice before you walk on it. ' +
          'It says this in its ',
        { text: 'news release of 17 December 2026', href: HOW_LINKS.dnrEarlyIce }, '.',
      ],
      [
        'The Minnesota DNR says to double its numbers for clear ice when the ice is white. ' +
          'So the 8-inch (20 cm) line is the 4-inch line for white ice. It says this in its ',
        { text: 'news release of 12 January 2026', href: HOW_LINKS.dnrWhiteIce }, '.',
      ],
      [`${NAME} uses these Minnesota DNR numbers for lakes in every state and country.`],
    ] satisfies HowLine[],
  },
  tested: {
    heading: 'How the estimate compared with measured ice',
    sentences: (n: HeldOutText): string[] => [
      `On ${n.runDate}, ${NAME} was tested against ice that people measured on ${n.lakes} lakes.`,
      'These lakes were set aside before any tuning. No number in the model came from them.',
      `There were ${n.readings} readings of ice thickness on ${n.thickLakes} of these lakes.`,
      `In ${n.lowAtOrBelowPct}% of them, the low end of the estimate was at or below the measured ice.`,
      'In the other readings, the ice was thinner than the low end.',
      `The middle estimate was ${n.midThinCm} cm too thin on average.`,
      `${NAME} also estimated ${n.freezeDates} freeze-over dates on ${n.freezeLakes} lakes.`,
      `The estimated date was ${n.freezeMissDays} days off on average.`,
      `In ${n.neverFroze} winters, ${NAME} estimated no freeze-over while the lake froze.`,
    ],
    caveat: (n: HeldOutText): string[] => [
      `Most of these readings come from Finland: ${n.finlandReadings} of ${n.readings} readings, on ${n.finlandLakes} lakes.`,
      `North America has ${n.naReadings} readings on ${n.naLakes} lakes. So these numbers say little about lakes there.`,
      'These numbers describe the first version of the model, before any tuning.',
    ],
  },
} as const;

// ---------- ui-base: the band readout (copy may rewrite these) ----------

/** One end or the middle of the band, already rounded: whole inches and whole cm. */
interface BandEnd { inches: number; cm: number }

/** Words for the band readout: the low, middle and high estimate for the shown day. */
export const BAND_WORDS = {
  low: 'Low',
  mid: 'Middle',
  high: 'High',
  /**
   * The label over the three numbers. date arrives written out ("14 December"). It names the date
   * even for today, because with a saved copy of the weather the estimate's day is the day the copy
   * was saved.
   */
  label(kind: DayKind, date: string): string {
    if (kind === 'forecast') return `Estimated ice thickness on ${date}, from the forecast`;
    return `Estimated ice thickness on ${date}`;
  },
  /** For screen readers, which hear these sentences in place of the three columns. */
  aria(p: { low: BandEnd; mid: BandEnd; high: BandEnd }): string {
    const one = (which: string, e: BandEnd) => `The ${which} estimate is ${e.inches} ${inchWord(e.inches)} (${e.cm} cm).`;
    return `${one('low', p.low)} ${one('middle', p.mid)} ${one('high', p.high)}`;
  },
} as const;
