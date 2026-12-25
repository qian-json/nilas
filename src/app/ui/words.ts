// Every word the app shows, in one place. Rules: notes/wording.md.
// Never tell anyone the ice is safe. The only verdicts are the three below.
// This file imports nothing from format.ts: format.ts works out the numbers
// and passes them, already written out, to the sentence builders in SAY.
import { NAME } from '../../brand';
import type { CautionId, HeldBackReason, IceStory, Verdict } from '../../core/types';

/**
 * The 4-inch rule, with its source, as two full sentences. It spells out DNR, so every answer
 * shows it before any other mention of the DNR. The second sentence says that Nilas uses the
 * Minnesota figure for lakes outside Minnesota too (Frame Lake is in Canada).
 */
const DNR_LONG = '(Department of Natural Resources)';

export const DNR_RULE =
  `The Minnesota DNR ${DNR_LONG} says to stay off ice thinner than 4 inches (10 cm). ` +
  `${NAME} uses this number for lakes in every state and country.`;

/** What the estimate leaves out, in two sentences. */
const UNSEEN = `${NAME} cannot see springs, moving water, or cracks and ridges in the ice. The ice near them can be thinner.`;

/** White ice in one sentence a 12-year-old can follow. */
const WHITE_ICE = 'White ice is cloudy ice that forms when wet snow on the lake freezes.';

/**
 * Verdicts without numbers, for places that have no band to hand.
 * SAY.verdictNotYet and SAY.verdictMaybe are the same answers with the estimate's numbers.
 */
export const VERDICT_WORDS: Record<Verdict, string> = {
  // The only sentence on the open-water screen that says there is no ice. The short line gives the
  // action, the freeze line gives the freeze-up date or says there is none before the forecast ends,
  // and the band readout shows the label "No ice".
  'open-water': `${NAME} estimates that this lake has no ice today.`,
  'not-yet': `${NAME} estimates that the low end of the ice on this lake is below 4 inches (10 cm). Do not walk on this ice. ${DNR_RULE}`,
  'maybe-drill': `${NAME} estimates that the low end of the ice on this lake is 4 inches (10 cm) or more. Drill a hole and measure the ice before you walk on it. ${DNR_RULE}`,
};

/** The answer as one short sentence per verdict: the largest line on the lake screen. */
export const VERDICT_SHORT: Record<Verdict, string> = {
  // An action, as on the other two answers: the line above it says there is no ice. Ice near the shore
  // can form before the estimate gives the lake any ice.
  'open-water': 'Do not walk on any ice on this lake.',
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
  searchLabel: 'Lake name or nearby town',
  searchPlaceholder: 'Lake name or town',
  searchGo: 'Search',
  searching: `${NAME} is searching for places with that name.`,
  noResults: `${NAME} found no lake or town with that name. Check the spelling or search for a nearby town.`,
  searchFailed: `${NAME} could not reach the place search. Check that your device is online and search again.`,
  locate: 'Use my location',
  locating: `${NAME} is asking your browser for your location.`,
  noLocation: `Your browser did not give ${NAME} your location. Search for the lake by name instead.`,
  sample: 'Show the sample lake',

  // Lake screen
  back: 'Lakes',
  /** The accessible name of the back button; it holds the visible word. */
  backLabel: 'Back to the list of lakes',
  unnamed: 'Unnamed lake',
  /** The button that keeps a lake on the first screen, before and after a tap. */
  save: 'Save',
  saved: 'Saved',
  share: 'Copy a link to this lake',
  copied: `${NAME} copied the link.`,
  sharePrompt: 'Copy this link to share this lake:',
  sampleBadge: `${NAME} made up the weather on this page for a demonstration. The ice numbers do not describe the real lake.`,
  // On every screen, open water and "not yet" included, so it gives no step that sends a person
  // onto the ice: it forbids walking on ice nobody measured, and the answer gives the rest.
  estimate: `${NAME} estimates the ice from weather data and does not measure it. The ice on your lake can be thinner than this estimate. Do not walk on ice that you have not measured.`,
  /** The estimate notice right under the answer, on every lake screen. */
  estimateShort: `${NAME} estimates the ice and does not measure it.`,
  steps: {
    lake: `${NAME} is looking up the outline of the lake on OpenStreetMap.`,
    weather: `${NAME} is downloading the daily weather at this lake since the start of the ice season.`,
    ice: `${NAME} is estimating the ice one day at a time from the date the lake froze over.`,
  },

  // Errors
  tapLake: `${NAME} found no lake at this point. Choose your lake on the map.`,
  /** A click on land in the small map: the answer stays. */
  noLakeThere: `${NAME} found no lake at the point you chose. Choose the blue water of a lake.`,
  noLake: `${NAME} found no lake at this point. Choose the blue water of a lake on the map.`,
  offline: `${NAME} could not reach the weather service. Check that your device is online and try again.`,
  busy: 'The weather service has too many requests right now. Try again in one minute.',
  failed: `${NAME} could not finish the estimate because of an error. Try again.`,
  // The lake lookup (Nominatim, Photon and Overpass, all OpenStreetMap data) failed: lookup-failed in screenState.
  // A lookup timeout can be one request (6 s) or the whole lookup (LAKE_DEADLINE_MS, 12 s), so these name no seconds.
  lookupOffline: `${NAME} could not reach OpenStreetMap to look up this lake. Check that your device is online and try again.`,
  lookupBusy: `The OpenStreetMap services that ${NAME} uses to find lakes have too many requests. Try again in one minute.`,
  lookupTimeout: `The OpenStreetMap services that ${NAME} uses to find lakes did not answer in time, so ${NAME} stopped waiting. Try again in one minute.`,
  /** The place search (Photon, then Nominatim) ran out of time: SEARCH_DEADLINE_MS, or one request's limit. */
  searchTimeout: `The place search did not answer in time, so ${NAME} stopped waiting. Search again in one minute.`,
  /** The weather download ran out of time (WeatherError kind 'timeout'). */
  weatherTimeout: `The weather service did not answer in time, so ${NAME} stopped waiting. Try again in one minute.`,
  retry: 'Try again',
  showSample: 'Show the sample lake',

  // Readout and scrubber
  noIce: 'No ice',
  past: 'past',
  today: 'today',
  forecast: 'forecast',
  /**
   * The freeze line when no track has a freeze-up date. The season run covers the weather forecast
   * too, so this says when Nilas looked, and leaves "no ice today" to the answer above it.
   */
  noFreeze: `${NAME} estimates that this lake does not freeze over before the forecast ends.`,

  // Data credits, on the home screen and the lake screen
  credits: CREDITS,
} as const;

export type DayKind = 'past' | 'today' | 'forecast';

const inchWord = (n: number) => (n === 1 ? 'inch' : 'inches');

/** True when a "when" phrase from SAY.onDate names one day, not a range. */
const isOneDay = (when: string) => when.startsWith('on ');

/** SAY.iceLow for a low end of 0 cm: the low end has no ice. */
const LOW_NO_ICE = 'no ice';
/** SAY.iceLow for a low end that rounds down to 0 cm but is above 0: under 1 cm of ice. */
const LOW_TRACE = 'less than half an inch (less than 1 cm) of ice';

/** The sentence that compares the low end with 4 inches. low: SAY.iceLow output, or undefined when the caller has no number. */
function lowEndLine(low: string | undefined, atOrAbove: boolean): string {
  // No ice, or under 1 cm, is below 4 inches without saying so: the sentence gives the amount only.
  if (low === LOW_NO_ICE || low === LOW_TRACE) return `At the low end of this estimate, this lake has ${low}.`;
  const where = atOrAbove ? 'at or above' : 'below';
  return low
    ? `The low end of this estimate, ${low}, is ${where} the 4-inch (10 cm) minimum.`
    : `The low end of this estimate is ${where} 4 inches (10 cm).`;
}

/**
 * OpenStreetMap values of moving water (FLOWING_WATER in src/core/lake/water.ts) as words.
 * Any other value reads "a waterway".
 */
const WATER_NOUN: Record<string, string> = {
  river: 'a river',
  riverbank: 'a river',
  rapids: 'a river',
  canal: 'a canal',
  lock: 'a canal lock',
  stream: 'a stream',
  brook: 'a stream',
  ditch: 'a ditch',
  drain: 'a ditch',
  fish_pass: 'a fish pass',
};

/**
 * "the Rideau Canal, a canal," (the comma closes the aside before the rest of the sentence),
 * or "a canal" when the water has no name.
 */
function movingWater(name: string | null, type: string): string {
  const noun = WATER_NOUN[type] ?? 'a waterway';
  const n = name?.trim();
  if (!n) return noun;
  return `${/^the\s/i.test(n) ? n : `the ${n}`}, ${noun},`;
}

/**
 * Minnesota DNR, Ice safety (https://www.dnr.state.mn.us/safety/ice/, read 22 Dec 2026): "Ice formed
 * over flowing water and currents is often dangerous." Shortened to "moving water" for the grade 7
 * check (the full wording scored 7.57). DNR spelled out: the river answer has no other mention of it.
 */
const MOVING_WATER_RULE =
  'The Minnesota DNR (Department of Natural Resources) says that ice over moving water is often dangerous.';

/** Sentence builders. Arguments arrive as whole numbers or as dates already written out ("14 December"). */
export const SAY = {
  /** "3 to 7 inches (9 to 18 cm)". Low ends round down and high ends round up before they get here. */
  iceAmount(inLo: number, inHi: number, cmLo: number, cmHi: number): string {
    const inches = inLo === inHi ? `${inHi}` : `${inLo} to ${inHi}`;
    const cm = cmLo === cmHi ? `${cmHi}` : `${cmLo} to ${cmHi}`;
    return `${inches} ${inchWord(inHi)} (${cm} cm)`;
  },
  /**
   * One amount for the low end of a band: "3 inches (9 cm)". Whole numbers rounded down, as rangeParts
   * gives them. A low end of 0 cm reads "no ice", so the answer says "this lake has no ice" and never
   * "0 inches (0 cm)". lowCm, the unrounded low end, tells 0 apart from a trace that rounds down to
   * 0 cm. Under 1 inch reads "less than 1 inch (2 cm)", not "0 inches (2 cm)".
   */
  iceLow(inches: number, cm: number, lowCm?: number): string {
    if (!(cm > 0)) return lowCm !== undefined && lowCm > 0 ? LOW_TRACE : LOW_NO_ICE;
    if (!(inches > 0)) return `less than 1 inch (${cm} cm)`;
    return `${inches} ${inchWord(inches)} (${cm} cm)`;
  },
  /** For a band whose high end is under half a centimetre. Inches first, like every other amount. */
  iceTrace: 'less than half an inch (less than 1 cm)',

  // Each answer gives the estimate first and the action second, so a person reads what to do
  // before the detail. Then the 4-inch rule with its source, then the low end with its number.
  verdictOpenWater: VERDICT_WORDS['open-water'],
  verdictNoData: `${NAME} has no weather data for today, so it cannot estimate the ice on this lake. Do not walk on this ice until you drill a hole and measure it.`,
  /** amount: SAY.iceAmount output. low: SAY.iceLow output for the low end of the same band. */
  verdictNotYet: (amount: string, low?: string) =>
    `${NAME} estimates ${amount} of ice on this lake today. Do not walk on this ice. ${DNR_RULE} ${lowEndLine(low, false)}`,
  /** amount: SAY.iceAmount output. low: SAY.iceLow output for the low end of the same band. */
  verdictMaybe: (amount: string, low?: string) =>
    `${NAME} estimates ${amount} of ice on this lake today. Drill a hole and measure the ice before you walk on it. ` +
    `${DNR_RULE} ${lowEndLine(low, true)} ` +
    `The Minnesota DNR doubles the minimum to 8 inches (20 cm) for white ice. ${WHITE_ICE} ${UNSEEN}`,

  /** when: "on 14 December" (SAY.onDate) or "between 12 and 19 December" (SAY.betweenDates). */
  froze: (when: string) => `${NAME} estimates that this lake froze over ${when}.`,
  frozeOrWill: (when: string) =>
    `${NAME} estimates that this lake froze over, or will freeze over, ${when}. ` +
    `${isOneDay(when) ? 'This date comes' : 'The dates after today come'} from the weather forecast.`,
  willFreeze: (when: string) =>
    `${NAME} estimates that this lake will freeze over ${when}. ` +
    `${isOneDay(when) ? 'This date comes' : 'These dates come'} from the weather forecast.`,
  /** No freeze-over in the estimate, forecast included. date: the last forecast day, "29 December". */
  noFreezeBy: (date: string) => `${NAME} estimates that this lake does not freeze over by ${date}.`,
  onDate: (date: string) => `on ${date}`,
  betweenDates: (a: string, b: string) => `between ${a} and ${b}`,

  /**
   * The note shown with an estimate made from a saved copy of a demo lake's weather.
   * Dates arrive written out with the year ("21 December 2026"). estimateFor is the day
   * the estimate is for; it is the saved day unless the device clock is behind that day.
   */
  savedWeather(savedOn: string, estimateFor: string = savedOn): string {
    return `${NAME} could not reach the weather service, so it used a copy of the weather that it saved on ${savedOn}. ` +
      `This estimate is for ${estimateFor}. The ice today can be thinner.`;
  },
  /**
   * A tap on moving water (OtherWaterError, water.sure not false). name and type are the
   * FlowingWater's: name may be null, type is the OpenStreetMap value (river, canal, stream).
   * No retry: the lookup worked, and the answer is that this water is not a lake.
   */
  riverHere: (name: string | null, type: string) =>
    `OpenStreetMap shows ${movingWater(name, type)} at this point. ` +
    `${NAME} estimates ice on lakes only, so it gives no ice estimate here. ${MOVING_WATER_RULE}`,
  /**
   * As riverHere, when the water was found as a line near the point and Overpass, the service
   * that lists every lake at a point, did not answer (water.sure === false): a lake is not ruled out.
   */
  riverMaybe: (name: string | null, type: string) =>
    `OpenStreetMap shows ${movingWater(name, type)} near this point. ` +
    `${NAME} could not check for a lake at this point, because the service that lists lakes did not answer. ` +
    `${NAME} estimates ice on lakes only. ${MOVING_WATER_RULE} ` +
    'If you meant a lake, search for it by name.',
  /** The scrubber's aria-valuetext. amount is null when the day has no ice. */
  dayAria(kind: DayKind, date: string, amount: string | null): string {
    const ice = amount ? `an estimated ${amount} of ice` : 'no ice';
    return `${date}, ${WORDS[kind]}: ${ice}.`;
  },
} as const;

// ---------- The daylight design: home rows, the answer field, the day chart, the steps ----------

/** Words on the home screen. */
export const HOME_WORDS = {
  /** The only sentence of the first screen, in two lines. What Nilas is stands behind the button under it. */
  title: ['How thick is', 'your lake\u2019s ice?'],
  /** On the button of the search box. */
  go: 'Check the ice',
  chooseResult: 'Choose your lake.',
  recent: 'Lakes you opened',
  /** In its place once a lake is saved. */
  saved: 'Your saved lakes',
  /** What a row says when its saved copy cannot load. */
  noResult: 'Open to estimate',
  /** Under the name of a lake opened before, when its day is not the day beside the heading. */
  openedOn: (date: string) => `Estimate for ${date}`,
  /** Under the map's heading while it shows a large area, where a click or a tap zooms in (PICK_MIN_ZOOM in map/index.ts). */
  mapHintZoom: 'Choose a place on the map to zoom in.',
  /** Beside the globe of the search. */
  globeHint: 'Drag to move. Scroll to zoom. Click a lake to check its ice.',
  globeTouch: 'Drag to move. Pinch to zoom. Tap a lake to check its ice.',
  globeZoom: 'Map zoom',
  clearSearch: 'Clear the search box',
} as const;

/**
 * The rest of the home screen: the two sides, the ice cut open, the example lakes, the test, the name.
 * One sentence for each picture. What to do on the ice is in the app, with the answer. Dates arrive written out.
 */
export const LAND_WORDS = {
  /** The button at the bottom of the first screen: it scrolls to the first picture of the story. */
  down: `What is ${NAME}?`,
  /** The question over two sides of a lake that look the same. */
  ask: 'Which is which?',
  askSides: 'One side of this frozen lake has 2 inches of ice. The other has 12.',
  inches: (n: number) => `${n} inches`,
  looked: 'They look the same from above.',
  // Minnesota DNR release, https://www.dnr.state.mn.us/news/2026/12/17/ice-begins-form-minnesota-dnr-urges-extreme-caution
  deaths: ['275', 'people have died falling through the ice in Minnesota in the past 50 years.'],
  deathsSource: 'Minnesota DNR, 17 December 2026',
  /** Right after the deaths: what the app is for, and what it does. How it works is in the sheet. */
  what: `${NAME} helps prevent these deaths.`,
  whatDoes: 'Its algorithm predicts your lake\'s ice thickness.',
  replayTitle: 'Ice on Frame Lake',
  /** The mean air temperature of the day. Both numbers arrive with a minus sign where they need one. */
  air: (f: string, c: string) => `Air each day: ${f} °F (${c} °C)`,
  /** On the red line, always with minSource under it; the columns further down repeat it alone. */
  min: '4 inches',
  minSource: 'Minimum for walking, Minnesota DNR',
  /** On the line at the low and at the high end of the estimate. */
  depth: (inches: number) => `${inches} in`,
  /** Over the example lakes. date has the year. */
  lakes: 'Search a lake. Get an answer.',
  lakesOn: (date: string) => `${NAME} estimates for ${date}.`,
  lakesKey: 'The ice can end anywhere in the striped part.',
  /** Beside the dots. readings: "1,681". */
  tested: (readings: string) => `Checked against ${readings} measurements of real ice.`,
  /** The key of the dots. pct: "97.4" and "2.6". */
  testedThick: (pct: string) => `${pct}%: the ice was as thick as the low estimate, or thicker.`,
  testedThin: (pct: string) => `${pct}%: the ice was thinner than the low estimate.`,
  testedWhere: (lakes: string) => `Each dot is one measurement from one of ${lakes} lakes. Most of the measurements are from Finland.`,
  map: 'Or find it on the map.',
  /** The end of the page, beside the logo with its line. The word is in the NSIDC glossary: https://nsidc.org/learn/cryosphere-glossary/nilas */
  word: `${NAME} is the word for sea ice thinner than the red line.`,
  wordSource: 'Less than 10 cm: National Snow and Ice Data Center, glossary',
  free: `${NAME} is free and needs no account.`,
  find: 'Find your lake',
} as const;

/** The answer in two or three words, for a row in a list. The lake screen has the full sentence. */
export const ROW_ANSWER: Record<Verdict, string> = {
  'open-water': 'Do not walk',
  'not-yet': 'Do not walk',
  'maybe-drill': 'Measure first',
};

/** The coloured field at the top of the lake screen, and the reason under it. */
export const ANSWER_WORDS = {
  /** The large line when there is no ice. when: "today" or "on 21 December". */
  noIce: (when: string) => `${NAME} estimates no ice ${when}.`,
  today: 'today',
  on: (date: string) => `on ${date}`,
  /** "0 to 7 inches". */
  inches: (lo: number, hi: number) => `${lo === hi ? hi : `${lo} to ${hi}`} ${inchWord(hi)}`,
  /** "0 to 17 cm". */
  cm: (lo: number, hi: number) => `${lo === hi ? hi : `${lo} to ${hi}`} cm`,
  traceInches: 'Under half an inch',
  traceCm: 'under 1 cm',
  /** Why the answer is "do not walk": the low end against the 4-inch minimum. low: ANSWER_WORDS.low output. */
  reasonStop: (low: string) => `By this estimate, the ice can be as thin as ${low}. The Minnesota DNR says to stay off ice thinner than 4 inches (10 cm).`,
  /** Why the answer is "drill": the estimate clears the minimum, and Nilas cannot see the thin places. */
  reasonDrill: (low: string) => `The low end of the estimate is ${low}. The ice can be thinner in places that ${NAME} cannot see.`,
  reasonNoData: `${NAME} has no weather data for today, so it cannot estimate the ice.`,
  /** "0 inches", "less than 1 inch (2 cm)", "3 inches (9 cm)". */
  low: (inches: number, cm: number) => (cm <= 0 ? '0 inches' : inches <= 0 ? `less than 1 inch (${cm} cm)` : `${inches} ${inchWord(inches)} (${cm} cm)`),
  /** The middle estimate, for the collapsed details. */
  middle: (inches: number, cm: number) => `The middle estimate is ${inches} ${inchWord(inches)} (${cm} cm).`,
  /** The details on a lake with no ice. when: "today" or "on 21 December". */
  allNone: (when: string) => `The low, the middle and the high estimate all have no ice ${when}.`,
  /** What the estimate leaves out, for the details. */
  unseen: UNSEEN,
  /** The source of the 4 inches, with DNR spelled out, for the details. */
  rule: `DNR stands for Department of Natural Resources. ${NAME} uses the Minnesota DNR minimum of 4 inches (10 cm) for lakes in every state and country.`,
} as const;

/**
 * One visible sentence for each caution, under the reason. The full text (CAUTION_WORDS) is in the
 * details below. null: the caution has its own place on the screen or its full text is enough.
 */
export const CAUTION_SHORT: Record<CautionId, string | null> = {
  'white-ice-counted': `Part of this ice is white ice, and ${NAME} counts it at half its thickness.`,
  'cold-drop': 'The air cooled by 10 °C (18 °F) or more in one day, and the ice can be brittle.',
  'melts-today': `${NAME} estimates that ice on this lake melts today.`,
  'no-outline': `OpenStreetMap has no outline for this lake, so ${NAME} does not know its size.`,
  'filled-weather': 'The weather for today or the day before is missing, so rain, snow or a thaw may not show here.',
  'ice-on-open-water': null,
};

/** The day chart and its readout. Dates arrive written out ("Friday 26 December", "29 December"). */
export const CHART_WORDS = {
  heading: 'Ice day by day',
  /** Beside the heading, until another day is chosen. */
  hint: 'Drag to see another day',
  /** The control's name for screen readers. */
  control: 'Choose the day to show',
  readoutDay: (kind: DayKind, day: string) => (kind === 'today' ? `Today, ${day}` : kind === 'forecast' ? `${day}, forecast` : day),
  noIce: 'No ice',
  /** Goes back to the day of the answer. date: null for today, or the saved day. */
  backTo: (date: string | null) => (date ? `Show ${date}` : 'Show today'),
  forecast: 'Forecast',
  today: 'Today',
  /** The key under the plot, in the words of the block. All three fit one line of 343 px. */
  keyLow: 'Low',
  keyRange: 'Low to high',
  keyMinimum: 'Minimum for walking',
  /** Under the plot when the ice appears in the forecast. amount: "0 to 2 inches". */
  firstIce: (first: string, last: string, amount: string) => `${NAME} estimates the first ice on ${first} and ${amount} by ${last}.`,
  /** The line under the plot: what the forecast does to the ice. amount: "2 to 9 inches". */
  trend(way: 'thicker' | 'thinner' | 'same' | 'gone', date: string, amount: string): string {
    if (way === 'gone') return `${NAME} estimates no ice by ${date}.`;
    if (way === 'same') return `${NAME} estimates about the same ice by ${date}: ${amount}.`;
    return `${NAME} estimates ${way} ice by ${date}: ${amount}.`;
  },
} as const;

/** The key under the block. */
export const BLOCK_WORDS = {
  /** The text a screen reader gets for the drawing. amount: SAY.iceAmount output, or null for no ice. */
  alt: (day: string, amount: string | null) =>
    `A block of lake ice cut open, drawn for ${day}: ${amount ? `an estimated ${amount} of ice` : 'no ice'}. A red line marks 4 inches (10 cm), the Minnesota DNR minimum.`,
  /** In place of the key on a day with no ice, when the drawing is water only. */
  none: `${NAME} estimates no ice on this day.`,
} as const;

/**
 * What to do next, by answer. The 150 feet is from the US Army cold regions lab (CRREL), "Safety on
 * Floating Ice Sheets", the page linked at HELD_BACK_WORDS.thaw.
 */
export const STEP_WORDS = {
  heading: 'Before you walk on this ice',
  /** Under the answer "Do not walk on this ice". */
  stopHeading: 'What to do',
  wait: 'Wait until the lowest estimate is at the Minnesota DNR minimum of 4 inches (10 cm).',
  /** When the low end is over 4 inches and something else holds the answer back. */
  waitHeld: 'Stay off this ice today. Look at this page again tomorrow.',
  drill: 'Drill a hole near the shore and measure the ice.',
  thin: 'Stay off if the ice is thinner than 4 inches (10 cm). The Minnesota DNR doubles this to 8 inches (20 cm) for white, cloudy ice.',
  repeat: 'Drill and measure again every 150 feet (45 m), as the US Army says.',
  /** On a lake with no ice. */
  openHeading: 'If you see ice on this lake',
  /** On water that Nilas does not estimate. */
  otherHeading: 'What this means',
} as const;

/** The collapsed rows at the end of the lake screen. */
export const MORE_WORDS = {
  /** Among the licenses, on a page that counts its visits (count.ts). */
  counts: `${NAME} counts visits, lakes opened and lakes saved. It does not keep your name, your place or which lake it was.`,
  why: `Why ${NAME} gives this answer`,
  mapHeading: 'Lake outline',
  mapHint: 'Choose another lake on the map to estimate its ice.',
  /** The heading when Nilas found no lake at the point. */
  mapHeadingNone: 'Choose a lake',
  mapHintNone: 'Choose your lake on the map.',
} as const;

/** The credit line that stays visible on every screen that shows the data. The licenses are in WORDS.credits. */
export const CREDIT_LINE: readonly CreditPart[] = [
  'Weather data by ',
  { text: 'Open-Meteo.com', href: CREDIT_LINKS.openMeteo },
  '. Lakes and map ',
  { text: '© OpenStreetMap contributors', href: CREDIT_LINKS.osmCopyright },
  '.',
];

// ---------- ui-base: the sheet "How Nilas estimates the ice, and its limits" ----------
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

/**
 * The numbers of one held-out test run, already written out ("1,681", "98.1", "22 December 2026").
 * They are the scores of the model this build runs. The naOld* fields describe the North American
 * readings that come from a few old Canadian records.
 */
export interface HeldOutText {
  /** The look number in notes/accuracy-heldout-looks.md: "3". */
  look: string;
  runDate: string;
  lakes: string;
  /** The lakes with measured ice; the others have a freeze-over date only. */
  thicknessLakes: string;
  readings: string;
  lowAtOrBelowPct: string;
  midThinCm: string;
  midThinIn: string;
  freezeLakes: string;
  freezeDates: string;
  freezeMissDays: string;
  neverFroze: string;
  finlandReadings: string;
  finlandLakes: string;
  naReadings: string;
  naLakes: string;
  naOldReadings: string;
  naOldLakes: string;
  naOldWinters: string;
  naOldFirstWinter: string;
  naOldLastWinter: string;
}

/** A large number with the rest of its sentence. */
export interface Figure { value: string; rest: string }

export const HOW_WORDS = {
  /** The title of the sheet and the text of the buttons that open it. */
  title: `How ${NAME} estimates the ice, and its limits`,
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
    /** Three figures. Each reads as one sentence with its large number. */
    figures: (n: HeldOutText): Figure[] => [
      { value: `${n.thicknessLakes} lakes`, rest: `have ${n.readings} readings of measured ice in this test. No number in the model was fitted to them.` },
      { value: `${n.lowAtOrBelowPct}%`, rest: 'of the readings were at or above the low end of the estimate. In the rest, the ice was thinner than the low end.' },
      { value: `${n.freezeMissDays} days`, rest: `is the average error of the freeze-over date, for ${n.freezeDates} dates on ${n.freezeLakes} lakes.` },
    ],
    /** What the figures leave out. */
    limits: (n: HeldOutText): string[] => [
      `Most of the readings are from Finland: ${n.finlandReadings} of ${n.readings}, on ${n.finlandLakes} lakes.`,
      `North America has ${n.naReadings} readings on ${n.naLakes} lakes.`,
      `${n.naOldReadings} of them are from ${n.naOldLakes} lakes in Canada.`,
      `They cover ${n.naOldWinters} winters between ${n.naOldFirstWinter} and ${n.naOldLastWinter}.`,
      'So the test says little about lakes in Canada and the US today.',
      `The middle estimate was ${n.midThinIn} inches (${n.midThinCm} cm) too thin on average.`,
    ],
    /** The run, named as README.md "Accuracy" names it. */
    run: (n: HeldOutText): string[] => [
      `This is held-out test ${n.look}, run on ${n.runDate}.`,
      `In ${n.neverFroze} winters the lake froze and ${NAME} gave no freeze-over.`,
    ],
  },
} as const;

// ---- safety track ----
// Sentences for answers the safety review (src/core/safety) holds back or qualifies.
// When story.heldBack is set, the screen shows SAFETY_SAY.verdictHeldBack in place of
// SAY.verdictNotYet: the low end of total ice reaches 4 inches there, so the
// not-yet sentence ("The low end of this estimate ... is below the 4-inch minimum") would be false.
// notes/safety-cases.md says when each one shows. Wording rewritten by the copy track.

/** Why the answer is "not yet" although the low end of total ice reaches 4 inches. */
export const HELD_BACK_WORDS: Record<HeldBackReason, string> = {
  'white-ice':
    `${NAME} estimates that part of this ice is white ice. ${WHITE_ICE} ` +
    'The Minnesota DNR says white ice is about half as strong as clear ice. ' +
    `${NAME} counts each inch of white ice as half an inch of clear ice. ` +
    'Counted that way, the low end of this estimate is below 4 inches (10 cm) at the start of today.',
  'grows-today':
    'The low end of this estimate is below 4 inches (10 cm) at the start of today. ' +
    'By the end of today, the low end reaches the Minnesota DNR minimum. ' +
    'That growth comes from the weather forecast. ' +
    `${NAME} gives its answer for the start of today.`,
  // Source: Minnesota DNR, 17 Dec 2026, https://www.dnr.state.mn.us/news/2026/12/17/ice-begins-form-minnesota-dnr-urges-extreme-caution
  // The 7 days are NEW_ICE_DAYS in src/core/safety/rules.ts.
  'new-ice':
    `${NAME} estimates that this ice formed 7 days ago or less. ` +
    'The Minnesota DNR says that new ice grows out from the shore and is thinner toward the middle of the lake. ' +
    'The DNR also says that the thickness of new ice changes from place to place.',
  // Source: Minnesota DNR, Ice formations and conditions, https://dnr.state.mn.us/safety/ice/ice-formations-conditions.html
  // The 7 days are THAW_WINDOW_DAYS in src/core/safety/rules.ts.
  'decaying-ice':
    `${NAME} estimates that this ice is thinner than it was at its thickest this season. ` +
    `A thaw day is a day when ${NAME} estimates that some ice melts. ` +
    'A day when the air is above 0 °C (32 °F) on average is a thaw day too. ' +
    'There was a thaw day on at least 1 of the last 7 days, today included. ' +
    'The Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice. ' +
    'Honeycomb ice forms when ice starts to melt.',
  // Recent weather, src/core/safety/recent.ts. "The US Army cold regions lab" is CRREL (US Army Corps of Engineers):
  // https://webarchive.library.unt.edu/eot2008/20080922173326/http://www.crrel.usace.army.mil/ierd/ice_safety/safety.html
  // The weather for today comes from the forecast, so each of these sentences says so.
  thaw:
    'The air stayed above 0 °C (32 °F) for a whole day, today or the day before. ' +
    'The weather for today comes from the forecast. ' +
    'The US Army cold regions lab says ice loses strength when the air stays above 0 °C for 24 hours or more.',
  // Source: Wisconsin DNR, 23 Jan 2024, https://dnr.wisconsin.gov/newsroom/release/87386 . The 1 mm is RAIN_MM.
  rain:
    'Rain of 1 mm (0.04 in) or more fell today or the day before. ' +
    'The weather for today comes from the forecast. ' +
    'The Wisconsin DNR says that big temperature swings and rain mixed with snow can make ice weak.',
  slush:
    `${NAME} estimates that there is slush on this ice today. ` +
    'Slush forms when snow pushes the ice below the water line and water floods the snow. ' +
    'The US Army cold regions lab says to stay off the ice until this slush has frozen through.',
  // Source: US National Weather Service, https://forecast.weather.gov/glossary.php?word=HEAVY+SNOW . The 15 cm is HEAVY_SNOW_CM.
  'heavy-snow':
    'New snow of 15 cm (6 in) or more fell today and the day before, added together. ' +
    'The weather for today comes from the forecast. ' +
    'The US Army cold regions lab says heavy new snow can push ice under the water. ' +
    'Water then floods the snow and turns it to slush.',
  // Water-body reasons (case 10, src/core/safety/water.ts). The lake model does not apply, so these
  // replace the whole answer, with no amount and no "on this lake". The action is sentence 2.
  // "may be": with no tags, a word in the name alone refuses (Channel Lake, Fish Creek Pond), so the
  // sentence must stay true for a lake that only bears such a name.
  // Source: Environment and Climate Change Canada, Ice strength overview,
  // https://www.canada.ca/en/environment-climate-change/services/ice-forecasts-observations/latest-conditions/educational-resources/sea/strength-overview.html
  'salt-water':
    'On OpenStreetMap, the name or the tags of this water say that it may be salt water, sea or tidal water. Do not walk on this ice. ' +
    `${NAME} estimates the ice on fresh lakes, and its numbers are not for this water. ` +
    'The Canadian government says that salt water ice is not as strong as fresh water ice. It compares ice of the same thickness.',
  'sea-bay':
    'On OpenStreetMap, the name or the tags of this water say that it may be a bay, gulf, strait, fjord or sea. Do not walk on this ice. ' +
    `${NAME} could not show that it is a fresh lake, so it may be salt water or tidal water. ` +
    `${NAME} estimates the ice on fresh lakes, and its numbers are not for this water.`,
  // Source: Minnesota DNR, Ice safety, https://www.dnr.state.mn.us/safety/ice/index.html
  // ("Ice formed over flowing water and currents is often dangerous.")
  'flowing-water':
    'On OpenStreetMap, the name or the tags of this water say that it may be a river, canal or stream. Do not walk on this ice. ' +
    `${NAME} estimates the ice on lakes, and its numbers are not for this water. ` +
    'The Minnesota DNR says that ice over a current is often dangerous.',
  // Stale weather (case 15, src/core/safety/stale.ts): no row for today, so the last row is an older
  // day's ice. The whole answer, with no amount. answerSentences puts the date in the last sentence
  // when heldBack carries it (staleEnd below); this is the form with no date.
  'stale-weather':
    `${NAME} has no weather for this lake for today, so it has no estimate of the ice today. Do not walk on this ice. ` +
    `The last day of weather that ${NAME} has is before today.`,
};

/** The sentences for each caution the safety review can attach to an answer. */
export const CAUTION_WORDS: Record<CautionId, string> = {
  // A "maybe" with white ice in its low end (notes/safety-cases.md case 1): counted at half, the low
  // end at the start of today is 10 cm or more, or the review would have held the answer back. The
  // last sentence says so, because the answer above it also says the DNR doubles the minimum for white ice.
  'white-ice-counted':
    `${NAME} estimates that part of this ice is white ice. ` +
    'The Minnesota DNR says white ice is about half as strong as clear ice. ' +
    `${NAME} counted each inch of white ice in this estimate as half an inch of clear ice. ` +
    'Counted that way, the low end of this estimate is 4 inches (10 cm) or more at the start of today.',
  // The 10 °C is COLD_DROP_C in src/core/safety/rules.ts. Source: CRREL, link above.
  'cold-drop':
    'The average air temperature fell by 10 °C (18 °F) or more in one day. ' +
    'This drop came today or the day before. ' +
    'The weather for today comes from the forecast. ' +
    'The US Army cold regions lab says ice turns brittle when the air cools a lot in a short time. ' +
    'The ice can stay brittle for 24 hours or more.',
  // Source: Minnesota DNR, Ice formations and conditions, https://dnr.state.mn.us/safety/ice/ice-formations-conditions.html
  'melts-today':
    // "may have had": the caution also fires when only the high end had ice at the start of today.
    'This lake may have had ice at the start of today. ' +
    `${NAME} estimates that this ice melts during today. ` +
    'The Minnesota DNR says that ice thickness guidelines do not apply to honeycomb ice. ' +
    'Honeycomb ice forms when ice starts to melt. ' +
    'Do not walk on any ice that is left.',
  // A lake with no outline: src/core/safety/review.ts reviewForLake.
  'no-outline':
    `OpenStreetMap has no shore outline for this lake, so ${NAME} does not know its size. ` +
    `${NAME} tried 3 lake sizes and shows the size that gives the most careful answer.`,
  // Filled or missing weather today or yesterday (case 15, src/core/safety/stale.ts). The weather
  // module fills such a day with straight-line temperatures and no new snow.
  'filled-weather':
    'Open-Meteo has no weather for this lake for today or the day before. ' +
    'Snow, rain or a thaw on that day does not show in this estimate.',
  // Every open-water answer (case 19, src/core/safety/review.ts): shore ice or skim ice beside
  // "no ice today" must not read as permission. The action is sentence 1.
  // Source: Minnesota DNR, Ice safety, https://www.dnr.state.mn.us/safety/ice/index.html
  // ("Also, ice near shore can be weaker than ice that is farther out."), and General ice
  // thickness guidelines, https://www.dnr.state.mn.us/safety/ice/thickness.html (under 4 inches: "Stay off").
  'ice-on-open-water':
    'Do not walk on any ice you can see on this lake. ' +
    `${NAME} estimates the lake as a whole, so it can miss thin ice near the shore. ` +
    'The Minnesota DNR says that ice near shore can be weaker than ice farther out. ' +
    'It says to stay off ice thinner than 4 inches (10 cm).',
};

/** The stale-weather answer with the date the weather ends: "17 January 2027, 3 days before today". */
function staleAnswer(endsOn: string, daysBehind: number): string {
  const t = Date.parse(`${endsOn}T00:00:00Z`);
  const date = new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const days = `${daysBehind} ${daysBehind === 1 ? 'day' : 'days'}`;
  return HELD_BACK_WORDS['stale-weather'].replace(/is before today\.$/, `is ${date}, ${days} before today.`);
}

export const SAFETY_SAY = {
  /**
   * The "not yet" answer when the safety review held back a "maybe". amount: SAY.iceAmount output.
   * The estimate first, the action second, then the reason, then the 4-inch rule. The reason comes
   * before the rule because the desktop answer box shows about 5 lines before it scrolls, and the
   * rule alone (low end at or above 4 inches) reads as if the ice were thick enough.
   */
  verdictHeldBack: (amount: string, reason: HeldBackReason) => {
    // DNR is spelled out once, at its first mention: in the reason when the reason names a DNR.
    const why = HELD_BACK_WORDS[reason];
    if (!why.includes('DNR')) return `${NAME} estimates ${amount} of ice on this lake today. Do not walk on this ice. ${why} ${DNR_RULE}`;
    const rule = DNR_RULE.replace(` ${DNR_LONG}`, '');
    return `${NAME} estimates ${amount} of ice on this lake today. Do not walk on this ice. ${why.replace('DNR', `DNR ${DNR_LONG}`)} ${rule}`;
  },
} as const;

/**
 * The large one-line answer above the ice when the safety review held the answer back: the action,
 * then the reason in one sentence. On a 375 px phone the full answer starts under the ice, below the
 * fold, so without this line the reader sees "Do not walk on this ice." next to a low end of 4 inches
 * or more and no reason. Keyed by reason as a string, so reasons added on other branches (water body,
 * stale weather) can have a line before their type reaches this branch. Each fits 3 lines at 375 px
 * (22 px type), measured on the integrate build.
 */
export const HELD_BACK_SHORT: Readonly<Record<string, string>> = {
  'white-ice': `Do not walk on this ice. ${NAME} estimates that part of it is white ice.`,
  'grows-today': 'Do not walk on this ice. At the start of today, the low end is under the Minnesota DNR minimum.',
  'new-ice': `Do not walk on this ice. ${NAME} estimates that it formed 7 days ago or less.`,
  'decaying-ice': `Do not walk on this ice. ${NAME} estimates that it has begun to melt.`,
  thaw: 'Do not walk on this ice. The air stayed above 0 °C (32 °F) for a whole day, today or the day before.',
  rain: 'Do not walk on this ice. Rain fell on it today or the day before.',
  slush: `Do not walk on this ice. ${NAME} estimates slush on it, and the US Army says to wait until it freezes.`,
  'heavy-snow': 'Do not walk on this ice. New snow of 15 cm (6 in) or more fell on it today and the day before.',
  'salt-water': 'Do not walk on this ice. This water may be salt water or tidal water.',
  'sea-bay': 'Do not walk on this ice. This water may be part of the sea.',
  'flowing-water': 'Do not walk on this ice. This water may be a river, canal or stream.',
  'stale-weather': `Do not walk on this ice. ${NAME} has no weather for this lake for today.`,
};

/**
 * The large line above the ice for a held-back answer, or null when the answer was not held back
 * (the screen then shows VERDICT_SHORT for the verdict). Pass story.heldBack?.reason.
 */
export function heldBackShort(reason: string | null | undefined): string | null {
  return reason ? HELD_BACK_SHORT[reason] ?? VERDICT_SHORT['not-yet'] : null;
}

/**
 * Every sentence of today's answer, in the order to show them: the answer first,
 * then one sentence per caution the safety review attached, open water included.
 * It is the one place that builds the full answer, so a held-back answer never
 * shows the "below the 4-inch minimum" sentence. On salt, sea or flowing water (case 10) the
 * answer is the water-body sentence alone, with no amount. amount: today's band written out
 * (iceAmountText(story.today.ice) in format.ts), or null when today has no band.
 * low: the low end of the same band (SAY.iceLow(p.inLo, p.cmLo) from rangeParts), so
 * the answer gives the low end with its number. Words here import nothing from
 * format.ts, so the caller passes both.
 */
export function answerSentences(
  story: Pick<IceStory, 'verdict' | 'heldBack' | 'cautions'> & Partial<Pick<IceStory, 'today'>>,
  amount: string | null,
  low?: string,
): string[] {
  // rangeParts rounds a low end of 0.3 cm down to 0 cm; the story still has the true figure, so the
  // answer says "less than 1 cm" there and "no ice" only when the low end is 0.
  const lowCm = story.today?.ice.low;
  if (low === LOW_NO_ICE && lowCm !== undefined && lowCm > 0) low = LOW_TRACE;
  let answer: string;
  const reason = story.heldBack?.reason;
  // A water-body reason is the whole answer: the lake model does not apply there, amount or not.
  if (reason === 'salt-water' || reason === 'sea-bay' || reason === 'flowing-water') answer = HELD_BACK_WORDS[reason];
  else if (reason === 'stale-weather') {
    const h = story.heldBack!;
    answer = h.weatherEndsOn && typeof h.daysBehind === 'number' && h.daysBehind > 0 ? staleAnswer(h.weatherEndsOn, h.daysBehind) : HELD_BACK_WORDS[reason];
  }
  else if (story.verdict === 'open-water') answer = SAY.verdictOpenWater;
  else if (!amount) answer = SAY.verdictNoData;
  else if (story.heldBack) answer = SAFETY_SAY.verdictHeldBack(amount, story.heldBack.reason);
  else answer = story.verdict === 'maybe-drill' ? SAY.verdictMaybe(amount, low) : SAY.verdictNotYet(amount, low);
  let ids = story.cautions ?? [];
  // The open-water answer is always followed by the stay-off sentence (case 19), even on a story
  // that did not pass the review, and shows it once.
  if (answer === SAY.verdictOpenWater) ids = ['ice-on-open-water', ...ids.filter((id) => id !== 'ice-on-open-water')];
  const cautions = ids.map((id) => CAUTION_WORDS[id]).filter((s): s is string => typeof s === 'string');
  return [answer, ...cautions];
}
// ---- end of safety track ----

// ---- reliability track ----
// A tap on salt or tidal water: lakeAt throws OtherWaterError with kind 'sea' (src/core/lake/water.ts).
export const SEA_SAY = {
  /** name: the water's name from OpenStreetMap, or null on open sea. */
  seaHere: (name: string | null) =>
    `${NAME} found salt or tidal water at this point${name ? `: ${/^the\s/i.test(name) ? name : `the ${name}`}` : ''}. ` +
    `${NAME} estimates ice on lakes of fresh water only. It gives no ice estimate here. ` +
    `${NAME} does not estimate sea ice.`,
};
// ---- end of reliability track ----

// ---- phone layout ----
/** Words that only the phone layout shows (layoutMobile.ts, mapScreen.ts). */
export const PHONE_WORDS = {
  /** Under "Use my location" on the home screen: opens the map over the whole screen. */
  chooseOnMap: 'Choose on a map',
  /** On the small map of the lake screen: opens the same map around this lake. */
  chooseAnother: 'Choose another lake',
  mapTitle: 'Choose a lake',
  mapHint: 'Zoom in to your lake.',
  closeMap: 'Close',
  leaveSearch: 'Leave the search',
} as const;

/** The second line of a search result: what the place is and where. where: "Itasca, Minnesota", or '' when unknown. */
export const RESULT_WORDS = {
  lake: (where: string) => (where ? `Lake in ${where}` : 'Lake'),
  city: (where: string) => (where ? `City in ${where}` : 'City'),
  town: (where: string) => (where ? `Town in ${where}` : 'Town'),
} as const;
// ---- end of phone layout ----
