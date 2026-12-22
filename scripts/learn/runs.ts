// The physics runs behind the training rows, rebuilt from the cache with no network.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { growIce, MODEL } from '../../src/core/ice';
import { runBacktest } from '../backtest/harness';
import type { BacktestResult, GrowFn, LakeRef, RecordSet } from '../backtest/types';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from '../backtest/weather';
import { learnRecords } from './records';
import { runKey, type SeasonRun } from './rows';

/** A grow function that runs the app's growIce and keeps each run's weather and story by run key. */
export function recordingGrow(runs: Map<string, SeasonRun>, grow: GrowFn = growIce): GrowFn {
  return (weather, lake, to) => {
    const story = grow(weather, lake, to);
    if (weather.length) {
      const ref = lake as LakeRef;
      const first = weather.reduce((a, b) => (a.date < b.date ? a : b)).date;
      runs.set(runKey(ref, first), { lake: ref, weather, story });
    }
    return story;
  };
}

/** The settings scripts/learn/data/summary.json records for the committed rows. */
export interface RowSettings {
  today: string;
  sykeSeasons: 'capped' | 'all';
  smhiSeasonsPerLake: number;
}

export function readSettings(summaryPath: string): RowSettings {
  const s = JSON.parse(readFileSync(summaryPath, 'utf-8')) as Partial<RowSettings>;
  if (typeof s.today !== 'string' || (s.sykeSeasons !== 'capped' && s.sykeSeasons !== 'all') || typeof s.smhiSeasonsPerLake !== 'number') {
    throw new Error(`${summaryPath}: today, sykeSeasons and smhiSeasonsPerLake are required`);
  }
  return { today: s.today, sykeSeasons: s.sykeSeasons, smhiSeasonsPerLake: s.smhiSeasonsPerLake };
}

/** First 12 hex digits of the SHA-256 of the physics parameters the app runs (MODEL). */
export function physicsParamsHash(): string {
  return createHash('sha256').update(JSON.stringify(MODEL)).digest('hex').slice(0, 12);
}

/** Rebuilds the records and runs of the committed rows. Throws if any weather reply is not cached. */
export async function offlineRuns(s: RowSettings): Promise<{ records: RecordSet; runs: Map<string, SeasonRun>; result: BacktestResult }> {
  const { records } = await learnRecords({ offline: true, sykeSeasons: s.sykeSeasons, smhiSeasons: s.smhiSeasonsPerLake });
  const runs = new Map<string, SeasonRun>();
  const weather = openMeteoWeather({
    dir: DEFAULT_CACHE_DIR,
    fetch: async () => {
      throw new Error('offline: a weather reply is not in the cache');
    },
    gapMs: 0,
    retries: 0,
    now: () => Date.parse(`${s.today}T12:00:00Z`),
  });
  const result = await runBacktest(records, { weather, grow: recordingGrow(runs), today: s.today });
  if (result.failures.length) {
    throw new Error(`${result.failures.length} runs failed offline, first: ${result.failures[0]!.lakeId} ${result.failures[0]!.reason}`);
  }
  return { records, runs, result };
}
