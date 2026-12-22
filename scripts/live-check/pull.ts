// Pulls this winter's SYKE lake ice rows, merges the hand-entered file, and
// writes one dated observations file.
//   npx vite-node scripts/live-check/pull.ts -- [--date YYYY-MM-DD] [--offline]
// SYKE replies are kept in scripts/live-check/data/raw/syke-<date>/, so a
// rerun for the same date makes no requests and gives the same file.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { downloader } from '../backtest/sources/http';
import {
  PULL_FROM,
  fetchLiveSyke,
  handObservations,
  mergeObservations,
  sykeObservations,
  type HandFile,
} from './observations';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { date: { type: 'string' }, offline: { type: 'boolean', default: false } },
  });
  const retrieved = values.date ?? localToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(retrieved)) throw new Error('--date must be YYYY-MM-DD');

  const dl = downloader({
    dir: `${DATA}raw/syke-${retrieved}/`,
    gapMs: 1000,
    offline: values.offline,
    onFetch: (url) => console.log(`GET ${url}`),
  });
  const raw = await fetchLiveSyke(dl, PULL_FROM, retrieved);
  const syke = sykeObservations(raw, { retrieved });
  const hand = handObservations(JSON.parse(await readFile(`${DATA}observed-2026-27.json`, 'utf-8')) as HandFile, { retrieved });
  const file = mergeObservations(syke.observations, hand, { retrieved });

  const out = `${DATA}observations-${retrieved}.json`;
  await writeFile(out, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`SYKE requests: ${dl.fetched} from the network, ${dl.fromDisk} from disk`);
  console.log(`skipped SYKE rows: ${syke.skipped.length}`);
  for (const s of syke.skipped) console.log(`  ${s.row}: ${s.reason}`);
  console.log(JSON.stringify(file.counts, null, 2));
  console.log(`wrote ${out}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
