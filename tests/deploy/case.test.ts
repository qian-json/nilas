// The publish workflow runs on Linux, where "./Map.ts" and "./map.ts" are two
// different files. macOS treats them as one, so an import with the wrong
// letter case passes every local run and fails only on the runner. This test
// checks that every relative path in the source names its file with the exact
// letter case that is on disk.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');

/** Folders whose source files are read. Symbolic links are not followed. */
const SOURCE_DIRS = ['src', 'tests', 'scripts', 'dev'];
const ROOT_FILES = ['index.html', 'vite.config.ts'];
const SKIP = new Set(['node_modules', 'dist']);

const SPECIFIERS = [
  /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bimport\s*\(\s*['"`](\.{1,2}\/[^'"`]+)['"`]\s*\)/g,
  /\bimport\s+['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bvi\.(?:mock|doMock|importActual)\s*(?:<[^>]*>)?\(\s*['"](\.{1,2}\/[^'"]+)['"]/g,
  /\bnew\s+URL\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url/g,
  /\s(?:src|href)\s*=\s*["'](\.{1,2}\/[^"']+)["']/g,
];

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const stat = lstatSync(full);
      if (stat.isSymbolicLink() || SKIP.has(name)) continue;
      if (stat.isDirectory()) walk(full);
      else if (/\.(?:ts|tsx|mts|js|mjs|html)$/.test(name)) out.push(full);
    }
  };
  for (const dir of SOURCE_DIRS) {
    try {
      walk(join(root, dir));
    } catch {
      // A folder that does not exist in this checkout has nothing to check.
    }
  }
  for (const file of ROOT_FILES) {
    try {
      if (lstatSync(join(root, file)).isFile()) out.push(join(root, file));
    } catch {
      // Same as above.
    }
  }
  return out;
}

const listings = new Map<string, Set<string> | null>();
function names(dir: string): Set<string> | null {
  if (!listings.has(dir)) {
    try {
      listings.set(dir, new Set(readdirSync(dir)));
    } catch {
      listings.set(dir, null);
    }
  }
  return listings.get(dir) ?? null;
}

/** "exact" if every folder and file name matches the disk, "case" if only a case-blind match exists, else "none". */
function lookup(path: string): 'exact' | 'case' | 'none' {
  const parts = relative(root, path).split(sep);
  let dir = root;
  let exact = true;
  for (const part of parts) {
    const here = names(dir);
    if (!here) return 'none';
    if (here.has(part)) {
      dir = join(dir, part);
      continue;
    }
    const other = [...here].find((n) => n.toLowerCase() === part.toLowerCase());
    if (!other) return 'none';
    exact = false;
    dir = join(dir, other);
  }
  return exact ? 'exact' : 'case';
}

/** The files a relative specifier can mean, in the order TypeScript and Vite try them. */
function candidates(from: string, spec: string): string[] {
  const base = resolve(dirname(from), spec.split(/[?#]/)[0]);
  const list = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.json`, join(base, 'index.ts'), join(base, 'index.js')];
  if (/\.js$/.test(base)) list.push(base.replace(/\.js$/, '.ts'));
  return list;
}

/** Problems with the letter case of every relative path in `files`. */
function casingProblems(files: readonly string[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of SPECIFIERS) {
      for (const m of text.matchAll(pattern)) {
        const spec = m[1];
        const found = candidates(file, spec).map((c) => (c.startsWith(root + sep) ? lookup(c) : 'exact'));
        if (found.includes('exact')) continue;
        if (found.includes('case')) {
          problems.push(`${relative(root, file)}: "${spec}" differs in letter case from the file on disk, so it fails on Linux.`);
        }
      }
    }
  }
  return problems;
}

describe('letter case of relative paths', () => {
  const files = sourceFiles();

  test('finds the source files', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  test('every relative import and page path matches the file name on disk exactly', () => {
    expect(casingProblems(files)).toEqual([]);
  });

  test('reports a path whose letter case differs from the file', () => {
    // This file exists as tests/deploy/case.test.ts; ask for it in another case.
    const probe = join(root, 'tests', 'deploy', 'probe.ts');
    const found = candidates(probe, './CASE.test.ts').map(lookup);
    expect(found).toContain('case');
    expect(found).not.toContain('exact');
    expect(candidates(probe, './case.test.ts').map(lookup)).toContain('exact');
  });
});
