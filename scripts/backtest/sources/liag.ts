// NSIDC G01377 Global Lake and River Ice Phenology (LIAG). No licence named; cite
// Benson, Magnuson & Sharma (2000), doi:10.7265/N5W66HP8.
//   https://noaadata.apps.nsidc.org/NOAA/G01377/liag_freeze_thaw_table.csv
//   https://noaadata.apps.nsidc.org/NOAA/G01377/liag_physical_character_table.csv
import { depthClassFor } from '../../../src/core/lake/depth';
import { parseCsv } from '../csv';
import type { IceOnRecord, LakeRef } from '../types';
import type { Downloader } from './http';

export const LIAG_DATES_URL = 'https://noaadata.apps.nsidc.org/NOAA/G01377/liag_freeze_thaw_table.csv';
export const LIAG_LAKES_URL = 'https://noaadata.apps.nsidc.org/NOAA/G01377/liag_physical_character_table.csv';

export interface LiagIceOn {
  lakecode: string;
  name: string;
  season: string;
  date: string;
  lat: number;
  lon: number;
  country: string;
}

export interface LiagLake {
  lakecode: string;
  state: string;
  areaKm2: number | null;
  meanDepthM: number | null;
  lakename: string;
  /** lat_decimal and lon_decimal, degrees. Null when the table gives none. */
  lat: number | null;
  lon: number | null;
}

const okNum = (s: string | undefined) => {
  const n = Number(s);
  return s !== undefined && s.trim() !== '' && Number.isFinite(n) && n !== -999 ? n : null;
};

/** Lake rows that froze and have a full ice-on date. Rivers are left out. */
export function liagIceOn(text: string): LiagIceOn[] {
  const out: LiagIceOn[] = [];
  for (const { row } of parseCsv(text).rows) {
    if (row.lakeorriver !== 'L' || row.froze === 'N') continue;
    const [y, m, d] = [okNum(row.iceon_year), okNum(row.iceon_month), okNum(row.iceon_day)];
    const lat = okNum(row.latitude);
    const lon = okNum(row.longitude);
    if (y === null || m === null || d === null || lat === null || lon === null) continue;
    const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    out.push({ lakecode: row.lakecode, name: row.lakename, season: row.season, date, lat, lon, country: row.country });
  }
  return out;
}

const positive = (n: number | null) => (n !== null && n > 0 ? n : null);

/** surface_area is taken to be km². That unit is an assumption (Mendota reads 39.4, which fits km²). */
export function liagLakes(text: string): Map<string, LiagLake> {
  const out = new Map<string, LiagLake>();
  for (const { row } of parseCsv(text).rows) {
    const area = okNum(row.surface_area);
    out.set(row.lakecode, {
      lakecode: row.lakecode,
      lakename: row.lakename ?? '',
      state: row.state ?? '',
      areaKm2: area !== null && area > 0 ? area : null,
      meanDepthM: positive(okNum(row.mean_depth)),
      lat: okNum(row.lat_decimal),
      lon: okNum(row.lon_decimal),
    });
  }
  return out;
}

const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** LIAG writes US states as two-letter codes. */
const US_STATES: Record<string, string> = {
  CT: 'Connecticut', IA: 'Iowa', IL: 'Illinois', IN: 'Indiana', MA: 'Massachusetts', ME: 'Maine',
  MI: 'Michigan', MN: 'Minnesota', ND: 'North Dakota', NH: 'New Hampshire', NY: 'New York', OH: 'Ohio',
  PA: 'Pennsylvania', SD: 'South Dakota', VT: 'Vermont', WI: 'Wisconsin', AK: 'Alaska', MT: 'Montana',
  NE: 'Nebraska', CO: 'Colorado', WY: 'Wyoming', ID: 'Idaho', WA: 'Washington', OR: 'Oregon',
};

export function liagRegion(country: string, state: string): string {
  if (country !== 'UNITED STATES') return title(country);
  const s = state.trim().toUpperCase();
  return US_STATES[s] ?? (s ? title(s) : 'United States');
}

export function liagLakeRef(r: LiagIceOn, info: LiagLake | undefined): LakeRef {
  const area = info?.areaKm2 ?? null;
  const used = area ?? 2;
  const region = liagRegion(r.country, info?.state ?? '');
  return {
    id: `liag:${r.lakecode}`,
    name: title(r.name),
    center: { lat: r.lat, lon: r.lon },
    depthClass: depthClassFor(used),
    areaKm2: used,
    ...(info?.meanDepthM ? { meanDepthM: info.meanDepthM, depthSource: `NSIDC LIAG lake table ${r.lakecode}, mean_depth (taken as m)` } : {}),
    region,
    note:
      'LIAG coordinates (often only to 0.1°, so the point may be on land); ' +
      (area === null ? 'area missing in LIAG, guessed 2 km²' : `area ${area} km² from the LIAG lake table`),
  };
}

export function liagRecords(rows: LiagIceOn[], lakes: Map<string, LiagLake>, source = 'NSIDC LIAG'): IceOnRecord[] {
  return rows.map((r) => ({ lake: liagLakeRef(r, lakes.get(r.lakecode)), iceOn: r.date, source }));
}

export async function fetchLiag(dl: Downloader): Promise<{ dates: string; lakes: string }> {
  return {
    dates: await dl.text(LIAG_DATES_URL, { accept: 'text/csv' }),
    lakes: await dl.text(LIAG_LAKES_URL, { accept: 'text/csv' }),
  };
}
