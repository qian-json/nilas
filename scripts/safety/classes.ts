// Which depth class gives the most cautious answer for a lake whose size is
// not known (a lake with no outline)? Runs growIce with each class on every
// measured reading of the cached backtest sample and counts, per class, how
// often its low end is the lowest of the three and how often its answer is
// "maybe".
//   npx vite-node scripts/safety/classes.ts
// Offline only, like replay.ts.
import { growIce } from '../../src/core/ice';
import { verdictOnDay } from '../../src/core/safety';
import type { DayWeather, DepthClass } from '../../src/core/types';
import { planRuns } from '../backtest/harness';
import { DEFAULT_CACHE_DIR, openMeteoWeather } from '../backtest/weather';
import { records } from './sample';

const CLASSES: DepthClass[] = ['pond', 'small', 'large'];

async function main(): Promise<void> {
  const weather = openMeteoWeather({ dir: DEFAULT_CACHE_DIR, offline: true });
  const runs = planRuns(await records());
  let readings = 0;
  const lowest = { pond: 0, small: 0, large: 0 } as Record<DepthClass, number>;
  const strictlyAbove = { pond: 0, small: 0, large: 0 } as Record<DepthClass, number>;
  const maybe = { pond: 0, small: 0, large: 0 } as Record<DepthClass, number>;
  let maxExcessCm = 0;
  for (const run of runs) {
    if (!run.thickness.length) continue;
    const to = run.thickness.map((t) => t.date).reduce((a, b) => (a > b ? a : b));
    let w: DayWeather[];
    try {
      w = await weather.get(run.lake.center, run.season, to);
    } catch {
      continue;
    }
    const stories = CLASSES.map((c) => growIce(w, { ...run.lake, depthClass: c }, to));
    for (const rec of run.thickness) {
      const lows = stories.map((s) => s.days.find((d) => d.date === rec.date)?.ice.low);
      if (lows.some((x) => x === undefined)) continue;
      readings++;
      const min = Math.min(...(lows as number[]));
      CLASSES.forEach((c, i) => {
        if (lows[i] === min) lowest[c]++;
        else strictlyAbove[c]++;
        if (verdictOnDay(stories[i]!, rec.date, w).verdict === 'maybe-drill') maybe[c]++;
      });
      maxExcessCm = Math.max(maxExcessCm, (lows[2] as number) - min);
    }
  }
  console.log(JSON.stringify({ readings, lowest, strictlyAbove, maybe, largeAboveLowestMaxCm: Math.round(maxExcessCm * 10) / 10 }, null, 1));
}

void main();
