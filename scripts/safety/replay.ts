// Replays the safety review on the cached backtest sample: for every measured
// thickness reading, the answer Nilas would have given if that date were today.
//   npx vite-node scripts/safety/replay.ts -- [--fixtures <dir>] [--list] [--options]
// --options also prints the counts under each slush option (scripts/safety/options.ts),
// overall and by source (the lake id before the colon).
// Offline only: it reads the source and weather files that scripts/backtest/baseline.ts cached.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { verdictOnDay } from '../../src/core/safety';
import type { DayWeather, IceStory, Verdict } from '../../src/core/types';
import { planRuns } from '../backtest/harness';
import type { ThicknessRecord } from '../backtest/types';
import { records } from './sample';
import { SLUSH_OPTIONS, appLake, applySlushOption, tallyAnswers, type ReplayAnswer, type SlushOption } from './options';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from '../backtest/weather';

/** The four baseline readings where the first model said "maybe" over measured ice under 10 cm. */
export const BASELINE_MISSES = [
  { lakeId: 'syke:458', date: '2023-12-09' },
  { lakeId: 'syke:516', date: '2015-11-30' },
  { lakeId: 'syke:528', date: '2015-05-10' },
  { lakeId: 'syke:528', date: '2017-05-31' },
];

/** The rule the app started with: low end of total ice against the walking threshold. */
function firstRule(story: IceStory, date: string): Verdict {
  const d = story.days.find((x) => x.date === date);
  if (!d) return 'not-yet';
  if (d.ice.high <= 0) return 'open-water';
  return d.ice.low < THRESHOLDS_CM.walk ? 'not-yet' : 'maybe-drill';
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { fixtures: { type: 'string' }, list: { type: 'boolean' }, options: { type: 'boolean' } },
  });
  const weather = openMeteoWeather({ dir: DEFAULT_CACHE_DIR, offline: true });
  const runs = planRuns(await records());

  const count = { readings: 0, firstMaybe: 0, maybe: 0, firstMaybeUnder10: 0, maybeUnder10: 0, heldOver10: 0, heldUnder10: 0, openWater: 0, openWaterMeasuredIce: 0, openWaterMeasured10: 0, openWaterWithStayOff: 0 };
  const byReason = new Map<string, number>();
  const lines: string[] = [];
  const byOption = new Map<SlushOption, { source: string; a: ReplayAnswer }[]>(SLUSH_OPTIONS.map((o) => [o, []]));

  for (const run of runs) {
    if (!run.thickness.length) continue;
    const to = run.thickness.map((t) => t.date).reduce((a, b) => (a > b ? a : b));
    let w: DayWeather[];
    try {
      w = await weather.get(run.lake.center, run.season, to);
    } catch {
      continue;
    }
    // The app has no surveyed depth; on models that use one, the replay must not either.
    const story = growIce(w, appLake(run.lake), to);
    for (const rec of run.thickness as ThicknessRecord[]) {
      if (!story.days.some((d) => d.date === rec.date)) continue;
      count.readings++;
      const first = firstRule(story, rec.date);
      const s = verdictOnDay(story, rec.date, w);
      if (values.options) {
        const source = run.lake.id.split(':')[0] ?? run.lake.id;
        const slushHeldNow = s.heldBack?.reason === 'slush';
        for (const o of SLUSH_OPTIONS) {
          const v = o === 'hold' ? s : verdictOnDay(applySlushOption(story, o), rec.date, w);
          byOption.get(o)!.push({ source, a: { measuredCm: rec.iceCm, verdict: v.verdict, heldBack: v.heldBack?.reason ?? null, slushHeldNow } });
          if (values.list && v.verdict === 'maybe-drill' && rec.iceCm < THRESHOLDS_CM.walk) {
            const d = v.today!;
            lines.push(`maybe under 10 cm [${o}] ${run.lake.name} ${rec.date} measured ${rec.iceCm} cm, band ${d.ice.low}/${d.ice.mid}/${d.ice.high}`);
          }
        }
      }
      const under = rec.iceCm < THRESHOLDS_CM.walk;
      if (first === 'maybe-drill') count.firstMaybe++;
      if (first === 'maybe-drill' && under) count.firstMaybeUnder10++;
      if (s.verdict === 'maybe-drill') count.maybe++;
      if (s.verdict === 'maybe-drill' && under) count.maybeUnder10++;
      // Case 19: open-water answers beside measured ice, and whether each carries the stay-off caution.
      if (s.verdict === 'open-water') {
        count.openWater++;
        if (rec.iceCm > 0) count.openWaterMeasuredIce++;
        if (!under) count.openWaterMeasured10++;
        if (s.cautions?.[0] === 'ice-on-open-water') count.openWaterWithStayOff++;
        if (values.list && rec.iceCm > 0) lines.push(`open water ${run.lake.name} ${rec.date} measured ${rec.iceCm} cm`);
      }
      if (s.heldBack) {
        byReason.set(s.heldBack.reason, (byReason.get(s.heldBack.reason) ?? 0) + 1);
        if (under) count.heldUnder10++;
        else count.heldOver10++;
        if (values.list) lines.push(`held ${s.heldBack.reason} ${run.lake.name} ${rec.date} measured ${rec.iceCm} cm`);
      }
      const miss = BASELINE_MISSES.find((m) => m.lakeId === run.lake.id && m.date === rec.date);
      if (miss) {
        const d = story.days.find((x) => x.date === rec.date)!;
        lines.push(
          `baseline miss ${run.lake.name} ${rec.date}: measured ${rec.iceCm} cm, band ${d.ice.low}/${d.ice.mid}/${d.ice.high}, ` +
            `first rule ${first}, now ${s.verdict}${s.heldBack ? ` (${s.heldBack.reason})` : ''}`,
        );
        if (values.fixtures) {
          await mkdir(values.fixtures, { recursive: true });
          const file = join(values.fixtures, `${run.lake.id.replace(':', '-')}_${rec.date}.json`);
          const lake = { id: run.lake.id, name: run.lake.name, center: run.lake.center, depthClass: run.lake.depthClass, areaKm2: run.lake.areaKm2 };
          const rows = w.filter((x) => x.date <= rec.date);
          const source = `Measured ice: SYKE (Finnish Environment Institute), CC BY 4.0. Weather: Open-Meteo, https://open-meteo.com/ (CC BY 4.0), cached by scripts/backtest.`;
          await writeFile(file, JSON.stringify({ source, lake, date: rec.date, measuredCm: rec.iceCm, weather: rows }) + '\n');
        }
      }
    }
  }
  console.log(JSON.stringify({ ...count, heldBackBy: Object.fromEntries(byReason) }, null, 1));
  if (values.options) {
    const out: Record<string, unknown> = {};
    for (const [o, rows] of byOption) {
      const sources = [...new Set(rows.map((r) => r.source))].sort();
      out[o] = {
        all: tallyAnswers(rows.map((r) => r.a), THRESHOLDS_CM.walk),
        bySource: Object.fromEntries(
          sources.map((src) => {
            const t = tallyAnswers(rows.filter((r) => r.source === src).map((r) => r.a), THRESHOLDS_CM.walk);
            return [src, { readings: t.readings, maybe: t.maybe, maybeUnder10: t.maybeUnder10, held: t.held, held10Plus: t.held10Plus, heldBy: t.heldBy }];
          }),
        ),
      };
    }
    console.log(JSON.stringify({ options: out }, null, 1));
  }
  for (const l of lines) console.log(l);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
