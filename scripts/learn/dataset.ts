// Training rows for the learned correction: one per measured thickness and one per
// observed freeze-up date in the backtest sample, with the features the app computes.
//   npx vite-node scripts/learn/dataset.ts -- [--online] [--today YYYY-MM-DD] [--out <dir>]
// Offline by default: every source file and weather reply must already be in
// scripts/backtest/cache/. `--today` must match the day the weather was cached, because
// the current season's weather request depends on it; the default is the baseline's day.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { growIce } from '../../src/core/ice';
import { runBacktest } from '../backtest/harness';
import type { GrowFn, LakeRef } from '../backtest/types';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from '../backtest/weather';
import { baselineRecords } from './records';
import { buildRows, iceOnCsv, runKey, thicknessCsv, type SeasonRun } from './rows';

/** The day scripts/backtest/cache/baseline-results.json was made. */
export const BASELINE_TODAY = '2026-12-21';
const DEFAULT_OUT = fileURLToPath(new URL('./data/', import.meta.url));

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { online: { type: 'boolean' }, today: { type: 'string' }, out: { type: 'string' } },
  });
  const offline = !values.online;
  const today = values.today ?? BASELINE_TODAY;
  const outDir = values.out ?? DEFAULT_OUT;

  const { records, parts } = await baselineRecords({ offline });
  for (const [name, t, o] of parts) console.error(`${name}: ${t} thickness, ${o} ice-on`);

  const runs = new Map<string, SeasonRun>();
  const grow: GrowFn = (weather, lake, to) => {
    const story = growIce(weather, lake, to);
    if (weather.length) {
      const ref = lake as LakeRef;
      const first = weather.reduce((a, b) => (a.date < b.date ? a : b)).date;
      runs.set(runKey(ref, first), { lake: ref, weather, story });
    }
    return story;
  };

  const weather = openMeteoWeather({
    dir: DEFAULT_CACHE_DIR,
    offline,
    gapMs: 2000,
    now: () => Date.parse(`${today}T12:00:00Z`),
  });
  const result = await runBacktest(records, { weather, grow, today });
  const { hits, misses } = weather.stats();
  console.error(`weather: ${hits} from cache, ${misses} fetched; ${result.failures.length} runs failed`);
  for (const f of result.failures) console.error(`  failed ${f.lakeId} ${f.season}: ${f.reason}`);

  const rows = buildRows(records.thickness, records.iceOn, runs);

  // The features carry the physics band; it must equal the band the harness scored.
  const bandOf = new Map(result.thickness.map((r) => [r.record, r.band]));
  let mismatched = 0;
  records.thickness.forEach((rec, i) => {
    const band = bandOf.get(rec) ?? null;
    const f = rows.thickness[i].features;
    if ((band === null) !== (f === null)) mismatched++;
    else if (band && f && (f.physLow !== band.low || f.physMid !== band.mid || f.physHigh !== band.high)) mismatched++;
  });
  if (mismatched) throw new Error(`${mismatched} rows disagree with the harness band`);

  const tMissing = rows.thickness.filter((r) => r.features === null).length;
  const oMissing = rows.iceOn.filter((r) => r.features === null).length;
  const lakes = new Set(rows.thickness.map((r) => r.meta.lakeId));
  const lakeSeasons = new Set(rows.thickness.map((r) => `${r.meta.lakeId}#${r.meta.season}`));

  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'thickness.csv'), thicknessCsv(rows.thickness));
  await writeFile(join(outDir, 'iceon.csv'), iceOnCsv(rows.iceOn));
  const summary = {
    today,
    thicknessRows: rows.thickness.length,
    thicknessWithoutFeatures: tMissing,
    thicknessLakes: lakes.size,
    thicknessLakeSeasons: lakeSeasons.size,
    iceOnRows: rows.iceOn.length,
    iceOnWithoutFeatures: oMissing,
    iceOnLakes: new Set(rows.iceOn.map((r) => r.meta.lakeId)).size,
    runs: result.runs,
    failedRuns: result.failures.length,
    weatherFromCache: hits,
    weatherFetched: misses,
  };
  await writeFile(join(outDir, 'summary.json'), JSON.stringify(summary, null, 1) + '\n');
  console.error(JSON.stringify(summary));
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
