import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { appendLook, lookLine, LOOKS_FILE, LOOKS_HEADER, nextLookNumber, worktreeCommit } from '../../scripts/backtest/looks';

const LOOK = {
  at: '2026-12-22T04:00:00.000Z',
  commit: 'abc1234',
  depth: 'area-only',
  overrides: 'none (the app model)',
  objective: 'feasible yes, loss 1.000',
  atOrBelow: 0.973,
  iceOnMaeDays: 11.84,
};

describe('held-out look counter', () => {
  test('a new file gets the header and look 1', () => {
    const { text, n } = appendLook(null, LOOK);
    expect(n).toBe(1);
    expect(text.startsWith(LOOKS_HEADER)).toBe(true);
    expect(text).toContain('- look 1, 2026-12-22T04:00:00.000Z, commit abc1234, depth area-only, overrides none (the app model): feasible yes, loss 1.000; low edge at or below 97.3%; ice-on mean abs 11.8 d');
  });

  test('later looks count up from the highest number; other lines are kept', () => {
    const first = appendLook(null, LOOK).text;
    const second = appendLook(`${first}note by hand\n`, LOOK);
    expect(second.n).toBe(2);
    expect(second.text).toContain('note by hand');
    expect(nextLookNumber(second.text)).toBe(3);
    expect(nextLookNumber('- look 7, x\n- look 3, y')).toBe(8);
    expect(nextLookNumber('')).toBe(1);
  });

  test('missing numbers print as a dash; the file sits in notes', () => {
    expect(lookLine({ ...LOOK, n: 4, atOrBelow: null, iceOnMaeDays: null })).toContain('low edge at or below -; ice-on mean abs -');
    expect(LOOKS_FILE.endsWith('notes/accuracy-heldout-looks.md')).toBe(true);
    expect(LOOKS_HEADER).not.toMatch(/\bsafe/i);
  });

  test('the look names the commit, with "-dirty" when tracked files have uncommitted changes', () => {
    const root = fileURLToPath(new URL('../..', import.meta.url));
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    let dirty = false;
    try {
      execFileSync('git', ['diff', '--quiet', 'HEAD'], { cwd: root });
    } catch {
      dirty = true;
    }
    const c = worktreeCommit();
    expect(c.replace(/-dirty$/, '').startsWith(head.slice(0, 7))).toBe(true);
    expect(c.endsWith('-dirty')).toBe(dirty);
  });
});
