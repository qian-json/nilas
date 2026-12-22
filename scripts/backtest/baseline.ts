// Baseline: the unchanged ice model against measured ice from public sources.
//   npx vite-node scripts/backtest/baseline.ts -- [--offline] [--out <file.md>] [--json <file.json>] [--dry]
// Sources and weather are cached under scripts/backtest/cache/, so a second run is offline.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { THRESHOLDS_CM, growIce } from '../../src/core/ice';
import type { IceStory } from '../../src/core/types';
import { planRuns, runBacktest, weatherPlan } from './harness';
import { DNR_SEASONS_PER_ADDED_LAKE, loadSample, SYKE_SEASONS_PER_ADDED_LAKE } from './sample-records';
import { FIRST_SEASON, LAST_SEASON } from './sources';
import { seasonOf } from './sources/syke';
import { baselineMarkdown, type Diagnostics } from './baseline-report';
import type { GrowFn, ThicknessRecord } from './types';
import { DEFAULT_CACHE_DIR, openMeteoWeather, uncachedRequests } from './weather';

/**
 * Open-Meteo requests the whole plan may need if nothing is cached (one per lake-season, plus
 * one for a current season). Raised from 290 to 700 on 22 Dec 2026: the sample grew from 31 to
 * 102 lakes (every eligible SYKE thickness lake and MN DNR ice-in lake), 670 lake-seasons.
 * Raised to 850 the same day for the ECCC Ice Thickness Program stations (about 130 lake-seasons).
 */
export const MAX_WEATHER_REQUESTS = 850;
/**
 * Requests one run may send that are not on disk yet. The expansion of 22 Dec 2026 was allowed
 * at most 450 new requests; scripts/backtest/fetch-weather.ts sends them, and a later run
 * finds them on disk.
 */
export const MAX_NEW_WEATHER_REQUESTS = 450;

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      offline: { type: 'boolean' },
      out: { type: 'string' },
      json: { type: 'string' },
      dry: { type: 'boolean' },
      today: { type: 'string' },
    },
  });
  const today = values.today ?? new Date().toISOString().slice(0, 10);
  const sample = await loadSample({ offline: values.offline, log: (l) => console.error(l) });
  const { records, sykePick, sykeFirst, dnrEligible, dnrPick, dnrFirst } = sample;
  console.error(`sources: ${sample.sourcesFetched} fetched, ${sample.sourcesFromDisk} from disk`);
  for (const p of sample.parts) console.error(`${p.name}: ${p.thickness} thickness, ${p.iceOn} ice-on`);

  const runs = planRuns(records);
  const current = runs.filter((r) => Number(r.season.slice(0, 4)) > LAST_SEASON).length;
  const requests = runs.length + current;
  console.error(`${runs.length} lake-seasons, about ${requests} Open-Meteo requests if nothing is cached`);
  if (requests > MAX_WEATHER_REQUESTS) throw new Error(`plan needs ${requests} weather requests, over ${MAX_WEATHER_REQUESTS}`);
  const missing = await uncachedRequests(weatherPlan(records, today));
  console.error(`${missing.length} of them are not on disk yet`);
  if (!values.offline && missing.length > MAX_NEW_WEATHER_REQUESTS) {
    throw new Error(`${missing.length} new weather requests needed, over ${MAX_NEW_WEATHER_REQUESTS}; nothing sent`);
  }
  if (values.dry) return;

  // Keep each run's story so the worst misses can be explained.
  const stories = new Map<string, IceStory>();
  const frost = new Map<string, Map<string, number>>();
  const grow: GrowFn = (weather, lake, to) => {
    const story = growIce(weather, lake, to);
    const id = lake.id;
    if (weather.length) stories.set(`${id}#${seasonOf(weather[0].date)}`, story);
    frost.set(`${id}#${seasonOf(weather[0]?.date ?? to)}`, frostByDate(weather));
    return story;
  };

  const weather = openMeteoWeather({
    dir: DEFAULT_CACHE_DIR,
    offline: values.offline,
    // One season of daily data counts as several calls against Open-Meteo's free limits; 2 s apart stays well under them.
    gapMs: 2000,
    onFetch: (url) => console.error(`  weather: ${new URL(url).hostname}`),
  });
  const result = await runBacktest(records, {
    weather,
    grow,
    today,
    onRun: (done, total, label) => {
      if (done < total && done % 10 === 0) console.error(`[${done + 1}/${total}] ${label}`);
    },
  });
  const { hits, misses } = weather.stats();
  console.error(`weather: ${hits} from cache, ${misses} fetched`);

  const diag: Diagnostics = {
    story: (lakeId, date) => stories.get(`${lakeId}#${seasonOf(date)}`) ?? null,
    frost: (lakeId, date) => frost.get(`${lakeId}#${seasonOf(date)}`)?.get(date) ?? null,
    observedIceOn: (lakeId, date) =>
      records.iceOn.find((o) => o.kind !== 'lasting' && o.lake.id === lakeId && seasonOf(o.iceOn) === seasonOf(date))?.iceOn ?? null,
    thinnestHole: (rec: ThicknessRecord) => sample.thinnestHole(rec),
  };

  const md = baselineMarkdown(result, {
    today,
    walkCm: THRESHOLDS_CM.walk,
    weatherFetched: misses,
    weatherCached: hits,
    sampleRules: {
      syke:
        `${sykePick.rule} (${sykePick.eligible} lakes; site ids ${sykePick.siteIds.join(', ')}). ` +
        `The 8 lakes of the first baseline (site ids ${sykeFirst.siteIds.join(', ')}) keep every season; ` +
        `each other lake keeps ${SYKE_SEASONS_PER_ADDED_LAKE} of its seasons, picked by a seeded hash of lake and season (weather budget)`,
      dnr:
        `lakes with an ice-in date in at least 10 of the ${LAST_SEASON - FIRST_SEASON + 1} seasons (${dnrEligible.length} eligible) and an area in LakeFinder ` +
        `(${dnrPick.length} lakes). The 5 lakes of the first baseline (ids ${dnrFirst.join(', ')}) keep every season; ` +
        `each other lake keeps ${DNR_SEASONS_PER_ADDED_LAKE} of its seasons, picked by a seeded hash of lake and season (weather budget)`,
      liag: `one lake per region outside Finland and Minnesota, at least 3 seasons in the window, most seasons wins (regions: ${sample.liagRegions.join(', ')})`,
      'ECCC Ice Thickness Program': sample.itpRule,
    },
    diag,
  });
  if (values.out) {
    await mkdir(dirname(values.out), { recursive: true });
    await writeFile(values.out, md);
    console.error(`report written to ${values.out}`);
  } else process.stdout.write(md);

  const jsonOut = values.json ?? join(DEFAULT_CACHE_DIR, 'baseline-results.json');
  await writeFile(jsonOut, JSON.stringify({ today, result }, null, 1));
  console.error(`results written to ${jsonOut}`);
}

/** Running sum of daily mean temperature below 0 °C from the season start, °C·days, by date. */
function frostByDate(weather: { date: string; tMean: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  let sum = 0;
  for (const d of [...weather].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (d.tMean < 0) sum -= d.tMean;
    out.set(d.date, Math.round(sum));
  }
  return out;
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
