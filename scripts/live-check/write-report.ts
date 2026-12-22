// Writes the live-check report from a result file.
//   npx vite-node scripts/live-check/write-report.ts -- RESULT.json [--out FILE] [--notes FILE]
// --out defaults to notes/live-check.md. --notes adds a hand-written section on
// the sources (regions with no rows and why).
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderReport } from './report';
import type { ResultFile } from './run';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** One sentence on how src/core at `commit` compares with the tag rough-v0, or undefined if git cannot tell. */
export function roughNote(root: string, commit: string): string | undefined {
  try {
    execFileSync('git', ['diff', '--quiet', 'rough-v0', commit, '--', 'src/core'], { cwd: root });
    return 'src/core at this commit is the same as the tag rough-v0: this is the rough first model, untuned.';
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 1) return 'src/core at this commit differs from the tag rough-v0 (the rough first model).';
    return undefined;
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    allowPositionals: true,
    options: { out: { type: 'string' }, notes: { type: 'string' } },
  });
  if (positionals.length !== 1) throw new Error('usage: report.ts RESULT.json [--out FILE] [--notes FILE]');
  const path = positionals[0];
  const res = JSON.parse(await readFile(path, 'utf-8')) as ResultFile;
  const notes = values.notes ? await readFile(values.notes, 'utf-8') : undefined;
  const text = renderReport(res, {
    resultPath: relative(ROOT, path),
    modelNote: roughNote(ROOT, res.stamp.commit),
    notes,
  });
  const out = values.out ?? join(ROOT, 'notes', 'live-check.md');
  await writeFile(out, `${text}\n`);
  console.log(`wrote ${relative(ROOT, out)}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
