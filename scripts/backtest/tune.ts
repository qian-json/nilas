// Scores the ice model, or the model with some numbers changed, on the tuning lakes.
//   npx vite-node scripts/backtest/tune.ts -- [--set path=number ...] [--params overrides.json]
//       [--today 2026-12-21] [--json out.json] [--split] [--search-seed] [--heldout] [--survey]
// Always offline: it reads the sources and weather cached by baseline.ts and fails on a miss.
// Held-out lakes are scored only with --heldout. Do not use those numbers to choose parameters.
//   --set tracks.mid.stefanA=2.5      one number; "*" stands for every key at a level
//   --params file.json                an object shaped like ModelParams with only the changed numbers
//   --split                           print which lakes are on which side, then stop
//   --search-seed                     with --split: print the smallest balanced seed for this sample
//   --survey                          give the model each lake's surveyed mean depth where a source has
//                                     one. The app has none, so reported numbers come from the default
//                                     (area class only). --area-only is accepted and is the default.
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { MODEL } from '../../src/core/ice';
import { loadSample } from './sample-records';
import { applyOverrides, combineOverrides, formatScore, memoWeather, parseSet, scoreParams, type Score } from './score';
import {
  assertSplitGroups,
  chooseSeed,
  hashUnit,
  lakesOf,
  recordsOn,
  sideOf,
  splitKey,
  SPLIT_SEED,
  strataCounts,
  stratumOf,
  weatherCellConflicts,
} from './split';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from './weather';

import { TUNE_TODAY } from './today';

export { TUNE_TODAY };

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      set: { type: 'string', multiple: true },
      params: { type: 'string' },
      today: { type: 'string' },
      json: { type: 'string' },
      split: { type: 'boolean' },
      'search-seed': { type: 'boolean' },
      heldout: { type: 'boolean' },
      'area-only': { type: 'boolean' },
      survey: { type: 'boolean' },
    },
  });
  const today = values.today ?? TUNE_TODAY;
  const sample = await loadSample({ offline: true });
  const lakes = lakesOf(sample.records);

  if (values.split) {
    const conflicts = weatherCellConflicts(lakes);
    for (const [a, b] of conflicts) console.log(`weather cell shared but not grouped: ${a} and ${b}`);
    if (values['search-seed']) console.log(`smallest balanced seed: ${chooseSeed(lakes)}`);
    console.log(`seed ${SPLIT_SEED}; ${lakes.length} lakes`);
    for (const c of strataCounts(lakes)) {
      console.log(`  ${c.stratum.padEnd(14)} ${c.heldOut} of ${c.groups} groups held out (${c.lakesHeldOut} of ${c.lakes} lakes)`);
    }
    for (const side of ['tuning', 'held-out'] as const) {
      const r = recordsOn(sample.records, side);
      const ls = lakes.filter((l) => sideOf(l.id) === side);
      console.log(`${side}: ${ls.length} lakes, ${r.thickness.length} thickness readings, ${r.iceOn.length} ice-on dates`);
      for (const l of ls) {
        const t = r.thickness.filter((x) => x.lake.id === l.id).length;
        const o = r.iceOn.filter((x) => x.lake.id === l.id).length;
        const key = splitKey(l.id);
        const group = key === l.id ? '' : `  ${key}`;
        console.log(`  ${l.id.padEnd(18)} ${(l.name ?? '-').padEnd(26)} ${stratumOf(l).padEnd(14)} u ${hashUnit(key, SPLIT_SEED).toFixed(3)}  thickness ${t}  ice-on ${o}${group}`);
      }
    }
    return;
  }

  // A held-out lake must never share its weather cell with a tuning lake.
  assertSplitGroups(lakes);

  const overrides = combineOverrides([
    ...(values.params ? [JSON.parse(await readFile(values.params, 'utf8')) as unknown] : []),
    ...(values.set ?? []).map(parseSet),
  ]);
  const params = applyOverrides(MODEL, overrides);
  const weather = memoWeather(openMeteoWeather({ dir: DEFAULT_CACHE_DIR, offline: true }));
  const changed = Object.keys(overrides).length ? JSON.stringify(overrides) : 'none (the app model)';
  if (values.survey && values['area-only']) throw new Error('--survey and --area-only cannot both be given');
  const depth = values.survey ? 'survey' : 'area-only';
  console.log(`today ${today}; split seed ${SPLIT_SEED}; depth ${depth}; overrides: ${changed}`);

  const scores: Record<string, Score> = {};
  scores.tuning = (await scoreParams(recordsOn(sample.records, 'tuning'), weather, today, params, depth)).score;
  console.log(formatScore('TUNING LAKES', scores.tuning));
  if (values.heldout) {
    scores.heldOut = (await scoreParams(recordsOn(sample.records, 'held-out'), weather, today, params, depth)).score;
    console.log(formatScore('HELD-OUT LAKES (report only; never tune on these)', scores.heldOut));
  }
  if (values.json) await writeFile(values.json, JSON.stringify({ today, seed: SPLIT_SEED, depth, overrides, scores }, null, 1));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
