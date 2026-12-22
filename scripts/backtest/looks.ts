// The held-out look counter. Every run of tune.ts --heldout appends one line to
// notes/accuracy-heldout-looks.md, so the notes can say how often the held-out lakes
// were looked at. Pure text functions here; tune.ts does the file write.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const LOOKS_FILE = fileURLToPath(new URL('../../notes/accuracy-heldout-looks.md', import.meta.url));

export const LOOKS_HEADER = [
  '# Held-out looks',
  '',
  'One line per run of `tune.ts --heldout`, written by the script. Held-out numbers are reported, never used to choose parameters or model structure.',
  '',
  'Looks before this counter existed (22 Dec 2026, 02:06 to 03:04): about 13, counted from the accuracy log as written. Every one scored the rough model (no tuned parameter existed); they checked the split, the sample expansion and the depth plumbing.',
  '',
].join('\n');

/**
 * The commit the scripts run from, with "-dirty" when the worktree has uncommitted changes
 * (git describe --always --dirty, run in this script's folder, not the shell's), so a look
 * can be replayed from the commit it names, or is marked as not replayable. "unknown" outside git.
 */
export function worktreeCommit(): string {
  try {
    return execFileSync('git', ['describe', '--always', '--dirty'], {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'unknown';
  }
}

/** Lines that are counted looks: "- look <n>, ...". */
const LOOK_LINE = /^- look (\d+),/;

/** The number the next look gets: one more than the highest so far, or 1. */
export function nextLookNumber(text: string): number {
  let max = 0;
  for (const line of text.split('\n')) {
    const m = LOOK_LINE.exec(line);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

export interface Look {
  n: number;
  /** ISO time of the run. */
  at: string;
  /** worktreeCommit(): the commit, "-dirty" when the tree had uncommitted changes, or "unknown". */
  commit: string;
  depth: string;
  overrides: string;
  /** formatObjective of the held-out score. */
  objective: string;
  /** Low edge at or below, all held-out readings, as a share. */
  atOrBelow: number | null;
  iceOnMaeDays: number | null;
}

export function lookLine(l: Look): string {
  const pct = l.atOrBelow === null ? '-' : `${(l.atOrBelow * 100).toFixed(1)}%`;
  const mae = l.iceOnMaeDays === null ? '-' : `${l.iceOnMaeDays.toFixed(1)} d`;
  return `- look ${l.n}, ${l.at}, commit ${l.commit}, depth ${l.depth}, overrides ${l.overrides}: ${l.objective}; low edge at or below ${pct}; ice-on mean abs ${mae}`;
}

/** The file's new text: the header if the file is new, then the old lines, then this look. */
export function appendLook(old: string | null, look: Omit<Look, 'n'>): { text: string; n: number } {
  const base = old && old.trim() ? old.replace(/\n*$/, '\n') : `${LOOKS_HEADER}\n`;
  const n = nextLookNumber(base);
  return { text: `${base}${lookLine({ ...look, n })}\n`, n };
}
