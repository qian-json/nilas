// Writes the live-check report from a result file.
//   npx vite-node scripts/live-check/write-report.ts -- RESULT.json [--out FILE] [--notes FILE] [--versions FILE]
// --out defaults to notes/live-check.md. --notes adds a hand-written section on
// the sources (regions with no rows and why). --versions adds a table with one
// row per model version: FILE is a JSON list of { "label": ..., "result": PATH },
// oldest first, every result run on the same observations and saved weather.
// PATH is relative to FILE's folder. --versions-text FILE puts a hand-written
// markdown section in the same place instead, for a run whose observations no
// version table covers yet. --section FILE (may be given more than once) adds a
// whole markdown section, such as the Yellowknife diagnosis, before the notes.
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderReport } from './report';
import type { ResultFile } from './run';
import { renderVersions, type VersionEntry } from './versions';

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

/** Reads a versions list: [{ label, result }], with result paths relative to the list's folder. */
export async function readVersions(path: string): Promise<VersionEntry[]> {
  const list = JSON.parse(await readFile(path, 'utf-8')) as { label: string; result: string }[];
  if (!Array.isArray(list) || list.length === 0) throw new Error(`${path}: expected a non-empty list of { label, result }`);
  return Promise.all(
    list.map(async (v) => ({
      label: v.label,
      result: JSON.parse(await readFile(resolve(dirname(path), v.result), 'utf-8')) as ResultFile,
    })),
  );
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      notes: { type: 'string' },
      versions: { type: 'string' },
      'versions-text': { type: 'string' },
      section: { type: 'string', multiple: true },
    },
  });
  if (positionals.length !== 1) throw new Error('usage: write-report.ts RESULT.json [--out FILE] [--notes FILE] [--versions FILE | --versions-text FILE] [--section FILE ...]');
  const path = positionals[0];
  const res = JSON.parse(await readFile(path, 'utf-8')) as ResultFile;
  const notes = values.notes ? await readFile(values.notes, 'utf-8') : undefined;
  if (values.versions && values['versions-text']) throw new Error('give --versions or --versions-text, not both');
  const versions = values.versions
    ? renderVersions(await readVersions(values.versions))
    : values['versions-text']
      ? [...(await readFile(values['versions-text'], 'utf-8')).trim().split('\n'), '']
      : undefined;
  const text = renderReport(res, {
    resultPath: relative(ROOT, path),
    modelNote: roughNote(ROOT, res.stamp.commit),
    notes,
    versions,
    sections: await Promise.all((values.section ?? []).map((f) => readFile(f, 'utf-8'))),
  });
  const out = values.out ?? join(ROOT, 'notes', 'live-check.md');
  await writeFile(out, `${text}\n`);
  console.log(`wrote ${relative(ROOT, out)}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
