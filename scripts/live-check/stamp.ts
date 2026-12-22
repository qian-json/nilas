// Which model a result came from: the git commit and branch, whether the model
// code had uncommitted changes, and a hash of every file under src/core.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export interface Stamp {
  commit: string;
  branch: string;
  /** True if src/ had uncommitted changes when the run started. */
  dirty: boolean;
  /** sha1 of every file under src/core (path and content), so two runs can be compared even across merges. */
  coreHash: string;
}

const git = (root: string, args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf-8' }).trim();

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.isFile() ? [join(dir, e.name)] : []))
    .sort();
}

export function coreHash(root: string): string {
  const h = createHash('sha1');
  for (const f of files(join(root, 'src', 'core'))) {
    h.update(relative(root, f).split('\\').join('/'));
    h.update('\0');
    h.update(readFileSync(f));
    h.update('\0');
  }
  return h.digest('hex');
}

export function gitStamp(root: string): Stamp {
  return {
    commit: git(root, ['rev-parse', 'HEAD']),
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    dirty: git(root, ['status', '--porcelain', '--', 'src']) !== '',
    coreHash: coreHash(root),
  };
}
