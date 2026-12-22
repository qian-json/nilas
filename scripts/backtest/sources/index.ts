// Downloads every measurement source once into scripts/backtest/cache/sources/.
import { fetchEccc } from './eccc';
import { ECCC_CLIMATE_LICENCE, fetchEcccDaily, YELLOWKNIFE_CLIMATE } from './eccc-climate';
import { ECCC_ITP_LICENCE, ECCC_ITP_WINDOW, ecccItpRecords, fetchEcccItp } from './eccc-itp';
import type { Downloader } from './http';
import { fetchGlerl, GLERL_LICENCE, GLERL_WINDOW, glerlRecords } from './glerl';
import { fetchLiag } from './liag';
import { fetchDnrYears, type DnrIceIn } from './mndnr';
import { fetchSyke, type SykeRaw } from './syke';
import { fetchSmhi, SMHI_LICENCE, SMHI_WINDOW, smhiRecords } from './smhi';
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

/**
 * Sources outside the baseline sample. Each carries its own season window, because most
 * of their records are older than FIRST_SEASON; fetchAllSources leaves them out so the
 * baseline stays the same. Use: `const raw = await EXTRA_SOURCES.smhi.fetch(dl)`, then
 * `EXTRA_SOURCES.smhi.records(raw, { window, keepZero })`.
 */
export const EXTRA_SOURCES = {
  smhi: {
    label: 'SMHI',
    region: 'Sweden',
    licence: SMHI_LICENCE,
    window: SMHI_WINDOW,
    fetch: fetchSmhi,
    records: smhiRecords,
  },
  ecccItp: {
    label: 'ECCC Ice Thickness Program',
    region: 'Canada',
    licence: ECCC_ITP_LICENCE,
    window: ECCC_ITP_WINDOW,
    fetch: fetchEcccItp,
    records: ecccItpRecords,
  },
  glerl: {
    label: 'GLERL Great Lakes Ice Thickness (NSIDC G00803)',
    region: 'Great Lakes (US and Ontario)',
    licence: GLERL_LICENCE,
    window: GLERL_WINDOW,
    fetch: fetchGlerl,
    records: glerlRecords,
  },
} as const;

/**
 * Station weather, not ice: daily air temperature and snow at measuring stations, to check
 * the Open-Meteo weather the model reads. Use:
 * `const days = await STATION_CLIMATE.ecccDaily.fetch(dl, STATION_CLIMATE.ecccDaily.yellowknife, [2026])`.
 */
export const STATION_CLIMATE = {
  ecccDaily: {
    label: 'ECCC Historical Climate Data (daily)',
    region: 'Canada',
    licence: ECCC_CLIMATE_LICENCE,
    yellowknife: YELLOWKNIFE_CLIMATE,
    fetch: fetchEcccDaily,
  },
} as const;

/** Dated City of Yellowknife readings of 2024-25 and 2025-26 (not in the backtest sample). */
export { readYellowknifeCity, YELLOWKNIFE_CITY_CSV } from './yellowknife-city';
