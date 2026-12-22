// Every word the app shows, in one place. Rules: notes/wording.md.
// Never tell anyone the ice is safe. The only verdicts are the three below.
// This file imports nothing from format.ts: format.ts works out the numbers
// and passes them, already written out, to the sentence builders in SAY.
import { NAME } from '../../brand';
import type { CautionId, HeldBackReason, Verdict } from '../../core/types';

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

/**
 * A piece of a credit line: plain text, or text that links to href.
 * Render the parts in order on one line; join them with creditText for plain text.
 */
export type CreditPart = string | { readonly text: string; readonly href: string };

/** The pages the credits link to. The licenses ask for these links. */
export const CREDIT_LINKS = {
  osmCopyright: 'https://www.openstreetmap.org/copyright',
  odbl: 'https://opendatacommons.org/licenses/odbl/',
  openMeteo: 'https://open-meteo.com/',
  ccBy4: 'https://creativecommons.org/licenses/by/4.0/',
  nominatim: 'https://nominatim.org/',
  photon: 'https://photon.komoot.io/',
  overpass: 'https://overpass-api.de/',
} as const;

/**
 * The data credits. OpenStreetMap (ODbL) and Open-Meteo (CC BY 4.0) require a visible
 * credit with a link wherever their data appears: the home screen and the lake screen.
 */
const CREDITS = {
  heading: 'Data sources and licenses',
  osm: [
    'Lake outlines, place names and the map are ',
    { text: '© OpenStreetMap contributors', href: CREDIT_LINKS.osmCopyright },
    '. OpenStreetMap shares this data under the ',
    { text: 'Open Database License (ODbL)', href: CREDIT_LINKS.odbl },
    '.',
  ],
  weather: [
    `${NAME} uses weather data by `,
    { text: 'Open-Meteo.com', href: CREDIT_LINKS.openMeteo },
    '. Open-Meteo shares this data under the ',
    { text: 'Creative Commons Attribution 4.0 license (CC BY 4.0)', href: CREDIT_LINKS.ccBy4 },
    '.',
  ],
  search: [
    `${NAME} finds places and lake outlines with `,
    { text: 'Nominatim', href: CREDIT_LINKS.nominatim },
    ', ',
    { text: 'Photon', href: CREDIT_LINKS.photon },
    ' and the ',
    { text: 'Overpass API', href: CREDIT_LINKS.overpass },
    '. All three serve OpenStreetMap data under the ODbL.',
  ],
  /** The short credit in the corner of the map, where the map tiles appear. */
  map: [
    { text: '© OpenStreetMap contributors', href: CREDIT_LINKS.osmCopyright },
  ],
} as const satisfies { heading: string } & Record<'osm' | 'weather' | 'search' | 'map', readonly CreditPart[]>;

/** A credit line as plain text, for tests and for places that cannot hold links. */
export function creditText(parts: readonly CreditPart[]): string {
  return parts.map((p) => (typeof p === 'string' ? p : p.text)).join('');
}

export const WORDS = {
  // Home
  homeTitle: NAME,
  homeIntro: `${NAME} estimates how thick the ice on a lake is from the daily weather since the lake froze over.`,
  searchLabel: 'Lake name or nearby town',
  searchPlaceholder: 'Lake name or town',
  searchGo: 'Search',
  searching: `${NAME} is searching for places with that name.`,
  noResults: `${NAME} found no lake or town with that name. Check the spelling or search for a nearby town.`,
  searchFailed: `${NAME} could not reach the place search. Check that your device is online and search again.`,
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
  offline: `${NAME} could not reach the weather service. Check that your device is online and try again.`,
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

  // Data credits, on the home screen and the lake screen
  credits: CREDITS,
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
    `${NAME} estimates ${amount} of ice on this lake today. The low end of this estimate is 4 inches (10 cm) or more. ` +
    'The Minnesota DNR minimum for one person walking on new, clear ice is 4 inches (10 cm). ' +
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

// ---- safety track ----
// A separate type import, so the import line above (copy's) stays as it is.
import type { IceStory } from '../../core/types';
// Sentences for answers the safety review (src/core/safety) holds back or qualifies.
// When story.heldBack is set, the screen shows SAFETY_SAY.verdictHeldBack in place of
// SAY.verdictNotYet: the low end of total ice reaches 4 inches there, so the
// not-yet sentence ("The low end of this estimate is under 4 inches") would be false.

/** Why the answer is "not yet" although the low end of total ice reaches 4 inches. */
export const HELD_BACK_WORDS: Record<HeldBackReason, string> = {
  'white-ice':
    `The Minnesota DNR says white ice is about half as strong as clear ice, so ${NAME} counts each inch of white ice as half an inch of clear ice. ` +
    'Counted that way, the low end of this estimate is under 4 inches (10 cm) at the start of today.',
  'grows-today':
    `${NAME} estimates that the low end of the ice is under the Minnesota DNR minimum of 4 inches (10 cm) at the start of today and reaches it by the end of today. ` +
    `The growth during today comes from the weather forecast, and ${NAME} gives its answer for the start of today.`,
  // Source: Minnesota DNR, 17 Dec 2026, https://www.dnr.state.mn.us/news/2026/12/17/ice-begins-form-minnesota-dnr-urges-extreme-caution
  // The 7 days are NEW_ICE_DAYS in src/core/safety/rules.ts.
  'new-ice':
    `${NAME} estimates that this ice formed 7 days ago or less, and the Minnesota DNR says that early in the season ice grows out from the shore, is thinner toward the middle of the lake and varies from place to place on the same lake.`,
  // Source: Minnesota DNR, Ice formations and conditions, https://dnr.state.mn.us/safety/ice/ice-formations-conditions.html
  // The 7 days are THAW_WINDOW_DAYS in src/core/safety/rules.ts.
  'decaying-ice':
    `${NAME} estimates that this ice is thinner than at its thickest this season and that the daily mean air temperature was above 0 °C (32 °F) on at least 1 of the last 7 days, and the Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice, which forms when ice thaws.`,
  // Recent weather, src/core/safety/recent.ts. "The US Army cold regions lab" is CRREL (US Army Corps of Engineers):
  // https://webarchive.library.unt.edu/eot2008/20080922173326/http://www.crrel.usace.army.mil/ierd/ice_safety/safety.html
  // The weather for today comes from the forecast, so each of these sentences says so.
  thaw:
    'The air stayed above 0 °C (32 °F) for a whole day, today or the day before. The weather for today comes from the forecast. ' +
    'The US Army cold regions lab says ice loses strength when the air stays above 0 °C for 24 hours or more.',
  // Source: Wisconsin DNR, 23 Jan 2024, https://dnr.wisconsin.gov/newsroom/release/87386 . The 1 mm is RAIN_MM.
  rain:
    'Rain of 1 mm (0.04 in) or more fell today or the day before. The weather for today comes from the forecast. ' +
    'The Wisconsin DNR names swings in temperature and mixed rain and snow as causes of weak ice.',
  slush:
    `${NAME} estimates that snow pushed the ice below the water line, and the snow on the ice turned to slush. ` +
    'The US Army cold regions lab says to stay off the ice until this slush has frozen through.',
  // Source: US National Weather Service, https://forecast.weather.gov/glossary.php?word=HEAVY+SNOW . The 15 cm is HEAVY_SNOW_CM.
  'heavy-snow':
    'New snow of 15 cm (6 in) or more fell over today and the day before. The weather for today comes from the forecast. ' +
    'The US Army cold regions lab says heavy new snow can push ice under the water. Water then floods the snow and turns it to slush.',
};

/** One sentence per caution the safety review can attach to an answer. */
export const CAUTION_WORDS: Record<CautionId, string> = {
  'white-ice-counted':
    `${NAME} counted each inch of white ice in this estimate as half an inch of clear ice, because the Minnesota DNR says white ice is about half as strong.`,
  // The 10 °C is COLD_DROP_C in src/core/safety/rules.ts. Source: CRREL, link above.
  'cold-drop':
    'The mean air temperature fell by 10 °C (18 °F) or more in one day, today or the day before. ' +
    'The US Army cold regions lab says ice turns brittle when the air cools a lot in a short time. ' +
    'The ice can stay brittle for 24 hours or more.',
  // Source: Minnesota DNR, Ice formations and conditions, https://dnr.state.mn.us/safety/ice/ice-formations-conditions.html
  'melts-today':
    `${NAME} estimates that this lake had ice at the start of today and that this ice melts during today. ` +
    'The Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice. Honeycomb ice forms when ice thaws. ' +
    'Do not walk on any ice that is left.',
};

export const SAFETY_SAY = {
  /** The "not yet" answer when the safety review held back a "maybe". amount: SAY.iceAmount output. */
  verdictHeldBack: (amount: string, reason: HeldBackReason) =>
    `${NAME} estimates ${amount} of ice on this lake today. Do not walk on this ice. ${DNR_RULE} ${HELD_BACK_WORDS[reason]}`,
} as const;

/**
 * Every sentence of today's answer, in the order to show them: the answer first,
 * then one sentence per caution the safety review attached, open water included.
 * The screen calls this once in place of verdictText, so a held-back answer never
 * shows the "under 4 inches" sentence. amount: today's band written out
 * (iceAmountText(story.today.ice) in format.ts), or null when today has no band.
 * Words here import nothing from format.ts, so the caller passes the amount.
 */
export function answerSentences(story: Pick<IceStory, 'verdict' | 'heldBack' | 'cautions'>, amount: string | null): string[] {
  let answer: string;
  if (story.verdict === 'open-water') answer = SAY.verdictOpenWater;
  else if (!amount) answer = SAY.verdictNoData;
  else if (story.heldBack) answer = SAFETY_SAY.verdictHeldBack(amount, story.heldBack.reason);
  else answer = story.verdict === 'maybe-drill' ? SAY.verdictMaybe(amount) : SAY.verdictNotYet(amount);
  const cautions = (story.cautions ?? []).map((id) => CAUTION_WORDS[id]).filter((s): s is string => typeof s === 'string');
  return [answer, ...cautions];
}
// ---- end of safety track ----
