// Runs the app's whole lake lookup (lakeAt: Nominatim reverse, then Photon and
// a Nominatim lookup when the first answer is a bay, then Overpass) at a list
// of points, and prints the lake the app would grow ice for. Every reply is
// saved, so the lookup can be replayed with no network.
//   npx vite-node scripts/live-check/lookup.ts -- POINTS.json [--offline] [--dir DIR]
// POINTS.json: [{ "key": "yk:back-bay", "lat": 62.473458, "lon": -114.351736 }, ...]
// Replies go to scripts/live-check/data/raw/lookup/ by default, named by a hash of the URL.
// Requests are sent as nilas-backtest, with no contact details; the app's own
// gate keeps Nominatim requests 1.1 s apart.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { LOOKUP_DIR, lookupAll, recordingFetch } from './record';

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    allowPositionals: true,
    options: { offline: { type: 'boolean', default: false }, dir: { type: 'string' } },
  });
  if (!positionals[0]) throw new Error('usage: lookup.ts POINTS.json [--offline] [--dir DIR]');
  const points = JSON.parse(await readFile(positionals[0], 'utf-8')) as { key: string; lat: number; lon: number }[];
  const rec = recordingFetch(values.dir ?? LOOKUP_DIR, { offline: values.offline });
  const out = await lookupAll(points, rec);
  console.log(JSON.stringify(out, null, 2));
  console.error(`requests: ${rec.urls.length}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
