// Joins thickness rows to their physics runs and gives the app's answer on each reading
// day, with physics bands or with corrected bands put in. Used by verdicts.ts.
import { THICKNESS_FEATURES, seasonFeatures } from '../../src/core/ice/learned/features';
import { withBands } from '../../src/core/ice/learned/apply';
import type { Band, IceStory, Verdict } from '../../src/core/types';
import { seasonStart } from '../../src/core/weather';
import { parseCsv } from '../backtest/csv';
import type { ThicknessRecord } from '../backtest/types';
import { META_COLUMNS, line, metaOf, runKey, type SeasonRun } from './rows';

export interface RowRef {
  runKey: string;
  date: string;
}

/** Joins each thickness.csv row to its run, checking lake, date, measured value and physics band. */
export function joinRows(csvText: string, records: ThicknessRecord[], runs: Map<string, SeasonRun>): RowRef[] {
  const table = parseCsv(csvText);
  if (table.rows.length !== records.length) {
    throw new Error(`thickness.csv has ${table.rows.length} rows, the rebuilt sample ${records.length}`);
  }
  return table.rows.map(({ row }, i) => {
    const rec = records[i]!;
    if (row.lakeId !== rec.lake.id || row.date !== rec.date || Number(row.measuredCm) !== rec.iceCm) {
      throw new Error(`row ${i}: thickness.csv has ${row.lakeId} ${row.date} ${row.measuredCm}, the sample ${rec.lake.id} ${rec.date} ${rec.iceCm}`);
    }
    const key = runKey(rec.lake, seasonStart(rec.lake.center, rec.date));
    const run = runs.get(key);
    if (!run) throw new Error(`row ${i}: no run ${key}`);
    const day = run.story.days.find((d) => d.date === rec.date);
    if (!day) throw new Error(`row ${i}: run ${key} has no day ${rec.date}`);
    const same = (col: string, v: number) => Math.abs(Number(row[col]) - v) <= 1e-9;
    if (!same('physLow', day.ice.low) || !same('physMid', day.ice.mid) || !same('physHigh', day.ice.high)) {
      throw new Error(`row ${i}: the physics band in thickness.csv differs from this tree's physics (rebuild the rows)`);
    }
    return { runKey: key, date: rec.date };
  });
}

/** Feature rows for every day with physics ice up to the last reading of each run that has readings. */
export function dayRows(refs: RowRef[], runs: Map<string, SeasonRun>, sourceOf: Map<string, string>): string {
  const last = new Map<string, string>();
  for (const r of refs) if ((last.get(r.runKey) ?? '') < r.date) last.set(r.runKey, r.date);
  const out = [line(['runKey', ...META_COLUMNS, 'date', 'measuredCm', ...THICKNESS_FEATURES])];
  for (const [key, end] of [...last].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const run = runs.get(key)!;
    const feats = seasonFeatures(run.weather, run.lake, run.story);
    const meta = metaOf(run.lake, sourceOf.get(key) ?? '', seasonStart(run.lake.center, run.story.days[0]!.date));
    run.story.days.forEach((d, i) => {
      if (d.date > end || !(d.ice.high > 0)) return;
      const f = feats[i]!;
      out.push(line([key, ...META_COLUMNS.map((c) => meta[c]), d.date, null, ...THICKNESS_FEATURES.map((n) => f[n])]));
    });
  }
  return out.join('\n') + '\n';
}

/** Corrected bands by run key and date, from a CSV with columns runKey,date,low,mid,high. */
export function readBands(text: string): Map<string, Map<string, Band>> {
  const out = new Map<string, Map<string, Band>>();
  for (const { row } of parseCsv(text).rows) {
    const m = out.get(row.runKey!) ?? new Map<string, Band>();
    m.set(row.date!, { low: Number(row.low), mid: Number(row.mid), high: Number(row.high) });
    out.set(row.runKey!, m);
  }
  return out;
}

/** The app's answer on each row's day, with physics bands or with `bands` put in. */
export function answers(
  refs: RowRef[],
  runs: Map<string, SeasonRun>,
  verdictOn: (story: IceStory, date: string, weather: SeasonRun['weather']) => Verdict,
  bands?: Map<string, Map<string, Band>>,
): Verdict[] {
  const stories = new Map<string, IceStory>();
  const storyOf = (key: string): IceStory => {
    let s = stories.get(key);
    if (!s) {
      const run = runs.get(key)!;
      const m = bands?.get(key);
      s = m ? withBands(run.story, (d) => m.get(d.date) ?? null) : run.story;
      stories.set(key, s);
    }
    return s;
  };
  return refs.map((r) => verdictOn(storyOf(r.runKey), r.date, runs.get(r.runKey)!.weather));
}
