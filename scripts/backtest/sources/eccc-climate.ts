// ECCC daily climate data (Historical Climate Data): one CSV per station and year, with
// daily mean, low and high air temperature, snowfall and snow on the ground.
// Licence: Open Government Licence - Canada.
//   Station page: https://climate.weather.gc.ca/climate_data/daily_data_e.html?StationID=51058
//   Bulk files:   https://climate.weather.gc.ca/climate_data/bulk_data_e.html?format=csv&stationID=<id>&Year=<y>&Month=1&Day=1&timeframe=2
// Used here to check the weather Nilas reads (Open-Meteo) against a measuring station, and
// to give freezing-degree-day sums beside ECCC Ice Thickness Program readings.
import { parseCsv } from '../csv';
import type { Downloader } from './http';

export const ECCC_CLIMATE_LICENCE = 'Open Government Licence - Canada, source: Environment and Climate Change Canada';

export interface ClimateStation {
  stationId: number;
  climateId: string;
  name: string;
  /** Calendar years this station id has daily data for (inclusive). */
  firstYear: number;
  lastYear: number;
}

/**
 * The Yellowknife airport record is split over two station ids at the same point
 * (62.46 N, 114.44 W). Read on 22 Dec 2026: YELLOWKNIFE A (1706) has daily means to
 * 16 Jan 2013, YELLOWKNIFE (51058) from 17 Jan 2013; 1706 had none for 2014 and 51058
 * none for 1990 or 2012.
 */
export const YELLOWKNIFE_CLIMATE: readonly ClimateStation[] = [
  { stationId: 1706, climateId: '2204100', name: 'YELLOWKNIFE A', firstYear: 1942, lastYear: 2013 },
  { stationId: 51058, climateId: '2204101', name: 'YELLOWKNIFE', firstYear: 2013, lastYear: 2100 },
];

export function ecccDailyUrl(stationId: number, year: number): string {
  return (
    'https://climate.weather.gc.ca/climate_data/bulk_data_e.html?format=csv' +
    `&stationID=${stationId}&Year=${year}&Month=1&Day=1&timeframe=2&submit=Download+Data`
  );
}

export interface ClimateDay {
  date: string;
  meanC: number | null;
  minC: number | null;
  maxC: number | null;
  snowfallCm: number | null;
  snowOnGroundCm: number | null;
  /** Climate ID of the station the row came from. */
  climateId: string;
}

const COLS = {
  date: 'Date/Time',
  climateId: 'Climate ID',
  mean: 'Mean Temp (°C)',
  min: 'Min Temp (°C)',
  max: 'Max Temp (°C)',
  snow: 'Total Snow (cm)',
  ground: 'Snow on Grnd (cm)',
} as const;

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/**
 * Daily rows of one ECCC bulk CSV (timeframe=2). Blank cells are null; a row with every
 * value blank is left out (ECCC writes a row for every day of the year, future days too).
 * The mean is ECCC's own column; when it is blank and both the low and high are given,
 * their average is used, as ECCC computes it.
 */
export function parseEcccDaily(csv: string): ClimateDay[] {
  const t = parseCsv(csv);
  for (const c of Object.values(COLS)) {
    if (!t.header.includes(c)) throw new Error(`ECCC daily file has no column "${c}"`);
  }
  const out: ClimateDay[] = [];
  for (const { row } of t.rows) {
    const date = row[COLS.date];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) continue;
    const minC = num(row[COLS.min]);
    const maxC = num(row[COLS.max]);
    let meanC = num(row[COLS.mean]);
    if (meanC === null && minC !== null && maxC !== null) meanC = Math.round(((minC + maxC) / 2) * 10) / 10;
    const day: ClimateDay = {
      date,
      meanC,
      minC,
      maxC,
      snowfallCm: num(row[COLS.snow]),
      snowOnGroundCm: num(row[COLS.ground]),
      climateId: row[COLS.climateId] ?? '',
    };
    if (day.meanC === null && day.snowfallCm === null && day.snowOnGroundCm === null) continue;
    out.push(day);
  }
  return out;
}

/**
 * Daily rows for the given years from a split station record. Each year is read from
 * every station id whose years cover it; where two ids have the same day, the first in
 * `stations` wins for each value that it has.
 */
export async function fetchEcccDaily(
  dl: Downloader,
  stations: readonly ClimateStation[],
  years: readonly number[],
): Promise<Map<string, ClimateDay>> {
  const out = new Map<string, ClimateDay>();
  for (const year of years) {
    for (const st of stations) {
      if (year < st.firstYear || year > st.lastYear) continue;
      const csv = await dl.text(ecccDailyUrl(st.stationId, year), { accept: 'text/csv' });
      for (const d of parseEcccDaily(csv)) out.set(d.date, mergeDay(out.get(d.date), d));
    }
  }
  return out;
}

export function mergeDay(first: ClimateDay | undefined, next: ClimateDay): ClimateDay {
  if (!first) return next;
  return {
    date: first.date,
    meanC: first.meanC ?? next.meanC,
    minC: first.minC ?? next.minC,
    maxC: first.maxC ?? next.maxC,
    snowfallCm: first.snowfallCm ?? next.snowfallCm,
    snowOnGroundCm: first.snowOnGroundCm ?? next.snowOnGroundCm,
    climateId: first.climateId,
  };
}

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  const t = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export interface DegreeDays {
  /** Sum of max(0, -mean) over the days with a mean, °C·day. */
  sum: number;
  /** Days in the range. */
  days: number;
  /** Days in the range with no mean temperature. */
  missing: number;
}

/**
 * Freezing degree-days from `from` to `to`, both included: the sum of the daily mean's
 * distance below 0 °C. Days above 0 °C add nothing (no thaw is taken off).
 */
export function freezingDegreeDays(
  meanOf: (date: string) => number | null | undefined,
  from: string,
  to: string,
): DegreeDays {
  let sum = 0;
  let days = 0;
  let missing = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    days++;
    const m = meanOf(d);
    if (m === null || m === undefined) missing++;
    else if (m < 0) sum -= m;
  }
  return { sum: Math.round(sum * 10) / 10, days, missing };
}
