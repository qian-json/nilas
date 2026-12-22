// City of Yellowknife ice assessment readings from earlier seasons (2024-25, 2025-26),
// read from Internet Archive snapshots of the city's ice safety page. The tests are made by
// the Great Slave Snowmobile Association; each reading carries the day it was taken.
// Not in the backtest sample: these are recent, dated readings on lakes the app shows
// (Frame Lake among them), for a live check of the model on past seasons.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../csv';

export const YELLOWKNIFE_CITY_CSV = fileURLToPath(new URL('../data/yellowknife-city-2024-2025.csv', import.meta.url));
export const YELLOWKNIFE_CITY_PAGE = 'https://www.yellowknife.ca/en/living-here/ice-safety-information.aspx';
const CM_PER_IN = 2.54;

/** The water body of each test site, as the live check names it. */
export const CITY_SITE_LAKE: Record<string, string> = {
  'Back Bay (Wardair Dock)': 'Back Bay (Great Slave Lake)',
  'Back Bay (beside 34 Morrison Drive)': 'Back Bay (Great Slave Lake)',
  'Dettah Ice Road (School Draw)': 'Yellowknife Bay (Great Slave Lake)',
  'Yellowknife Bay (Boat Launch)': 'Yellowknife Bay (Great Slave Lake)',
  'Yellowknife Bay (by Air Tindi)': 'Yellowknife Bay (Great Slave Lake)',
  'Government Dock': 'Yellowknife Bay (Great Slave Lake)',
  'Fault Lake': 'Fault Lake',
  'Frame Lake (by City Hall)': 'Frame Lake',
  'Frame Lake (by Co-op)': 'Frame Lake',
  'Grace Lake (below 209 Grace Lake Road)': 'Grace Lake',
  'Grace Lake (off 180 Kam Lake Road)': 'Grace Lake',
  'Kam Lake (by City Garage)': 'Kam Lake',
  'Kam Lake (off Curry Drive)': 'Kam Lake',
  'Long Lake Boat Launch': 'Long Lake',
  'Long Lake Plane Launch': 'Long Lake',
  'Niven Lake': 'Niven Lake',
  'Range Lake (behind Circle K)': 'Range Lake',
  'Range Lake (by Parker Field)': 'Range Lake',
  'Rat Lake': 'Rat Lake',
  'Stock Lake (Jackfish) bottom of sliding hill': 'Jackfish Lake',
};

export interface CityReading {
  site: string;
  /** Water body, or null where the city does not name one ("Pond behind Kasteel Drive"). */
  lake: string | null;
  date: string;
  iceIn: number;
  /** Inches times 2.54, to 0.1 cm. The city's own cm column (whole cm) is in cityCm. */
  iceCm: number;
  cityCm: number | null;
  /** Metres from shore; null for "middle" or "centre of lake". */
  shoreM: number | null;
  middle: boolean;
  note: string;
  snapshot: string;
}

export function parseCityCsv(text: string): CityReading[] {
  const t = parseCsv(text);
  return t.rows.map(({ line, row }) => {
    const iceIn = Number(row.ice_in);
    if (!Number.isFinite(iceIn) || row.ice_in.trim() === '') throw new Error(`line ${line}: no thickness`);
    const d = row.distance_from_shore.trim();
    const middle = /middle|centre/i.test(d);
    const shoreM = middle ? null : Number(d);
    if (!middle && !Number.isFinite(shoreM)) throw new Error(`line ${line}: distance "${d}"`);
    return {
      site: row.site,
      lake: CITY_SITE_LAKE[row.site] ?? null,
      date: row.date,
      iceIn,
      iceCm: Math.round(iceIn * CM_PER_IN * 10) / 10,
      cityCm: row.ice_cm_city.trim() === '' ? null : Number(row.ice_cm_city),
      shoreM,
      middle,
      note: row.note,
      snapshot: row.snapshot,
    };
  });
}

export async function readYellowknifeCity(path = YELLOWKNIFE_CITY_CSV): Promise<CityReading[]> {
  return parseCityCsv(await readFile(path, 'utf8'));
}
