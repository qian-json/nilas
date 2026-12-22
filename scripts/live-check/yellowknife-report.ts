// Writes the Yellowknife section of the live-check report: each lake on the
// day the Great Slave Snowmobile Association measured it, snow and freeze-up
// beside the ECCC station, two diagnostic runs, and the app's lookup at the bays.
//   npx vite-node scripts/live-check/yellowknife-report.ts -- --result NEW.json --old OLD.json [--out FILE]
//       [--heading TEXT] [--model-note TEXT]
// NEW.json: a live-check result on observations that hold the association's rows.
// OLD.json: the result that scored the city page's rows on 7 Dec.
// Everything is read from saved files: weather replies (offline), the ECCC
// daily file, the Wayback listing and the saved lookup replies. No network.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { FORECAST_DAYS } from '../../src/app/ui/flow';
import { MODEL, growIce, type ModelParams } from '../../src/core/ice';
import type { DayWeather } from '../../src/core/types';
import type { LakeRef } from '../backtest/types';
import { appStory, type RowResult } from './check';
import { CITY_URL, GSSA_SOURCE, GSSA_TABLES, uniqueReadings } from './gssa';
import { addDays, type ObservationFile } from './observations';
import { LOOKUP_DIR, lookupAll, recordingFetch } from './record';
import { result } from './report';
import type { ResultFile } from './run';
import { liveWeather } from './weather';
import {
  earlierFreezeUp,
  openResult,
  parseEcccDaily,
  readingsText,
  renderYellowknife,
  thicknessResult,
  withStationSnow,
  type DayRowFacts,
  type YellowknifeFacts,
} from './yellowknife';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DATA = fileURLToPath(new URL('./data/', import.meta.url));
const ECCC_FILE = join(DATA, 'raw/eccc-2026-12-22/yellowknife-2204101-2026-daily.csv');
const ECCC_URL = 'https://climate.weather.gc.ca/climate_data/daily_data_e.html?StationID=51058';
const CDX_FILE = join(DATA, 'raw/wayback-2026-12-22/city-page-cdx.json');
const CDX_URL = 'https://web.archive.org/cdx/search/cdx?url=yellowknife.ca/ice-safety-information&from=2026&output=json';

const isYk = (id: string) => id.startsWith('yk:');
const lakeInput = (ref: LakeRef) => ({ center: ref.center, areaKm2: ref.areaKm2, depthClass: ref.depthClass });

/** The app's story for a past day with other inputs: the same cut of the weather as storyOnDay. */
function onDay(weather: DayWeather[], ref: LakeRef, date: string, params: ModelParams = MODEL) {
  const last = addDays(date, FORECAST_DAYS);
  const t = growIce(weather.filter((d) => d.date <= last), lakeInput(ref), date, params).today;
  if (!t || t.date !== date) throw new Error(`no day ${date} for ${ref.id}`);
  return t;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      result: { type: 'string' },
      old: { type: 'string' },
      out: { type: 'string' },
      heading: { type: 'string' },
      'model-note': { type: 'string' },
    },
  });
  if (!values.result || !values.old) throw new Error('usage: yellowknife-report.ts --result NEW.json --old OLD.json [--out FILE]');
  const res = JSON.parse(await readFile(values.result, 'utf-8')) as ResultFile;
  const old = JSON.parse(await readFile(values.old, 'utf-8')) as ResultFile;
  const obsFile = JSON.parse(await readFile(join(ROOT, res.run.observationsFile), 'utf-8')) as ObservationFile;
  const station = parseEcccDaily(await readFile(ECCC_FILE, 'utf-8'));
  const cdx = JSON.parse(await readFile(CDX_FILE, 'utf-8')) as string[][];

  const refs = new Map<string, LakeRef>();
  for (const o of obsFile.observations) if (isYk(o.lake.id)) refs.set(o.lake.id, o.lake);
  const nameOf = (id: string) => refs.get(id)?.name ?? id;
  const weather = liveWeather({ runDate: res.runDate, offline: true });
  const wx = new Map<string, DayWeather[]>();
  for (const [id, ref] of refs) wx.set(id, (await appStory(ref, res.runDate, weather)).weather);
  const rowOf = new Map(res.rows.map((r) => [r.id, r]));

  const city = old.rows
    .filter((r) => isYk(r.lakeId) && r.sourceUrl === CITY_URL && r.onDay)
    .map((r) => ({ lakeId: r.lakeId, name: nameOf(r.lakeId), measuredCm: r.measuredCm!, band: r.onDay!.band, result: result(r) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const readings = uniqueReadings(GSSA_TABLES);
  const sitesOf = (lakeId: string, date: string) =>
    readings
      .filter(({ reading: r }) => r.lakeId === lakeId && r.date === date)
      .map(({ reading: r }) => `${r.site}: ${r.inches} in at ${r.distance === 'middle' ? 'middle' : `${r.distance} m`}`)
      .join('; ');

  const gssaObs = obsFile.observations.filter((o) => isYk(o.lake.id) && o.sourceName.startsWith(GSSA_SOURCE));
  const earlier = earlierFreezeUp(MODEL);
  const rows: DayRowFacts[] = [];
  for (const o of gssaObs.filter((x) => x.kind === 'thickness' && x.date >= '2026-11-22')) {
    const w = wx.get(o.lake.id)!;
    const t = onDay(w, o.lake, o.date);
    const scoredRow: RowResult | undefined = rowOf.get(o.id);
    const scored = scoredRow?.status === 'scored';
    if (scored && JSON.stringify(scoredRow!.onDay!.band) !== JSON.stringify(t.ice))
      throw new Error(`${o.id}: band differs from the result file; was the result run on these observations and this model?`);
    const r = thicknessResult(o.date, o.iceCm!, t.ice);
    const st = station.get(o.date);
    rows.push({
      lakeId: o.lake.id,
      name: nameOf(o.lake.id),
      date: o.date,
      measuredCm: o.iceCm!,
      sites: sitesOf(o.lake.id, o.date),
      scored,
      band: t.ice,
      result: r.text,
      dangerous: r.dangerous,
      openMeteoSnowCm: w.find((d) => d.date === o.date)?.snowDepthCm ?? null,
      stationSnowCm: st?.snowOnGroundCm ?? null,
      modelSnowCm: t.snowOnTopCm,
      lowWithStationSnow: onDay(withStationSnow(w, station), o.lake, o.date).ice.low,
      lowWithEarlierFreezeUp: onDay(w, o.lake, o.date, earlier.params).ice.low,
    });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date));

  const opens = gssaObs
    .filter((o) => o.kind === 'open')
    .map((o) => {
      const t = onDay(wx.get(o.lake.id)!, o.lake, o.date);
      const r = openResult(o.date, t.ice);
      return { lakeId: o.lake.id, name: nameOf(o.lake.id), date: o.date, band: t.ice, result: r.text, dangerous: r.dangerous };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.date.localeCompare(b.date));

  const lakes = res.lakes
    .filter((l) => isYk(l.lakeId))
    .map((l) => ({
      lakeId: l.lakeId,
      name: nameOf(l.lakeId),
      depthClass: l.depthClass,
      areaKm2: l.areaKm2,
      freezeUp: l.freezeUp!,
      firstTest: readingsText(GSSA_TABLES[0], l.lakeId),
      band8Nov: onDay(wx.get(l.lakeId)!, refs.get(l.lakeId)!, '2026-11-08').ice,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const points = JSON.parse(await readFile(join(DATA, 'bay-points-2026-12-22.json'), 'utf-8')) as { key: string; lat: number; lon: number }[];
  const lookups = await lookupAll(points, recordingFetch(LOOKUP_DIR, { offline: true }));

  const stationRow = (await readFile(ECCC_FILE, 'utf-8')).split('\n')[1].split('","');
  const facts: YellowknifeFacts = {
    city,
    rows,
    opens,
    lakes,
    lookups,
    station: { name: stationRow[2], id: stationRow[3], url: ECCC_URL },
    citySnapshots: cdx.slice(1).map((c) => `${c[1].slice(0, 4)}-${c[1].slice(4, 6)}-${c[1].slice(6, 8)}`),
    snapshotQuery: CDX_URL,
    earlierHow: earlier.how,
    ...(values.heading ? { heading: values.heading } : {}),
    ...(values['model-note'] ? { modelNote: values['model-note'] } : {}),
  };
  const out = values.out ?? join(DATA, `yellowknife-${res.runDate}.md`);
  await writeFile(out, `${renderYellowknife(facts).join('\n').trim()}\n`);
  console.log(`wrote ${out}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.stack : e);
  process.exit(1);
});
