// Runs the app's model for every lake observed this winter and scores it.
//   npx vite-node scripts/live-check/run.ts -- [--date YYYY-MM-DD] [--observations FILE]
//       [--offline] [--same-as RESULT.json] [--out DIR]
// --date is the run date (the day the app is run as of); it defaults to today.
// Weather replies are saved under scripts/live-check/cache/<date>/; --offline
// replays them with no network. --same-as exits with an error unless the scores
// equal the ones in an earlier result file.
// The result goes to notes/live-check/<date>/<branch>-<commit>.json (notes/ is
// not tracked, since the file names the branch), stamped with the git commit,
// branch and a hash of src/core. The weather replies are tracked, so anyone can
// replay a run with --offline and get the same scores.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { ObservationFile } from './observations';
import { runLiveCheck, scoresOf, type CheckResult } from './check';
import { gitStamp, type Stamp } from './stamp';
import { liveWeather } from './weather';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const HERE = fileURLToPath(new URL('./', import.meta.url));

export interface ResultFile extends CheckResult {
  stamp: Stamp;
  run: {
    mode: 'live' | 'offline';
    observationsFile: string;
    weatherCache: string;
    weatherRequests: { network: number; fromCache: number };
  };
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function line(label: string, c: { scored: number; hit: number; miss: number; dangerous: number; cautious: number }): string {
  return `${label}: ${c.scored} scored, ${c.hit} hit, ${c.miss} miss (${c.dangerous} dangerous, ${c.cautious} cautious)`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((a) => a !== '--'),
    options: {
      date: { type: 'string' },
      observations: { type: 'string' },
      offline: { type: 'boolean', default: false },
      'same-as': { type: 'string' },
      out: { type: 'string' },
    },
  });
  const runDate = values.date ?? localToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) throw new Error('--date must be YYYY-MM-DD');
  const obsPath = values.observations ?? join(HERE, 'data', `observations-${runDate}.json`);
  const file = JSON.parse(await readFile(obsPath, 'utf-8')) as ObservationFile;

  // Stamp before anything is written, so the run's own output never marks the tree as changed.
  const stamp = gitStamp(ROOT);
  const weather = liveWeather({
    runDate,
    offline: values.offline,
    onFetch: (url) => console.log(`GET ${new URL(url).hostname} ${new URL(url).searchParams.get('latitude')},${new URL(url).searchParams.get('longitude')}`),
  });
  const result = await runLiveCheck(file, {
    runDate,
    weather,
    onLake: (done, total, lake) => console.log(`[${done + 1}/${total}] ${lake.name ?? lake.id}`),
  });
  const { hits, misses } = weather.stats();
  const out: ResultFile = {
    stamp,
    run: {
      mode: values.offline ? 'offline' : 'live',
      observationsFile: relative(ROOT, obsPath),
      weatherCache: relative(ROOT, weather.dir),
      weatherRequests: { network: misses, fromCache: hits },
    },
    ...result,
  };

  const dir = values.out ?? join(ROOT, 'notes', 'live-check', runDate);
  const name = `${stamp.branch.replace(/[^\w.-]+/g, '-')}-${stamp.commit.slice(0, 7)}${stamp.dirty ? '-dirty' : ''}${values.offline ? '-offline' : ''}.json`;
  await mkdir(dir, { recursive: true });
  const outPath = join(dir, name);
  await writeFile(outPath, `${JSON.stringify(out, null, 2)}\n`);

  const s = result.summary;
  console.log(`model: ${stamp.branch} ${stamp.commit}${stamp.dirty ? ' (src has uncommitted changes)' : ''}, src/core ${stamp.coreHash.slice(0, 12)}`);
  console.log(`run date ${runDate}, ${out.run.mode}; weather requests: ${misses} network, ${hits} from cache`);
  console.log(
    `rows: ${result.counts.rows} (${result.counts.scored} scored, ${result.counts.reported} reported, ${result.counts.unscored} unscored, ${result.counts.error} error); lakes run: ${result.counts.lakesRun}, failed: ${result.counts.lakesFailed}`,
  );
  console.log(line('ice-on in window', s.iceOn));
  console.log(line('open lake', s.open));
  console.log(`${line('thickness in band', s.thickness)}; in ${s.thickness.inBand}, below low ${s.thickness.belowLow}, above high ${s.thickness.aboveHigh}`);
  console.log(
    `answer on the day: ${s.verdict.scored} scored, ${s.verdict.match} match, ${s.verdict['same-advice']} same advice, ${s.verdict.cautious} cautious, ${s.verdict.dangerous} dangerous`,
  );
  console.log(`wrote ${relative(ROOT, outPath)}`);

  if (values['same-as']) {
    const before = JSON.parse(await readFile(values['same-as'], 'utf-8')) as CheckResult;
    if (scoresOf(before) !== scoresOf(result)) {
      console.error(`scores differ from ${values['same-as']}`);
      process.exit(3);
    }
    console.log(`scores are the same as ${values['same-as']}`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
