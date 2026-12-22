// Scores the ice model, or the model with some numbers changed, on the tuning lakes.
//   npx vite-node scripts/backtest/tune.ts -- [--set path=number ...] [--params overrides.json]
//       [--today 2026-12-21] [--json out.json] [--split] [--search-seed] [--heldout] [--survey]
// Always offline: it reads the sources and weather cached by baseline.ts and fails on a miss.
// Held-out lakes are scored only with --heldout. Do not use those numbers to choose parameters.
// Every --heldout run appends a numbered line to notes/accuracy-heldout-looks.md.
// Each side prints its objective (score.ts objective): feasible or not, and the loss against
// the app model (MODEL) on the same lakes.
//   --set tracks.mid.stefanA=2.5      one number; "*" stands for every key at a level
//   --params file.json                an object shaped like ModelParams with only the changed numbers
//   --cv k                            also run k-fold lake-grouped cross-validation on the tuning lakes
//                                     (the fixed parameters on each left-out fold); chooses structure
//   --split                           print which lakes are on which side, then stop
//   --search-seed                     with --split: print the smallest balanced seed for this sample
//   --survey                          give the model each lake's surveyed mean depth where a source has
//                                     one. The app has none, so reported numbers come from the default
//                                     (area class only). --area-only is accepted and is the default.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { MODEL } from '../../src/core/ice';
import { loadSample } from './sample-records';
import { chooseItpSeed } from './sources/sample';
import { crossValidate } from './cv';
import { appendLook, LOOKS_FILE } from './looks';
import {
  applyOverrides,
  combineOverrides,
  formatObjective,
  formatScore,
  memoWeather,
  objective,
  parseSet,
  scoreParams,
  type Objective,
  type Score,
} from './score';
import {
  assertSplitGroups,
  chooseSeed,
  hashUnit,
  lakesOf,
  recordsOn,
  seedFor,
  sideOf,
  SOURCE_SEEDS,
  sourceOfLake,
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
      cv: { type: 'string' },
    },
  });
  const today = values.today ?? TUNE_TODAY;
  const sample = await loadSample({ offline: true });
  const lakes = lakesOf(sample.records);

  if (values.split) {
    const conflicts = weatherCellConflicts(lakes);
    for (const [a, b] of conflicts) console.log(`weather cell shared but not grouped: ${a} and ${b}`);
    if (values['search-seed']) {
      // The sample's seed is searched on the lakes it was chosen for; later sources have their own.
      const first = lakes.filter((l) => !(sourceOfLake(l.id) in SOURCE_SEEDS));
      console.log(`smallest balanced seed (sample without later sources): ${chooseSeed(first)}`);
      console.log(`smallest balanced seed for eccc-itp: ${chooseItpSeed(lakes)}`);
    }
    const seeds = Object.entries(SOURCE_SEEDS).map(([src, n]) => `${src} ${n}`).join(', ');
    console.log(`seed ${SPLIT_SEED} (own seeds: ${seeds || 'none'}); ${lakes.length} lakes`);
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
        console.log(`  ${l.id.padEnd(18)} ${(l.name ?? '-').padEnd(26)} ${stratumOf(l).padEnd(14)} u ${hashUnit(key, seedFor(l.id)).toFixed(3)}  thickness ${t}  ice-on ${o}${group}`);
      }
    }
    console.log('by source (lakes / thickness readings / ice-on dates), tuning | held out:');
    const sources = [...new Set(lakes.map((l) => sourceOfLake(l.id)))].sort();
    for (const src of sources) {
      const cell = (side: 'tuning' | 'held-out') => {
        const ls = lakes.filter((l) => sourceOfLake(l.id) === src && sideOf(l.id) === side);
        const ids = new Set(ls.map((l) => l.id));
        const t = sample.records.thickness.filter((x) => ids.has(x.lake.id)).length;
        const o = sample.records.iceOn.filter((x) => ids.has(x.lake.id)).length;
        return `${ls.length} / ${t} / ${o}`;
      };
      console.log(`  ${src.padEnd(10)} ${cell('tuning').padEnd(18)} | ${cell('held-out')}`);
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
  const objectives: Record<string, Objective> = {};
  const same = Object.keys(overrides).length === 0;
  const scoreSide = async (side: 'tuning' | 'held-out') => {
    const records = recordsOn(sample.records, side);
    const s = (await scoreParams(records, weather, today, params, depth)).score;
    const ref = same ? s : (await scoreParams(records, weather, today, MODEL, depth)).score;
    return { s, o: objective(s, ref) };
  };

  const tuning = await scoreSide('tuning');
  scores.tuning = tuning.s;
  objectives.tuning = tuning.o;
  console.log(formatScore('TUNING LAKES', tuning.s));
  console.log(`Objective, tuning lakes: ${formatObjective(tuning.o)}`);

  if (values.cv) {
    const k = Number(values.cv);
    const cv = await crossValidate(
      recordsOn(sample.records, 'tuning'),
      k,
      () => params,
      async (r, p) => (await scoreParams(r, weather, today, p, depth)).result,
      MODEL,
    );
    console.log(`Cross-validation on tuning lakes, ${k} lake-grouped folds (fixed parameters):`);
    for (const f of cv.folds) console.log(`  fold ${f.fold}: ${f.lakes} lakes; ${formatObjective(f.objective)}`);
    console.log(`  feasible folds ${cv.feasibleFolds} of ${k}; mean loss ${cv.meanLoss.toFixed(3)}`);
    console.log(`  pooled left-out predictions (chooses structure): ${formatObjective(cv.pooled)}`);
  }

  if (values.heldout) {
    const held = await scoreSide('held-out');
    scores.heldOut = held.s;
    objectives.heldOut = held.o;
    console.log(formatScore('HELD-OUT LAKES (report only; never tune on these)', held.s));
    console.log(`Objective, held-out lakes: ${formatObjective(held.o)}`);
    let commit = 'unknown';
    try {
      commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
    } catch {
      // not a git checkout; keep "unknown"
    }
    const old = await readFile(LOOKS_FILE, 'utf8').catch(() => null);
    const t = held.s.thickness;
    const { text, n } = appendLook(old, {
      at: new Date().toISOString(),
      commit,
      depth,
      overrides: changed,
      objective: formatObjective(held.o),
      atOrBelow: t.n && t.belowShare !== null ? 1 - t.belowShare : null,
      iceOnMaeDays: held.s.iceOn.meanAbsDays,
    });
    await writeFile(LOOKS_FILE, text);
    console.log(`held-out look ${n}, logged in ${LOOKS_FILE}`);
  }
  if (values.json) await writeFile(values.json, JSON.stringify({ today, seed: SPLIT_SEED, depth, overrides, scores, objectives }, null, 1));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
