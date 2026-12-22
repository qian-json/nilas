// The measured readings of the cached backtest sample, as scripts/backtest/baseline.ts picks them.
// Offline only: it reads the source files that the backtest cached.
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

export async function records(): Promise<RecordSet> {
  const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };
  const dl = downloader({ offline: true });
  const raw = await fetchAllSources(dl);
  const sykePick = pickSykeSites(raw.syke, w);
  const dnrEligible = eligibleDnrLakes(raw.dnr, w);
  const dnrInfo = await fetchDnrLakeInfo(dl, dnrEligible.map((x) => x.id));
  const parts: RecordSet[] = [
    sykeSample(raw.syke, w, sykePick),
    ecccSample(raw.eccc, w),
    dnrSample(raw.dnr, pickDnrLakes(dnrEligible, dnrInfo), dnrInfo, w),
    madisonSample(raw.madison, w, ['2026-27']),
    liagSample(raw.liag.dates, raw.liag.lakes, w),
  ];
  const out: RecordSet = { thickness: [], iceOn: [], skipped: [] };
  for (const p of parts) out.thickness.push(...p.thickness);
  return out;
}
