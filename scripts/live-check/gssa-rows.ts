// Puts the Yellowknife rows with their measuring days (scripts/live-check/gssa.ts)
// into the hand-entered file, and marks the city page's undated rows unscored.
// The lakes are the ones the city rows already carry.
//   npx vite-node scripts/live-check/gssa-rows.ts -- [--retrieved YYYY-MM-DD]
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { LakeRef } from '../backtest/types';
import { CITY_URL, GSSA_TABLES, gssaRows, withGssaRows } from './gssa';
import type { HandFile } from './observations';

const FILE = fileURLToPath(new URL('./data/observed-2026-27.json', import.meta.url));

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { retrieved: { type: 'string', default: '2026-12-22' } },
  });
  const hand = JSON.parse(await readFile(FILE, 'utf-8')) as HandFile;
  const lakes = new Map<string, LakeRef>();
  for (const r of hand.observations) if (r.sourceUrl === CITY_URL && r.lake) lakes.set(r.lake.id, r.lake);
  const rows = gssaRows(GSSA_TABLES, lakes, values.retrieved!);
  const out = withGssaRows(hand, rows);
  await writeFile(FILE, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`${rows.length} GSSA rows (${rows.filter((r) => r.unscored).length} listed, not scored); ${lakes.size} lakes`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
