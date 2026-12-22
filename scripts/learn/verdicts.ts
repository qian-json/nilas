// The app's answer on every thickness reading day, for the ship gate in eval.py.
//   npx vite-node scripts/learn/verdicts.ts -- days --dir <D> [--data <rows dir>]
//     Writes D/days.csv (feature rows for every day with physics ice, up to each run's last
//     reading, in the columns of thickness.csv plus runKey) and D/rows.json (the run key of
//     each thickness row). A correction predicts these days, so the answer on a reading day
//     can read the corrected days before it, as the app's review does.
//   npx vite-node scripts/learn/verdicts.ts -- verdicts --dir <D> [--bands <name>=<csv> ...]
//     Writes D/verdicts.json: per thickness row, the answer for physics and for each named
//     set of corrected bands (CSV columns runKey,date,low,mid,high). Bands go into the story
//     with withBands (src/core/ice/learned/apply.ts), the function the app's hook uses, and
//     the answer comes from the app's own rule (scripts/learn/apprule.ts).
// Both rebuild the physics runs offline from the cache and stop if a run's band on a
// reading day differs from the band in thickness.csv.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { Verdict } from '../../src/core/types';
import { answers, dayRows, joinRows, readBands } from './answers';
import { appRule } from './apprule';
import { offlineRuns, physicsParamsHash, readSettings } from './runs';

const DEFAULT_DATA = fileURLToPath(new URL('./data/', import.meta.url));

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      data: { type: 'string' },
      bands: { type: 'string', multiple: true },
    },
  });
  const mode = positionals[0];
  if (mode !== 'days' && mode !== 'verdicts') throw new Error('first argument must be "days" or "verdicts"');
  if (!values.dir) throw new Error('--dir is required');
  const dataDir = values.data ?? DEFAULT_DATA;
  mkdirSync(values.dir, { recursive: true });

  const { records, runs } = await offlineRuns(readSettings(join(dataDir, 'summary.json')));
  const refs = joinRows(readFileSync(join(dataDir, 'thickness.csv'), 'utf-8'), records.thickness, runs);
  const rule = await appRule();
  const head = { rule: rule.name, physicsParamsHash: physicsParamsHash(), rows: refs.length };

  if (mode === 'days') {
    const sourceOf = new Map<string, string>();
    records.thickness.forEach((rec, i) => sourceOf.set(refs[i]!.runKey, rec.source));
    const csv = dayRows(refs, runs, sourceOf);
    writeFileSync(join(values.dir, 'days.csv'), csv);
    writeFileSync(join(values.dir, 'rows.json'), JSON.stringify({ ...head, rowRunKeys: refs.map((r) => r.runKey) }));
    console.error(`days: ${csv.split('\n').length - 2} day rows for ${new Set(refs.map((r) => r.runKey)).size} runs; rule: ${rule.name}`);
    return;
  }

  const verdicts: Record<string, Verdict[]> = { physics: answers(refs, runs, rule.verdictOn) };
  for (const spec of values.bands ?? []) {
    const at = spec.indexOf('=');
    if (at <= 0) throw new Error(`--bands must be <name>=<csv>, got ${spec}`);
    const name = spec.slice(0, at);
    if (name in verdicts) throw new Error(`--bands name ${name} given twice`);
    verdicts[name] = answers(refs, runs, rule.verdictOn, readBands(readFileSync(spec.slice(at + 1), 'utf-8')));
  }
  writeFileSync(join(values.dir, 'verdicts.json'), JSON.stringify({ ...head, verdicts }));
  console.error(`verdicts: ${refs.length} rows, ${Object.keys(verdicts).join(', ')}; rule: ${rule.name}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
