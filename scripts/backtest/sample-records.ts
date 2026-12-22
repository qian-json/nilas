// The backtest sample: every measured record the baseline, split and tune scripts score.
// Sources are cached under scripts/backtest/cache/, so with `offline` nothing is fetched.
import { fetchDnrLakeInfo } from './sources/mndnr';
import { downloader, fetchAllSources, FIRST_SEASON, LAST_SEASON } from './sources';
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
  type SykePick,
} from './sources/sample';
import type { RecordSet, ThicknessRecord } from './types';

export interface Sample {
  records: RecordSet;
  /** Record counts per source, in load order. */
  parts: { name: string; thickness: number; iceOn: number }[];
  sykePick: SykePick;
  dnrEligible: { id: string; lat: number }[];
  dnrPick: string[];
  liagRegions: string[];
  /** The thinnest of the ECCC holes behind a reading, where the source gives it. */
  thinnestHole(rec: ThicknessRecord): number | null;
  sourcesFetched: number;
  sourcesFromDisk: number;
}

export async function loadSample(opts: { offline?: boolean; log?: (line: string) => void } = {}): Promise<Sample> {
  const log = opts.log ?? (() => {});
  const w: SampleWindow = { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON };
  const dl = downloader({ offline: opts.offline, onFetch: (u) => log(`  source: ${new URL(u).hostname}`) });
  const raw = await fetchAllSources(dl);

  const sykePick = pickSykeSites(raw.syke, w);
  const syke = sykeSample(raw.syke, w, sykePick);
  const eccc = ecccSample(raw.eccc, w);
  const dnrEligible = eligibleDnrLakes(raw.dnr, w);
  const dnrInfo = await fetchDnrLakeInfo(dl, dnrEligible.map((x) => x.id));
  const dnrPick = pickDnrLakes(dnrEligible, dnrInfo);
  const dnr = dnrSample(raw.dnr, dnrPick, dnrInfo, w);
  // Lake Wingra's current winter (froze 16 Dec 2026) is added on purpose: notes/rough-run.md item 4.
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
  const parts: Sample['parts'] = [];
  for (const [name, r] of named) {
    records.thickness.push(...r.thickness);
    records.iceOn.push(...r.iceOn);
    records.skipped.push(...r.skipped);
    parts.push({ name, thickness: r.thickness.length, iceOn: r.iceOn.length });
  }
  return {
    records,
    parts,
    sykePick,
    dnrEligible,
    dnrPick,
    liagRegions: liag.regions,
    thinnestHole: (rec) => eccc.thinnest.get(rec) ?? null,
    sourcesFetched: dl.fetched,
    sourcesFromDisk: dl.fromDisk,
  };
}
