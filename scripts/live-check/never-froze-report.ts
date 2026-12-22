// Writes the section on lakes Nilas never froze although an agency reported them frozen.
//   npx vite-node scripts/live-check/never-froze-report.ts -- --result RESULT.json [--offline] [--out FILE]
//       [--facts FILE] [--heading TEXT] [--model-note TEXT] [--other RESULT2.json --other-label TEXT]
// --other adds a paragraph and table on the same lakes from a second result (another model, same weather).
// RESULT.json: a live-check result. The lakes are its scored ice-on rows with no early date.
// Weather comes from the run's saved Open-Meteo replies (always offline). Station
// lists and daily means are downloaded once, 1 request per second as nilas-backtest,
// and kept in scripts/live-check/data/raw/stations-<run date>/; --offline reads only those.
// --facts writes the numbers as JSON (default notes/live-check/<run date>/never-froze-<commit>.json).
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { FORECAST_DAYS } from '../../src/app/ui/flow';
import { FREEZE_UP, growIce } from '../../src/core/ice';
import { roundCoord } from '../../src/core/weather/openmeteo';
import type { DayWeather } from '../../src/core/types';
import { downloader, type Downloader } from '../backtest/sources/http';
import type { LakeRef } from '../backtest/types';
import { appStory } from './check';
import { SMALLER, compareAir, coolingFacts, modelMean, renderNeverFroze, renderOtherModel, reportedText, withStationAir, type NeverFrozeFacts } from './never-froze';
import { WINDOW_FROM, addDays, type ObservationFile } from './observations';
import { openOnFrozen } from './report';
import type { ResultFile } from './run';
import type { IceOnScore } from './score';
import {
  FMI_STATIONS_URL,
  SMHI_TEMP_STATIONS_URL,
  distanceKm,
  fmiDailyUrl,
  nearest,
  parseCf6,
  parseFmiDaily,
  parseFmiStations,
  parseSmhiDaily,
  parseSmhiTempStations,
  smhiDailyUrl,
  type StationRef,
  type StationTemp,
} from './stations';
import { liveWeather } from './weather';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DATA = fileURLToPath(new URL('./data/', import.meta.url));

/** NWS CF6 pages for Madison: version 1 is the newest month (December 2026 on 22 Dec), version 2 the month before. */
const MADISON_CF6 = [2, 1].map(
  (v) => `https://forecast.weather.gov/product.php?site=MKX&product=CF6&issuedby=MSN&format=txt&version=${v}&glossary=0`,
);

/** A station is used if it has a daily mean on at least this share of the days from 1 Nov to the reported day. */
const MIN_COVER = 0.8;

interface Found {
  ref: StationRef;
  km: number;
  url: string;
  days: StationTemp[];
}

function cover(days: StationTemp[], from: string, to: string): number {
  const n = days.filter((d) => d.date >= from && d.date <= to).length;
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  return n / span;
}

async function findStation(dl: Downloader, ref: LakeRef, observed: string, runDate: string): Promise<Found | null> {
  if (ref.region === 'Wisconsin') {
    const months = await Promise.all(MADISON_CF6.map(async (u) => ({ url: u, ...parseCf6(await dl.text(u)) })));
    const days = months.flatMap((m) => m.days);
    const st: StationRef = {
      agency: 'NWS',
      id: 'MSN',
      name: `${months[0].station} (CF6)`,
      lat: months[0].lat,
      lon: months[0].lon,
      elevationM: null,
      listUrl: MADISON_CF6[0],
      meanKind: 'NWS CF6 daily average, the mean of the day maximum and minimum in whole °F',
    };
    return { ref: st, km: distanceKm(ref.center, st), url: MADISON_CF6[MADISON_CF6.length - 1], days };
  }
  let list: StationRef[];
  if (ref.region === 'Finland') list = parseFmiStations(await dl.text(FMI_STATIONS_URL));
  else if (ref.region === 'Sweden') list = parseSmhiTempStations(await dl.json(SMHI_TEMP_STATIONS_URL));
  else return null;
  for (const { station, km } of nearest(list, ref.center, 4)) {
    const url = station.agency === 'FMI' ? fmiDailyUrl(station.id, '2026-09-01', runDate) : smhiDailyUrl(station.id);
    let days: StationTemp[];
    try {
      days = station.agency === 'FMI' ? parseFmiDaily(await dl.text(url)) : parseSmhiDaily(await dl.text(url, { accept: 'text/csv' }));
    } catch (e) {
      console.log(`  ${station.agency} ${station.id} ${station.name}: ${e instanceof Error ? e.message : e}`);
      continue;
    }
    const c = cover(days, WINDOW_FROM, observed);
    console.log(`  ${station.agency} ${station.id} ${station.name}, ${km.toFixed(1)} km: ${(c * 100).toFixed(0)} % of days from ${WINDOW_FROM} to ${observed}`);
    if (c >= MIN_COVER) return { ref: station, km, url, days };
  }
  return null;
}

/** The Open-Meteo cell that answered the archive request for this point, from the saved reply. */
async function cellOf(dir: string, at: { lat: number; lon: number }): Promise<NeverFrozeFacts['cell']> {
  for (const f of await readdir(dir)) {
    if (!f.endsWith('.json')) continue;
    const j = JSON.parse(await readFile(join(dir, f), 'utf-8')) as { url: string; body: { latitude: number; longitude: number; elevation?: number } };
    if (!j.url.startsWith('https://archive-api.open-meteo.com/')) continue;
    const q = new URL(j.url).searchParams;
    if (Number(q.get('latitude')) !== roundCoord(at.lat) || Number(q.get('longitude')) !== roundCoord(at.lon)) continue;
    const cell = { lat: j.body.latitude, lon: j.body.longitude };
    return { ...cell, elevationM: j.body.elevation ?? null, km: distanceKm(at, cell) };
  }
  return null;
}

const lakeInput = (ref: LakeRef, depthClass = ref.depthClass) => ({ center: ref.center, areaKm2: ref.areaKm2, depthClass });
const temps = (w: DayWeather[]) => w.map((d) => ({ date: d.date, tMean: modelMean(d) }));

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      result: { type: 'string' },
      offline: { type: 'boolean', default: false },
      out: { type: 'string' },
      facts: { type: 'string' },
      heading: { type: 'string' },
      'model-note': { type: 'string' },
      other: { type: 'string' },
      'other-label': { type: 'string' },
    },
  });
  if (!values.result) throw new Error('usage: never-froze-report.ts --result RESULT.json [--offline] [--out FILE] [--facts FILE]');
  const res = JSON.parse(await readFile(values.result, 'utf-8')) as ResultFile;
  const obsFile = JSON.parse(await readFile(join(ROOT, res.run.observationsFile), 'utf-8')) as ObservationFile;
  const refs = new Map(obsFile.observations.map((o) => [o.lake.id, o.lake]));
  const runDate = res.runDate;
  const until = addDays(runDate, FORECAST_DAYS);
  const weather = liveWeather({ runDate, offline: true });
  const dl = downloader({
    dir: join(DATA, 'raw', `stations-${runDate}`),
    gapMs: 1000,
    offline: values.offline,
    onFetch: (u) => console.log(`GET ${u}`),
  });

  const never = res.rows.filter((r) => r.status === 'scored' && r.score?.check === 'ice-on' && (r.score as IceOnScore).early === null);
  const lakes: NeverFrozeFacts[] = [];
  for (const r of never) {
    const ref = refs.get(r.lakeId)!;
    console.log(`${ref.name} (${r.lakeId})`);
    const w = (await appStory(ref, runDate, weather)).weather;
    const story = growIce(w, lakeInput(ref), runDate);
    if (story.freezeUp.early !== null) throw new Error(`${r.lakeId}: the model froze this lake on ${story.freezeUp.early}; was the result run on this model?`);
    const fp = FREEZE_UP[ref.depthClass];
    const found = await findStation(dl, ref, r.date, runDate);
    const smaller = SMALLER[ref.depthClass];
    let station: NeverFrozeFacts['station'] = null;
    if (found) {
      const air = compareAir(w, found.days, WINDOW_FROM, r.date);
      const sw = withStationAir(w, found.days);
      if (air)
        station = {
          ref: found.ref,
          km: found.km,
          url: found.url,
          air,
          cooling: coolingFacts(temps(sw), fp, r.date, WINDOW_FROM, until),
          freezeUp: growIce(sw, lakeInput(ref), runDate).freezeUp,
        };
    }
    lakes.push({
      lakeId: r.lakeId,
      name: ref.name ?? r.lakeId,
      region: ref.region ?? 'unknown',
      areaKm2: ref.areaKm2,
      depthClass: ref.depthClass,
      observed: r.date,
      observedText: reportedText(r.event, r.sourceName),
      sourceUrl: r.sourceUrl,
      freezeUp: story.freezeUp,
      cell: await cellOf(weather.dir, ref.center),
      cooling: coolingFacts(temps(w), fp, r.date, WINDOW_FROM, until),
      station,
      smaller: smaller
        ? { depthClass: smaller, thresholds: { ...FREEZE_UP[smaller].coolingDegreeDays }, freezeUp: growIce(w, lakeInput(ref, smaller), runDate).freezeUp }
        : null,
    });
  }
  lakes.sort((a, b) => a.region.localeCompare(b.region) || a.name.localeCompare(b.name, 'fi'));

  const text = renderNeverFroze({
    runDate,
    until,
    from: WINDOW_FROM,
    modelNote:
      values['model-note'] ??
      `Model: commit ${res.stamp.commit.slice(0, 7)}, src/core hash ${res.stamp.coreHash.slice(0, 12)}, on the Open-Meteo replies saved on ${runDate}. Every run below is the app's own growIce on the same saved weather.`,
    lakes,
    openOnFrozen: openOnFrozen(res),
    ...(values.heading ? { heading: values.heading } : {}),
  });
  let other = '';
  if (values.other) {
    if (!values['other-label']) throw new Error('--other needs --other-label');
    const o = JSON.parse(await readFile(values.other, 'utf-8')) as ResultFile;
    if (o.runDate !== runDate || o.run.observationsFile !== res.run.observationsFile) throw new Error('--other must be run on the same date and observations');
    other = `\n${renderOtherModel(o, lakes.map((l) => l.lakeId), values['other-label'], openOnFrozen(o))}`;
  }
  const out = values.out ?? join(DATA, `never-froze-${runDate}.md`);
  await writeFile(out, text + other);
  const factsOut = values.facts ?? join(ROOT, 'notes', 'live-check', runDate, `never-froze-${res.stamp.commit.slice(0, 7)}.json`);
  await mkdir(dirname(factsOut), { recursive: true });
  await writeFile(factsOut, `${JSON.stringify({ result: values.result, runDate, until, lakes }, null, 2)}\n`);
  console.log(`station requests: ${dl.fetched} from the network, ${dl.fromDisk} from disk`);
  console.log(`wrote ${out} and ${factsOut}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.stack : e);
  process.exit(1);
});
