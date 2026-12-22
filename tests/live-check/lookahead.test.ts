// Guard for the live check's past-day scores. A score for day D is fair only if
// the band and the answer for D use no weather after D, apart from the forecast
// nights the app itself would have had. This grows each observed lake's story
// through D, through D + 7 (what the runner uses) and through D + 20, on the
// saved 22 December replies, and checks that day D comes out the same every time.
// It also replaces the days after D with extreme weather (thaw and rain, a sharp
// cold drop, heavy snow, a long melt) that would change the answer if it leaked into D.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { growIce } from '../../src/core/ice';
import type { DayWeather, IceStory, Lake } from '../../src/core/types';
import type { LakeRef } from '../../scripts/backtest/types';
import { appStory, planRows, storyOnDay } from '../../scripts/live-check/check';
import { addDays, type ObservationFile } from '../../scripts/live-check/observations';
import { liveWeather } from '../../scripts/live-check/weather';

const RUN = '2026-12-22';
const AFTER = 20;
const DATA = new URL('../../scripts/live-check/data/', import.meta.url);
const FILE = JSON.parse(readFileSync(new URL(`observations-${RUN}.json`, DATA), 'utf-8')) as ObservationFile;

const asLake = (ref: LakeRef): Lake => ({
  id: ref.id,
  name: ref.name,
  center: ref.center,
  ring: [],
  areaKm2: ref.areaKm2,
  depthClass: ref.depthClass,
});

/** The lakes the runner grows: at least one row that is not unscored. */
function lakesRun(): LakeRef[] {
  const plan = planRows(FILE, RUN);
  const out = new Map<string, LakeRef>();
  for (const o of FILE.observations) if (plan.get(o.id)!.status !== 'unscored') out.set(o.lake.id, o.lake);
  return [...out.values()];
}

/** Everything the live check reads for day D: the whole row, the answer, the reason it was held back, the cautions. */
function dayView(s: IceStory) {
  return {
    today: s.today,
    verdict: s.verdict,
    heldBack: s.heldBack ?? null,
    cautions: s.cautions ?? [],
  };
}

/** Freeze-up dates on or before D: once a track froze by D, later weather cannot move that date. */
function freezeUpBy(s: IceStory, date: string) {
  const f = s.freezeUp;
  const by = (x: string | null) => (x !== null && x <= date ? x : null);
  return { early: by(f.early), likely: by(f.likely), late: by(f.late) };
}

type Pattern = () => Omit<DayWeather, 'date' | 'source'>;

/** Weather after D that would lower or change the answer if any of it reached day D. */
const PATTERNS: Record<string, Pattern> = {
  'thaw and rain': () => ({ tMean: 6, tMin: 2, tMax: 10, snowfallCm: 0, snowDepthCm: 0, rainMm: 12 }),
  'sharp cold drop': () => ({ tMean: -32, tMin: -38, tMax: -26, snowfallCm: 0, snowDepthCm: null, rainMm: 0 }),
  'heavy snow': () => ({ tMean: -4, tMin: -7, tMax: -1, snowfallCm: 30, snowDepthCm: null, rainMm: 0 }),
  'long melt': () => ({ tMean: 15, tMin: 9, tMax: 21, snowfallCm: 0, snowDepthCm: 0, rainMm: 0 }),
};

function withPattern(days: DayWeather[], date: string, p: Pattern): DayWeather[] {
  const kept = days.filter((d) => d.date <= date);
  const extra: DayWeather[] = [];
  for (let k = 1; k <= AFTER; k++) extra.push({ date: addDays(date, k), source: 'forecast', ...p() });
  return [...kept, ...extra];
}

const upTo = (days: DayWeather[], date: string) => days.filter((d) => d.date <= date);

describe('day D does not depend on weather after D (saved 22 December replies, merged model)', () => {
  const lakes = lakesRun();
  const weatherOf = new Map<string, DayWeather[]>();

  beforeAll(async () => {
    const src = liveWeather({ runDate: RUN, offline: true });
    for (const ref of lakes) {
      const { weather } = await appStory(ref, RUN, src);
      weatherOf.set(ref.id, weather);
    }
  });

  test('the saved replies cover every lake the runner grows', () => {
    expect(lakes.length).toBeGreaterThanOrEqual(40);
    for (const ref of lakes) expect(weatherOf.get(ref.id)?.length).toBeGreaterThan(100);
  });

  test('band, row, answer, held-back reason and cautions for D are the same through D, D + 7 and D + 20', () => {
    let checked = 0;
    let heldBack = 0;
    let cautions = 0;
    let withIce = 0;
    for (const ref of lakes) {
      const days = weatherOf.get(ref.id)!;
      const lake = asLake(ref);
      for (const w of days) {
        const d = w.date;
        if (d > RUN) break;
        const only = growIce(upTo(days, d), lake, d);
        const runner = storyOnDay(days, ref, d);
        const later = growIce(upTo(days, addDays(d, AFTER)), lake, d);
        const at = `${ref.id} ${d}`;
        expect(only.today?.date, at).toBe(d);
        expect(dayView(runner), `${at} through D + 7`).toEqual(dayView(only));
        expect(dayView(later), `${at} through D + ${AFTER}`).toEqual(dayView(only));
        expect(freezeUpBy(later, d), `${at} freeze-up`).toEqual(freezeUpBy(only, d));
        expect(only.freezeUp, `${at} freeze-up through D`).toEqual(freezeUpBy(only, d));
        checked++;
        if (only.heldBack) heldBack++;
        if (only.cautions?.length) cautions++;
        if ((only.today?.ice.high ?? 0) > 0) withIce++;
      }
    }
    // The check is not empty: it covered held-back answers, cautions and days with ice.
    expect(checked).toBeGreaterThan(4000);
    expect(heldBack).toBeGreaterThan(0);
    expect(cautions).toBeGreaterThan(0);
    expect(withIce).toBeGreaterThan(500);
  }, 60_000); // ring: [] runs every lake once per size class (safety reviewForLake), about 3 times the work.

  for (const [name, pattern] of Object.entries(PATTERNS)) {
    test(`${AFTER} days of ${name} after D leave day D unchanged`, () => {
      let checked = 0;
      let bites = 0;
      for (const ref of lakes) {
        const days = weatherOf.get(ref.id)!;
        const lake = asLake(ref);
        for (const w of days) {
          const d = w.date;
          if (d < FILE.window.from) continue;
          if (d > RUN) break;
          const only = growIce(upTo(days, d), lake, d);
          const odd = withPattern(days, d, pattern);
          const after = growIce(odd, lake, d);
          const at = `${ref.id} ${d} ${name}`;
          expect(dayView(after), at).toEqual(dayView(only));
          expect(freezeUpBy(after, d), `${at} freeze-up`).toEqual(freezeUpBy(only, d));
          checked++;
          // The pattern would have changed the answer or the band had the day after D been today.
          const next = addDays(d, 1);
          const nextOdd = growIce(odd, lake, next);
          const nextReal = growIce(upTo(days, next), lake, next);
          if (JSON.stringify(dayView(nextOdd)) !== JSON.stringify(dayView(nextReal))) bites++;
        }
      }
      expect(checked).toBeGreaterThan(2000);
      expect(bites, `${name} changes the next day somewhere, so a leak into D would show`).toBeGreaterThan(0);
    }, 60_000);
  }
});
