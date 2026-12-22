// Prepares a LOCAL copy of the built site for the outage rehearsal (see outage.ts).
//
//   npx vite-node scripts/deploy/fault-inject.ts -- dist
//
// Never publish the folder afterwards: check-dist fails on it. Build again first.
import { resolve } from 'node:path';
import { injectFault } from './outage';

const args = process.argv.slice(2).filter((a) => a !== '--');
const dir = resolve(args[0] ?? 'dist');
try {
  const files = injectFault(dir);
  console.log(`Prepared ${dir} for the outage rehearsal: ${files.join(', ')}. Do not publish this folder; build again first.`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
