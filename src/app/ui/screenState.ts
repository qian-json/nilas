// Every state a screen can be in, as plain data, and the words each one shows.
// Pure: no DOM, so tests can reach every state in node. The components render these.
import type { IceStory } from '../../core/types';
import { classifyError, nightWindow, riverOf, seaOf, type RiverHit, type SeaHit, type Step } from './flow';
import { iceAmountText } from './format';
import { SAY, SEA_SAY, VERDICT_SHORT, WORDS } from './words';

// ---------- Home: the search box and its status line ----------

export type SearchState =
  /** Nothing asked yet. */
  | { name: 'first-visit' }
  | { name: 'searching' }
  /** One or more places found. With exactly one, the home screen opens it at once. */
  | { name: 'results'; count: number }
  | { name: 'no-results' }
  /** why 'timeout': the place search ran out of time. */
  | { name: 'search-failed'; why?: FailWhy }
  | { name: 'locating' }
  | { name: 'no-location' };

export type SearchOutcome =
  | { kind: 'idle' }
  | { kind: 'searching' }
  | { kind: 'found'; count: number }
  /** error: what the search threw, so a timeout gets its own words. */
  | { kind: 'search-error'; error?: unknown }
  | { kind: 'locating' }
  | { kind: 'no-location' };

export function searchState(o: SearchOutcome): SearchState {
  switch (o.kind) {
    case 'idle': return { name: 'first-visit' };
    case 'searching': return { name: 'searching' };
    case 'found': return o.count > 0 ? { name: 'results', count: o.count } : { name: 'no-results' };
    case 'search-error': {
      const why = classifyError(o.error);
      return why === 'timeout' ? { name: 'search-failed', why } : { name: 'search-failed' };
    }
    case 'locating': return { name: 'locating' };
    case 'no-location': return { name: 'no-location' };
  }
}

/** The search status line for a state; '' hides the line. */
export function searchMessage(s: SearchState): string {
  switch (s.name) {
    case 'first-visit':
    case 'results': return '';
    case 'searching': return WORDS.searching;
    case 'no-results': return WORDS.noResults;
    case 'search-failed': return s.why === 'timeout' ? WORDS.searchTimeout : WORDS.searchFailed;
    case 'locating': return WORDS.locating;
    case 'no-location': return WORDS.noLocation;
  }
}

// ---------- Lake screen ----------

/** Where the weather behind an estimate came from. */
export type WeatherSource = 'live' | 'saved' | 'sample';

/** Why a load failed, without the aborted case (an aborted load shows nothing new). */
export type FailWhy = 'offline' | 'busy' | 'timeout' | 'failed';

export type EstimateName = 'open-water' | 'not-yet' | 'maybe-drill' | 'no-data';

export type LakeState =
  | { name: 'loading'; step: Step }
  /** No lake at the point. exact: the point was picked on the map, so ask for another tap on water. */
  | { name: 'no-lake'; exact: boolean }
  /** The point is on moving water (a river, canal or stream). Not a failure: no retry. */
  | { name: 'river'; water: RiverHit }
  /** The point is on salt or tidal water (a sea, gulf, tidal bay or salt lake). Not a failure: no retry. */
  | { name: 'sea'; water: SeaHit }
  /** The lake outline lookup failed (and no saved copy stood in). */
  | { name: 'lookup-failed'; why: FailWhy }
  /** The weather download failed (and no saved copy stood in). */
  | { name: 'weather-failed'; why: FailWhy }
  /** Something failed while the ice was being estimated. */
  | { name: 'estimate-failed'; why: FailWhy }
  | {
      name: EstimateName;
      /** 'saved': a demo lake's saved weather stood in for the weather service. 'sample': made-up weather. */
      weather: WeatherSource;
      /** Forecast nights after the estimate's day that the day strip shows. */
      forecastDays: number;
    };

/** Every lake screen state name, for tests and the state gallery. */
export const LAKE_STATE_NAMES = [
  'loading', 'no-lake', 'river', 'sea', 'lookup-failed', 'weather-failed', 'estimate-failed',
  'open-water', 'not-yet', 'maybe-drill', 'no-data',
] as const satisfies readonly LakeState['name'][];

/** Every search state name. */
export const SEARCH_STATE_NAMES = [
  'first-visit', 'searching', 'results', 'no-results', 'search-failed', 'locating', 'no-location',
] as const satisfies readonly SearchState['name'][];

export type LakeOutcome =
  | { kind: 'loading'; step: Step }
  /** step: the step that was running when the error came; exact as passed to the load. */
  | { kind: 'error'; error: unknown; step: Step; exact: boolean }
  | { kind: 'shown'; story: IceStory; weather: WeatherSource };

/** The lake screen state for a load step, a failure or a shown estimate. Null for an aborted load. */
export function lakeState(o: LakeOutcome): LakeState | null {
  if (o.kind === 'loading') return { name: 'loading', step: o.step };
  if (o.kind === 'shown') return estimateState(o.story, o.weather);
  const why = classifyError(o.error);
  if (why === 'aborted') return null;
  if (why === 'no-lake') return { name: 'no-lake', exact: o.exact };
  const water = why === 'river' ? riverOf(o.error) : null;
  if (water) return { name: 'river', water };
  if (why === 'river') return { name: 'estimate-failed', why: 'failed' };
  if (why === 'sea') return { name: 'sea', water: seaOf(o.error) ?? { name: null } };
  if (o.step === 'lake') return { name: 'lookup-failed', why };
  if (o.step === 'weather') return { name: 'weather-failed', why };
  return { name: 'estimate-failed', why };
}

/** The state of a shown estimate: its answer for today, where the weather came from, and its forecast nights. */
export function estimateState(story: IceStory, weather: WeatherSource): Extract<LakeState, { name: EstimateName }> {
  const win = nightWindow(story);
  const forecastDays = win ? win.last - win.today : 0;
  const band = story.today?.ice ?? null;
  // Without today's numbers the verdict sentence tells the reader to stay off (SAY.verdictNoData).
  const noData = story.verdict !== 'open-water' && !(band && iceAmountText(band));
  return { name: noData ? 'no-data' : story.verdict, weather, forecastDays };
}

/** The one-line answer for an estimate state. Without today's numbers it says the same as "not yet". */
export function shortAnswer(name: EstimateName): string {
  return VERDICT_SHORT[name === 'no-data' ? 'not-yet' : name];
}

export type StatusAction = 'retry' | 'sample';

/** What the field at the top of the lake screen shows while there is no answer: a sentence, buttons, and the busy bar. */
export interface StatusView { msg: string; acts: StatusAction[]; busy: boolean }

export function lakeStatus(s: LakeState): StatusView {
  switch (s.name) {
    case 'loading':
      return { msg: WORDS.steps[s.step], acts: [], busy: true };
    case 'no-lake':
      return { msg: s.exact ? WORDS.noLake : WORDS.tapLake, acts: [], busy: false };
    case 'river': {
      const { name, type, sure } = s.water;
      // The lookup worked: a retry gives the same answer, so there is no Try again button.
      return { msg: sure ? SAY.riverHere(name, type) : SAY.riverMaybe(name, type), acts: [], busy: false };
    }
    case 'sea':
      // The lookup worked and the answer is cached: a retry gives the same answer.
      return { msg: SEA_SAY.seaHere(s.water.name), acts: [], busy: false };
    case 'lookup-failed':
    case 'weather-failed':
    case 'estimate-failed':
      return { msg: failMessage(s.name, s.why), acts: ['retry', 'sample'], busy: false };
    default:
      return { msg: '', acts: [], busy: false };
  }
}

/** The lookup's failures name OpenStreetMap; the weather's name the weather service. */
const FAIL_WORDS: Record<'lookup-failed' | 'weather-failed' | 'estimate-failed', Record<FailWhy, string>> = {
  'lookup-failed': { offline: WORDS.lookupOffline, busy: WORDS.lookupBusy, timeout: WORDS.lookupTimeout, failed: WORDS.failed },
  'weather-failed': { offline: WORDS.offline, busy: WORDS.busy, timeout: WORDS.weatherTimeout, failed: WORDS.failed },
  'estimate-failed': { offline: WORDS.failed, busy: WORDS.failed, timeout: WORDS.failed, failed: WORDS.failed },
};

function failMessage(name: keyof typeof FAIL_WORDS, why: FailWhy): string {
  return FAIL_WORDS[name][why];
}
