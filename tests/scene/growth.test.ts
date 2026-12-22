// The growth replay: night by night from freeze-up to today, and nothing else moves.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import type { IceStory } from '../../src/core/types';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import {
  growMs,
  growthSeconds,
  iceTotal,
  startDayIndex,
  growthAt,
  growthStartIndex,
  sampleDay,
} from '../../src/app/scene/layout';
import { sampleStory, TODAY } from '../../dev/scene.sample';

const index = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');

describe('the growth replay', () => {
  test('stays night by night: each night eases in, then holds', () => {
    const s = sampleStory();
    const from = growthStartIndex(s);
    const ms = growMs(TODAY - from);
    const shown: number[] = [];
    for (let t = 0; t <= ms + 17; t += 1000 / 60) shown.push(growthAt(t, from, TODAY, ms));
    // Every whole night from freeze-up to today is held on screen for at least one frame.
    for (let n = from + 1; n <= TODAY; n++) expect(shown.some((x) => Math.abs(x - n) < 1e-9)).toBe(true);
    // The day never goes backwards.
    for (let k = 1; k < shown.length; k++) expect(shown[k]).toBeGreaterThanOrEqual(shown[k - 1]);
  });
});

describe('index.ts wiring', () => {
  test('only the ice moves: the loop runs while it does, with no idle camera motion and no flashing line', () => {
    expect(index).toMatch(/if \(anim\) schedule\(\)/);
    expect(index).not.toMatch(/drift|pulse|setTimeout|setInterval/i);
  });
  test('under reduced motion a story draws its final day with no replay', () => {
    expect(index).toMatch(/if \(prefersStill\(\) \|\| ms === 0\) \{\s*anim = null;\s*shown = to;/);
  });
  test('the public API keeps setStory, setDay, resize, dispose, metrics and state', () => {
    for (const k of ['setStory', 'setDay', 'resize', 'dispose', 'metrics', 'state:']) expect(index).toContain(k);
  });
});

// The saved copies of the demo lakes (src/data), grown by the model as the app does.
function savedLake(file: string): IceStory {
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL(`../../src/data/${file}.json`, import.meta.url)), 'utf8')) as SnapshotFile;
  const s = decodeSnapshot(raw);
  return growIce(s.weather, s.lake, s.savedOn);
}

describe('the replay on the saved demo lakes', () => {
  test('Lake Bemidji, where only the high estimate has ice, still replays the nights since freeze-up', () => {
    const s = savedLake('lake-bemidji');
    const today = startDayIndex(s);
    // The middle estimate has no ice up to today; the high estimate does.
    expect(s.days.slice(0, today + 1).every((d) => iceTotal(sampleDay(d)) === 0)).toBe(true);
    expect(sampleDay(s.days[today]).high).toBeGreaterThan(10);
    const from = growthStartIndex(s);
    expect(from).toBeLessThan(today);
    expect(sampleDay(s.days[from]).high).toBe(0);
    expect(sampleDay(s.days[from + 1]).high).toBeGreaterThan(0);
    expect(growthSeconds(s)).toBeGreaterThan(1);
  });

  test('a story with no ice has no replay, so the picture is still', () => {
    const s = savedLake('lake-mendota');
    expect(growthSeconds(s)).toBe(0);
  });
});
