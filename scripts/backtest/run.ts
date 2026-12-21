// Backtest the ice model against measured thickness and ice-on dates.
//   npx vite-node scripts/backtest/run.ts -- scripts/backtest/example.config.json --out /path/to/report.md
// Weather replies are cached in scripts/backtest/cache/, so a second run is offline.
import { writeFile } from 'node:fs/promises';
import { USAGE, UsageError, adaptersFor, planFromArgs } from './cli';
import { runBacktest } from './harness';
import { toMarkdown } from './report';
import type { RecordSet } from './types';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from './weather';

async function main(): Promise<void> {
  const plan = await planFromArgs(process.argv.slice(2));
  const adapters = adaptersFor(plan.config);

  const records: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (const a of adapters) {
    const r = await a.load();
    records.thickness.push(...r.thickness);
    records.iceOn.push(...r.iceOn);
    records.skipped.push(...r.skipped);
    console.error(`${a.name}: ${r.thickness.length} thickness, ${r.iceOn.length} ice-on, ${r.skipped.length} skipped`);
  }

  const weather = openMeteoWeather({
    dir: plan.cacheDir ?? DEFAULT_CACHE_DIR,
    offline: plan.offline,
    onFetch: (url) => console.error(`  fetching ${new URL(url).hostname}`),
  });
  const result = await runBacktest(records, {
    weather,
    today: plan.today ?? undefined,
    onRun: (done, total, label) => {
      if (done < total) console.error(`[${done + 1}/${total}] ${label}`);
    },
  });
  const { hits, misses } = weather.stats();
  console.error(`weather: ${hits} from cache, ${misses} fetched`);

  const md = toMarkdown(result, { sources: adapters.map((a) => a.name) });
  if (plan.out) {
    await writeFile(plan.out, md);
    console.error(`report written to ${plan.out}`);
  } else {
    process.stdout.write(md);
  }
}

main().catch((e: unknown) => {
  if (e instanceof UsageError) {
    if (e.message) console.error(`error: ${e.message}\n`);
    console.error(USAGE);
    process.exit(e.message ? 2 : 0);
  }
  console.error(e);
  process.exit(1);
});
