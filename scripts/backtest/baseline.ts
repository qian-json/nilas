// Baseline: the unchanged ice model against measured ice from public sources.
//   npx vite-node scripts/backtest/baseline.ts -- [--offline] [--out <file.md>] [--json <file.json>] [--dry]
// Sources and weather are cached under scripts/backtest/cache/, so a second run is offline.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { THRESHOLDS_CM, growIce } from '../../src/core/ice';
import type { IceStory } from '../../src/core/types';
import { planRuns, runBacktest } from './harness';
import { downloader, fetchAllSources, FIRST_SEASON, LAST_SEASON } from './sources';
import { fetchDnrLakeInfo } from './sources/mndnr';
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
} from './sources/sample';
import { seasonOf } from './sources/syke';
import { baselineMarkdown, type Diagnostics } from './baseline-report';
import type { GrowFn, RecordSet, ThicknessRecord } from './types';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from './weather';

/** Open-Meteo requests allowed in one run (one per lake-season, plus one for a current season). */
export const MAX_WEATHER_REQUESTS = 290;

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
  const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };

  const dl = downloader({ offline: values.offline, onFetch: (u) => console.error(`  source: ${new URL(u).hostname}`) });
  const raw = await fetchAllSources(dl);

  const sykePick = pickSykeSites(raw.syke, w);
  const syke = sykeSample(raw.syke, w, sykePick);
  const eccc = ecccSample(raw.eccc, w);
  const dnrEligible = eligibleDnrLakes(raw.dnr, w);
  const dnrInfo = await fetchDnrLakeInfo(dl, dnrEligible.map((x) => x.id));
  const dnrPick = pickDnrLakes(dnrEligible, dnrInfo);
  const dnr = dnrSample(raw.dnr, dnrPick, dnrInfo, w);
  // Lake Wingra's current winter (froze 16 Dec 2026) is added on purpose: notes/rough-run.md item 4.
  const madison = madisonSample(raw.madison, w, ['2026-27']);
  const liag = liagSample(raw.liag.dates, raw.liag.lakes, w);
  console.error(`sources: ${dl.fetched} fetched, ${dl.fromDisk} from disk`);

  const parts: [string, RecordSet][] = [
    ['SYKE', syke],
    ['ECCC Lake Ice Database', eccc],
    ['MN DNR', dnr],
    ['Wisconsin SCO', madison],
    ['NSIDC LIAG', liag],
  ];
  const records: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (const [name, r] of parts) {
    records.thickness.push(...r.thickness);
    records.iceOn.push(...r.iceOn);
    records.skipped.push(...r.skipped);
    console.error(`${name}: ${r.thickness.length} thickness, ${r.iceOn.length} ice-on`);
  }

  const runs = planRuns(records);
  const current = runs.filter((r) => Number(r.season.slice(0, 4)) > LAST_SEASON).length;
  const requests = runs.length + current;
  console.error(`${runs.length} lake-seasons, about ${requests} Open-Meteo requests if nothing is cached`);
  if (requests > MAX_WEATHER_REQUESTS) throw new Error(`plan needs ${requests} weather requests, over ${MAX_WEATHER_REQUESTS}`);
  if (values.dry) return;

  // Keep each run's story so the worst misses can be explained.
  const stories = new Map<string, IceStory>();
  const frost = new Map<string, Map<string, number>>();
  const grow: GrowFn = (weather, lake, to) => {
    const story = growIce(weather, lake, to);
    const id = (lake as { id?: string }).id ?? '';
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
      records.iceOn.find((o) => o.lake.id === lakeId && seasonOf(o.iceOn) === seasonOf(date))?.iceOn ?? null,
    thinnestHole: (rec: ThicknessRecord) => eccc.thinnest.get(rec) ?? null,
  };

  const md = baselineMarkdown(result, {
    today,
    walkCm: THRESHOLDS_CM.walk,
    weatherFetched: misses,
    weatherCached: hits,
    sampleRules: {
      syke: `${sykePick.rule} (${sykePick.eligible} lakes eligible; site ids ${sykePick.siteIds.join(', ')})`,
      dnr: `lakes with an ice-in date in at least 10 of the ${LAST_SEASON - FIRST_SEASON + 1} seasons (${dnrEligible.length} eligible); 3 under 10 km² and 2 of 10 km² or more, each set spread evenly by latitude (ids ${dnrPick.join(', ')})`,
      liag: `one lake per region outside Finland and Minnesota, at least 3 seasons in the window, most seasons wins (regions: ${liag.regions.join(', ')})`,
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
