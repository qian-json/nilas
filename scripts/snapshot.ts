// Saves a copy of each demo lake for when the network fails: the outline from
// the same lookup the app uses, and the season's daily weather at the demo point,
// through today plus the forecast week. Writes src/data/<lake>.json.
//
//   npx vite-node scripts/snapshot.ts
//   npx vite-node scripts/snapshot.ts -- --only frame --today 2026-12-21
//
// Every request leaves at least 1.1 s after the one before it (Nominatim's usage
// policy asks for at most one request a second). A lake that fails keeps its old file.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DEMO_LAKES } from '../src/app/ui/demo';
import { FORECAST_DAYS, weatherPoint } from '../src/app/ui/flow';
import { addDays } from '../src/app/ui/format';
import { lakeAt } from '../src/core/lake';
import { APP_WEATHER, createWeather, seasonStart } from '../src/core/weather';
import { encodeSnapshot, MAX_RING_POINTS, SAVED_LAKES, snapshotSlug, SNAPSHOT_SLUGS } from '../src/data';

const GAP_MS = 1100;
// Brief rule 7: scripts identify as nilas-backtest, with no contact details.
const USER_AGENT = 'nilas-backtest';
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'data');

let last = 0;
let chain: Promise<void> = Promise.resolve();
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Wraps fetch so requests leave one at a time, GAP_MS apart, with a User-Agent. */
function installThrottle(): void {
  const real = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const turn = chain.then(async () => {
      const gap = last + GAP_MS - Date.now();
      if (gap > 0) await wait(gap);
      last = Date.now();
      console.error(`  GET ${new URL(url).host}`);
    });
    chain = turn.catch(() => {});
    return turn.then(() => {
      const headers = new Headers(init?.headers);
      headers.set('User-Agent', USER_AGENT);
      return real(input, { ...init, headers });
    });
  };
}

/** The SAVED_LAKES row (src/data/index.ts) for an outline; with no ring, the row as it stands. */
function savedLakeRow(slug: string, id: string | undefined, ring: [number, number][] | null): string {
  const b = ring
    ? [
        Math.min(...ring.map((q) => q[0])),
        Math.min(...ring.map((q) => q[1])),
        Math.max(...ring.map((q) => q[0])),
        Math.max(...ring.map((q) => q[1])),
      ]
    : (SAVED_LAKES[slug]?.bounds ?? []);
  return `'${slug}': { id: '${id}', bounds: [${b.join(', ')}] },`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { today: { type: 'string' }, only: { type: 'string' } },
    allowPositionals: true,
  });
  const now = new Date();
  const today = values.today ?? now.toISOString().slice(0, 10);
  const only = values.only?.toLowerCase();
  installThrottle();
  // The app's timeouts and retries, with more patience overall: nobody is waiting on a screen.
  const weather = createWeather({ storage: null, now: () => Date.parse(`${today}T12:00:00Z`), ...APP_WEATHER, deadlineMs: 60_000 });

  let failed = 0;
  for (const d of DEMO_LAKES) {
    if (only && !d.name.toLowerCase().includes(only)) continue;
    const slug = snapshotSlug(d.name);
    if (!SNAPSHOT_SLUGS.includes(slug)) throw new Error(`src/data/index.ts has no entry for ${slug}`);
    console.error(`${d.name}:`);
    try {
      // saved: false, or lakeAt would answer with the old saved outline.
      const lake = await lakeAt(d.at, undefined, { saved: false });
      if (!lake) throw new Error('the lookup found no lake at the demo point');
      if (lake.id !== d.lakeId) console.error(`  note: lake id ${lake.id}, demo.ts says ${d.lakeId}`);
      const wx = weatherPoint(d.at, lake);
      const from = seasonStart(wx, today);
      const days = await weather.fetchWeather(wx, from, addDays(today, FORECAST_DAYS));
      const file = encodeSnapshot({ name: d.name, savedOn: today, at: d.at, lake, weather: days }, now.toISOString());
      const path = join(OUT_DIR, `${slug}.json`);
      const text = `${JSON.stringify(file)}\n`;
      await writeFile(path, text);
      const back = JSON.parse(await readFile(path, 'utf8'));
      const row = savedLakeRow(slug, back.lake.id, back.lake.ring);
      if (row !== savedLakeRow(slug, SAVED_LAKES[slug]?.id, null)) {
        console.error(`  the outline changed: set this row in SAVED_LAKES in src/data/index.ts\n    ${row}`);
      }
      console.error(
        `  wrote ${path}: ${(text.length / 1024).toFixed(1)} KB, ${back.lake.ring.length} outline points ` +
          `(of ${lake.ring.length}, at most ${MAX_RING_POINTS}), ${days.length} days ${days[0].date} to ${days[days.length - 1].date}`,
      );
    } catch (e) {
      failed++;
      console.error(`  failed, old file kept: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (failed) process.exitCode = 1;
}

await main();
