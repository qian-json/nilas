// The measured records the learned correction trains on: the same sample the backtest
// baseline uses (scripts/backtest/baseline.ts), assembled from the cached sources.
import { downloader, fetchAllSources, FIRST_SEASON, LAST_SEASON } from '../backtest/sources';
import { fetchDnrLakeInfo } from '../backtest/sources/mndnr';
import {
  dnrSample,
  eligibleDnrLakes,
  ecccSample,
  liagSample,
  madisonSample,
  pickDnrLakes,
  pickSykeSites,
  sykeSample,
  type SampleWindow,
} from '../backtest/sources/sample';
import type { RecordSet } from '../backtest/types';

/**
 * Which SYKE thickness lakes: "baseline" is the 8 the backtest baseline picked; "all" is
 * every lake that passes the same eligibility rule, with every season of the window.
 */
export type SykeLakes = 'baseline' | 'all';

export interface LoadOptions {
  /** Never touch the network; a missing source file is an error. */
  offline?: boolean;
  syke?: SykeLakes;
}

/** No cap: `spread` keeps every item when asked for at least as many as there are. */
const EVERY = { minSeasons: 10, small: Number.MAX_SAFE_INTEGER, large: Number.MAX_SAFE_INTEGER };

/**
 * Builds the record set: the baseline sample (keep in step with scripts/backtest/baseline.ts),
 * or with `syke: "all"` the same sample with every eligible SYKE thickness lake.
 */
export async function baselineRecords(opts: LoadOptions = {}): Promise<{ records: RecordSet; parts: [string, number, number][] }> {
  const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };
  const dl = downloader({ offline: opts.offline });
  const raw = await fetchAllSources(dl);

  const pick = opts.syke === 'all' ? pickSykeSites(raw.syke, w, EVERY) : pickSykeSites(raw.syke, w);
  const syke = sykeSample(raw.syke, w, pick);
  const eccc = ecccSample(raw.eccc, w);
  const dnrEligible = eligibleDnrLakes(raw.dnr, w);
  const dnrInfo = await fetchDnrLakeInfo(dl, dnrEligible.map((x) => x.id));
  const dnr = dnrSample(raw.dnr, pickDnrLakes(dnrEligible, dnrInfo), dnrInfo, w);
  // The baseline adds Lake Wingra's current winter on purpose (notes/rough-run.md item 4).
  const madison = madisonSample(raw.madison, w, ['2026-27']);
  const liag = liagSample(raw.liag.dates, raw.liag.lakes, w);

  const named: [string, RecordSet][] = [
    ['SYKE', syke],
    ['ECCC Lake Ice Database', eccc],
    ['MN DNR', dnr],
    ['Wisconsin SCO', madison],
    ['NSIDC LIAG', liag],
  ];
  const records: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  const parts: [string, number, number][] = [];
  for (const [name, r] of named) {
    records.thickness.push(...r.thickness);
    records.iceOn.push(...r.iceOn);
    records.skipped.push(...r.skipped);
    parts.push([name, r.thickness.length, r.iceOn.length]);
  }
  return { records, parts };
}
