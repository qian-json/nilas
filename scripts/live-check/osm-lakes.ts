// Finds the lake the app would show at each point of a list, with the app's
// own OpenStreetMap reader (Nominatim reverse, waterFromReverse), and prints
// its OSM id, name and area. Used to fill in the lakes of hand-entered rows,
// so a hand row is sized as the app sizes it.
//   npx vite-node scripts/live-check/osm-lakes.ts -- POINTS.json [--offline]
// POINTS.json: [{ "key": "...", "lat": 62.45, "lon": -114.39 } or { "key": "...", "q": "Niven Lake, Yellowknife" }, ...]
// Replies are kept in scripts/live-check/data/raw/osm/, one request per 1.1 s.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { downloader } from '../backtest/sources/http';
import { reverseUrl, type NominatimReverse } from '../../src/core/lake/nominatim';
import { nominatimSearchUrl, osmLakeFromReply, osmLakeFromSearch, type OsmLakeOut, type PointIn } from './agencies';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    allowPositionals: true,
    options: { offline: { type: 'boolean', default: false } },
  });
  if (!positionals[0]) throw new Error('usage: osm-lakes.ts POINTS.json [--offline]');
  const points = JSON.parse(await readFile(positionals[0], 'utf-8')) as PointIn[];
  const dl = downloader({ dir: `${DATA}raw/osm/`, gapMs: 1100, offline: values.offline });
  const out: OsmLakeOut[] = [];
  for (const pt of points) {
    if (pt.q) {
      out.push(osmLakeFromSearch(pt.key, pt.q, await dl.json<NominatimReverse[]>(nominatimSearchUrl(pt.q))));
      continue;
    }
    const p = { lat: Number(pt.lat), lon: Number(pt.lon) };
    const reply = await dl.json<NominatimReverse>(reverseUrl(p));
    out.push(osmLakeFromReply(pt.key, p, reply));
  }
  console.log(JSON.stringify(out, null, 2));
  console.error(`Nominatim: ${dl.fetched} from the network, ${dl.fromDisk} from disk`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
