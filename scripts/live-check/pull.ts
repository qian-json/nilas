// Pulls this winter's lake ice rows from SYKE (Finland), SMHI (Sweden) and the
// NWS Alaska-Pacific River Forecast Center, merges the hand-entered file, and
// writes one dated observations file.
//   npx vite-node scripts/live-check/pull.ts -- [--date YYYY-MM-DD] [--offline]
// Replies are kept in scripts/live-check/data/raw/<source>-<date>/, so a
// rerun for the same date makes no requests and gives the same file.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { downloader } from '../backtest/sources/http';
import { SYKE_HYDRO } from '../backtest/sources/syke';
import {
  APRFC_NAME,
  SMHI_LICENCE,
  SMHI_NAME,
  aprfcObservations,
  aprfcYearUrl,
  parseAprfc,
  parseSmhiStations,
  smhiFreezeCsvUrl,
  smhiObservations,
  smhiStationListUrl,
  smhiStationsSince,
} from './agencies';
import {
  PULL_FROM,
  SYKE_LICENCE,
  SYKE_NAME,
  WINDOW_FROM,
  fetchLiveSyke,
  handObservations,
  mergeObservations,
  sykeObservations,
  type HandFile,
} from './observations';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: { date: { type: 'string' }, offline: { type: 'boolean', default: false } },
  });
  const retrieved = values.date ?? localToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(retrieved)) throw new Error('--date must be YYYY-MM-DD');

  const dl = downloader({
    dir: `${DATA}raw/syke-${retrieved}/`,
    gapMs: 1000,
    offline: values.offline,
    onFetch: (url) => console.log(`GET ${url}`),
  });
  const raw = await fetchLiveSyke(dl, PULL_FROM, retrieved);
  const syke = sykeObservations(raw, { retrieved });

  const net = (source: string) =>
    downloader({ dir: `${DATA}raw/${source}-${retrieved}/`, gapMs: 1000, offline: values.offline, onFetch: (url) => console.log(`GET ${url}`) });
  const smhiDl = net('smhi');
  const stations = smhiStationsSince(parseSmhiStations(await smhiDl.json(smhiStationListUrl())), WINDOW_FROM);
  const csvs = new Map<number, string>();
  for (const st of stations) csvs.set(st.id, await smhiDl.text(smhiFreezeCsvUrl(st.id), { accept: 'text/csv' }));
  const smhi = smhiObservations(stations, csvs, { retrieved, windowFrom: WINDOW_FROM });

  const aprfcDl = net('aprfc');
  const aprfc = { observations: [] as typeof smhi.observations, skipped: [] as typeof smhi.skipped };
  for (let y = Number(WINDOW_FROM.slice(0, 4)); y <= Number(retrieved.slice(0, 4)); y++) {
    const got = aprfcObservations(parseAprfc(await aprfcDl.json(aprfcYearUrl(y))), {
      retrieved,
      windowFrom: WINDOW_FROM,
      from: PULL_FROM,
      sourceUrl: aprfcYearUrl(y),
    });
    aprfc.observations.push(...got.observations);
    aprfc.skipped.push(...got.skipped);
  }

  const hand = handObservations(JSON.parse(await readFile(`${DATA}observed-2026-27.json`, 'utf-8')) as HandFile, { retrieved });
  const fetched = [...syke.observations, ...smhi.observations, ...aprfc.observations];
  const file = mergeObservations(fetched, hand, {
    retrieved,
    sources: [
      { name: SYKE_NAME, url: `${SYKE_HYDRO}/`, licence: SYKE_LICENCE },
      { name: SMHI_NAME, url: smhiStationListUrl(), licence: SMHI_LICENCE },
      { name: APRFC_NAME, url: 'https://www.weather.gov/aprfc/IceThickness', licence: 'US government work; no licence stated' },
      ...[...new Set(hand.map((o) => o.sourceName))].map((name) => ({
        name,
        url: hand.find((o) => o.sourceName === name)!.sourceUrl,
        licence: 'public web page; no licence stated',
      })),
    ],
  });

  const out = `${DATA}observations-${retrieved}.json`;
  await writeFile(out, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`SYKE requests: ${dl.fetched} from the network, ${dl.fromDisk} from disk`);
  console.log(`SMHI requests: ${smhiDl.fetched} from the network, ${smhiDl.fromDisk} from disk; ${stations.length} stations`);
  console.log(`APRFC requests: ${aprfcDl.fetched} from the network, ${aprfcDl.fromDisk} from disk`);
  for (const [name, b] of [['SYKE', syke], ['SMHI', smhi], ['APRFC', aprfc]] as const) {
    console.log(`skipped ${name} rows: ${b.skipped.length}`);
    for (const s of b.skipped) console.log(`  ${s.row}: ${s.reason}`);
  }
  console.log(JSON.stringify(file.counts, null, 2));
  console.log(`wrote ${out}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
