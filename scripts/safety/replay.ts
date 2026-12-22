// Replays the safety review on the cached backtest sample: for every measured
// thickness reading, the answer Nilas would have given if that date were today.
//   npx vite-node scripts/safety/replay.ts -- [--fixtures <dir>] [--list]
// Offline only: it reads the source and weather files that scripts/backtest/baseline.ts cached.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { growIce, THRESHOLDS_CM } from '../../src/core/ice';
import { verdictOnDay } from '../../src/core/safety';
import type { DayWeather, IceStory, Verdict } from '../../src/core/types';
import { planRuns } from '../backtest/harness';
import { downloader, fetchAllSources, FIRST_SEASON, LAST_SEASON } from '../backtest/sources';
import { fetchDnrLakeInfo } from '../backtest/sources/mndnr';
import {
  dnrSample,
  eligibleDnrLakes,
  ecccSample,
  liagSample,
  madisonSample,
  pickDnrLakes,
  pickSykeSites,
  sykeSample,
  type SampleWindow,
} from '../backtest/sources/sample';
import type { RecordSet, ThicknessRecord } from '../backtest/types';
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

async function records(): Promise<RecordSet> {
  const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };
  const dl = downloader({ offline: true });
  const raw = await fetchAllSources(dl);
  const sykePick = pickSykeSites(raw.syke, w);
  const dnrEligible = eligibleDnrLakes(raw.dnr, w);
  const dnrInfo = await fetchDnrLakeInfo(dl, dnrEligible.map((x) => x.id));
  const parts: RecordSet[] = [
    sykeSample(raw.syke, w, sykePick),
    ecccSample(raw.eccc, w),
    dnrSample(raw.dnr, pickDnrLakes(dnrEligible, dnrInfo), dnrInfo, w),
    madisonSample(raw.madison, w, ['2026-27']),
    liagSample(raw.liag.dates, raw.liag.lakes, w),
  ];
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (const p of parts) out.thickness.push(...p.thickness);
  return out;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { fixtures: { type: 'string' }, list: { type: 'boolean' } },
  });
  const weather = openMeteoWeather({ dir: DEFAULT_CACHE_DIR, offline: true });
  const runs = planRuns(await records());

  const count = { readings: 0, firstMaybe: 0, maybe: 0, firstMaybeUnder10: 0, maybeUnder10: 0, heldOver10: 0, heldUnder10: 0 };
  const byReason = new Map<string, number>();
  const lines: string[] = [];

  for (const run of runs) {
    if (!run.thickness.length) continue;
    const to = run.thickness.map((t) => t.date).reduce((a, b) => (a > b ? a : b));
    let w: DayWeather[];
    try {
      w = await weather.get(run.lake.center, run.season, to);
    } catch {
      continue;
    }
    const story = growIce(w, run.lake, to);
    for (const rec of run.thickness as ThicknessRecord[]) {
      if (!story.days.some((d) => d.date === rec.date)) continue;
      count.readings++;
      const first = firstRule(story, rec.date);
      const s = verdictOnDay(story, rec.date, w);
      const under = rec.iceCm < THRESHOLDS_CM.walk;
      if (first === 'maybe-drill') count.firstMaybe++;
      if (first === 'maybe-drill' && under) count.firstMaybeUnder10++;
      if (s.verdict === 'maybe-drill') count.maybe++;
      if (s.verdict === 'maybe-drill' && under) count.maybeUnder10++;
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
  for (const l of lines) console.log(l);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
