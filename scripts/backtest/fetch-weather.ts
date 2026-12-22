// Fills the weather cache for the backtest sample, within a request budget.
//   npx vite-node scripts/backtest/fetch-weather.ts -- [--today 2026-12-21] [--max 450] [--gap 2000] [--stop-on-429] [--go]
// Without --go it only counts: lake-seasons, replies already on disk, requests still needed,
// and Open-Meteo's estimated cost of them. With --go it sends the missing requests in plan
// order, one at a time, at least --gap ms apart, named nilas-backtest in the User-Agent, and
// stops before request number --max + 1. An HTTP 429 waits for the server's Retry-After, or
// with --stop-on-429 ends the batch at once (no retry), so a shared quota is never pressed.
// The last line counts the replies by HTTP status.
// Sources are read from disk only; run baseline.ts once without --offline to download them.
import { parseArgs } from 'node:util';
import type { FetchLike } from '../../src/core/weather';
import { weatherPlan } from './harness';
import { loadSample } from './sample-records';
import { TUNE_TODAY } from './today';
import {
  DEFAULT_CACHE_DIR,
  estimatedCalls,
  identifiedFetch,
  openMeteoWeather,
  patientFetch,
  uncachedRequests,
} from './weather';

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      today: { type: 'string' },
      max: { type: 'string' },
      gap: { type: 'string' },
      go: { type: 'boolean' },
      'stop-on-429': { type: 'boolean' },
    },
  });
  const today = values.today ?? TUNE_TODAY;
  const max = Number(values.max ?? 450);
  const gapMs = Math.max(2000, Number(values.gap ?? 2000));
  const sample = await loadSample({ offline: true });
  const plan = weatherPlan(sample.records, today);
  const missing = await uncachedRequests(plan);
  const cost = missing.reduce((a, u) => a + estimatedCalls(u), 0);
  console.log(`today ${today}: ${plan.length} lake-seasons with weather to fetch`);
  for (const p of sample.parts) console.log(`  ${p.name}: ${p.thickness} thickness, ${p.iceOn} ice-on`);
  console.log(`requests not on disk: ${missing.length} (budget ${max}); estimated Open-Meteo cost ${Math.round(cost)} calls`);
  if (!values.go) return;
  if (missing.length > max) throw new Error(`${missing.length} requests needed, over the budget of ${max}; nothing sent`);

  const started = Date.now();
  let sent = 0;
  // Every HTTP request counts against --max, a retry after a 429 included.
  let attempts = 0;
  let stopped = false;
  const statuses = new Map<number, number>();
  const counted: FetchLike = async (url, init) => {
    if (stopped) throw new Error('stopped after a 429; not sent');
    if (attempts >= max) throw new Error(`budget of ${max} HTTP requests spent; not sent`);
    attempts++;
    const res = await identifiedFetch(url, init);
    statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1);
    if (res.status === 429 && values['stop-on-429']) stopped = true;
    return res;
  };
  const fetch = values['stop-on-429'] ? counted : patientFetch(counted, {
    // Without a Retry-After the hourly limit is the likely cause, so wait long and ask rarely.
    defaultWaitMs: 10 * 60_000,
    onWait: (ms) => console.log(`  429: waiting ${Math.round(ms / 1000)} s`),
    onHeaders: (h) => {
      const left = h.get('x-ratelimit-remaining');
      if (left !== null && sent % 25 === 0) console.log(`  rate limit remaining ${left} (window ${h.get('x-ratelimit-window') ?? '?'})`);
    },
  });
  const weather = openMeteoWeather({
    dir: DEFAULT_CACHE_DIR,
    fetch,
    gapMs,
    maxFetches: max,
    retries: 0,
    onFetch: () => {
      sent++;
      if (sent % 25 === 0) console.log(`  sent ${sent} of ${missing.length}, ${Math.round((Date.now() - started) / 1000)} s`);
    },
  });
  let failed = 0;
  for (const p of plan) {
    try {
      await weather.get(p.at, p.from, p.to);
    } catch (e) {
      failed++;
      console.log(`  failed ${p.key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const { hits, misses } = weather.stats();
  console.log(`done: ${attempts} HTTP requests (${misses} new URLs), ${hits} from disk, ${failed} runs failed, ${Math.round((Date.now() - started) / 1000)} s`);
  const byStatus = [...statuses].sort((a, b) => a[0] - b[0]).map(([k, n]) => `${k}: ${n}`).join(', ');
  console.log(`replies by HTTP status: ${byStatus || 'none'}; replies of 429: ${statuses.get(429) ?? 0}${stopped ? ' (batch stopped)' : ''}`);
  const still = await uncachedRequests(plan);
  console.log(`requests still not on disk: ${still.length}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
