import { describe, expect, test } from 'vitest';
import { NoLakeError } from '../../src/app/ui/flow';
import { LakeError, OtherWaterError } from '../../src/core/lake';
import { WeatherError } from '../../src/core/weather';
import { SAMPLE_STORY } from '../../src/app/ui/sample';
import {
  estimateState, LAKE_STATE_NAMES, lakeState, lakeStatus, SEARCH_STATE_NAMES, searchMessage, searchState, shortAnswer,
  type LakeState, type SearchOutcome, type SearchState,
} from '../../src/app/ui/screenState';
import { SAY, SEA_SAY, VERDICT_SHORT, WORDS } from '../../src/app/ui/words';
import type { Band, IceDay, IceStory, Verdict } from '../../src/core/types';

/** A story of `past` observed nights ending today with `band`, then `forecast` forecast nights. */
function story(verdict: Verdict, band: Band | null, past = 5, forecast = 7): IceStory {
  const days: IceDay[] = [];
  for (let i = 0; i < past + forecast; i++) {
    const ice = i === past - 1 && band ? band : { low: 0, mid: 0, high: 0 };
    days.push({
      date: `2026-01-${String(i + 1).padStart(2, '0')}`,
      frozen: ice.high > 0,
      ice,
      whiteIceCm: 0,
      snowOnTopCm: 0,
      forecast: i >= past,
    });
  }
  const today = band ? days[past - 1] : null;
  return { freezeUp: { early: null, likely: null, late: null }, days, today, verdict };
}

const THIN: Band = { low: 4, mid: 7, high: 10 };
const THICK: Band = { low: 12, mid: 15, high: 19 };
const NONE: Band = { low: 0, mid: 0, high: 0 };

/** One error of each kind the lake and weather modules throw. */
const OFFLINE = new TypeError('Failed to fetch');
const BUSY = Object.assign(new Error('429'), { kind: 'rate-limited' });
const BROKEN = new Error('bad data');
const ABORTED = Object.assign(new Error('stop'), { name: 'AbortError' });
/** The Rideau Canal answer from reliability's sweep: a line 27 m away, Overpass down, so a lake is not ruled out. */
const RIDEAU = new OtherWaterError({ id: 'osm:way/1', name: 'Rideau Canal', type: 'canal', evidence: 'line', distanceM: 27, sure: false });
const RIVER_SURE = new OtherWaterError({ id: 'osm:way/2', name: null, type: 'river', evidence: 'area', distanceM: 0, sure: true });
const BOTHNIA = new OtherWaterError({ id: 'osm:relation/3', name: 'Gulf of Bothnia', type: 'bay', evidence: 'salt' }, 'sea');
const OPEN_SEA = new OtherWaterError({ id: 'sea', name: null, type: 'sea', evidence: 'sea-level', elevationM: 0 }, 'sea');

describe('search states', () => {
  const outcomes: [SearchOutcome, SearchState['name'], string][] = [
    [{ kind: 'idle' }, 'first-visit', ''],
    [{ kind: 'searching' }, 'searching', WORDS.searching],
    [{ kind: 'found', count: 3 }, 'results', ''],
    [{ kind: 'found', count: 1 }, 'results', ''],
    [{ kind: 'found', count: 0 }, 'no-results', WORDS.noResults],
    [{ kind: 'search-error' }, 'search-failed', WORDS.searchFailed],
    [{ kind: 'search-error', error: new LakeError('slow', undefined, { kind: 'timeout', service: 'photon' }) }, 'search-failed', WORDS.searchTimeout],
    [{ kind: 'search-error', error: OFFLINE }, 'search-failed', WORDS.searchFailed],
    [{ kind: 'locating' }, 'locating', WORDS.locating],
    [{ kind: 'no-location' }, 'no-location', WORDS.noLocation],
  ];

  test.each(outcomes)('%o is %s', (o, name, msg) => {
    const s = searchState(o);
    expect(s.name).toBe(name);
    expect(searchMessage(s)).toBe(msg);
  });

  test('results carry their count', () => {
    expect(searchState({ kind: 'found', count: 4 })).toEqual({ name: 'results', count: 4 });
  });

  test('every search state name is reachable', () => {
    const reached = new Set(outcomes.map(([o]) => searchState(o).name));
    expect([...reached].sort()).toEqual([...SEARCH_STATE_NAMES].sort());
  });
});

describe('lake states', () => {
  test('loading names the step, with the busy bar', () => {
    for (const step of ['lake', 'weather', 'ice'] as const) {
      const s = lakeState({ kind: 'loading', step });
      expect(s).toEqual({ name: 'loading', step });
      expect(lakeStatus(s!)).toEqual({ msg: WORDS.steps[step], acts: [], busy: true });
    }
  });

  test('no lake: a map tap asks for open water, a search or location asks for a tap', () => {
    const tapped = lakeState({ kind: 'error', error: new NoLakeError(), step: 'lake', exact: true })!;
    const searched = lakeState({ kind: 'error', error: new NoLakeError(), step: 'lake', exact: false })!;
    expect(tapped).toEqual({ name: 'no-lake', exact: true });
    expect(lakeStatus(tapped)).toEqual({ msg: WORDS.noLake, acts: [], busy: false });
    expect(lakeStatus(searched)).toEqual({ msg: WORDS.tapLake, acts: [], busy: false });
  });

  test('the failed step names the state', () => {
    expect(lakeState({ kind: 'error', error: OFFLINE, step: 'lake', exact: true })).toEqual({ name: 'lookup-failed', why: 'offline' });
    expect(lakeState({ kind: 'error', error: BUSY, step: 'weather', exact: true })).toEqual({ name: 'weather-failed', why: 'busy' });
    expect(lakeState({ kind: 'error', error: BROKEN, step: 'ice', exact: false })).toEqual({ name: 'estimate-failed', why: 'failed' });
  });

  test('failures offer to try again and to show the sample, and name the service that failed', () => {
    const msgs = {
      'lookup-failed': { offline: WORDS.lookupOffline, busy: WORDS.lookupBusy, timeout: WORDS.lookupTimeout, failed: WORDS.failed },
      'weather-failed': { offline: WORDS.offline, busy: WORDS.busy, timeout: WORDS.weatherTimeout, failed: WORDS.failed },
      'estimate-failed': { offline: WORDS.failed, busy: WORDS.failed, timeout: WORDS.failed, failed: WORDS.failed },
    };
    for (const name of ['lookup-failed', 'weather-failed', 'estimate-failed'] as const) {
      for (const why of ['offline', 'busy', 'timeout', 'failed'] as const) {
        expect(lakeStatus({ name, why })).toEqual({ msg: msgs[name][why], acts: ['retry', 'sample'], busy: false });
      }
    }
  });

  test('a lookup failure names OpenStreetMap, not the weather service', () => {
    const offline = new LakeError('down', undefined, { kind: 'offline', service: 'overpass' });
    const timeout = new LakeError('slow', undefined, { kind: 'timeout', service: 'overpass' });
    expect(lakeStatus(lakeState({ kind: 'error', error: offline, step: 'lake', exact: true })!).msg).toBe(WORDS.lookupOffline);
    expect(lakeStatus(lakeState({ kind: 'error', error: OFFLINE, step: 'lake', exact: true })!).msg).toBe(WORDS.lookupOffline);
    expect(lakeStatus(lakeState({ kind: 'error', error: timeout, step: 'lake', exact: true })!).msg).toBe(WORDS.lookupTimeout);
    expect(lakeStatus(lakeState({ kind: 'error', error: BUSY, step: 'lake', exact: true })!).msg).toBe(WORDS.lookupBusy);
    expect(lakeStatus(lakeState({ kind: 'error', error: new WeatherError('timeout'), step: 'weather', exact: true })!).msg)
      .toBe(WORDS.weatherTimeout);
  });

  test('a tap on salt or tidal water gives the sea answer, not the river answer, with no Try again button', () => {
    const gulf = lakeState({ kind: 'error', error: BOTHNIA, step: 'lake', exact: true })!;
    expect(gulf).toEqual({ name: 'sea', water: { name: 'Gulf of Bothnia' } });
    expect(lakeStatus(gulf)).toEqual({ msg: SEA_SAY.seaHere('Gulf of Bothnia'), acts: [], busy: false });
    expect(lakeStatus(gulf).msg).toMatch(/^Nilas found salt or tidal water at this point: the Gulf of Bothnia\. /);
    const open = lakeStatus(lakeState({ kind: 'error', error: OPEN_SEA, step: 'lake', exact: false })!);
    expect(open.msg).toMatch(/^Nilas found salt or tidal water at this point\. /);
    for (const { msg } of [lakeStatus(gulf), open]) {
      expect(msg).toContain('Nilas does not estimate sea ice.');
      expect(msg).not.toMatch(/moving water|try again|safe|inches|\bcm\b/i);
      expect(msg).not.toMatch(/[\u2013\u2014\u2192]/);
    }
    expect(SEA_SAY.seaHere('The Solent')).toContain('at this point: The Solent.');
  });

  test('a tap on a river or canal gives the river answer with no Try again button', () => {
    const canal = lakeState({ kind: 'error', error: RIDEAU, step: 'lake', exact: true })!;
    expect(canal).toEqual({ name: 'river', water: { name: 'Rideau Canal', type: 'canal', sure: false } });
    expect(lakeStatus(canal)).toEqual({ msg: SAY.riverMaybe('Rideau Canal', 'canal'), acts: [], busy: false });
    expect(lakeStatus(canal).msg).toContain('the Rideau Canal, a canal,');
    const river = lakeState({ kind: 'error', error: RIVER_SURE, step: 'lake', exact: false })!;
    expect(lakeStatus(river)).toEqual({ msg: SAY.riverHere(null, 'river'), acts: [], busy: false });
  });

  test('an aborted load has no state', () => {
    expect(lakeState({ kind: 'error', error: ABORTED, step: 'weather', exact: true })).toBeNull();
    expect(lakeState({ kind: 'error', error: { kind: 'aborted' }, step: 'lake', exact: true })).toBeNull();
  });

  test('a shown estimate is named by its answer and clears the status box', () => {
    const cases: [IceStory, LakeState['name']][] = [
      [story('open-water', NONE), 'open-water'],
      [story('not-yet', THIN), 'not-yet'],
      [story('maybe-drill', THICK), 'maybe-drill'],
      // Without today's numbers the answer cannot be backed, whatever the verdict.
      [story('maybe-drill', null), 'no-data'],
      [story('not-yet', NONE), 'no-data'],
    ];
    for (const [st, name] of cases) {
      const s = lakeState({ kind: 'shown', story: st, weather: 'live' })!;
      expect(s.name).toBe(name);
      expect(lakeStatus(s)).toEqual({ msg: '', acts: [], busy: false });
    }
  });

  test('saved weather and the sample are marked on the state', () => {
    expect(estimateState(story('not-yet', THIN), 'saved')).toMatchObject({ name: 'not-yet', weather: 'saved' });
    expect(estimateState(SAMPLE_STORY, 'sample')).toMatchObject({ weather: 'sample' });
  });

  test('forecast days count the nights after today', () => {
    expect(estimateState(story('not-yet', THIN, 5, 7), 'live').forecastDays).toBe(7);
    expect(estimateState(story('not-yet', THIN, 5, 0), 'live').forecastDays).toBe(0);
    expect(estimateState({ ...story('not-yet', THIN), days: [] }, 'live').forecastDays).toBe(0);
  });

  test('the one-line answer: no data reads as not yet', () => {
    expect(shortAnswer('open-water')).toBe(VERDICT_SHORT['open-water']);
    expect(shortAnswer('not-yet')).toBe(VERDICT_SHORT['not-yet']);
    expect(shortAnswer('maybe-drill')).toBe(VERDICT_SHORT['maybe-drill']);
    expect(shortAnswer('no-data')).toBe(VERDICT_SHORT['not-yet']);
  });

  test('every lake state name is reachable from a load outcome', () => {
    const reached = new Set<string>([
      lakeState({ kind: 'loading', step: 'lake' })!.name,
      lakeState({ kind: 'error', error: new NoLakeError(), step: 'lake', exact: true })!.name,
      lakeState({ kind: 'error', error: RIDEAU, step: 'lake', exact: true })!.name,
      lakeState({ kind: 'error', error: BOTHNIA, step: 'lake', exact: true })!.name,
      lakeState({ kind: 'error', error: OFFLINE, step: 'lake', exact: true })!.name,
      lakeState({ kind: 'error', error: OFFLINE, step: 'weather', exact: true })!.name,
      lakeState({ kind: 'error', error: BROKEN, step: 'ice', exact: true })!.name,
      lakeState({ kind: 'shown', story: story('open-water', NONE), weather: 'live' })!.name,
      lakeState({ kind: 'shown', story: story('not-yet', THIN), weather: 'live' })!.name,
      lakeState({ kind: 'shown', story: story('maybe-drill', THICK), weather: 'live' })!.name,
      lakeState({ kind: 'shown', story: story('maybe-drill', null), weather: 'live' })!.name,
    ]);
    expect([...reached].sort()).toEqual([...LAKE_STATE_NAMES].sort());
  });

  test('the name lists match the types exactly', () => {
    // Compile-time: a name missing from a list makes this assignment fail tsc.
    const lake: Exclude<LakeState['name'], (typeof LAKE_STATE_NAMES)[number]> extends never ? true : false = true;
    const search: Exclude<SearchState['name'], (typeof SEARCH_STATE_NAMES)[number]> extends never ? true : false = true;
    expect(lake && search).toBe(true);
    expect(new Set(LAKE_STATE_NAMES).size).toBe(LAKE_STATE_NAMES.length);
    expect(new Set(SEARCH_STATE_NAMES).size).toBe(SEARCH_STATE_NAMES.length);
  });
});
