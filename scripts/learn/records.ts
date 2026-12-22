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

export interface LoadOptions {
  /** Never touch the network; a missing source file is an error. */
  offline?: boolean;
}

/** Builds the baseline record set. Keep in step with scripts/backtest/baseline.ts. */
export async function baselineRecords(opts: LoadOptions = {}): Promise<{ records: RecordSet; parts: [string, number, number][] }> {
  const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };
  const dl = downloader({ offline: opts.offline });
  const raw = await fetchAllSources(dl);

  const syke = sykeSample(raw.syke, w, pickSykeSites(raw.syke, w));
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
