// Growth replay: the depth lines pulse when an edge of the estimate crosses them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import type { IceDay, IceStory } from '../../src/core/types';
import { decodeSnapshot, type SnapshotFile } from '../../src/data';
import {
  growMs,
  growthSeconds,
  iceTotal,
  startDayIndex,
  growthAt,
  growthStartIndex,
  lineCrossings,
  lineReached,
  newlyReached,
  nightAt,
  PULSE_GAIN,
  PULSE_MS,
  PULSE_RISE_MS,
  pulseAt,
  sampleAt,
  sampleDay,
} from '../../src/app/scene/layout';
import { sampleStory, TODAY } from '../../dev/scene.sample';

const LINES = [...new Set(Object.values(THRESHOLDS_CM))].sort((a, b) => a - b);
const index = readFileSync(fileURLToPath(new URL('../../src/app/scene/index.ts', import.meta.url)), 'utf8');

function day(i: number, low: number, mid: number, high: number, forecast = false): IceDay {
  return { date: `2025-12-${String(i + 1).padStart(2, '0')}`, frozen: mid > 0, ice: { low, mid, high }, whiteIceCm: 0, snowOnTopCm: 0, forecast };
}
const story = (days: IceDay[]): IceStory => ({ freezeUp: { early: null, likely: null, late: null }, days, today: null, verdict: 'not-yet' });

describe('lineCrossings', () => {
  test('the lines are 4, 5, 6 and 8 inches: 10, 13, 15 and 20 cm', () => {
    expect(LINES).toEqual([10, 13, 15, 20]);
  });

  // Read off the sample story's table (dev/scene.sample.ts) by hand:
  // night 16 high 10.1; 19 high 13.2; 21 high 15.2; 22 low 10.3; 26 high 20.4;
  // thaw 30 to 33: night 31 high 19.4 (above 20 again), night 33 low 9.4 (above 10 again);
  // night 35 low 10.4; 37 high 20.5; forecast 43 low 13.0; forecast 52 low 15.0.
  test('gives the right nights for the sample story', () => {
    expect(lineCrossings(sampleStory(), LINES)).toEqual([
      { cm: 10, edge: 'high', night: 16, forecast: false },
      { cm: 13, edge: 'high', night: 19, forecast: false },
      { cm: 15, edge: 'high', night: 21, forecast: false },
      { cm: 10, edge: 'low', night: 22, forecast: false },
      { cm: 20, edge: 'high', night: 26, forecast: false },
      { cm: 10, edge: 'low', night: 35, forecast: false },
      { cm: 20, edge: 'high', night: 37, forecast: false },
      { cm: 13, edge: 'low', night: 43, forecast: true },
      { cm: 15, edge: 'low', night: 52, forecast: true },
    ]);
  });

  test('one night that takes a line from unreached to the solid ice crosses it with both edges, high first', () => {
    const s = story([day(0, 0, 0, 0), day(1, 5, 6, 8), day(2, 11, 13, 16)]);
    expect(lineCrossings(s, LINES)).toEqual([
      { cm: 10, edge: 'high', night: 2, forecast: false },
      { cm: 10, edge: 'low', night: 2, forecast: false },
      { cm: 13, edge: 'high', night: 2, forecast: false },
      { cm: 15, edge: 'high', night: 2, forecast: false },
    ]);
  });

  test('a thaw that lifts an edge above a line lets it cross again; holding still crosses nothing', () => {
    const s = story([day(0, 9, 10, 11), day(1, 9, 10, 11), day(2, 8, 9, 9.5), day(3, 9, 10, 10.5)]);
    expect(lineCrossings(s, [10])).toEqual([
      { cm: 10, edge: 'high', night: 0, forecast: false },
      { cm: 10, edge: 'high', night: 3, forecast: false },
    ]);
  });

  test('open water crosses nothing', () => {
    expect(lineCrossings(story([day(0, 0, 0, 0), day(1, 0, 0, 0)]), LINES)).toEqual([]);
  });
});

describe('lineReached', () => {
  test('reads the edges the block draws', () => {
    // Low 0 and high 12: no solid ice, a range down to 12 cm.
    const thin = sampleDay(day(0, 0, 6, 12));
    expect(lineReached(thin, 10)).toBe('high');
    expect(lineReached(thin, 13)).toBeNull();
    // The solid ice reaches exactly 10 cm.
    const at = sampleDay(day(0, 10, 12, 14));
    expect(lineReached(at, 10)).toBe('low');
    expect(lineReached(at, 13)).toBe('high');
    expect(lineReached(at, 15)).toBeNull();
    expect(lineReached(sampleDay(undefined), 10)).toBeNull();
  });
});

describe('newlyReached', () => {
  const a = sampleDay(day(0, 8, 9, 10.5));
  const b = sampleDay(day(1, 10.2, 12, 13.4));
  test('forward: the lines an edge went past, with the deepest-reaching edge', () => {
    expect(newlyReached(a, b, LINES)).toEqual([
      { cm: 10, edge: 'low' },
      { cm: 13, edge: 'high' },
    ]);
  });
  test('backward (a scrub back in time): nothing', () => {
    expect(newlyReached(b, a, LINES)).toEqual([]);
  });
});

describe('pulseAt', () => {
  test('rises to 1, then fades to 0 at PULSE_MS', () => {
    expect(pulseAt(-1)).toBe(0);
    expect(pulseAt(0)).toBe(0);
    expect(pulseAt(PULSE_RISE_MS)).toBeCloseTo(1, 6);
    let prev = 1;
    for (let ms = PULSE_RISE_MS; ms < PULSE_MS; ms += 20) {
      const p = pulseAt(ms);
      expect(p).toBeLessThanOrEqual(prev + 1e-9);
      prev = p;
    }
    expect(pulseAt(PULSE_MS)).toBe(0);
    expect(pulseAt(PULSE_MS + 500)).toBe(0);
    expect(pulseAt(Number.NaN)).toBe(0);
  });
  test('the solid ice reaching a line pulses harder than the high edge', () => {
    expect(PULSE_GAIN.low).toBeGreaterThan(PULSE_GAIN.high);
    expect(PULSE_GAIN.high).toBeGreaterThan(0);
  });
  test('a pulse is short next to the replay but longer than a few frames', () => {
    expect(PULSE_MS).toBeLessThanOrEqual(1000);
    expect(PULSE_MS).toBeGreaterThanOrEqual(10 * (1000 / 60));
  });
});

// The scene's replay, frame by frame at 60 fps: the shown day from growthAt,
// the ice from sampleAt, a pulse wherever newlyReached finds one.
function replay(s: IceStory, to: number) {
  const from = Math.min(growthStartIndex(s), to);
  const ms = growMs(to - from);
  const pulses: { cm: number; edge: string; night: number; frame: number }[] = [];
  let prev = sampleAt(s, from);
  let prevT = from;
  const shown: number[] = [];
  for (let frame = 0, t = 0; ; frame++, t = (frame * 1000) / 60) {
    const x = growthAt(t, from, to, ms);
    shown.push(x);
    const cur = sampleAt(s, x);
    if (x > prevT) for (const c of newlyReached(prev, cur, LINES)) pulses.push({ ...c, night: nightAt(s, x), frame });
    prev = cur;
    prevT = x;
    if (t >= ms) break;
  }
  return { pulses, shown, from };
}


describe('the growth replay pulses at each crossing', () => {
  test('sample story, freeze-up to today: one pulse per crossing, on the crossing night', () => {
    const s = sampleStory();
    const { pulses } = replay(s, TODAY);
    const want = lineCrossings(s, LINES).filter((c) => c.night <= TODAY);
    // No night of the sample crosses one line with both edges, so each crossing is its own pulse.
    expect(pulses.map(({ cm, edge, night }) => ({ cm, edge, night }))).toEqual(want.map(({ cm, edge, night }) => ({ cm, edge, night })));
    expect(pulses.length).toBe(7);
  });

  test('the replay stays night by night: each night eases in, then holds', () => {
    const s = sampleStory();
    const { shown, from } = replay(s, TODAY);
    // Every whole night from freeze-up to today is held on screen for at least one frame.
    for (let n = from + 1; n <= TODAY; n++) expect(shown.some((x) => Math.abs(x - n) < 1e-9)).toBe(true);
    // The day never goes backwards.
    for (let k = 1; k < shown.length; k++) expect(shown[k]).toBeGreaterThanOrEqual(shown[k - 1]);
  });
});

describe('index.ts wiring', () => {
  test('a pulse counts as live from its first frame, where pulseAt is still 0', () => {
    expect(pulseAt(0)).toBe(0);
    expect(index).toMatch(/const pulseLive = [^\n]*now - l\.pulseStart < PULSE_MS/);
    expect(index).toMatch(/const pulsingAt = \(now: number\) => lines\.some\(\(l\) => pulseLive\(l, now\)\)/);
  });
  test('pulses start only when the day moves forward and motion is allowed', () => {
    expect(index).toMatch(/forward && lastSample && !still\(\)/);
    expect(index).toMatch(/newlyReached\(lastSample, s, thresholds\)/);
  });
  test('a new story clears the lines and pulses; the loop keeps running while a line pulses', () => {
    expect(index).toMatch(/lastSample = null;\s*lastDay = NaN;/);
    expect(index).toMatch(/if \(anim \|\| drifting \|\| pulsingAt\(now\)\) schedule\(\)/);
  });
  test('under reduced motion a story draws its final day with no replay', () => {
    expect(index).toMatch(/if \(still\(\) \|\| ms === 0\) \{\s*anim = null;\s*shown = to;/);
  });
  test('the public API keeps setStory, setDay, resize and dispose and adds lines and crossings', () => {
    for (const k of ['setStory', 'setDay', 'resize', 'dispose', 'metrics', 'lines: lineStates', 'crossings:']) expect(index).toContain(k);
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

  for (const lake of ['lake-bemidji', 'frame-lake']) {
    test(`${lake}: the replay to today pulses once per crossing, on the crossing night`, () => {
      const s = savedLake(lake);
      const today = startDayIndex(s);
      const want = lineCrossings(s, LINES).filter((c) => c.night <= today);
      expect(want.length).toBeGreaterThanOrEqual(3);
      const { pulses } = replay(s, today);
      const got = pulses.map(({ cm, edge, night }) => `${cm}${edge}@${night}`);
      const expected = want.map(({ cm, edge, night }) => `${cm}${edge}@${night}`);
      expect(got).toEqual(expected);
    });
  }

  test('a story with no ice has no replay, so the verdict does not wait on it', () => {
    const s = savedLake('lake-mendota');
    expect(lineCrossings(s, LINES)).toEqual([]);
    expect(growthSeconds(s)).toBe(0);
  });
});
