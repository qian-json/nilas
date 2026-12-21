// Downloads every measurement source once into scripts/backtest/cache/sources/.
import { fetchEccc } from './eccc';
import type { Downloader } from './http';
import { fetchLiag } from './liag';
import { fetchDnrYears, type DnrIceIn } from './mndnr';
import { fetchSyke, type SykeRaw } from './syke';
import { fetchMadison, type MadisonLake } from './wisc';

export * from './http';

/** Seasons that start in these years are in the backtest: winters ending 2015 to 2026. */
export const FIRST_SEASON = 2014;
export const LAST_SEASON = 2025;

export interface RawSources {
  syke: SykeRaw;
  eccc: string;
  dnr: DnrIceIn[];
  madison: { lake: MadisonLake; html: string }[];
  liag: { dates: string; lakes: string };
}

export async function fetchAllSources(dl: Downloader): Promise<RawSources> {
  const years: number[] = [];
  for (let y = FIRST_SEASON; y <= LAST_SEASON + 1; y++) years.push(y);
  return {
    syke: await fetchSyke(dl, FIRST_SEASON, LAST_SEASON),
    eccc: await fetchEccc(dl),
    dnr: await fetchDnrYears(dl, years),
    madison: await fetchMadison(dl),
    liag: await fetchLiag(dl),
  };
}
