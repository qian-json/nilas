// Fails if the built site folder is not ready for GitHub Pages.
//
//   npx vite-node scripts/deploy/check-dist.ts          (checks dist)
//   npx vite-node scripts/deploy/check-dist.ts -- out   (checks another folder)
//
// The publish workflow runs this after the build and before the upload.
import { resolve } from 'node:path';
import { checkDist, listFiles } from './dist';

const arg = process.argv.slice(2).find((a) => a !== '--');
const dir = resolve(arg ?? 'dist');
const problems = checkDist(dir);

if (problems.length > 0) {
  console.error(`The site folder ${dir} is not ready to publish. ${problems.length} problem(s):`);
  for (const p of problems) console.error(`  ${p.file}: ${p.message}`);
  process.exit(1);
}
console.log(`The site folder ${dir} passed the check: ${listFiles(dir).length} files, every reference is relative and present.`);
