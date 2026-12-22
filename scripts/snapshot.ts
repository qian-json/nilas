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
import { encodeSnapshot, MAX_RING_POINTS, snapshotSlug, SNAPSHOT_SLUGS } from '../src/data';

const GAP_MS = 1100;
const USER_AGENT = 'Nilas-snapshot/0.1 (saves demo lake data for an offline demo)';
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
      const lake = await lakeAt(d.at);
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
