// Every word the app shows, in one place. Keep them few.
// Never tell anyone the ice is safe: the only verdicts are below.
import type { Verdict } from '../../core/types';

export const VERDICT_WORDS: Record<Verdict, string> = {
  'open-water': 'Open water',
  'not-yet': 'Not yet',
  'maybe-drill': 'Maybe. Drill and measure.',
};

export const WORDS = {
  searchLabel: 'Find a lake',
  searchPlaceholder: 'Lake or town',
  searchGo: 'Go',
  searching: 'Searching…',
  noResults: 'Nothing found.',
  locate: 'Use my location',
  locating: 'Finding you…',
  noLocation: 'Could not get your location.',
  demos: 'Or try',
  sample: 'Sample',
  sampleBadge: 'Sample, not live weather',
  back: 'Back',
  share: 'Share',
  copied: 'Link copied',
  estimate: 'Estimate, not a measurement',
  tapLake: 'Tap your lake',
  steps: { lake: 'Finding the lake…', weather: 'Reading the winter…', ice: 'Growing the ice…' },
  noLake: 'No lake here. Tap on the water.',
  offline: 'Could not reach the weather.',
  busy: 'Weather service busy. Try again soon.',
  failed: 'Something went wrong.',
  retry: 'Try again',
  showSample: 'Show sample',
  noIce: 'No ice',
  forecast: 'forecast',
  today: 'today',
  unnamed: 'Unnamed lake',
  froze: 'Froze ~',
  freezes: 'Freezes ~',
  noFreeze: 'Not frozen yet',
  night: 'Night',
} as const;
