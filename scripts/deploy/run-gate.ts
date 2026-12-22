// Runs the date and network gate (scripts/deploy/gate.ts) on this checkout.
//
//   npx vite-node scripts/deploy/run-gate.ts
//   npx vite-node scripts/deploy/run-gate.ts -- --dates 2026-12-26T21:00:00Z,2027-09-15T12:00:00Z
//   npx vite-node scripts/deploy/run-gate.ts -- --no-sandbox tests/deploy
//
// It runs the suite 5 times by default (today, 3 later days, no network) and
// prints one line per run. Exit 0 when every run passed and no test tried to
// reach an outside host.
import { resolve } from 'node:path';
import { parseGateArgs, runGate } from './gate';

let parsed;
try {
  parsed = parseGateArgs(process.argv.slice(2));
} catch (e) {
  console.error((e as Error).message);
  process.exit(2);
}
process.exit(runGate({ root: resolve('.'), ...parsed, log: (line) => console.log(line) }));
