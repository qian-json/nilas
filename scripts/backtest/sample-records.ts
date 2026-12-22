// The backtest sample: every measured record the baseline, split and tune scripts score.
// Sources are cached under scripts/backtest/cache/, so with `offline` nothing is fetched.
import { fetchDnrLakeInfo } from './sources/mndnr';
import { downloader, fetchAllSources, FIRST_SEASON, LAST_SEASON } from './sources';
import {
  allDnrLakes,
  allSykeSites,
  capSeasons,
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
import { lakesOf } from './split';
import type { RecordSet, ThicknessRecord } from './types';

/**
 * Seasons kept per lake for lakes that were not in the first baseline sample (21 Dec 2026).
 * The weather budget decides these: every lake-season is one Open-Meteo request, and the
 * expansion of 22 Dec 2026 was allowed at most 450 new requests (see notes/accuracy.md).
 * The first sample's 8 SYKE and 5 DNR lakes keep every season, so their weather stays cached.
 */
export const SYKE_SEASONS_PER_ADDED_LAKE = 8;
export const DNR_SEASONS_PER_ADDED_LAKE = 4;

export interface Sample {
  records: RecordSet;
  /** Record counts per source, in load order. */
  parts: { name: string; thickness: number; iceOn: number }[];
  /** Every SYKE lake in the sample. */
  sykePick: SykePick;
  /** The 8 SYKE lakes of the first baseline sample; they keep every season. */
  sykeFirst: SykePick;
  dnrEligible: { id: string; lat: number }[];
  /** Every DNR lake in the sample. */
  dnrPick: string[];
  /** The 5 DNR lakes of the first baseline sample; they keep every season. */
  dnrFirst: string[];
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

  // The first baseline took 8 of the eligible SYKE lakes and 5 of the DNR lakes; the
  // expansion takes every eligible lake and caps the seasons of the lakes it added.
  const sykeFirst = pickSykeSites(raw.syke, w);
  const sykePick = allSykeSites(raw.syke, w);
  const sykeKeep = new Set(sykeFirst.siteIds.map((id) => `syke:${id}`));
  const syke = capSeasons(sykeSample(raw.syke, w, sykePick), SYKE_SEASONS_PER_ADDED_LAKE, sykeKeep);
  const eccc = ecccSample(raw.eccc, w);
  const dnrEligible = eligibleDnrLakes(raw.dnr, w);
  const dnrInfo = await fetchDnrLakeInfo(dl, dnrEligible.map((x) => x.id));
  const dnrFirst = pickDnrLakes(dnrEligible, dnrInfo);
  const dnrPick = allDnrLakes(dnrEligible, dnrInfo);
  const dnrKeep = new Set(dnrFirst.map((id) => `mndnr:${id}`));
  const dnr = capSeasons(dnrSample(raw.dnr, dnrPick, dnrInfo, w), DNR_SEASONS_PER_ADDED_LAKE, dnrKeep);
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
    sykeFirst,
    dnrEligible,
    dnrPick,
    dnrFirst,
    liagRegions: liag.regions,
    thinnestHole: (rec) => eccc.thinnest.get(rec) ?? null,
    sourcesFetched: dl.fetched,
    sourcesFromDisk: dl.fromDisk,
  };
}

/** Every lake id in the backtest sample, in id order. Offline: reads the cached sources only. */
export async function sampleLakeIds(): Promise<string[]> {
  const sample = await loadSample({ offline: true });
  return lakesOf(sample.records).map((l) => l.id);
}
